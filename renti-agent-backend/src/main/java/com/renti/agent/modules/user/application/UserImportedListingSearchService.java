package com.renti.agent.modules.user.application;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.fasterxml.jackson.databind.json.JsonMapper;
import com.renti.agent.infrastructure.client.JinaEmbeddingClient;
import com.renti.agent.infrastructure.client.QdrantClient;
import com.renti.agent.infrastructure.client.QdrantStore;
import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import com.renti.agent.modules.platform.application.IntegrationSettingsService.UserImportSettings;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

/**
 * 用户导入房源的语义检索：只查独立 Qdrant 中该用户自己的导入房源（ownerUserId 过滤），
 * 与平台房源检索（VectorSearchService）物理隔离、互不相见。
 *
 * <p>图谱上下文经 curl_cffi 中继查询独立 Neo4j，失败降级返回空（检索主结果不因此中断）。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class UserImportedListingSearchService {

    static final String USER_IMPORT_RELATED_CYPHER = """
            MATCH (seed:Listing {ownerUserId: $ownerUserId}) WHERE seed.id IN $listingIds
            OPTIONAL MATCH (seed)-[:IN_COMMUNITY|IN_BUSINESS_AREA]->(shared)
            OPTIONAL MATCH (shared)<-[:IN_COMMUNITY|IN_BUSINESS_AREA]-(related:Listing {ownerUserId: $ownerUserId})
            WHERE related.id <> seed.id
            RETURN seed.id AS seedId, related.id AS relatedId,
                   labels(shared)[0] AS relationType, shared.name AS relationName
            LIMIT 50
            """;

    private final JinaEmbeddingClient jinaEmbeddingClient;
    private final QdrantClient qdrantClient;
    private final IntegrationSettingsService settings;
    private final com.renti.agent.modules.rag.application.VectorSearchService vectorSearchService;
    private final com.renti.agent.modules.rag.application.RagConfigService ragConfigService;
    private final JsonMapper jsonMapper = JsonMapper.builder().build();

    /** 语义检索该用户的导入房源：复用平台同款 MQE/HyDE 查询扩展，仅数据源换成独立库 + ownerUserId 过滤 */
    public Map<String, Object> search(Long userId, String text, String city, Integer limit) {
        var cfg = settings.userImport();
        if (!cfg.configured()) {
            return error("not_configured", "用户导入 Qdrant 未配置。");
        }
        if (userId == null || userId <= 0) {
            return error("owner_required", "用户导入房源检索需指定 ownerUserId。");
        }
        var cleanText = String.join(" ", (text == null ? "" : text).strip().split("\\s+"));
        if (cleanText.isEmpty()) {
            return error("query_required", "请提供检索文本。");
        }
        int resultLimit = limit == null ? 8 : Math.max(1, Math.min(limit, 50));
        try {
            // 复用平台查询扩展（MQE/HyDE）——与平台房源检索同一套逻辑，仅数据源不同
            var rag = ragConfigService.effectiveRag();
            var queryPlan = vectorSearchService.expandedSearchQueries(cleanText, rag);

            var merged = new LinkedHashMap<String, Map<String, Object>>();
            for (var query : queryPlan) {
                var vector = jinaEmbeddingClient.embedQuery(query.getOrDefault("text", cleanText));
                if (vector == null || vector.isEmpty()) {
                    continue;
                }
                var filters = new LinkedHashMap<String, Object>();
                filters.put("ownerUserId", userId);
                if (city != null && !city.isBlank()) {
                    filters.put("city", city);
                }
                var hits = qdrantClient.search(QdrantStore.USER_IMPORT, vector, resultLimit * 3, filters);
                for (var hit : hits) {
                    var payload = asMap(hit.get("payload"));
                    var listingId = String.valueOf(payload.getOrDefault("listingId", "")).strip();
                    if (listingId.isEmpty()) {
                        continue;
                    }
                    var match = new LinkedHashMap<String, Object>();
                    match.put("listingId", listingId);
                    match.put("title", payload.getOrDefault("title", ""));
                    match.put("community", payload.getOrDefault("community", ""));
                    match.put("district", payload.getOrDefault("district", ""));
                    match.put("rentPrice", payload.getOrDefault("rentPrice", 0));
                    match.put("layout", payload.getOrDefault("layout", ""));
                    match.put("score", hit.get("score"));
                    match.put("matchedQuery", query.getOrDefault("text", ""));
                    match.put("expansionStrategy", query.getOrDefault("strategy", "original"));
                    match.put("expansionLabel", query.getOrDefault("label", ""));
                    var current = merged.get(listingId);
                    if (current == null || score(match) > score(current)) {
                        merged.put(listingId, match);
                    }
                }
            }
            var matches = merged.values().stream()
                    .sorted((left, right) -> Double.compare(score(right), score(left)))
                    .limit(resultLimit)
                    .toList();
            var listingIds = matches.stream().map(match -> String.valueOf(match.get("listingId"))).toList();

            var graphContext = graphContext(cfg, userId, listingIds);

            var body = new LinkedHashMap<String, Object>();
            body.put("ok", true);
            body.put("scope", "user_imports");
            body.put("collection", cfg.qdrantCollection());
            body.put("query", cleanText);
            body.put("searchQueries", queryPlan);
            body.put("matches", matches);
            body.put("graphContext", graphContext);
            body.put("total", matches.size());
            body.put("summary", "已检索你的 " + matches.size() + " 套导入房源。");
            return body;
        } catch (Exception exception) {
            log.warn("导入房源检索失败 userId={}: {}", userId, exception.getMessage());
            return error("search_failed", "导入房源检索失败：" + exception.getClass().getSimpleName());
        }
    }

    private static double score(Map<String, Object> match) {
        return match.get("score") instanceof Number number ? number.doubleValue() : 0.0;
    }

    /** 独立 Neo4j 关系上下文（同小区/同商圈），经中继查询；失败降级空 */
    public List<Map<String, Object>> graphContext(Long userId, List<String> listingIds) {
        var cfg = settings.userImport();
        return graphContext(cfg, userId, listingIds);
    }

    /** 独立 Neo4j 关系上下文（同小区/同商圈），经中继查询；失败降级空 */
    public List<Map<String, Object>> graphContext(UserImportSettings cfg, Long userId, List<String> listingIds) {
        if (listingIds.isEmpty() || cfg.neo4jUri().isBlank() || cfg.neo4jPassword().isBlank()) {
            return List.of();
        }
        try {
            var relayUrl = settings.system().curlHelperUrl();
            if (relayUrl == null || relayUrl.isBlank()) {
                return List.of();
            }
            var endpoint = relayUrl.replaceAll("/+$", "") + "/internal/neo4j";
            var body = new LinkedHashMap<String, Object>();
            body.put("url", "https://" + java.net.URI.create(cfg.neo4jUri()).getHost()
                    + "/db/" + cfg.neo4jDatabase() + "/query/v2");
            body.put("username", cfg.neo4jUsername());
            body.put("password", cfg.neo4jPassword());
            body.put("statement", USER_IMPORT_RELATED_CYPHER);
            body.put("parameters", Map.of("ownerUserId", userId, "listingIds", listingIds));
            body.put("timeout", 20);
            var client = java.net.http.HttpClient.newBuilder()
                    .connectTimeout(java.time.Duration.ofSeconds(10)).build();
            var request = java.net.http.HttpRequest.newBuilder(java.net.URI.create(endpoint))
                    .timeout(java.time.Duration.ofSeconds(25))
                    .header("Content-Type", "application/json")
                    .POST(java.net.http.HttpRequest.BodyPublishers.ofString(
                            jsonMapper.writeValueAsString(body)))
                    .build();
            var response = client.send(request, java.net.http.HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() >= 400) {
                return List.of();
            }
            var parsed = jsonMapper.readValue(response.body(), Map.class);
            var results = parsed.get("results");
            var out = new ArrayList<Map<String, Object>>();
            if (results instanceof Map<?, ?> rm) {
                var data = rm.get("data");
                if (data instanceof Map<?, ?> dm && dm.get("values") instanceof List<?> rows) {
                    for (var row : rows) {
                        if (row instanceof List<?> cells && cells.size() >= 4) {
                            out.add(Map.of(
                                    "seedId", String.valueOf(cells.get(0)),
                                    "relatedId", String.valueOf(cells.get(1)),
                                    "relationType", String.valueOf(cells.get(2)),
                                    "relationName", String.valueOf(cells.get(3))));
                        }
                    }
                }
            }
            return out;
        } catch (Exception exception) {
            log.debug("导入房源图谱上下文失败（降级空）：{}", exception.getMessage());
            return List.of();
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> asMap(Object value) {
        return value instanceof Map<?, ?> map ? (Map<String, Object>) map : Map.of();
    }

    private static Map<String, Object> error(String code, String summary) {
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", false);
        body.put("code", code);
        body.put("summary", summary);
        return body;
    }
}
