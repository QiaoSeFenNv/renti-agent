package com.renti.agent.modules.graph.application;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import com.renti.agent.infrastructure.client.Neo4jHttpClient;
import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import static com.renti.agent.modules.platform.application.SystemIntegrationsConfigService.boundedInt;
import static com.renti.agent.modules.platform.application.SystemIntegrationsConfigService.text;

/**
 * Neo4j 只读查询：状态检查、只读 Cypher 执行、房源关系上下文。
 * 行为对齐旧 graph/neo4j_store.py（只读校验）与 listing_graph.py
 * （neo4j_status_payload / neo4j_query_payload / listing_graph_context_payload）。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class GraphQueryService {

    private static final Set<String> WRITE_KEYWORDS = Set.of(
            "CREATE", "MERGE", "SET", "DELETE", "DETACH", "REMOVE", "DROP", "LOAD", "IMPORT",
            "CALL DBMS", "CREATE CONSTRAINT", "CREATE INDEX");

    static final String LISTING_GRAPH_CONTEXT_CYPHER = """
            MATCH (seed:Listing)
            WHERE seed.id IN $listingIds
            OPTIONAL MATCH (seed)-[rel]->(node)
            WITH seed, collect(DISTINCT {
              type: type(rel),
              label: head(labels(node)),
              name: coalesce(node.name, node.id, node.title, '')
            })[..20] AS neighbors
            OPTIONAL MATCH (seed)-[:IN_COMMUNITY|IN_BUSINESS_AREA|NEAR_METRO|HAS_TAG]->(shared)<-[:IN_COMMUNITY|IN_BUSINESS_AREA|NEAR_METRO|HAS_TAG]-(related:Listing)
            WHERE related.id <> seed.id
            RETURN seed.id AS listingId,
                   neighbors AS neighbors,
                   collect(DISTINCT {
                     listingId: related.id,
                     title: related.title,
                     rentPrice: related.rentPrice,
                     sharedLabel: head(labels(shared)),
                     sharedName: coalesce(shared.name, '')
                   })[..10] AS relatedListings
            """;

    private final Neo4jHttpClient neo4jHttpClient;
    private final GraphConfigService graphConfigService;

    /** GET /api/admin/graph/neo4j/status：带 city 查单城实例；不带返回默认实例 + 已配置城市列表 */
    public Map<String, Object> statusPayload(String city) {
        var conn = graphConfigService.resolveInstance(city);
        var configured = conn != null && !conn.url().isBlank() && !conn.password().isBlank();
        var status = new LinkedHashMap<String, Object>();
        status.put("ok", false);
        status.put("configured", configured);
        status.put("urlConfigured", conn != null && !conn.url().isBlank());
        status.put("apiKeyConfigured", conn != null && !conn.password().isBlank());
        status.put("username", conn == null ? "" : conn.username());
        status.put("database", conn == null ? "" : conn.database());
        status.put("transport", conn == null ? "auto" : conn.transport());
        status.put("caBundleConfigured", false);
        status.put("nodeCount", 0);
        status.put("relationshipCount", 0);
        status.put("labels", List.of());
        status.put("relationshipTypes", List.of());
        status.put("diagnostic", "");
        status.put("warnings", List.of());
        status.put("summary", "");
        if (city == null || city.isBlank()) {
            status.put("cities", citySummaries());
        } else {
            status.put("city", city);
        }
        if (!configured) {
            status.put("summary", "Neo4j URL 或 API key 未配置。");
            return status;
        }
        try {
            status.put("nodeCount", scalar(conn, "MATCH (n) RETURN count(n) AS value"));
            status.put("relationshipCount", scalar(conn, "MATCH ()-[r]->() RETURN count(r) AS value"));
            status.put("labels", values(conn, "CALL db.labels() YIELD label RETURN label AS value ORDER BY label LIMIT 50"));
            status.put("relationshipTypes", values(conn,
                    "CALL db.relationshipTypes() YIELD relationshipType "
                            + "RETURN relationshipType AS value ORDER BY relationshipType LIMIT 50"));
            status.put("ok", true);
            status.put("summary", "Neo4j 已连通。");
            return status;
        } catch (Exception exception) {
            var diagnostic = diagnostic(exception);
            log.warn("Neo4j status check failed: {}", diagnostic);
            status.put("diagnostic", diagnostic);
            status.put("summary", "Neo4j 连通失败：" + exception.getClass().getSimpleName()
                    + (diagnostic.isEmpty() ? "" : "：" + diagnostic));
            return status;
        }
    }

    /** 已配置的城市实例摘要（不带节点数，避免多实例轮询变慢） */
    private List<Map<String, Object>> citySummaries() {
        var list = new ArrayList<Map<String, Object>>();
        for (var entry : graphConfigService.instances().entrySet()) {
            var conn = entry.getValue();
            var m = new LinkedHashMap<String, Object>();
            m.put("city", entry.getKey());
            m.put("configured", conn != null && !conn.url().isBlank() && !conn.password().isBlank());
            m.put("url", conn == null ? "" : conn.url());
            list.add(m);
        }
        return list;
    }

    /** POST /api/admin/graph/neo4j/query {city, query, params, limit}：只读 Cypher，按 city 路由实例 */
    public Map<String, Object> queryPayload(Map<String, Object> payload) {
        var source = payload == null ? Map.<String, Object>of() : payload;
        var city = text(source.get("city"), "");
        var conn = graphConfigService.resolveInstance(city);
        if (conn == null || conn.url().isBlank() || conn.password().isBlank()) {
            return error("not_configured", "Neo4j URL 或 API key 未配置，无法执行查询。");
        }
        var query = cleanQuery(String.valueOf(source.get("query") == null ? "" : source.get("query")));
        if (!isReadonlyCypher(query)) {
            return error("invalid_query", "只允许执行只读 Cypher 查询。");
        }
        var params = source.get("params") instanceof Map<?, ?> map ? asMap(map) : Map.<String, Object>of();
        int limit = boundedInt(source.get("limit"), 50, 1, 200);
        // 如果查询已有 LIMIT 子句，替换为新的 limit；否则追加
        var upperQuery = query.toUpperCase();
        if (upperQuery.contains(" LIMIT ")) {
            query = query.replaceAll("(?i)\\s+LIMIT\\s+\\d+", " LIMIT " + limit);
        } else {
            query = query + " LIMIT " + limit;
        }
        try {
            var rows = neo4jHttpClient.execute(conn, query, params);
            var limited = rows.subList(0, Math.min(rows.size(), limit));
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", true);
            body.put("rows", limited);
            body.put("total", limited.size());
            body.put("summary", "Neo4j 查询返回 %d 行。".formatted(limited.size()));
            return body;
        } catch (Exception exception) {
            log.warn("Neo4j query failed: {}", exception.getMessage());
            return error("query_failed", "Neo4j 查询失败：" + exception.getClass().getSimpleName());
        }
    }

    // ------------------------------------------------------------------ 节点数据增删改查（按实例路由）

    /** GET /api/admin/graph/neo4j/nodes?city=&label=&query=&limit=&skip=：分页列出节点 */
    public Map<String, Object> nodesPayload(String city, String label, String query, Integer limit, Integer skip) {
        var conn = graphConfigService.resolveInstance(city);
        if (conn == null || conn.url().isBlank() || conn.password().isBlank()) {
            return error("not_configured", "Neo4j URL 或 API key 未配置，无法浏览节点。");
        }
        int safeLimit = boundedInt(limit, 20, 1, 100);
        int safeSkip = boundedInt(skip, 0, 0, 10000);
        var where = "WHERE ($label = '' OR $label IN labels(n))\n"
                + "  AND ($q = '' OR any(k IN keys(n) WHERE toString(coalesce(n[k], '')) CONTAINS $q))";
        try {
            var params = Map.<String, Object>of("label", label == null ? "" : label.strip(),
                    "q", query == null ? "" : query.strip());
            var totalRows = neo4jHttpClient.execute(conn,
                    "MATCH (n)\n" + where + "\nRETURN count(n) AS total", params);
            long total = totalRows.isEmpty() ? 0
                    : totalRows.getFirst().get("total") instanceof Number num ? num.longValue() : 0;
            var rows = neo4jHttpClient.execute(conn,
                    "MATCH (n)\n" + where + "\nRETURN id(n) AS nodeId, labels(n) AS labels, properties(n) AS props\n"
                            + "ORDER BY nodeId SKIP $skip LIMIT $limit",
                    new java.util.HashMap<>(Map.of("label", label == null ? "" : label.strip(),
                            "q", query == null ? "" : query.strip(), "skip", safeSkip, "limit", safeLimit)));
            var nodes = new ArrayList<Map<String, Object>>();
            for (var row : rows) {
                nodes.add(normalizeNode(row));
            }
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", true);
            body.put("nodes", nodes);
            body.put("total", total);
            body.put("skip", safeSkip);
            body.put("limit", safeLimit);
            body.put("summary", "Neo4j 节点 %d 条。".formatted(nodes.size()));
            return body;
        } catch (Exception exception) {
            log.warn("Neo4j nodes browse failed: {}", exception.getMessage());
            return error("nodes_failed", "Neo4j 节点读取失败：" + exception.getClass().getSimpleName());
        }
    }

    /** GET /api/admin/graph/neo4j/nodes/{nodeId}?city=：节点详情 */
    public Map<String, Object> nodeDetail(String city, long nodeId) {
        var conn = graphConfigService.resolveInstance(city);
        if (conn == null || conn.url().isBlank() || conn.password().isBlank()) {
            return error("not_configured", "Neo4j URL 或 API key 未配置。");
        }
        try {
            var rows = neo4jHttpClient.execute(conn,
                    "MATCH (n) WHERE id(n) = $nodeId RETURN id(n) AS nodeId, labels(n) AS labels, properties(n) AS props",
                    Map.of("nodeId", nodeId));
            if (rows.isEmpty()) {
                return error("node_not_found", "节点不存在：" + nodeId);
            }
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", true);
            body.put("node", normalizeNode(rows.getFirst()));
            body.put("summary", "已读取节点。");
            return body;
        } catch (Exception exception) {
            log.warn("Neo4j node detail failed: {}", exception.getMessage());
            return error("node_failed", "Neo4j 节点读取失败：" + exception.getClass().getSimpleName());
        }
    }

    /** POST /api/admin/graph/neo4j/nodes {city, label, props}：新建节点 */
    public Map<String, Object> createNode(String city, String label, Map<String, Object> props) {
        var conn = graphConfigService.resolveInstance(city);
        if (conn == null || conn.url().isBlank() || conn.password().isBlank()) {
            return error("not_configured", "Neo4j URL 或 API key 未配置。");
        }
        var safeLabel = sanitizeLabel(label);
        try {
            var rows = neo4jHttpClient.execute(conn,
                    "CREATE (n:`" + safeLabel + "`) SET n += $props "
                            + "RETURN id(n) AS nodeId, labels(n) AS labels, properties(n) AS props",
                    Map.of("props", props == null ? Map.of() : props));
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", true);
            body.put("node", rows.isEmpty() ? Map.of() : normalizeNode(rows.getFirst()));
            body.put("summary", "已创建 " + safeLabel + " 节点。");
            return body;
        } catch (Exception exception) {
            log.warn("Neo4j node create failed: {}", exception.getMessage());
            return error("node_failed", "Neo4j 节点创建失败：" + exception.getClass().getSimpleName());
        }
    }

    /** PUT /api/admin/graph/neo4j/nodes/{nodeId} {city, props}：更新节点属性 */
    public Map<String, Object> updateNode(String city, long nodeId, Map<String, Object> props) {
        var conn = graphConfigService.resolveInstance(city);
        if (conn == null || conn.url().isBlank() || conn.password().isBlank()) {
            return error("not_configured", "Neo4j URL 或 API key 未配置。");
        }
        try {
            var rows = neo4jHttpClient.execute(conn,
                    "MATCH (n) WHERE id(n) = $nodeId SET n += $props "
                            + "RETURN id(n) AS nodeId, labels(n) AS labels, properties(n) AS props",
                    Map.of("nodeId", nodeId, "props", props == null ? Map.of() : props));
            if (rows.isEmpty()) {
                return error("node_not_found", "节点不存在：" + nodeId);
            }
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", true);
            body.put("node", normalizeNode(rows.getFirst()));
            body.put("summary", "已更新节点属性。");
            return body;
        } catch (Exception exception) {
            log.warn("Neo4j node update failed: {}", exception.getMessage());
            return error("node_failed", "Neo4j 节点更新失败：" + exception.getClass().getSimpleName());
        }
    }

    /** DELETE /api/admin/graph/neo4j/nodes/{nodeId}?city=：删除节点（连带关系） */
    public Map<String, Object> deleteNode(String city, long nodeId) {
        var conn = graphConfigService.resolveInstance(city);
        if (conn == null || conn.url().isBlank() || conn.password().isBlank()) {
            return error("not_configured", "Neo4j URL 或 API key 未配置。");
        }
        try {
            neo4jHttpClient.execute(conn, "MATCH (n) WHERE id(n) = $nodeId DETACH DELETE n",
                    Map.of("nodeId", nodeId));
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", true);
            body.put("deleted", true);
            body.put("summary", "已删除节点：" + nodeId);
            return body;
        } catch (Exception exception) {
            log.warn("Neo4j node delete failed: {}", exception.getMessage());
            return error("node_failed", "Neo4j 节点删除失败：" + exception.getClass().getSimpleName());
        }
    }

    private Map<String, Object> normalizeNode(Map<String, Object> row) {
        var props = row.get("props") instanceof Map<?, ?> map ? asMap(map) : new LinkedHashMap<String, Object>();
        var labels = row.get("labels") instanceof List<?> list ? list : List.of();
        var value = new LinkedHashMap<String, Object>();
        value.put("nodeId", row.get("nodeId"));
        value.put("labels", labels);
        value.put("props", props);
        value.put("title", text(props.get("title"), text(props.get("name"),
                text(props.get("id"), text(props.get("community"), "节点 #" + row.get("nodeId"))))));
        return value;
    }

    private static String sanitizeLabel(String label) {
        var cleaned = (label == null ? "" : label).strip().replaceAll("[^A-Za-z0-9_]", "");
        return cleaned.isEmpty() ? "Node" : cleaned;
    }

    /**
     * 相似房源关系上下文（给 rag/search/agent 模块用），对齐旧 listing_graph_context_payload。
     *
     * @return {ok, items[{listingId, neighbors, relatedListings}], summary} 或 {ok:false, code, summary}
     */
    public Map<String, Object> related(List<String> listingIds, String city) {
        var cleanIds = new ArrayList<String>();
        for (var id : listingIds == null ? List.<String>of() : listingIds) {
            var clean = id == null ? "" : id.strip();
            if (!clean.isEmpty()) {
                cleanIds.add(clean);
            }
        }
        if (cleanIds.isEmpty()) {
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", true);
            body.put("items", List.of());
            body.put("summary", "没有需要查询关系图谱的房源。");
            return body;
        }
        var conn = graphConfigService.resolveInstance(city);
        if (conn == null || conn.url().isBlank() || conn.password().isBlank()) {
            return error("not_configured", "Neo4j 未配置，已跳过关系图谱增强。");
        }
        try {
            var rows = neo4jHttpClient.execute(conn, cleanQuery(LISTING_GRAPH_CONTEXT_CYPHER),
                    Map.of("listingIds", cleanIds.subList(0, Math.min(cleanIds.size(), 50))));
            var items = rows.stream().limit(50).map(this::normalizeContextRow).toList();
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", true);
            body.put("items", items);
            body.put("summary", "Neo4j 已返回 %d 条房源关系上下文。".formatted(items.size()));
            return body;
        } catch (Exception exception) {
            log.debug("Neo4j graph context failed: {}", exception.getMessage());
            return error("graph_context_failed", "Neo4j 关系增强失败：" + exception.getClass().getSimpleName());
        }
    }

    // ------------------------------------------------------------------ 只读校验（对齐旧 neo4j_store.py）

    public static String cleanQuery(String query) {
        return String.join(" ", (query == null ? "" : query).strip().split("\\s+"));
    }

    public static boolean isReadonlyCypher(String query) {
        if (query == null || query.isEmpty()) {
            return false;
        }
        var upper = query.toUpperCase();
        var allowedStart = upper.startsWith("MATCH ") || upper.startsWith("RETURN ")
                || upper.startsWith("CALL DB.") || upper.startsWith("SHOW ")
                || upper.startsWith("EXPLAIN ") || upper.startsWith("PROFILE ");
        if (!allowedStart) {
            return false;
        }
        return WRITE_KEYWORDS.stream().noneMatch(upper::contains);
    }

    // ------------------------------------------------------------------ helpers

    private int scalar(IntegrationSettingsService.Neo4jSettings conn, String query) {
        var rows = neo4jHttpClient.execute(conn, query, Map.of());
        if (rows.isEmpty()) {
            return 0;
        }
        var value = rows.getFirst().get("value");
        return value instanceof Number number ? number.intValue() : 0;
    }

    private List<String> values(IntegrationSettingsService.Neo4jSettings conn, String query) {
        var result = new ArrayList<String>();
        for (var row : neo4jHttpClient.execute(conn, query, Map.of())) {
            var value = row.get("value");
            if (value != null && !String.valueOf(value).isEmpty()) {
                result.add(String.valueOf(value));
            }
        }
        return result;
    }

    /** 对齐旧 _normalize_graph_context_row */
    private Map<String, Object> normalizeContextRow(Map<String, Object> row) {
        var neighbors = new ArrayList<Map<String, Object>>();
        if (row.get("neighbors") instanceof List<?> rawNeighbors) {
            for (var item : rawNeighbors) {
                if (!(item instanceof Map<?, ?>)) {
                    continue;
                }
                var neighbor = asMap(item);
                if (text(neighbor.get("type"), "").isEmpty() && text(neighbor.get("name"), "").isEmpty()) {
                    continue;
                }
                var value = new LinkedHashMap<String, Object>();
                value.put("type", text(neighbor.get("type"), ""));
                value.put("label", text(neighbor.get("label"), ""));
                value.put("name", text(neighbor.get("name"), ""));
                neighbors.add(value);
                if (neighbors.size() >= 20) {
                    break;
                }
            }
        }
        var related = new ArrayList<Map<String, Object>>();
        if (row.get("relatedListings") instanceof List<?> rawRelated) {
            for (var item : rawRelated) {
                if (!(item instanceof Map<?, ?>)) {
                    continue;
                }
                var entry = asMap(item);
                if (text(entry.get("listingId"), "").isEmpty()) {
                    continue;
                }
                var value = new LinkedHashMap<String, Object>();
                value.put("listingId", text(entry.get("listingId"), ""));
                value.put("title", text(entry.get("title"), ""));
                value.put("rentPrice", entry.get("rentPrice"));
                value.put("sharedLabel", text(entry.get("sharedLabel"), ""));
                value.put("sharedName", text(entry.get("sharedName"), ""));
                related.add(value);
                if (related.size() >= 10) {
                    break;
                }
            }
        }
        var result = new LinkedHashMap<String, Object>();
        result.put("listingId", text(row.get("listingId"), ""));
        result.put("neighbors", neighbors);
        result.put("relatedListings", related);
        return result;
    }

    private String diagnostic(Exception exception) {
        var detail = exception.getMessage() == null ? "" : exception.getMessage().strip();
        return detail.length() > 400 ? detail.substring(0, 397) + "..." : detail;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> asMap(Object value) {
        return value instanceof Map<?, ?> map ? (Map<String, Object>) map : new LinkedHashMap<>();
    }

    private static Map<String, Object> error(String code, String summary) {
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", false);
        body.put("code", code);
        body.put("summary", summary);
        return body;
    }
}
