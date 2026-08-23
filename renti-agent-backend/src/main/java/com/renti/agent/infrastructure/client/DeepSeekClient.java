package com.renti.agent.infrastructure.client;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.renti.agent.common.exception.BusinessException;
import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

/**
 * 平台 LLM 客户端：从配置中心读取 LLM 配置池（llm.providers），按顺序调用，
 * 前一个端点失败自动降级下一个；管理端修改后即刻生效。
 * 池为空时回落单端点旧配置。类名保留 DeepSeekClient 以兼容既有引用。
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class DeepSeekClient {

    private final IntegrationSettingsService settings;
    private final LlmGateway llmGateway;
    private final com.renti.agent.infrastructure.redis.RedisCacheService redisCache;
    private final com.renti.agent.infrastructure.redis.RedisRateLimiter rateLimiter;

    /** 缓存回读用的类型标记 */
    private static final com.fasterxml.jackson.core.type.TypeReference<String> ANSWER_TYPE =
            new com.fasterxml.jackson.core.type.TypeReference<>() {
            };

    /**
     * 温度上限：只有足够确定性的调用才缓存。
     * 高温调用要的就是每次不一样（生成多样问法、创意描述），缓存会把它变成永远同一个答案。
     */
    private static final double CACHEABLE_TEMPERATURE = 0.7;

    /** 每分钟调用上限：防批量任务打爆网关配额；Redis 不可用时不限流 */
    private static final int CALLS_PER_MINUTE = 120;

    /** 一条对话消息 */
    public record ChatMessage(String role, String content) {

        public static ChatMessage system(String content) {
            return new ChatMessage("system", content);
        }

        public static ChatMessage user(String content) {
            return new ChatMessage("user", content);
        }
    }

    /** 配置池中是否存在可用端点 */
    public boolean isConfigured() {
        return !settings.llmProviders().isEmpty();
    }

    /**
     * 同步对话补全，返回首个 choice 的文本内容。各端点用自己的模型名。
     *
     * @throws BusinessException 池内端点全部失败或未配置时抛出（调用方决定是否降级）
     */
    public String chat(List<ChatMessage> messages, double temperature) {
        return chat(messages, temperature, 0);
    }

    /**
     * 带 max_tokens 上限的对话补全：上限一到上游即停笔，把生成时长封顶
     * （实测同名模型在不同网关的输出长度差异可达数十倍，不设限则延迟不可控）。0 = 各协议默认。
     */
    public String chat(List<ChatMessage> messages, double temperature, int maxTokens) {
        return chainCall(null, messages, temperature, maxTokens);
    }

    /**
     * 指定模型名的对话补全（按用途/档位选模）。模型名不随降级改变——
     * 换端点重试同一个模型，避免用户选定的模型被静默替换。
     */
    public String chatWithModel(String model, List<ChatMessage> messages, double temperature) {
        return chainCall(model, messages, temperature, 0);
    }

    /** 沿配置池顺序调用，失败降级下一个；全部失败抛出最后一次的异常 */
    private String chainCall(String explicitModel, List<ChatMessage> messages, double temperature, int maxTokens) {
        var chain = settings.llmProviders();
        if (chain.isEmpty()) {
            throw BusinessException.upstream("平台 LLM API Key 未配置。");
        }
        var useExplicit = explicitModel != null && !explicitModel.isBlank();
        var redis = settings.redis();
        // 缓存键 = 「模型 + 主端点网关 + 消息内容 + 温度」。网关必须进键：
        // 实测同名 deepseek-v4-flash 在不同网关行为差异巨大（同一 prompt 一个回一个词、一个回数百字，
        // 大概率是渠道背后接的不同来源），跨网关命中会把 A 家的答案喂给以为在跟 B 家说话的用户。
        var primaryModel = useExplicit ? explicitModel.strip() : chain.get(0).chatModel();
        var cacheable = redis.enabled() && redis.llmCache() && temperature <= CACHEABLE_TEMPERATURE;
        String cacheKey = null;
        if (cacheable) {
            cacheKey = "llm:" + primaryModel + ":" + gatewayOf(chain.get(0).baseUrl()) + ":"
                    + com.renti.agent.infrastructure.redis.RedisCacheService.digest(fingerprint(messages, temperature));
            var hit = redisCache.get(cacheKey, ANSWER_TYPE);
            if (hit != null && !hit.isBlank()) {
                return hit;
            }
        }
        if (redis.enabled() && redis.rateLimit() && !rateLimiter.allow("llm", CALLS_PER_MINUTE)) {
            throw BusinessException.upstream("平台 LLM 调用过于频繁，请稍后再试。");
        }

        /** 首端点快速失败超时：如果第一个端点连不上/立刻报错，不要等 30s 才降级。 */
        var fastTimeout = 5.0;

        RuntimeException last = null;
        for (int i = 0; i < chain.size(); i++) {
            var member = chain.get(i);
            var model = useExplicit ? explicitModel.strip() : member.chatModel();
            // 首端点用短超时快速失败，后续端点用正常超时
            var timeout = i == 0 ? Math.min(fastTimeout, member.timeoutSeconds()) : member.timeoutSeconds();
            long startedAt = System.currentTimeMillis();
            try {
                var answer = llmGateway.chat(
                        new LlmGateway.LlmEndpoint(member.provider(), member.baseUrl(), member.apiKey(),
                                model, timeout, maxTokens),
                        messages, temperature);
                recordLatency(member.baseUrl(), System.currentTimeMillis() - startedAt, true);
                if (cacheKey != null && answer != null && !answer.isBlank()) {
                    redisCache.put(cacheKey, answer, redis.llmTtlSeconds());
                }
                return answer;
            } catch (RuntimeException exception) {
                recordLatency(member.baseUrl(), System.currentTimeMillis() - startedAt, false);
                last = exception;
                var hint = i == 0 ? "（快速失败，尝试下一个）" : "（无更多端点可降级）";
                log.warn("LLM 端点 {}（{}）调用失败{}：{}", member.name(), model, hint, exception.getMessage());
            }
        }
        throw last;
    }

    /** 从 baseUrl 提取主机段作为缓存键的网关指纹 */
    static String gatewayOf(String baseUrl) {
        var clean = String.valueOf(baseUrl == null ? "" : baseUrl).trim();
        var m = java.util.regex.Pattern.compile("^[a-z]+://([^/?#]+)", java.util.regex.Pattern.CASE_INSENSITIVE)
                .matcher(clean);
        return m.find() ? m.group(1).toLowerCase() : clean;
    }

    // ---------- 端点延迟滚动统计（供管理端池排序决策） ----------

    private static final int LATENCY_WINDOW = 20;

    /** 每端点最近 N 次调用的耗时（成功为正数，失败记为负数），只增不改的并发环形缓冲 */
    private static final java.util.concurrent.ConcurrentHashMap<String, java.util.ArrayDeque<Long>> LATENCY_RING =
            new java.util.concurrent.ConcurrentHashMap<>();

    private static void recordLatency(String baseUrl, long durationMs, boolean ok) {
        if (baseUrl == null || baseUrl.isBlank()) {
            return;
        }
        LATENCY_RING.compute(baseUrl, (key, ring) -> {
            if (ring == null) {
                ring = new java.util.ArrayDeque<>(LATENCY_WINDOW);
            }
            synchronized (ring) {
                if (ring.size() >= LATENCY_WINDOW) {
                    ring.pollFirst();
                }
                ring.addLast(ok ? durationMs : -durationMs);
            }
            return ring;
        });
    }

    /** 各端点最近调用统计：次数 / 成功数 / 成功 p50 / 成功 p95（ms）。无记录的端点不出现在结果里。 */
    public static List<Map<String, Object>> latencyStats() {
        var rows = new ArrayList<Map<String, Object>>();
        for (var entry : LATENCY_RING.entrySet()) {
            List<Long> okTimes = new ArrayList<>();
            int failures = 0;
            synchronized (entry.getValue()) {
                for (Long v : entry.getValue()) {
                    if (v >= 0) {
                        okTimes.add(v);
                    } else {
                        failures++;
                    }
                }
            }
            if (okTimes.isEmpty() && failures == 0) {
                continue;
            }
            var sorted = okTimes.stream().sorted().toList();
            var row = new LinkedHashMap<String, Object>();
            row.put("gateway", gatewayOf(entry.getKey()));
            row.put("calls", sorted.size() + failures);
            row.put("failures", failures);
            row.put("p50Ms", sorted.isEmpty() ? 0 : sorted.get(sorted.size() / 2));
            row.put("p95Ms", sorted.isEmpty() ? 0 : sorted.get((int) Math.min(sorted.size() - 1, Math.round(sorted.size() * 0.95))));
            rows.add(row);
        }
        rows.sort((a, b) -> Long.compare((long) a.get("p50Ms"), (long) b.get("p50Ms")));
        return rows;
    }

    /** 消息序列 + 温度的稳定指纹，作为缓存键素材 */
    private static String fingerprint(List<ChatMessage> messages, double temperature) {
        var joined = new StringBuilder().append(temperature).append('\n');
        for (var message : messages) {
            joined.append(message.role()).append(':').append(message.content()).append('\n');
        }
        return joined.toString();
    }

    /**
     * 指定端点/Key/模型的对话补全（provider 默认 openai 兼容），供用户自备 LLM 场景复用。
     */
    public String chatWith(String provider, String baseUrl, String apiKey, String model, double timeoutSeconds,
                           List<ChatMessage> messages, double temperature) {
        return llmGateway.chat(new LlmGateway.LlmEndpoint(provider, baseUrl, apiKey, model, timeoutSeconds), messages, temperature);
    }

    public String chatWith(String baseUrl, String apiKey, String model, double timeoutSeconds,
                           List<ChatMessage> messages, double temperature) {
        return chatWith("openai", baseUrl, apiKey, model, timeoutSeconds, messages, temperature);
    }
}
