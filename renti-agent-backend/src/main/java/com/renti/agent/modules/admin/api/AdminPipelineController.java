package com.renti.agent.modules.admin.api;

import java.util.List;
import java.util.Map;

import com.renti.agent.common.annotation.CurrentAdmin;
import com.renti.agent.modules.admin.application.PipelineStatusService;
import com.renti.agent.modules.auth.application.AdminPrincipal;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 检索链路阶段地图：意图理解 → 定位 → 召回 → 排序 → 摘要。
 *
 * <p>全部阶段状态由管理员在「接口提供商」页手动测试后持久化，不做自动探活。
 * 未测试 = idle（白色），测试成功 = ok，测试失败 = error。</p>
 */
@RestController
@RequestMapping("/api/admin")
@RequiredArgsConstructor
public class AdminPipelineController {

    private final PipelineStatusService pipelineStatusService;

    @GetMapping("/pipeline/status")
    public Map<String, Object> pipelineStatus(@CurrentAdmin AdminPrincipal admin) {
        var saved = pipelineStatusService.getStatus();

        List<Map<String, String>> stages = List.of(
            stage("intent",   "意图理解", str(saved.get("intent"),   "idle"), "LLM 配置池（有序降级）"),
            stage("locate",   "定位",     str(saved.get("locate"),   "idle"), "地图 / 接口提供商（天地图 → 高德）"),
            stage("recall",   "召回",     str(saved.get("recall"),   "idle"), "Qdrant 向量库 · Neo4j 图谱"),
            stage("rank",     "排序",     str(saved.get("rank"),     "idle"), "候选池 → LLM 复排"),
            stage("summary",  "摘要",     str(saved.get("summary"),  "idle"), "LLM 生成 + 引用来源")
        );
        return Map.of("stages", stages);
    }

    /**
     * 管理员手动测试后，前端推入各阶段测试结果。
     */
    @PostMapping("/pipeline/status")
    public Map<String, Object> updatePipelineStatus(@RequestBody Map<String, Object> body) {
        @SuppressWarnings("unchecked")
        var stages = body.get("stages") instanceof Map<?, ?> m
                ? (Map<String, Object>) m : Map.<String, Object>of();
        pipelineStatusService.updateStatus(stages);
        return Map.of("ok", true);
    }

    private static Map<String, String> stage(String key, String label, String status, String detail) {
        return Map.of("key", key, "label", label, "status", status, "detail", detail);
    }

    private static String str(Object value, String fallback) {
        var text = value == null ? "" : String.valueOf(value).strip();
        return text.isEmpty() ? fallback : text;
    }
}