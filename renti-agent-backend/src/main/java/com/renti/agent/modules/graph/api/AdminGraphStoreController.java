package com.renti.agent.modules.graph.api;

import java.util.List;
import java.util.Map;

import com.renti.agent.common.annotation.CurrentAdmin;
import com.renti.agent.modules.auth.application.AdminPrincipal;
import com.renti.agent.modules.graph.GraphStore;
import com.renti.agent.modules.graph.application.GraphConfigService;
import com.renti.agent.modules.graph.application.GraphStoreAdminService;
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

    private GraphStore store(String raw) {
        return "userImport".equalsIgnoreCase(raw) || "user_import".equalsIgnoreCase(raw)
                ? GraphStore.USER_IMPORT : GraphStore.PLATFORM;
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