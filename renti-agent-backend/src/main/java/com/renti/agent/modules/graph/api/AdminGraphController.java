package com.renti.agent.modules.graph.api;

import java.util.List;
import java.util.Map;

import com.renti.agent.common.annotation.CurrentAdmin;
import com.renti.agent.modules.auth.application.AdminPrincipal;
import com.renti.agent.modules.graph.application.GraphConfigService;
import com.renti.agent.modules.graph.application.GraphQueryService;
import com.renti.agent.modules.graph.application.GraphSyncService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Neo4j 图谱管理端：配置、状态、只读查询、房源同步。
 */
@Slf4j
@RestController
@RequestMapping("/api/admin/graph/neo4j")
@RequiredArgsConstructor
public class AdminGraphController {

    private final GraphConfigService graphConfigService;
    private final GraphQueryService graphQueryService;
    private final GraphSyncService graphSyncService;

    @GetMapping("/config")
    public Map<String, Object> config(@CurrentAdmin AdminPrincipal admin) {
        return graphConfigService.getPayload();
    }

    @PutMapping("/config")
    public Map<String, Object> updateConfig(@CurrentAdmin AdminPrincipal admin,
                                            @RequestBody(required = false) Map<String, Object> payload) {
        log.info("Admin {} updated Neo4j config", admin.username());
        return graphConfigService.updatePayload(payload);
    }

    /** 新建 / 更新单个城市实例（其余实例保留） */
    @PutMapping("/instances/{city}")
    public Map<String, Object> updateInstance(@CurrentAdmin AdminPrincipal admin,
                                              @PathVariable String city,
                                              @RequestBody(required = false) Map<String, Object> payload) {
        log.info("Admin {} updated Neo4j instance {}", admin.username(), city);
        return graphConfigService.updateInstance(city, payload);
    }

    /** 删除单个城市实例 */
    @DeleteMapping("/instances/{city}")
    public Map<String, Object> deleteInstance(@CurrentAdmin AdminPrincipal admin,
                                              @PathVariable String city) {
        log.info("Admin {} deleted Neo4j instance {}", admin.username(), city);
        return graphConfigService.deleteInstance(city);
    }

    /** 节点数据增删改查（按 city 路由实例） */

    @GetMapping("/nodes")
    public Map<String, Object> nodes(@CurrentAdmin AdminPrincipal admin,
                                     @RequestParam(required = false) String city,
                                     @RequestParam(required = false) String label,
                                     @RequestParam(required = false) String query,
                                     @RequestParam(required = false) Integer limit,
                                     @RequestParam(required = false) Integer skip) {
        return graphQueryService.nodesPayload(city, label, query, limit, skip);
    }

    @GetMapping("/nodes/{nodeId}")
    public Map<String, Object> nodeDetail(@CurrentAdmin AdminPrincipal admin,
                                          @PathVariable long nodeId,
                                          @RequestParam(required = false) String city) {
        return graphQueryService.nodeDetail(city, nodeId);
    }

    @PostMapping("/nodes")
    public Map<String, Object> createNode(@CurrentAdmin AdminPrincipal admin,
                                          @RequestBody(required = false) Map<String, Object> payload) {
        var source = payload == null ? Map.<String, Object>of() : payload;
        var city = String.valueOf(source.get("city") == null ? "" : source.get("city"));
        var label = String.valueOf(source.get("label") == null ? "" : source.get("label"));
        var props = source.get("props") instanceof Map<?, ?> map ? (Map<String, Object>) map : Map.<String, Object>of();
        log.info("Admin {} created Neo4j node {} in {}", admin.username(), label, city);
        return graphQueryService.createNode(city, label, props);
    }

    @PutMapping("/nodes/{nodeId}")
    public Map<String, Object> updateNode(@CurrentAdmin AdminPrincipal admin,
                                          @PathVariable long nodeId,
                                          @RequestBody(required = false) Map<String, Object> payload) {
        var source = payload == null ? Map.<String, Object>of() : payload;
        var city = String.valueOf(source.get("city") == null ? "" : source.get("city"));
        var props = source.get("props") instanceof Map<?, ?> map ? (Map<String, Object>) map : Map.<String, Object>of();
        log.info("Admin {} updated Neo4j node {}", admin.username(), nodeId);
        return graphQueryService.updateNode(city, nodeId, props);
    }

    @DeleteMapping("/nodes/{nodeId}")
    public Map<String, Object> deleteNode(@CurrentAdmin AdminPrincipal admin,
                                          @PathVariable long nodeId,
                                          @RequestParam(required = false) String city) {
        log.info("Admin {} deleted Neo4j node {}", admin.username(), nodeId);
        return graphQueryService.deleteNode(city, nodeId);
    }

    @GetMapping("/status")
    public Map<String, Object> status(@CurrentAdmin AdminPrincipal admin,
                                      @RequestParam(required = false) String city) {
        return graphQueryService.statusPayload(city);
    }

    /** 只读 Cypher 查询 {query, params, limit} */
    @PostMapping("/query")
    public Map<String, Object> query(@CurrentAdmin AdminPrincipal admin,
                                     @RequestBody(required = false) Map<String, Object> payload) {
        return graphQueryService.queryPayload(payload);
    }

    /** 清空图谱全部节点与关系（全量重建前调用），带 city 清指定实例 */
    @PostMapping("/clear")
    public Map<String, Object> clear(@CurrentAdmin AdminPrincipal admin,
                                     @RequestParam(required = false) String city) {
        log.info("Admin {} cleared Neo4j graph, city={}", admin.username(), city);
        return graphSyncService.clearGraph(city);
    }

    /** 后台全量同步全部在架房源到图谱 */
    @PostMapping("/sync-all")
    public Map<String, Object> syncAll(@CurrentAdmin AdminPrincipal admin) {
        log.info("Admin {} started full Neo4j graph sync", admin.username());
        return graphSyncService.startFullGraphSync();
    }

    /** 单城市分库全量同步 */
    @PostMapping("/sync-city/{city}")
    public Map<String, Object> syncCity(@CurrentAdmin AdminPrincipal admin, @PathVariable String city) {
        log.info("Admin {} started Neo4j graph sync for city={}", admin.username(), city);
        return graphSyncService.startCityGraphSync(city);
    }

    @GetMapping("/sync-status")
    public Map<String, Object> syncStatus(@CurrentAdmin AdminPrincipal admin) {
        return graphSyncService.fullGraphSyncStatus();
    }

    /** 发布库 → 图谱同步 {city, query, limit} */
    @PostMapping("/sync-listings")
    public Map<String, Object> syncListings(@CurrentAdmin AdminPrincipal admin,
                                            @RequestBody(required = false) Map<String, Object> payload) {
        var source = payload == null ? Map.<String, Object>of() : payload;
        var city = String.valueOf(source.get("city") == null ? "" : source.get("city"));
        var query = String.valueOf(source.get("query") == null ? "" : source.get("query"));
        var limit = source.get("limit") instanceof Number number ? number.intValue() : null;
        var ids = source.get("listingIds") instanceof List<?> list
                ? list.stream().map(String::valueOf).toList()
                : List.<String>of();
        log.info("Admin {} syncing {} listings into Neo4j instance {}", admin.username(), ids.size(), city);
        return graphSyncService.syncListings(city, query, limit, ids);
    }
}
