package com.renti.agent.modules.agent.application;

import java.util.LinkedHashMap;
import java.util.Map;

import org.springframework.stereotype.Service;

import com.renti.agent.common.exception.BusinessException;
import com.renti.agent.infrastructure.client.AgentServiceClient;
import com.renti.agent.modules.admin.application.AgentTraceService;
import com.renti.agent.modules.admin.application.RetrievalAuditService;
import com.renti.agent.modules.admin.application.UserInteractionService;
import com.renti.agent.modules.user.application.SearchHistoryService;
import com.renti.agent.modules.user.application.UserSettingsService;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * rental-search 桥接：组装契约 §A 请求 → 调 Python LangGraph 服务 → 失败降级规则链路。
 * 横切：AgentTrace + 搜索历史 + 检索审计 + 用户交互（对齐 API-CONTRACT 横切行为表）。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class AgentSearchService {

    private static final String ENDPOINT = "/api/agent/rental-search";

    private final AgentServiceClient agentServiceClient;
    private final RentalSearchFallbackService fallbackService;
    private final UserSettingsService userSettingsService;
    private final com.renti.agent.modules.user.application.LlmQuotaService llmQuotaService;
    private final com.renti.agent.modules.platform.application.IntegrationSettingsService integrationSettings;
    private final AgentTraceService agentTraceService;
    private final SearchHistoryService searchHistoryService;
    private final RetrievalAuditService retrievalAuditService;
    private final UserInteractionService userInteractionService;

    public Map<String, Object> rentalSearch(Long userId, Map<String, Object> payload) {
        long started = System.currentTimeMillis();
        var request = buildRequest(userId, payload);

        Map<String, Object> result;
        String errorMessage = null;
        boolean quotaExhausted = false;
        try {
            var outbound = resolveOutbound(userId, payload, request);
            quotaExhausted = Boolean.TRUE.equals(outbound.get("quotaExhausted"));
            result = agentServiceClient.rentalSearch(outbound);
            if (!Boolean.TRUE.equals(result.get("ok"))) {
                var reason = AgentPayloads.text(result.get("summary"), AgentPayloads.text(result.get("code"), "ok:false"));
                log.info("Agent 服务返回失败，走降级链路 userId={} reason={}", userId, reason);
                result = fallbackService.fallback(userId, request, reason);
            }
        } catch (Exception e) {
            errorMessage = e.getMessage();
            log.warn("Agent 服务调用异常，走降级链路 userId={} error={}", userId, errorMessage);
            result = fallbackService.fallback(userId, request, errorMessage);
        }
        if (quotaExhausted) {
            // 配额耗尽必须让用户知情（对齐 property-chat 的告知模式），不再静默给出无 AI 版本
            result.put("quotaExhausted", true);
            result.put("summary", AgentPayloads.text(result.get("summary")) + QUOTA_NOTICE);
        }

        long durationMs = System.currentTimeMillis() - started;
        recordCrossCutting(userId, request, result, durationMs, errorMessage);
        return result;
    }

    /**
     * 流式租房搜索：检索完成后的 meta 事件（完整响应体）先透传给前端渲染列表，
     * 总结逐字转发；Python 侧失败时回退同步降级链路，把结果包装成单条 meta 事件补发。
     * 横切记录在流结束后用收到的 meta/final 聚合执行。
     */
    public org.springframework.web.servlet.mvc.method.annotation.SseEmitter rentalSearchStream(
            Long userId, Map<String, Object> payload) {
        var emitter = new org.springframework.web.servlet.mvc.method.annotation.SseEmitter(300_000L);
        var objectMapper = new com.fasterxml.jackson.databind.ObjectMapper();
        var started = System.currentTimeMillis();
        var request = buildRequest(userId, payload);

        emitter.onTimeout(emitter::complete);
        emitter.onError(emitter::completeWithError);

        var task = new Thread(() -> {
            Map<String, Object> finalResult = null;
            String errorMessage = null;
            try {
                var outbound = resolveOutbound(userId, payload, request);
                boolean streamQuotaExhausted = Boolean.TRUE.equals(outbound.get("quotaExhausted"));
                var collected = new java.util.LinkedHashMap<String, Map<String, Object>>();
                agentServiceClient.rentalSearchStream(outbound, line -> {
                    try {
                        var event = objectMapper.readValue(line, Map.class);
                        collected.put(String.valueOf(event.get("type")), event);
                        emitter.send(org.springframework.web.servlet.mvc.method.annotation.SseEmitter.event().data(line));
                    } catch (Exception e) {
                        log.warn("流式搜索事件转发失败: {}", e.getMessage());
                    }
                });
                // meta 是完整响应体；final 携带 LLM 总结全文——合并成横切与降级判断用的最终结果
                var meta = collected.get("meta");
                if (meta instanceof Map<?, ?> m && m.get("payload") instanceof Map<?, ?> body) {
                    @SuppressWarnings("unchecked")
                    var merged = new LinkedHashMap<String, Object>((Map<String, Object>) body);
                    var fin = collected.get("final");
                    if (fin != null && fin.get("summary") != null) {
                        merged.put("summary", fin.get("summary"));
                    }
                    if (streamQuotaExhausted) {
                        merged.put("quotaExhausted", true);
                        merged.put("summary", AgentPayloads.text(merged.get("summary")) + QUOTA_NOTICE);
                    }
                    finalResult = merged;
                } else {
                    // Python 侧连 meta 都没发（如 LLM 未配置直接报错）——与同步版对齐走降级链路，
                    // 把降级结果包装成 meta/final 补发给前端，保证前端两种路径拿到同构事件
                    log.info("流式搜索未收到 meta，走降级链路 userId={}", userId);
                    finalResult = fallbackService.fallback(userId, request, "stream_incomplete");
                    emitter.send(org.springframework.web.servlet.mvc.method.annotation.SseEmitter.event()
                            .data(objectMapper.writeValueAsString(Map.of("type", "meta", "payload", finalResult))));
                    emitter.send(org.springframework.web.servlet.mvc.method.annotation.SseEmitter.event()
                            .data(objectMapper.writeValueAsString(Map.of("type", "final", "summary",
                                    finalResult.get("summary") == null ? "" : finalResult.get("summary")))));
                }
                emitter.complete();
            } catch (Exception e) {
                errorMessage = e.getMessage();
                log.warn("流式搜索异常，走降级链路 userId={} error={}", userId, errorMessage);
                try {
                    finalResult = fallbackService.fallback(userId, request, errorMessage);
                    emitter.send(org.springframework.web.servlet.mvc.method.annotation.SseEmitter.event()
                            .data(objectMapper.writeValueAsString(Map.of("type", "meta", "payload", finalResult))));
                    emitter.send(org.springframework.web.servlet.mvc.method.annotation.SseEmitter.event()
                            .data(objectMapper.writeValueAsString(Map.of("type", "final", "summary", finalResult.get("summary") == null ? "" : finalResult.get("summary")))));
                    emitter.complete();
                } catch (Exception inner) {
                    emitter.completeWithError(inner);
                }
            }
            if (finalResult != null) {
                recordCrossCutting(userId, request, finalResult, System.currentTimeMillis() - started, errorMessage);
            }
        }, "rental-search-stream-" + userId);
        task.setDaemon(true);
        task.start();
        return emitter;
    }

    /** 配额耗尽的用户可见提示（对齐 PropertyChatService 的告知模式） */
    private static final String QUOTA_NOTICE =
            "\n（提示：你的平台 AI 额度已用完，本次结果为基础版本、不含 AI 分析。可在账号设置中配置个人 LLM Key 恢复完整能力。）";

    /**
     * 出站请求构造：request + LLM override（只随出站发送，不进审计/日志）。
     * 个人 Key 不扣额度；平台 Key 扣额度，额度耗尽打上 quotaExhausted 标记——
     * 调用方据此在结果中注入用户可见的提示（不再静默降级）。
     */
    private Map<String, Object> resolveOutbound(Long userId, Map<String, Object> payload,
                                                Map<String, Object> request) {
        var outbound = new LinkedHashMap<>(request);
        var userSettings = userSettingsService.getSettings(userId);
        var llm = AgentPayloads.resolveLlm(integrationSettings, userSettings, "searchModel",
                AgentPayloads.text(payload.get("modelProfile"),
                        AgentPayloads.text(userSettings.get("modelProfile"), "balanced")));
        var personal = !AgentPayloads.personalLlm(userSettings).isEmpty();
        if (!llm.isEmpty() && personal) {
            outbound.put("llm", llm);
        } else if (!llm.isEmpty()) {
            if (llmQuotaService.tryConsume(userId)) {
                outbound.put("llm", llm);
            } else {
                outbound.put("llmDisabled", true);
                outbound.put("quotaExhausted", true);
                log.info("llm quota exhausted, rental-search degraded userId={}", userId);
            }
        }
        return outbound;
    }

    private Map<String, Object> buildRequest(Long userId, Map<String, Object> payload) {
        var settings = userSettingsService.getSettings(userId);
        Map<String, Object> request = new LinkedHashMap<>();
        request.put("userId", userId);
        request.put("query", AgentPayloads.text(payload.get("query"),
                AgentPayloads.text(payload.get("queryText"), AgentPayloads.text(payload.get("text")))));
        request.put("city", AgentPayloads.text(payload.get("city"), "上海"));
        request.put("source", AgentPayloads.text(payload.get("source"), "text"));
        var center = AgentPayloads.mapValue(payload.get("center"));
        if (!center.isEmpty()) {
            request.put("center", center);
        }
        // 地图上标记的临时参考点（会话级）：Python 端计算每套推荐到各参考点的距离并交给 LLM 分析
        var referencePoints = AgentPayloads.mapList(payload.get("referencePoints"));
        if (!referencePoints.isEmpty()) {
            request.put("referencePoints", referencePoints.subList(0, Math.min(6, referencePoints.size())));
        }
        var radius = AgentPayloads.optionalInt(payload.get("radiusMeters"));
        if (radius == null) {
            radius = AgentPayloads.optionalInt(settings.get("defaultRadiusMeters"));
        }
        request.put("radiusMeters", radius == null ? 2000 : radius);
        request.put("settings", Map.of(
                "modelProfile", AgentPayloads.text(settings.get("modelProfile"), "balanced"),
                "defaultSort", AgentPayloads.text(payload.get("sort"),
                        AgentPayloads.text(settings.get("defaultSort"), "score_desc")),
                "listingPageSize", settings.get("listingPageSize") == null ? 10 : settings.get("listingPageSize")));
        return request;
    }

    private void recordCrossCutting(
            Long userId,
            Map<String, Object> request,
            Map<String, Object> result,
            long durationMs,
            String errorMessage) {
        var query = AgentPayloads.text(request.get("query"));
        var city = AgentPayloads.text(request.get("city"), "上海");
        agentTraceService.record(userId, query, city, "system_search", request, result, durationMs, errorMessage);
        searchHistoryService.record(userId, request, result);
        retrievalAuditService.record(userId, ENDPOINT, request, result, durationMs);
        userInteractionService.record(userId, ENDPOINT, request, result, durationMs, errorMessage);
    }
}
