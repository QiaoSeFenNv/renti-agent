package com.renti.agent.infrastructure.client;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;

/**
 * 嵌入客户端（OpenAI 兼容 /embeddings 协议 + Jina task 参数）。
 *
 * <p>按 embeddingProviders 列表顺序依次尝试，任一成功即返回。列表为空时抛错提示未配置。
 * 全部远程渠道失败时也抛错。</p>
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class JinaEmbeddingClient {

    private final HttpClientFactory httpClientFactory;
    private final IntegrationSettingsService settings;
    private final CurlHelperRelay relay;
    private final com.renti.agent.infrastructure.redis.RedisCacheService redisCache;

    /** 缓存回读用的类型标记 */
    private static final com.fasterxml.jackson.core.type.TypeReference<List<Double>> VECTOR_TYPE =
            new com.fasterxml.jackson.core.type.TypeReference<>() {
            };

    /** 浏览器 UA：第三方网关（router.tumuer.me 等）有 Cloudflare 风控，非浏览器 UA 会被 1010 拦截 */
    private static final String BROWSER_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36";

    /**
     * 查询向量（task=retrieval.query）。
     * 带 Redis 热缓存——同一句查询反复出现（改筛选条件重搜、MQE 生成的等价问法）时直接命中，
     * 省掉嵌入接口的配额与往返延迟。文档向量不缓存：只嵌一次就落 Qdrant 了。
     */
    public List<Double> embedQuery(String text) {
        var config = settings.redis();
        if (!config.enabled() || !config.upstreamCache()) {
            return embedSingle(text, "retrieval.query");
        }
        var model = firstEmbeddingModel(settings.rag().embeddingProviders());
        var cacheKey = "emb:" + model + ":"
                + com.renti.agent.infrastructure.redis.RedisCacheService.digest(text);
        var hit = redisCache.get(cacheKey, VECTOR_TYPE);
        if (hit != null && !hit.isEmpty()) {
            return hit;
        }
        var vector = embedSingle(text, "retrieval.query");
        if (vector != null && !vector.isEmpty()) {
            redisCache.put(cacheKey, vector, config.embeddingTtlSeconds());
        }
        return vector;
    }

    /** 文档向量（task=retrieval.passage） */
    public List<Double> embedDocument(String text) {
        return embedSingle(text, "retrieval.passage");
    }

    /**
     * 批量查询向量（task=retrieval.query）：MQE/HyDE 会把一句话扩成多个查询变体，
     * 逐条 embedQuery 是 N 次网络往返；本方法先查 Redis 缓存，未命中的合并为一次批量请求。
     * 返回顺序与入参一致（含空文本占位空向量）。
     */
    public List<List<Double>> embedQueries(List<String> texts) {
        var config = settings.redis();
        var cacheable = config.enabled() && config.upstreamCache();
        var model = firstEmbeddingModel(settings.rag().embeddingProviders());

        var results = new ArrayList<List<Double>>(texts.size());
        var missIndex = new ArrayList<Integer>();
        var missTexts = new ArrayList<String>();
        for (var raw : texts) {
            var text = String.join(" ", (raw == null ? "" : raw).strip().split("\\s+"));
            List<Double> hit = null;
            if (!text.isEmpty() && cacheable) {
                hit = redisCache.get(cacheKey(model, text), VECTOR_TYPE);
            }
            results.add(hit);
            if (hit == null && !text.isEmpty()) {
                missIndex.add(results.size() - 1);
                missTexts.add(text);
            }
        }
        if (!missTexts.isEmpty()) {
            var vectors = embedMany(missTexts, "retrieval.query");
            for (int i = 0; i < vectors.size() && i < missIndex.size(); i++) {
                var vector = vectors.get(i);
                results.set(missIndex.get(i), vector);
                if (cacheable && vector != null && !vector.isEmpty()) {
                    redisCache.put(cacheKey(model, missTexts.get(i)), vector, config.embeddingTtlSeconds());
                }
            }
        }
        return results;
    }

    private String cacheKey(String model, String text) {
        return "emb:" + model + ":"
                + com.renti.agent.infrastructure.redis.RedisCacheService.digest(text);
    }

    /** 批量文档向量：一次请求嵌入多条（task=retrieval.passage），大幅提升全量索引吞吐 */
    public List<List<Double>> embedDocuments(List<String> texts) {
        return embedMany(texts, "retrieval.passage");
    }

    /**
     * 严格批量嵌入（全量重建专用）：按 embeddingProviders 列表顺序尝试，任一成功即返回。
     *
     * <p>与 {@link #embedMany} 同一条路径——列表里第一个可用的 openai 兼容链直接生效。
     * 列表为空时直接抛错。全部失败抛错。</p>
     */
    public List<List<Double>> embedDocumentsStrict(List<String> texts) {
        return embedMany(new ArrayList<>(texts), "retrieval.passage");
    }

    private List<Double> embedSingle(String text, String task) {
        var results = embedMany(List.of(text), task);
        return results.isEmpty() ? List.of() : results.get(0);
    }

    private List<List<Double>> embedMany(List<String> texts, String task) {
        var clean = new ArrayList<String>();
        for (var text : texts) {
            var cleanText = String.join(" ", (text == null ? "" : text).strip().split("\\s+"));
            if (!cleanText.isEmpty()) {
                clean.add(cleanText);
            }
        }
        if (clean.isEmpty()) {
            throw new IllegalArgumentException("embedding text is empty");
        }
        var rag = settings.rag();
        var providers = rag.embeddingProviders();
        if (providers == null || providers.isEmpty()) {
            throw new IllegalStateException("嵌入失败：未配置 embeddingProviders。请在「接口提供商 → 嵌入」页添加至少一个渠道。");
        }
        // 可扩展列表：按顺序依次尝试，任一成功即返回。
        // embeddingModelTag 声明「库内存量向量用什么模型灌的」：查询向量必须同模型才有可比性，
        // 不一致的渠道直接跳过（而不是算出一个语义空间错误的向量）——切模型必须伴随全量重建并更新 tag。
        var modelTag = rag.embeddingModelTag() == null ? "" : rag.embeddingModelTag().strip();
        Exception last = null;
        for (var raw : providers) {
            if (!(raw instanceof Map<?, ?>)) {
                continue;
            }
            var pm = (Map<String, Object>) raw;
            var kind = pm.get("kind") == null ? "openai" : String.valueOf(pm.get("kind")).strip();
            var url = pm.get("url") == null ? "" : String.valueOf(pm.get("url")).strip();
            var apiKey = pm.get("apiKey") == null ? "" : String.valueOf(pm.get("apiKey")).strip();
            var model = pm.get("model") == null ? "" : String.valueOf(pm.get("model")).strip();
            if (url.isEmpty() || apiKey.isEmpty() || model.isEmpty()) {
                continue;
            }
            if (!modelTag.isEmpty() && !model.equalsIgnoreCase(modelTag)) {
                log.warn("embedding provider {} 与库内模型标识 {} 不一致，跳过（避免跨模型向量空间错位）",
                        model, modelTag);
                last = new IllegalStateException("渠道 " + model + " 与库内模型 " + modelTag + " 不一致，已跳过");
                continue;
            }
            try {
                return remoteEmbedding(clean, task, url, apiKey, model, "jina".equals(kind));
            } catch (Exception exception) {
                last = exception;
                log.warn("embedding provider {} failed: {}", model, exception.getMessage());
            }
        }
        throw new IllegalStateException("嵌入失败：所有向量化渠道均不可用。"
                + (!modelTag.isEmpty() ? "注意：当前库内模型标识为 " + modelTag + "，仅同模型渠道可用。"
                    + (last == null ? "" : "：" + last.getMessage())
                  : last == null ? "" : "：" + last.getMessage()));
    }

    /** 池中第一个渠道的模型名（embedQuery 缓存 key 用；未配置时返回 unknown，缓存自然失配） */
    private static String firstEmbeddingModel(List<?> providers) {
        if (providers != null && !providers.isEmpty()) {
            var first = providers.get(0);
            if (first instanceof Map<?, ?> m && m.get("model") instanceof String s && !s.isBlank()) {
                return s;
            }
        }
        return "unknown";
    }

    /**
     * 逐个探活池内渠道（管理端「测试连通」用）：每个渠道独立发一次最小嵌入，
     * 绕过缓存与降级链，真实反映每一环的可用性。
     */
    public List<Map<String, Object>> probeProviders() {
        var rows = new ArrayList<Map<String, Object>>();
        var providers = settings.rag().embeddingProviders();
        if (providers == null) {
            return rows;
        }
        for (var raw : providers) {
            if (!(raw instanceof Map<?, ?>)) {
                continue;
            }
            var pm = (Map<String, Object>) raw;
            var kind = pm.get("kind") == null ? "openai" : String.valueOf(pm.get("kind")).strip();
            var url = pm.get("url") == null ? "" : String.valueOf(pm.get("url")).strip();
            var apiKey = pm.get("apiKey") == null ? "" : String.valueOf(pm.get("apiKey")).strip();
            var model = pm.get("model") == null ? "" : String.valueOf(pm.get("model")).strip();
            var row = new LinkedHashMap<String, Object>();
            row.put("name", model.isBlank() ? url : model);
            row.put("url", url);
            var startedAt = System.nanoTime();
            try {
                if (url.isEmpty() || apiKey.isEmpty() || model.isEmpty()) {
                    throw new IllegalStateException("配置不完整（URL / API Key / 模型存在缺失）");
                }
                var vectors = remoteEmbedding(List.of("连通性测试"), "retrieval.query", url, apiKey, model, "jina".equals(kind));
                row.put("ok", !vectors.isEmpty() && !vectors.get(0).isEmpty());
                row.put("dimensions", vectors.isEmpty() || vectors.get(0).isEmpty() ? 0 : vectors.get(0).size());
            } catch (Exception exception) {
                row.put("ok", false);
                row.put("error", exception.getMessage() == null ? "未知错误" : exception.getMessage());
            }
            row.put("latencyMs", (System.nanoTime() - startedAt) / 1_000_000);
            rows.add(row);
        }
        return rows;
    }

    @SuppressWarnings("unchecked")
    private List<List<Double>> remoteEmbedding(List<String> texts, String task,
                                               String url, String apiKey, String model, boolean sendTask) {
        var rag = settings.rag();
        var inputs = new ArrayList<String>();
        for (var text : texts) {
            inputs.add(text.length() > 8000 ? text.substring(0, 8000) : text);
        }
        var body = new LinkedHashMap<String, Object>();
        body.put("model", model);
        body.put("input", inputs);
        if (sendTask) {
            body.put("task", task);
        }

        Map<String, Object> response;
        if (relay.enabled()) {
            // 中继用 Chrome TLS 指纹访问 Cloudflare 保护的网关，绕过 JVM JA3 拦截
            response = relay.forward("embedding", embeddingsUrl(url), apiKey, body, rag.timeoutSeconds());
        } else {
            var client = httpClientFactory.create(embeddingsUrl(url), rag.proxyUrl(), rag.timeoutSeconds());
            response = client.post()
                    .header("Authorization", "Bearer " + apiKey)
                    .header("User-Agent", BROWSER_UA)
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(body)
                    .retrieve()
                    .body(Map.class);
        }
        var data = response == null ? null : response.get("data");
        if (!(data instanceof List<?> rows) || rows.size() != inputs.size()) {
            throw new IllegalStateException("embedding response missing vectors");
        }
        var result = new ArrayList<List<Double>>();
        for (var row : rows) {
            if (!(row instanceof Map<?, ?> map)) {
                throw new IllegalStateException("embedding response malformed");
            }
            var embedding = map.get("embedding");
            if (!(embedding instanceof List<?> vector) || vector.isEmpty()) {
                throw new IllegalStateException("embedding response missing vector");
            }
            var vec = new ArrayList<Double>(vector.size());
            for (var value : vector) {
                vec.add(((Number) value).doubleValue());
            }
            result.add(vec);
        }
        return result;
    }

    /** 对齐旧 _embeddings_url：base 已含 /v1 则追加 /embeddings，否则追加 /v1/embeddings（兼容 router.tumuer.me 这类 OpenAI 兼容网关） */
    static String embeddingsUrl(String baseUrl) {
        var clean = (baseUrl == null ? "" : baseUrl).strip();
        while (clean.endsWith("/")) {
            clean = clean.substring(0, clean.length() - 1);
        }
        if (clean.endsWith("/embeddings")) {
            return clean;
        }
        if (clean.endsWith("/v1")) {
            return clean + "/embeddings";
        }
        return clean + "/v1/embeddings";
    }
}
