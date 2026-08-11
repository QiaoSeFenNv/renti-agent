package com.renti.agent.infrastructure.client;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;

/**
 * Jina embedding 客户端（OpenAI 兼容 /embeddings 协议 + Jina task 参数）。
 *
 * <p>embeddingProvider=local_hash、Jina 未配置或远程调用失败时，降级到
 * 与旧 embeddings.py LocalHashEmbeddingClient 完全一致的本地 hash 向量。</p>
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class JinaEmbeddingClient {

    private static final Pattern ASCII_TOKEN = Pattern.compile("[a-z0-9_]+");
    private static final Pattern CJK_TOKEN = Pattern.compile("[\\u4e00-\\u9fff]{1,4}");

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
        var rag = settings.rag();
        var model = rag.jinaModel().isBlank() ? rag.embeddingModel() : rag.jinaModel();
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

    /** 批量文档向量：一次请求嵌入多条（task=retrieval.passage），大幅提升全量索引吞吐 */
    public List<List<Double>> embedDocuments(List<String> texts) {
        return embedMany(texts, "retrieval.passage");
    }

    /** 严格批量嵌入：链式走远程（jina → openai 兼容），失败自动重试；全部失败抛错（全量重建专用） */
    public List<List<Double>> embedDocumentsStrict(List<String> texts) {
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
        var jinaConfigured = !rag.jinaApiKey().isBlank() && !rag.jinaUrl().isBlank() && !rag.jinaModel().isBlank();
        var oaiConfigured = !rag.embeddingApiKey().isBlank() && !rag.embeddingBaseUrl().isBlank() && !rag.embeddingModel().isBlank();
        if (!jinaConfigured && !oaiConfigured) {
            throw new IllegalStateException("远程嵌入（jina / openai 兼容）均未配置，无法执行全量重建。");
        }
        if (jinaConfigured) {
            try {
                return remoteWithRetry(clean, "retrieval.passage", rag.jinaUrl(), rag.jinaApiKey(), rag.jinaModel(), true);
            } catch (RuntimeException exception) {
                log.warn("jina 严格批量嵌入失败，切 openai 兼容：{}", exception.getMessage());
            }
        }
        if (oaiConfigured) {
            try {
                return remoteWithRetry(clean, "retrieval.passage", rag.embeddingBaseUrl(), rag.embeddingApiKey(), rag.embeddingModel(), false);
            } catch (RuntimeException exception) {
                log.warn("openai 兼容严格批量嵌入失败：{}", exception.getMessage());
            }
        }
        throw new IllegalStateException("远程嵌入多次失败，无法执行全量重建。");
    }

    private List<List<Double>> remoteWithRetry(List<String> clean, String task,
                                               String url, String apiKey, String model, boolean sendTask) {
        Exception last = null;
        for (int attempt = 0; attempt < 8; attempt++) {
            try {
                return remoteEmbedding(clean, task, url, apiKey, model, sendTask);
            } catch (Exception exception) {
                last = exception;
                log.warn("批量嵌入失败（第 {} 次，退避后重试）：{}", attempt + 1, exception.getMessage());
                try {
                    Thread.sleep(4000L * (attempt + 1));
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    break;
                }
            }
        }
        var message = last == null ? "unknown" : last.getMessage();
        throw new IllegalStateException("批量嵌入多次失败：" + message, last);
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
            // 兼容旧字段：jina / openai 按 embeddingChainOrder 依次尝试
            var jinaConfigured = !rag.jinaApiKey().isBlank() && !rag.jinaUrl().isBlank() && !rag.jinaModel().isBlank();
            var oaiConfigured = !rag.embeddingApiKey().isBlank() && !rag.embeddingBaseUrl().isBlank() && !rag.embeddingModel().isBlank();
            Exception legacy = null;
            for (var provider : chainOrder(rag.embeddingChainOrder())) {
                try {
                    if ("jina".equals(provider) && jinaConfigured) {
                        return remoteEmbedding(clean, task, rag.jinaUrl(), rag.jinaApiKey(), rag.jinaModel(), true);
                    }
                    if ("openai".equals(provider) && oaiConfigured) {
                        return remoteEmbedding(clean, task, rag.embeddingBaseUrl(), rag.embeddingApiKey(), rag.embeddingModel(), false);
                    }
                } catch (Exception exception) {
                    legacy = exception;
                    log.warn("{} embedding failed: {}", provider, exception.getMessage());
                }
            }
            throw new IllegalStateException("嵌入失败：所有向量化渠道均不可用。"
                    + (legacy == null ? "" : "：" + legacy.getMessage()));
        }
        // 可扩展列表：按顺序依次尝试，任一成功即返回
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
            try {
                return remoteEmbedding(clean, task, url, apiKey, model, "jina".equals(kind));
            } catch (Exception exception) {
                last = exception;
                log.warn("embedding provider {} failed: {}", model, exception.getMessage());
            }
        }
        throw new IllegalStateException("嵌入失败：所有向量化渠道均不可用。"
                + (last == null ? "" : "：" + last.getMessage()));
    }

    /** 解析链式顺序，保证 jina / openai 都出现且不重复 */
    private static List<String> chainOrder(String order) {
        var result = new ArrayList<String>();
        if (order != null) {
            for (var part : order.split(",")) {
                var p = part.strip().toLowerCase();
                if (!p.isEmpty() && !result.contains(p)) {
                    result.add(p);
                }
            }
        }
        if (!result.contains("jina")) result.add("jina");
        if (!result.contains("openai")) result.add("openai");
        return result;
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

    /**
     * 本地 hash 向量：精确移植旧 embeddings.py LocalHashEmbeddingClient。
     * 分词 = ASCII 词 + 中文 1-4 字连续段 + 中文 bigram；每 token 取 sha256，
     * 前 4 字节大端取模定位维度，第 5 字节奇偶定符号；最后 L2 归一化并保留 8 位小数。
     */
    public static List<Double> localHashEmbedding(String text, int dimensions) {
        int dims = Math.max(32, Math.min(dimensions <= 0 ? 384 : dimensions, 4096));
        var tokens = tokens(text);
        if (tokens.isEmpty()) {
            throw new IllegalArgumentException("embedding text is empty");
        }
        var vector = new double[dims];
        for (var token : tokens) {
            byte[] digest = sha256(token);
            long index = ((long) (digest[0] & 0xFF) << 24
                    | (long) (digest[1] & 0xFF) << 16
                    | (long) (digest[2] & 0xFF) << 8
                    | (digest[3] & 0xFF)) % dims;
            double sign = (digest[4] & 0xFF) % 2 == 0 ? 1.0 : -1.0;
            vector[(int) index] += sign;
        }
        double sum = 0.0;
        for (var value : vector) {
            sum += value * value;
        }
        double norm = Math.sqrt(sum);
        if (norm == 0.0) {
            norm = 1.0;
        }
        var result = new ArrayList<Double>(dims);
        for (var value : vector) {
            result.add(Math.round(value / norm * 1e8) / 1e8);
        }
        return result;
    }

    /** 对齐旧 _tokens：ascii 词 + 中文 1-4 字段 + 中文字符 bigram */
    static List<String> tokens(String text) {
        var clean = (text == null ? "" : text).toLowerCase();
        var result = new ArrayList<String>();
        var asciiMatcher = ASCII_TOKEN.matcher(clean);
        while (asciiMatcher.find()) {
            result.add(asciiMatcher.group());
        }
        var cjkMatcher = CJK_TOKEN.matcher(clean);
        while (cjkMatcher.find()) {
            result.add(cjkMatcher.group());
        }
        var chars = new ArrayList<Character>();
        for (var item : clean.toCharArray()) {
            if (item >= '一' && item <= '鿿') {
                chars.add(item);
            }
        }
        for (int index = 0; index < chars.size() - 1; index++) {
            result.add("" + chars.get(index) + chars.get(index + 1));
        }
        return result;
    }

    private static byte[] sha256(String value) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 unavailable", exception);
        }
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
