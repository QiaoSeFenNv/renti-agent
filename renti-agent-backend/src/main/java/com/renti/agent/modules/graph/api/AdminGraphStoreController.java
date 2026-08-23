package com.renti.agent.modules.graph.api;

import java.util.List;
import java.util.Map;

import com.renti.agent.common.annotation.CurrentAdmin;
import com.renti.agent.modules.auth.application.AdminPrincipal;
import com.renti.agent.modules.graph.GraphStore;
import com.renti.agent.modules.graph.application.GraphConfigService;
import com.renti.agent.modules.graph.application.GraphStoreAdminService;
import com.renti.agent.modules.graph.application.Neo4jKeepAliveService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.*;

/**
 * 管理端「图谱」统一接口：平台/用户导入共用端点，由 {store} 路径参数路由。
 * 旧 /api/admin/graph/neo4j/* 保留向后兼容（AdminGraphController 未删）。
 */
@Slf4j
@RestController
@RequestMapping("/api/admin/graph-stores")
@RequiredArgsConstructor
public class AdminGraphStoreController {

    private final GraphStoreAdminService graphStoreAdminService;
    private final GraphConfigService graphConfigService;
    private final Neo4jKeepAliveService neo4jKeepAliveService;

    private GraphStore store(String raw) {
        return "userImport".equalsIgnoreCase(raw) || "user_import".equalsIgnoreCase(raw)
                ? GraphStore.USER_IMPORT : GraphStore.PLATFORM;
    }

    /** 手动触发一轮 Neo4j 保活（body.rounds 为写读删轮数，1-5，默认 1；每日 08:37 也会自动跑）。 */
    @PostMapping("/platform/keep-alive")
    public Map<String, Object> runKeepAlive(@CurrentAdmin AdminPrincipal admin,
                                            @RequestBody(required = false) Map<String, Object> payload) {
        int rounds = 1;
        if (payload != null && payload.get("rounds") != null) {
            try {
                rounds = Integer.parseInt(String.valueOf(payload.get("rounds")).trim());
            } catch (NumberFormatException ignored) {
                rounds = 1;
            }
        }
        var run = neo4jKeepAliveService.runAll(rounds);
        log.info("Admin {} ran Neo4j keep-alive rounds={}", admin.username(), rounds);
        var body = neo4jKeepAliveService.lastRunPayload();
        body.put("summary", run.allOk()
                ? "保活完成：" + run.results().size() + " 个实例全部正常。"
                : "保活完成，但存在异常实例，详见各实例状态。");
        return body;
    }

    /** 最近一轮 Neo4j 保活结果（六城状态/节点/关系水位）。 */
    @GetMapping("/platform/keep-alive")
    public Map<String, Object> keepAliveStatus(@CurrentAdmin AdminPrincipal admin) {
        return neo4jKeepAliveService.lastRunPayload();
    }

    @GetMapping("/{store}/status")
    public Map<String, Object> status(@CurrentAdmin AdminPrincipal admin, @PathVariable String store,
                                      @RequestParam(required = false) String city) {
        return graphStoreAdminService.status(store(store), city);
    }

    @GetMapping("/{store}/config")
    public Map<String, Object> config(@CurrentAdmin AdminPrincipal admin, @PathVariable String store) {
        return graphStoreAdminService.config(store(store));
    }

    @PutMapping("/{store}/config")
    public Map<String, Object> updateConfig(@CurrentAdmin AdminPrincipal admin, @PathVariable String store,
                                            @RequestBody(required = false) Map<String, Object> payload) {
        log.info("Admin {} updated graph config store={}", admin.username(), store);
        return graphStoreAdminService.updateConfig(store(store), payload);
    }

    @PutMapping("/{store}/instances/{city}")
    public Map<String, Object> updateInstance(@CurrentAdmin AdminPrincipal admin,
            @PathVariable String store, @PathVariable String city,
            @RequestBody(required = false) Map<String, Object> payload) {
        if (store(store) == GraphStore.USER_IMPORT) return err("not_supported", "用户导入图谱无实例管理。");
        return graphConfigService.updateInstance(city, payload);
    }

    @DeleteMapping("/{store}/instances/{city}")
    public Map<String, Object> deleteInstance(@CurrentAdmin AdminPrincipal admin,
            @PathVariable String store, @PathVariable String city) {
        if (store(store) == GraphStore.USER_IMPORT) return err("not_supported", "用户导入图谱无实例管理。");
        return graphConfigService.deleteInstance(city);
    }

    @GetMapping("/{store}/nodes")
    public Map<String, Object> nodes(@CurrentAdmin AdminPrincipal admin, @PathVariable String store,
            @RequestParam(required = false) String city, @RequestParam(required = false) String label,
            @RequestParam(required = false) String query, @RequestParam(required = false) Integer limit,
            @RequestParam(required = false) Integer skip) {
        return graphStoreAdminService.nodes(store(store), city, label, query, limit, skip);
    }

    @GetMapping("/{store}/nodes/{nodeId}")
    public Map<String, Object> nodeDetail(@CurrentAdmin AdminPrincipal admin, @PathVariable String store,
            @PathVariable long nodeId, @RequestParam(required = false) String city) {
        return graphStoreAdminService.nodeDetail(store(store), city, nodeId);
    }

    @PostMapping("/{store}/nodes")
    public Map<String, Object> createNode(@CurrentAdmin AdminPrincipal admin, @PathVariable String store,
            @RequestBody(required = false) Map<String, Object> payload) {
        var src = payload == null ? Map.<String, Object>of() : payload;
        var city = String.valueOf(src.get("city") == null ? "" : src.get("city"));
        var label = String.valueOf(src.get("label") == null ? "" : src.get("label"));
        var props = src.get("props") instanceof Map<?, ?> m ? (Map<String, Object>) m : Map.<String, Object>of();
        return graphStoreAdminService.createNode(store(store), city, label, props);
    }

    @PutMapping("/{store}/nodes/{nodeId}")
    public Map<String, Object> updateNode(@CurrentAdmin AdminPrincipal admin, @PathVariable String store,
            @PathVariable long nodeId, @RequestBody(required = false) Map<String, Object> payload) {
        var src = payload == null ? Map.<String, Object>of() : payload;
        var city = String.valueOf(src.get("city") == null ? "" : src.get("city"));
        var props = src.get("props") instanceof Map<?, ?> m ? (Map<String, Object>) m : Map.<String, Object>of();
        return graphStoreAdminService.updateNode(store(store), city, nodeId, props);
    }

    @DeleteMapping("/{store}/nodes/{nodeId}")
    public Map<String, Object> deleteNode(@CurrentAdmin AdminPrincipal admin, @PathVariable String store,
            @PathVariable long nodeId, @RequestParam(required = false) String city) {
        return graphStoreAdminService.deleteNode(store(store), city, nodeId);
    }

    @PostMapping("/{store}/query")
    public Map<String, Object> query(@CurrentAdmin AdminPrincipal admin, @PathVariable String store,
            @RequestBody(required = false) Map<String, Object> payload) {
        var src = payload == null ? Map.<String, Object>of() : payload;
        var cypher = String.valueOf(src.get("query") == null ? "" : src.get("query"));
        var city = String.valueOf(src.get("city") == null ? "" : src.get("city"));
        var limit = src.get("limit") instanceof Number n ? n.intValue() : 20;
        return graphStoreAdminService.query(store(store), city, cypher, limit);
    }

    @PostMapping("/{store}/sync-listings")
    public Map<String, Object> syncListings(@CurrentAdmin AdminPrincipal admin, @PathVariable String store,
            @RequestBody(required = false) Map<String, Object> payload) {
        var src = payload == null ? Map.<String, Object>of() : payload;
        var city = String.valueOf(src.get("city") == null ? "" : src.get("city"));
        var query = String.valueOf(src.get("query") == null ? "" : src.get("query"));
        Integer limit = src.get("limit") instanceof Number n ? n.intValue() : null;
        var ids = src.get("listingIds") instanceof List<?> l ? l.stream().map(String::valueOf).toList() : List.<String>of();
        return graphStoreAdminService.syncListings(store(store), city, query, limit, ids);
    }

    @PostMapping("/{store}/sync-all")
    public Map<String, Object> syncAll(@CurrentAdmin AdminPrincipal admin, @PathVariable String store) {
        return graphStoreAdminService.syncAll(store(store));
    }

    @PostMapping("/{store}/sync-city/{city}")
    public Map<String, Object> syncCity(@CurrentAdmin AdminPrincipal admin, @PathVariable String store,
            @PathVariable String city) {
        return graphStoreAdminService.syncCity(store(store), city);
    }

    @GetMapping("/{store}/sync-status")
    public Map<String, Object> syncStatus(@CurrentAdmin AdminPrincipal admin, @PathVariable String store) {
        return graphStoreAdminService.syncStatus(store(store));
    }

    @PostMapping("/{store}/clear")
    public Map<String, Object> clear(@CurrentAdmin AdminPrincipal admin, @PathVariable String store,
            @RequestParam(required = false) String city) {
        return graphStoreAdminService.clear(store(store), city);
    }

    private Map<String, Object> err(String code, String summary) {
        var b = new java.util.LinkedHashMap<String, Object>();
        b.put("ok", false); b.put("code", code); b.put("summary", summary); return b;
    }
}