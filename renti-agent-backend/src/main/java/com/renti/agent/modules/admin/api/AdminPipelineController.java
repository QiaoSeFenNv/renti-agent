package com.renti.agent.modules.admin.api;

import java.util.List;
import java.util.Map;

import com.renti.agent.common.annotation.CurrentAdmin;
import com.renti.agent.modules.auth.application.AdminPrincipal;
import com.renti.agent.modules.graph.application.GraphQueryService;
import com.renti.agent.modules.rag.application.ListingIndexService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 检索链路阶段地图：意图理解 → 定位 → 召回 → 排序 → 摘要。
 * 聚合各阶段「生效配置 + 健康状态」；status 取值 ok / warn / error / idle。
 *
 * 召回阶段接真实 Qdrant / Neo4j 探活（statusPayload 返回 ok 布尔）；其余阶段
 * 暂为 idle（待命），后续可接 LLM 池 / 地图提供商探活。
 */
@RestController
@RequestMapping("/api/admin")
@RequiredArgsConstructor
public class AdminPipelineController {

    private final ListingIndexService listingIndexService;
    private final GraphQueryService graphQueryService;

    @GetMapping("/pipeline/status")
    public Map<String, Object> pipelineStatus(@CurrentAdmin AdminPrincipal admin) {
        String qdrant = boolStatus(listingIndexService.statusPayload());
        String neo4j = boolStatus(graphQueryService.statusPayload(null));
        // 召回：任一向量/图谱可用即 ok；都不可用则 error（声呐/海图同时失效）
        String recall = ("ok".equals(qdrant) || "ok".equals(neo4j)) ? "ok" : "error";
        String recallDetail = "Qdrant " + qdrant + " · Neo4j " + neo4j;

        List<Map<String, String>> stages = List.of(
            stage("intent", "意图理解", "idle", "LLM 配置池（有序降级）"),
            stage("locate", "定位", "idle", "地图 / 接口提供商（天地图 → 高德）"),
            stage("recall", "召回", recall, recallDetail),
            stage("rank", "排序", "idle", "候选池 → LLM 复排"),
            stage("summary", "摘要", "idle", "LLM 生成 + 引用来源")
        );
        return Map.of("stages", stages);
    }

    private static Map<String, String> stage(String key, String label, String status, String detail) {
        return Map.of("key", key, "label", label, "status", status, "detail", detail);
    }

    private static String boolStatus(Map<String, Object> payload) {
        if (payload == null) return "error";
        try {
            return Boolean.TRUE.equals(payload.get("ok")) ? "ok" : "error";
        } catch (RuntimeException e) {
            return "error";
        }
    }
}
