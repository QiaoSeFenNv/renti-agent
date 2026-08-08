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

    /** 浏览器 UA：第三方网关（router.tumuer.me 等）有 Cloudflare 风控，非浏览器 UA 会被 1010 拦截 */
    private static final String BROWSER_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36";

    /** 查询向量（task=retrieval.query） */
    public List<Double> embedQuery(String text) {
        return embedSingle(text, "retrieval.query");
    }

    /** 文档向量（task=retrieval.passage） */
    public List<Double> embedDocument(String text) {
        return embedSingle(text, "retrieval.passage");
    }

    /** 批量文档向量：一次请求嵌入多条（task=retrieval.passage），大幅提升全量索引吞吐 */
    public List<List<Double>> embedDocuments(List<String> texts) {
        return embedMany(texts, "retrieval.passage");
    }

    /** 严格批量嵌入：仅走远程嵌入，失败自动重试；多次失败抛错（全量重建专用，避免静默降级成 384 维 local_hash 与 collection 维度不匹配） */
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
        if (!jinaConfigured) {
            throw new IllegalStateException("Jina 嵌入未配置，无法执行全量重建。");
        }
        Exception last = null;
        for (int attempt = 0; attempt < 8; attempt++) {
            try {
                return remoteEmbedding(clean, "retrieval.passage", rag);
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
        var jinaConfigured = !rag.jinaApiKey().isBlank() && !rag.jinaUrl().isBlank() && !rag.jinaModel().isBlank();
        if ("local_hash".equals(rag.embeddingProvider()) || !jinaConfigured) {
            return clean.stream().map(t -> localHashEmbedding(t, rag.localEmbeddingDimensions())).toList();
        }
        try {
            return remoteEmbedding(clean, task, rag);
        } catch (Exception exception) {
            log.warn("Jina embedding failed, falling back to local_hash: {}", exception.getMessage());
            return clean.stream().map(t -> localHashEmbedding(t, rag.localEmbeddingDimensions())).toList();
        }
    }

    @SuppressWarnings("unchecked")
    private List<List<Double>> remoteEmbedding(List<String> texts, String task, IntegrationSettingsService.RagSettings rag) {
        var client = httpClientFactory.create(embeddingsUrl(rag.jinaUrl()), rag.proxyUrl(), rag.timeoutSeconds());
        var inputs = new ArrayList<String>();
        for (var text : texts) {
            inputs.add(text.length() > 8000 ? text.substring(0, 8000) : text);
        }
        var body = new LinkedHashMap<String, Object>();
        body.put("model", rag.jinaModel());
        body.put("input", inputs);
        body.put("task", task);

        Map<String, Object> response = client.post()
                .header("Authorization", "Bearer " + rag.jinaApiKey())
                .header("User-Agent", BROWSER_UA)
                .contentType(MediaType.APPLICATION_JSON)
                .body(body)
                .retrieve()
                .body(Map.class);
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

    /** 对齐旧 _embeddings_url：base 未以 /embeddings 结尾时追加 */
    static String embeddingsUrl(String baseUrl) {
        var clean = (baseUrl == null ? "" : baseUrl).strip();
        while (clean.endsWith("/")) {
            clean = clean.substring(0, clean.length() - 1);
        }
        return clean.endsWith("/embeddings") ? clean : clean + "/embeddings";
    }
}
