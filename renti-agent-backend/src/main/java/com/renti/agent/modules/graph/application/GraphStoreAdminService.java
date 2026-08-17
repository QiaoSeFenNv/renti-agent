package com.renti.agent.modules.graph.application;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import com.renti.agent.infrastructure.client.Neo4jHttpClient;
import com.renti.agent.modules.graph.GraphStore;
import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import com.renti.agent.modules.platform.application.SystemIntegrationsConfigService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import static com.renti.agent.modules.platform.application.SystemIntegrationsConfigService.boundedInt;
import static com.renti.agent.modules.platform.application.SystemIntegrationsConfigService.text;

/**
 * 管理端「图谱」统一服务：按 store 路由到平台图谱或用户导入图谱。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class GraphStoreAdminService {

    private static final Set<String> WRITE_KW = Set.of("CREATE", "MERGE", "SET", "DELETE", "DETACH", "REMOVE", "DROP", "LOAD");

    private final Neo4jHttpClient neo4jHttpClient;
    private final GraphConfigService graphConfigService;
    private final GraphQueryService graphQueryService;
    private final GraphSyncService graphSyncService;
    private final IntegrationSettingsService settings;
    private final SystemIntegrationsConfigService sysConfig;

    private IntegrationSettingsService.Neo4jSettings userNeo4j() {
        var c = settings.userImport();
        // 用户导入库走与平台库相同的出站代理，绕过 JVM TLS 指纹拦截
        var proxy = settings.neo4j().proxyUrl();
        return new IntegrationSettingsService.Neo4jSettings(
                c.neo4jUri(), c.neo4jUsername(), c.neo4jPassword(), c.neo4jDatabase(),
                "auto", proxy, false, 30.0, Map.of());
    }

    // -- status --
    public Map<String, Object> status(GraphStore store, String city) {
        if (store == GraphStore.USER_IMPORT) {
            var cfg = settings.userImport();
            var b = new LinkedHashMap<String, Object>();
            b.put("ok", false); b.put("configured", cfg.configured()); b.put("urlConfigured", !cfg.neo4jUri().isBlank());
            b.put("apiKeyConfigured", !cfg.neo4jPassword().isBlank());
            b.put("username", cfg.neo4jUsername()); b.put("database", cfg.neo4jDatabase());
            b.put("nodeCount", 0L); b.put("labels", List.of()); b.put("summary", "");
            if (!cfg.configured()) { b.put("summary", "用户导入图谱未配置。"); return b; }
            try {
                var labels = neo4jHttpClient.execute(userNeo4j(), "CALL db.labels()", Map.of()).stream()
                        .map(r -> String.valueOf(r.get("label"))).filter(s -> !s.isBlank()).toList();
                var cnt = neo4jHttpClient.execute(userNeo4j(), "MATCH (n) RETURN count(n) AS c", Map.of());
                b.put("ok", true); b.put("nodeCount", cnt.isEmpty() ? 0L : ((Number) cnt.get(0).get("c")).longValue());
                b.put("labels", labels); b.put("summary", "用户导入图谱已连通。");
            } catch (Exception e) { b.put("summary", "连通失败：" + e.getClass().getSimpleName()); }
            return b;
        }
        return graphQueryService.statusPayload(city);
    }

    // -- config --
    public Map<String, Object> config(GraphStore store) {
        if (store == GraphStore.USER_IMPORT) {
            var c = settings.userImport(); var b = new LinkedHashMap<String, Object>();
            b.put("ok", true); b.put("configured", c.configured()); b.put("enabled", c.enabled());
            b.put("neo4jUri", c.neo4jUri()); b.put("neo4jUsername", c.neo4jUsername());
            b.put("neo4jDatabase", c.neo4jDatabase());
            b.put("neo4jPassword", c.neo4jPassword());  // 管理员可查看
            b.put("apiKeyConfigured", !c.neo4jPassword().isBlank());
            b.put("summary", "配置已读取。"); return b;
        }
        return graphConfigService.getPayload();
    }

    @Transactional
    public Map<String, Object> updateConfig(GraphStore store, Map<String, Object> payload) {
        if (store == GraphStore.USER_IMPORT) {
            var src = payload == null ? Map.<String, Object>of() : payload;
            var c = settings.userImport();
            var m = new LinkedHashMap<String, Object>();
            m.put("enabled", src.containsKey("enabled") ? src.get("enabled") : c.enabled());
            m.put("qdrantUrl", c.qdrantUrl()); m.put("qdrantApiKey", c.qdrantApiKey()); m.put("qdrantCollection", c.qdrantCollection());
            m.put("neo4jUri", text(src.get("neo4jUri"), c.neo4jUri()));
            m.put("neo4jUsername", text(src.get("neo4jUsername"), c.neo4jUsername()));
            m.put("neo4jDatabase", text(src.get("neo4jDatabase"), c.neo4jDatabase()));
            var pw = text(src.get("neo4jPassword"), "");
            if (Boolean.TRUE.equals(src.get("clearApiKey"))) m.put("neo4jPassword", "");
            else if (!pw.isEmpty()) m.put("neo4jPassword", pw);
            sysConfig.mergeAndSave(Map.of("userImport", m)); settings.invalidate();
            log.info("User-import graph config updated");
            var b = config(GraphStore.USER_IMPORT); b.put("summary", "配置已保存。"); return b;
        }
        return graphConfigService.updatePayload(payload);
    }

    // -- nodes --
    public Map<String, Object> nodes(GraphStore store, String city, String label, String query, Integer limit, Integer skip) {
        if (store == GraphStore.USER_IMPORT) {
            if (!settings.userImport().configured()) return err("not_configured", "未配置。");
            try {
                var sb = new StringBuilder();
                if (label != null && !label.isBlank()) sb.append("MATCH (n:`").append(label).append("`)");
                else sb.append("MATCH (n)");
                if (query != null && !query.isBlank()) sb.append(" WHERE n.title CONTAINS '").append(query.replace("'", "\\'")).append("'");
                sb.append(" RETURN n, id(n) AS nodeId, labels(n) AS labels ORDER BY nodeId SKIP ").append(skip == null ? 0 : skip)
                        .append(" LIMIT ").append(boundedInt(limit, 20, 1, 200));
                var rows = neo4jHttpClient.execute(userNeo4j(),sb.toString(), Map.of());
                var ns = new ArrayList<Map<String, Object>>();
                for (var r : rows) {
                    var raw = r.get("n") instanceof Map<?, ?> m ? m : Map.of();
                    var n = new LinkedHashMap<String, Object>();
                    n.put("nodeId", r.get("nodeId")); n.put("labels", r.get("labels"));
                    n.put("title", raw.get("title") == null ? "" : raw.get("title"));
                    n.put("city", raw.get("city") == null ? "" : raw.get("city"));
                    n.put("rentPrice", raw.get("rentPrice") == null ? 0 : ((Number) raw.get("rentPrice")).intValue());
                    n.put("ownerUserId", raw.get("ownerUserId") == null ? "" : raw.get("ownerUserId"));
                    n.put("props", raw); ns.add(n);
                }
                var b = new LinkedHashMap<String, Object>(); b.put("ok", true); b.put("nodes", ns); b.put("total", ns.size());
                b.put("summary", "已读取 " + ns.size() + " 个节点。"); return b;
            } catch (Exception e) { return err("nodes_failed", e.getMessage()); }
        }
        return graphQueryService.nodesPayload(city, label, query, limit, skip);
    }

    public Map<String, Object> nodeDetail(GraphStore store, String city, long nodeId) {
        if (store == GraphStore.USER_IMPORT) {
            if (!settings.userImport().configured()) return err("not_configured", "未配置。");
            try {
                var rows = neo4jHttpClient.execute(userNeo4j(),"MATCH (n) WHERE id(n)=$id RETURN n, id(n) AS nodeId, labels(n) AS labels", Map.of("id", nodeId));
                if (rows.isEmpty()) return err("not_found", "节点不存在：" + nodeId);
                var raw = rows.get(0).get("n") instanceof Map<?, ?> m ? m : Map.of();
                var n = new LinkedHashMap<String, Object>();
                n.put("nodeId", rows.get(0).get("nodeId")); n.put("labels", rows.get(0).get("labels"));
                n.put("title", raw.get("title") == null ? "" : raw.get("title")); n.put("city", raw.get("city") == null ? "" : raw.get("city"));
                n.put("rentPrice", raw.get("rentPrice") == null ? 0 : ((Number) raw.get("rentPrice")).intValue()); n.put("ownerUserId", raw.get("ownerUserId") == null ? "" : raw.get("ownerUserId"));
                n.put("props", raw);
                var b = new LinkedHashMap<String, Object>(); b.put("ok", true); b.put("node", n);
                b.put("summary", "已读取节点 #" + nodeId); return b;
            } catch (Exception e) { return err("detail_failed", e.getMessage()); }
        }
        return graphQueryService.nodeDetail(city, nodeId);
    }

    public Map<String, Object> createNode(GraphStore store, String city, String label, Map<String, Object> props) {
        if (store == GraphStore.USER_IMPORT) {
            if (!settings.userImport().configured()) return err("not_configured", "未配置。");
            try {
                var sb = new StringBuilder("CREATE (n:`").append(label != null && !label.isBlank() ? label : "Listing").append("`)");
                if (!props.isEmpty()) { sb.append(" SET "); int i = 0; for (var k : props.keySet()) { if (i++ > 0) sb.append(", "); sb.append("n.`").append(k).append("`=$").append(k); } }
                sb.append(" RETURN n, id(n) AS nodeId, labels(n) AS labels");
                var rows = neo4jHttpClient.execute(userNeo4j(),sb.toString(), props);
                var raw = rows.get(0).get("n") instanceof Map<?, ?> m ? m : Map.of();
                var n = new LinkedHashMap<String, Object>();
                n.put("nodeId", rows.get(0).get("nodeId")); n.put("labels", rows.get(0).get("labels"));
                n.put("title", raw.get("title") == null ? "" : raw.get("title")); n.put("props", raw);
                var b = new LinkedHashMap<String, Object>(); b.put("ok", true); b.put("node", n);
                b.put("summary", "节点已创建。"); return b;
            } catch (Exception e) { return err("create_failed", e.getMessage()); }
        }
        return graphQueryService.createNode(city, label, props);
    }

    public Map<String, Object> updateNode(GraphStore store, String city, long nodeId, Map<String, Object> props) {
        if (store == GraphStore.USER_IMPORT) {
            if (!settings.userImport().configured()) return err("not_configured", "未配置。");
            try {
                var sb = new StringBuilder("MATCH (n) WHERE id(n)=$__id");
                for (var k : props.keySet()) sb.append(" SET n.`").append(k).append("`=$").append(k);
                sb.append(" RETURN n, id(n) AS nodeId, labels(n) AS labels");
                var params = new LinkedHashMap<>(props); params.put("__id", nodeId);
                var rows = neo4jHttpClient.execute(userNeo4j(),sb.toString(), params);
                var b = new LinkedHashMap<String, Object>(); b.put("ok", true); b.put("summary", "节点已更新。"); return b;
            } catch (Exception e) { return err("update_failed", e.getMessage()); }
        }
        return graphQueryService.updateNode(city, nodeId, props);
    }

    public Map<String, Object> deleteNode(GraphStore store, String city, long nodeId) {
        if (store == GraphStore.USER_IMPORT) {
            if (!settings.userImport().configured()) return err("not_configured", "未配置。");
            try { neo4jHttpClient.execute(userNeo4j(), "MATCH (n) WHERE id(n)=$id DETACH DELETE n", Map.of("id", nodeId));
                var b = new LinkedHashMap<String, Object>(); b.put("ok", true); b.put("deleted", true); b.put("summary", "节点已删除。"); return b;
            } catch (Exception e) { return err("delete_failed", e.getMessage()); }
        }
        return graphQueryService.deleteNode(city, nodeId);
    }

    // -- cypher --
    public Map<String, Object> query(GraphStore store, String city, String cypher, int limit) {
        if (store == GraphStore.USER_IMPORT) {
            if (!settings.userImport().configured()) return err("not_configured", "未配置。");
            var u = cypher.strip().toUpperCase();
            for (var kw : WRITE_KW) if (u.contains(kw.toUpperCase())) return err("read_only", "只读：" + kw);
            var q = cypher;
            if (u.contains(" LIMIT ")) {
                q = cypher.replaceAll("(?i)\\s+LIMIT\\s+\\d+", " LIMIT " + boundedInt(limit, 20, 1, 200));
            } else {
                q = cypher + " LIMIT " + boundedInt(limit, 20, 1, 200);
            }
            try {
                var rows = neo4jHttpClient.execute(userNeo4j(), q, Map.of());
                var b = new LinkedHashMap<String, Object>(); b.put("ok", true); b.put("rows", rows); b.put("summary", rows.size() + " 行。"); return b;
            } catch (Exception e) { return err("query_failed", e.getMessage()); }
        }
        return graphQueryService.queryPayload(Map.of("query", cypher, "city", city, "limit", limit));
    }

    // -- sync (platform only) --
    public Map<String, Object> syncListings(GraphStore s, String city, String q, Integer limit, List<String> ids) {
        if (s == GraphStore.USER_IMPORT) return err("not_supported", "不支持。"); return graphSyncService.syncListings(city, q, limit, ids);
    }
    public Map<String, Object> syncAll(GraphStore s) { if (s == GraphStore.USER_IMPORT) return err("not_supported", "不支持。"); return graphSyncService.startFullGraphSync(); }
    public Map<String, Object> syncCity(GraphStore s, String city) { if (s == GraphStore.USER_IMPORT) return err("not_supported", "不支持。"); return graphSyncService.startCityGraphSync(city); }
    public Map<String, Object> syncStatus(GraphStore s) { if (s == GraphStore.USER_IMPORT) return err("not_supported", "不支持。"); return graphSyncService.fullGraphSyncStatus(); }
    public Map<String, Object> clear(GraphStore s, String city) { if (s == GraphStore.USER_IMPORT) return err("not_supported", "不支持。"); return graphSyncService.clearGraph(city); }

    private Map<String, Object> err(String code, String summary) {
        var b = new LinkedHashMap<String, Object>(); b.put("ok", false); b.put("code", code); b.put("summary", summary); return b;
    }
}