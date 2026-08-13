package com.renti.agent.infrastructure.client;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClientResponseException;

/**
 * Qdrant REST 客户端：平台房源库与用户导入房源库共用同一套请求管道，
 * 通过 {@link QdrantStore} 区分连接来源（rag / userImport 段）与索引 schema。
 * point 结构、filter 与端点对齐旧 rag/qdrant_store.py。
 *
 * <p>平台库调用方（ListingIndexService / VectorSearchService）走无 store 的默认重载，
 * 语义等价于 {@link QdrantStore#PLATFORM}；用户导入库显式传 {@link QdrantStore#USER_IMPORT}。</p>
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class QdrantClient {

    private static final List<String> FILTER_KEYS = List.of("city", "status", "provider", "user_id", "ownerUserId");

    /** 平台库索引 schema：keyword 精确匹配 + document 全文索引 */
    private static final List<String[]> PLATFORM_INDEXES = List.of(
            new String[]{"city", "keyword"},
            new String[]{"status", "keyword"},
            new String[]{"provider", "keyword"},
            new String[]{"user_id", "keyword"});
    /** 用户导入库索引 schema：ownerUserId 是数字 → integer；city 是字符串 → keyword */
    private static final List<String[]> USER_IMPORT_INDEXES = List.of(
            new String[]{"ownerUserId", "integer"},
            new String[]{"city", "keyword"});

    /** 连接参数（与 collection 相关的三元组 + 可选代理/超时） */
    private record Conn(String url, String apiKey, String collection, String proxyUrl, double timeoutSeconds) {
        boolean configured() {
            return url != null && !url.isBlank() && apiKey != null && !apiKey.isBlank();
        }
    }

    private final HttpClientFactory httpClientFactory;
    private final IntegrationSettingsService settings;

    private Conn conn(QdrantStore store) {
        return switch (store) {
            case PLATFORM -> {
                var rag = settings.rag();
                yield new Conn(rag.qdrantUrl(), rag.qdrantApiKey(), rag.qdrantCollection(),
                        rag.proxyUrl(), rag.timeoutSeconds());
            }
            case USER_IMPORT -> {
                var ui = settings.userImport();
                yield new Conn(ui.qdrantUrl(), ui.qdrantApiKey(), ui.qdrantCollection(), "", 30.0);
            }
        };
    }

    // ---------- 配置状态 ----------

    public boolean isConfigured() {
        return conn(QdrantStore.PLATFORM).configured();
    }

    public boolean isConfigured(QdrantStore store) {
        return conn(store).configured();
    }

    public String collectionName() {
        return conn(QdrantStore.PLATFORM).collection();
    }

    public String collectionName(QdrantStore store) {
        return conn(store).collection();
    }

    // ---------- collection 管理 ----------

    public List<String> listCollections() {
        return listCollections(QdrantStore.PLATFORM);
    }

    public List<String> listCollections(QdrantStore store) {
        var response = request(store, HttpMethod.GET, "/collections", null);
        var collections = asMap(response.get("result")).get("collections");
        var names = new ArrayList<String>();
        if (collections instanceof List<?> rows) {
            for (var row : rows) {
                var name = asMap(row).get("name");
                if (name != null && !String.valueOf(name).isEmpty()) {
                    names.add(String.valueOf(name));
                }
            }
        }
        return names;
    }

    public Map<String, Object> collectionInfo() {
        return collectionInfo(QdrantStore.PLATFORM);
    }

    public Map<String, Object> collectionInfo(QdrantStore store) {
        var response = request(store, HttpMethod.GET, "/collections/" + encodedCollection(store), null);
        return asMap(response.get("result"));
    }

    public void ensureCollection(int vectorSize) {
        ensureCollection(QdrantStore.PLATFORM, vectorSize);
    }

    /** 确保 collection 存在（Cosine 距离）并建 payload 索引 */
    public void ensureCollection(QdrantStore store, int vectorSize) {
        if (vectorSize <= 0) {
            throw new IllegalArgumentException("vector size must be positive");
        }
        if (!listCollections(store).contains(collectionName(store))) {
            var vectors = new LinkedHashMap<String, Object>();
            vectors.put("size", vectorSize);
            vectors.put("distance", "Cosine");
            request(store, HttpMethod.PUT, "/collections/" + encodedCollection(store), Map.of("vectors", vectors));
        }
        ensurePayloadIndexes(store);
    }

    public void ensurePayloadIndexes() {
        ensurePayloadIndexes(QdrantStore.PLATFORM);
    }

    /** 建 payload 索引（已存在时忽略）；平台库额外建 document 全文索引 */
    public void ensurePayloadIndexes(QdrantStore store) {
        var schema = store == QdrantStore.USER_IMPORT ? USER_IMPORT_INDEXES : PLATFORM_INDEXES;
        for (var entry : schema) {
            try {
                request(store, HttpMethod.PUT, "/collections/" + encodedCollection(store) + "/index?wait=true",
                        Map.of("field_name", entry[0], "field_schema", entry[1]));
            } catch (RuntimeException exception) {
                var message = String.valueOf(exception.getMessage()).toLowerCase();
                if (!message.contains("already exists") && !message.contains("wrong input")) {
                    throw exception;
                }
            }
        }
        if (store == QdrantStore.PLATFORM) {
            try {
                request(store, HttpMethod.PUT, "/collections/" + encodedCollection(store) + "/index?wait=true",
                        Map.of("field_name", "document", "field_schema", "text"));
            } catch (RuntimeException exception) {
                var message = String.valueOf(exception.getMessage()).toLowerCase();
                if (!message.contains("already exists") && !message.contains("wrong input")) {
                    throw exception;
                }
            }
        }
    }

    // ---------- point 写入 / 删除 ----------

    public int upsertPoints(List<Map<String, Object>> points) {
        return upsertPoints(QdrantStore.PLATFORM, points);
    }

    public int upsertPoints(QdrantStore store, List<Map<String, Object>> points) {
        if (points == null || points.isEmpty()) {
            return 0;
        }
        var response = request(store, HttpMethod.PUT,
                "/collections/" + encodedCollection(store) + "/points?wait=true", Map.of("points", points));
        var status = String.valueOf(response.get("status"));
        if (!isOk(status)) {
            throw new IllegalStateException("qdrant upsert failed: " + status);
        }
        return points.size();
    }

    public void deleteAllPoints() {
        deleteAllPoints(QdrantStore.PLATFORM);
    }

    public void deleteAllPoints(QdrantStore store) {
        var body = new LinkedHashMap<String, Object>();
        body.put("filter", Map.of());
        var response = request(store, HttpMethod.POST,
                "/collections/" + encodedCollection(store) + "/points/delete?wait=true", body);
        var status = String.valueOf(response.get("status"));
        if (!isOk(status)) {
            throw new IllegalStateException("qdrant clear failed: " + status);
        }
    }

    public Map<String, Object> getPoint(String id) {
        return getPoint(QdrantStore.PLATFORM, id);
    }

    public Map<String, Object> getPoint(QdrantStore store, String id) {
        if (id == null || id.isBlank()) {
            return Map.of();
        }
        try {
            var response = request(store, HttpMethod.GET,
                    "/collections/" + encodedCollection(store) + "/points/" + URLEncoder.encode(id, StandardCharsets.UTF_8), null);
            var result = response.get("result");
            return result instanceof Map<?, ?> map ? asMap(map) : Map.of();
        } catch (RuntimeException exception) {
            log.warn("Qdrant getPoint failed: {}", exception.getMessage());
            return Map.of();
        }
    }

    public void deletePoint(String id) {
        deletePoint(QdrantStore.PLATFORM, id);
    }

    public void deletePoint(QdrantStore store, String id) {
        if (id == null || id.isBlank()) {
            return;
        }
        var body = new LinkedHashMap<String, Object>();
        body.put("points", List.of(id));
        var response = request(store, HttpMethod.POST,
                "/collections/" + encodedCollection(store) + "/points/delete?wait=true", body);
        var status = String.valueOf(response.get("status"));
        if (!isOk(status)) {
            throw new IllegalStateException("qdrant delete failed: " + status);
        }
    }

    // ---------- 检索 / 浏览 / 统计 ----------

    public List<Map<String, Object>> search(List<Double> vector, int limit, Map<String, Object> filters) {
        return search(QdrantStore.PLATFORM, vector, limit, filters);
    }

    public List<Map<String, Object>> search(QdrantStore store, List<Double> vector, int limit, Map<String, Object> filters) {
        var payload = new LinkedHashMap<String, Object>();
        payload.put("vector", vector);
        payload.put("limit", Math.max(1, Math.min(limit <= 0 ? 8 : limit, 200)));
        payload.put("with_payload", true);
        var filter = qdrantFilter(filters);
        if (!filter.isEmpty()) {
            payload.put("filter", filter);
        }
        var response = request(store, HttpMethod.POST,
                "/collections/" + encodedCollection(store) + "/points/search", payload);
        var result = response.get("result");
        var rows = new ArrayList<Map<String, Object>>();
        if (result instanceof List<?> list) {
            for (var row : list) {
                if (row instanceof Map<?, ?>) {
                    rows.add(asMap(row));
                }
            }
        }
        return rows;
    }

    public Map<String, Object> scrollPoints(int limit, Map<String, Object> filters, Object offset) {
        return scrollPoints(QdrantStore.PLATFORM, limit, filters, offset);
    }

    public Map<String, Object> scrollPoints(QdrantStore store, int limit, Map<String, Object> filters, Object offset) {
        var payload = new LinkedHashMap<String, Object>();
        payload.put("limit", Math.max(1, Math.min(limit <= 0 ? 20 : limit, 100)));
        payload.put("with_payload", true);
        payload.put("with_vector", false);
        var filter = qdrantFilter(filters);
        if (!filter.isEmpty()) {
            payload.put("filter", filter);
        }
        if (offset != null && !"".equals(offset)) {
            payload.put("offset", offset);
        }
        var response = request(store, HttpMethod.POST,
                "/collections/" + encodedCollection(store) + "/points/scroll", payload);
        var result = response.get("result");
        if (result instanceof Map<?, ?> map) {
            return asMap(result);
        }
        var fallback = new LinkedHashMap<String, Object>();
        fallback.put("points", List.of());
        fallback.put("next_page_offset", null);
        return fallback;
    }

    public long countPoints(Map<String, Object> filters) {
        return countPoints(QdrantStore.PLATFORM, filters);
    }

    public long countPoints(QdrantStore store, Map<String, Object> filters) {
        var payload = new LinkedHashMap<String, Object>();
        var filter = qdrantFilter(filters);
        if (!filter.isEmpty()) {
            payload.put("filter", filter);
        }
        var response = request(store, HttpMethod.POST,
                "/collections/" + encodedCollection(store) + "/points/count", payload);
        var result = response.get("result");
        if (result instanceof Map<?, ?> map && map.get("count") instanceof Number number) {
            return number.longValue();
        }
        return 0L;
    }

    // ---------- 底层 ----------

    @SuppressWarnings("unchecked")
    private Map<String, Object> request(QdrantStore store, HttpMethod method, String path, Map<String, Object> payload) {
        var c = conn(store);
        if (!c.configured()) {
            throw new IllegalStateException("Qdrant 配置不完整。");
        }
        var baseUrl = c.url().strip();
        while (baseUrl.endsWith("/")) {
            baseUrl = baseUrl.substring(0, baseUrl.length() - 1);
        }
        var client = httpClientFactory.create(baseUrl, c.proxyUrl(), c.timeoutSeconds());
        try {
            var spec = client.method(method)
                    .uri(path)
                    .header("api-key", c.apiKey())
                    .accept(MediaType.APPLICATION_JSON);
            if (payload != null) {
                spec = spec.contentType(MediaType.APPLICATION_JSON).body(payload);
            }
            Map<String, Object> body = spec.retrieve().body(Map.class);
            return body == null ? new LinkedHashMap<>() : body;
        } catch (RestClientResponseException exception) {
            var detail = exception.getResponseBodyAsString();
            throw new IllegalStateException("qdrant HTTP %d: %s".formatted(
                    exception.getStatusCode().value(),
                    detail.length() > 300 ? detail.substring(0, 300) : detail));
        }
    }

    /** Qdrant wait=true 的成功状态：快路径 ok / accepted，走 index 后端时 completed */
    private static boolean isOk(String status) {
        return "ok".equals(status) || "accepted".equals(status) || "completed".equals(status);
    }

    /** 对齐旧 _qdrant_filter：city/status/provider/user_id/ownerUserId 精确 match；query 走 document 全文匹配 */
    static Map<String, Object> qdrantFilter(Map<String, Object> filters) {
        var must = new ArrayList<Map<String, Object>>();
        var source = filters == null ? Map.<String, Object>of() : filters;
        for (var key : FILTER_KEYS) {
            var value = source.get(key);
            if (value == null || "".equals(value)) {
                continue;
            }
            must.add(Map.of("key", key, "match", Map.of("value", value)));
        }
        var query = source.get("query");
        if (query != null && !String.valueOf(query).isBlank()) {
            must.add(Map.of("key", "document", "match", Map.of("text", String.valueOf(query).strip())));
        }
        return must.isEmpty() ? Map.of() : Map.of("must", must);
    }

    private String encodedCollection(QdrantStore store) {
        return URLEncoder.encode(collectionName(store), StandardCharsets.UTF_8);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> asMap(Object value) {
        return value instanceof Map<?, ?> map ? (Map<String, Object>) map : new LinkedHashMap<>();
    }
}
