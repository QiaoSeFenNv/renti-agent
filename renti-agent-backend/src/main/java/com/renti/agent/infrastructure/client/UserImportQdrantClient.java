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
 * 用户导入房源的独立 Qdrant 客户端：连接与 collection 来自配置中心 userImport 段，
 * 与平台房源（QdrantClient / settings.rag()）物理隔离。请求管道镜像 QdrantClient。
 *
 * <p>所有用户导入的房源共用这一个集合，库内按 payload.ownerUserId 过滤隔离——
 * 检索时带 ownerUserId=当前用户，只有该用户能看到自己的导入房源。</p>
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class UserImportQdrantClient {

    private final HttpClientFactory httpClientFactory;
    private final IntegrationSettingsService settings;

    public boolean isConfigured() {
        return settings.userImport().configured();
    }

    public String collectionName() {
        return settings.userImport().qdrantCollection();
    }

    public IntegrationSettingsService.UserImportSettings config() {
        return settings.userImport();
    }

    /** GET /collections → 名称列表 */
    public List<String> listCollections() {
        var response = request(HttpMethod.GET, "/collections", null);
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

    /** 确保 collection 存在（Cosine 距离）并建 ownerUserId 索引；不存在时 GET 单集合会 404，故用列表判断 */
    public void ensureCollection() {
        var cfg = settings.userImport();
        if (!cfg.configured()) {
            return;
        }
        if (!listCollections().contains(collectionName())) {
            var create = new LinkedHashMap<String, Object>();
            create.put("vectors", Map.of("size", 1024, "distance", "Cosine"));
            request(HttpMethod.PUT, "/collections/" + encodedCollection(), create);
        }
        // 建 payload 索引：ownerUserId 是数字 → integer；city 是字符串 → keyword
        // 类型必须与 payload 实际值一致，否则 Qdrant 报 "Index required but not found"
        for (var entry : List.of(Map.entry("ownerUserId", "integer"), Map.entry("city", "keyword"))) {
            try {
                request(HttpMethod.PUT, "/collections/" + encodedCollection() + "/index?wait=true",
                        Map.of("field_name", entry.getKey(), "field_schema", entry.getValue()));
            } catch (Exception exception) {
                var message = String.valueOf(exception.getMessage()).toLowerCase();
                if (!message.contains("already exists") && !message.contains("wrong input")) {
                    log.warn("创建索引 {} 失败：{}", entry.getKey(), exception.getMessage());
                }
            }
        }
    }

    /** 写入一批点；返回成功写入数 */
    public int upsertPoints(List<Map<String, Object>> points) {
        if (points == null || points.isEmpty()) {
            return 0;
        }
        var body = new LinkedHashMap<String, Object>();
        body.put("points", points);
        var response = request(HttpMethod.PUT, "/collections/" + encodedCollection() + "/points?wait=true", body);
        var status = String.valueOf(response.get("status"));
        // Qdrant wait=true 返回 "ok"（快路径）或 "completed"（走了 index 后端）
        if (!"ok".equals(status) && !"completed".equals(status)) {
            throw new IllegalStateException("upsert 未完成，status=" + status);
        }
        return points.size();
    }

    /** 删除一个点（按 point id） */
    public void deletePoint(String pointId) {
        var body = new LinkedHashMap<String, Object>();
        body.put("points", List.of(pointId));
        request(HttpMethod.POST, "/collections/" + encodedCollection() + "/points/delete?wait=true", body);
    }

    /** 语义检索：ownerUserId 必带，隔离到单个用户 */
    public List<Map<String, Object>> search(long ownerUserId, String city, List<Double> vector, int limit) {
        var must = new ArrayList<Map<String, Object>>();
        must.add(Map.of("key", "ownerUserId", "match", Map.of("value", ownerUserId)));
        if (city != null && !city.isBlank()) {
            must.add(Map.of("key", "city", "match", Map.of("value", city)));
        }
        var body = new LinkedHashMap<String, Object>();
        body.put("vector", vector);
        body.put("limit", limit);
        body.put("with_payload", true);
        body.put("filter", Map.of("must", must));
        var response = request(HttpMethod.POST, "/collections/" + encodedCollection() + "/points/search", body);
        var result = response.get("result");
        if (result instanceof List<?> rows) {
            var out = new ArrayList<Map<String, Object>>();
            for (var row : rows) {
                if (row instanceof Map<?, ?> map) {
                    out.add((Map<String, Object>) map);
                }
            }
            return out;
        }
        return List.of();
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> request(HttpMethod method, String path, Map<String, Object> payload) {
        var cfg = settings.userImport();
        if (!cfg.configured()) {
            throw new IllegalStateException("用户导入 Qdrant 配置不完整。");
        }
        var baseUrl = cfg.qdrantUrl().strip();
        while (baseUrl.endsWith("/")) {
            baseUrl = baseUrl.substring(0, baseUrl.length() - 1);
        }
        var client = httpClientFactory.create(baseUrl, "", 30.0);
        try {
            var spec = client.method(method)
                    .uri(path)
                    .header("api-key", cfg.qdrantApiKey())
                    .accept(MediaType.APPLICATION_JSON);
            if (payload != null) {
                spec = spec.contentType(MediaType.APPLICATION_JSON).body(payload);
            }
            Map<String, Object> body = spec.retrieve().body(Map.class);
            return body == null ? new LinkedHashMap<>() : body;
        } catch (RestClientResponseException exception) {
            var detail = exception.getResponseBodyAsString();
            throw new IllegalStateException("user-import qdrant HTTP %d: %s".formatted(
                    exception.getStatusCode().value(),
                    detail.length() > 300 ? detail.substring(0, 300) : detail));
        }
    }

    private String encodedCollection() {
        return URLEncoder.encode(collectionName(), StandardCharsets.UTF_8);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> asMap(Object value) {
        return value instanceof Map<?, ?> map ? (Map<String, Object>) map : Map.of();
    }
}
