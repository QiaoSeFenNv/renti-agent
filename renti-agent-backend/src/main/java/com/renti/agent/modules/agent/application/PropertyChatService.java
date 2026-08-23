package com.renti.agent.modules.agent.application;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.renti.agent.infrastructure.client.AgentServiceClient;
import com.renti.agent.infrastructure.client.DeepSeekClient;
import com.renti.agent.infrastructure.persistence.entity.PropertyChatMessageEntity;
import com.renti.agent.infrastructure.persistence.entity.PropertyChatSessionEntity;
import com.renti.agent.infrastructure.persistence.repository.PropertyChatMessageRepository;
import com.renti.agent.infrastructure.persistence.repository.PropertyChatSessionRepository;
import com.renti.agent.modules.admin.application.UserInteractionService;
import com.renti.agent.modules.listing.application.ListingQueryService;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * 房源问答会话：持久化 + 调 Python /agent/property-chat 生成回答。
 * 行为与响应结构对齐旧 property_chat_* payload（camelCase）。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class PropertyChatService {

    private static final String ENDPOINT = "/api/agent/property-chat";

    private final PropertyChatSessionRepository sessionRepository;
    private final PropertyChatMessageRepository messageRepository;
    private final AgentServiceClient agentServiceClient;
    private final DeepSeekClient deepSeekClient;
    private final ListingResolver listingResolver;
    private final UserInteractionService userInteractionService;
    private final com.renti.agent.modules.user.application.UserSettingsService userSettingsService;
    private final com.renti.agent.modules.user.application.LlmQuotaService llmQuotaService;
    private final com.renti.agent.modules.platform.application.IntegrationSettingsService integrationSettings;
    private final ObjectMapper objectMapper;

    @Transactional(readOnly = true)
    public Map<String, Object> sessionsPayload(Long userId, String listingId) {
        var cleanListingId = AgentPayloads.text(listingId);
        var sessions = sessionRepository
                .findTop50ByUserIdAndListingIdOrderByUpdatedAtDescIdDesc(userId, cleanListingId)
                .stream()
                .map(this::sessionPayload)
                .toList();
        return Map.of("ok", true, "listingId", cleanListingId, "sessions", sessions, "total", sessions.size());
    }

    @Transactional
    public Map<String, Object> createSession(Long userId, Map<String, Object> payload) {
        var listingId = AgentPayloads.text(payload.get("listingId"));
        if (listingId.isEmpty()) {
            return Map.of("ok", false, "code", "listing_id_required", "summary", "请提供 listingId。");
        }
        var session = new PropertyChatSessionEntity();
        session.setUserId(userId);
        session.setListingId(listingId);
        session.setTitle(AgentPayloads.text(payload.get("title"), "新的房源问答"));
        session.setModelProfile(AgentPayloads.text(payload.get("modelProfile"), "balanced"));
        var snapshot = AgentPayloads.mapValue(payload.get("property"));
        if (snapshot.isEmpty()) {
            snapshot = listingResolver.resolve(listingId, userId, null)
                    .map(ListingResolver.ResolvedListing::listing).orElse(Map.of());
        }
        session.setPropertySnapshot(new LinkedHashMap<>(snapshot));
        sessionRepository.save(session);
        return Map.of("ok", true, "session", sessionPayload(session), "summary", "已创建新的房源问答会话。");
    }

    @Transactional
    public Map<String, Object> sendMessage(Long userId, long sessionId, Map<String, Object> payload) {
        long started = System.currentTimeMillis();
        var session = sessionRepository.findByIdAndUserId(sessionId, userId).orElse(null);
        if (session == null) {
            return Map.of("ok", false, "code", "not_found", "summary", "房源问答会话不存在，或不属于当前用户。");
        }
        var question = AgentPayloads.text(payload.get("message"), AgentPayloads.text(payload.get("question")));
        if (question.isEmpty()) {
            return Map.of("ok", false, "code", "message_required", "summary", "请输入要询问的问题。");
        }

        var listingId = AgentPayloads.text(payload.get("listingId"), session.getListingId());
        var listing = listingResolver.resolve(listingId, userId, null)
                .map(ListingResolver.ResolvedListing::listing)
                .orElseGet(() -> new LinkedHashMap<>(session.getPropertySnapshot()));
        var previousMessages = messageRepository.findTop120BySessionIdOrderByCreatedAtAscIdAsc(session.getId());
        var history = previousMessages.stream()
                .skip(Math.max(0, previousMessages.size() - 10))
                .map(message -> Map.<String, Object>of("role", message.getRole(), "content", message.getContent()))
                .toList();

        var userMessage = saveMessage(session, "user", question, List.of(), List.of());

        Map<String, Object> request = new LinkedHashMap<>();
        request.put("userId", userId);
        request.put("listingId", listingId);
        request.put("listing", listing);
        request.put("history", history);
        request.put("message", question);
        request.put("modelProfile", AgentPayloads.text(payload.get("modelProfile"), session.getModelProfile()));
        request.put("threadId", "chat-session-" + session.getId());
        request.put("dataScope", AgentPayloads.text(payload.get("dataScope"), "all"));
        var favoriteListingIds = com.renti.agent.modules.search.application.SearchSupport.stringList(
                payload.get("favoriteListingIds"));
        if (!favoriteListingIds.isEmpty()) {
            request.put("favoriteListingIds", favoriteListingIds.subList(0, Math.min(5, favoriteListingIds.size())));
        }

        var answerResult = generateAnswer(request, listing, question);
        var assistantMessage = saveMessage(
                session,
                "assistant",
                AgentPayloads.text(answerResult.get("content"), "抱歉，本次回答生成失败，请稍后重试。"),
                AgentPayloads.mapList(answerResult.get("citations")),
                AgentPayloads.mapList(answerResult.get("toolTrace")),
                AgentPayloads.mapValue(answerResult.get("render")));

        if (previousMessages.isEmpty()) {
            session.setTitle(chatTitle(question));
        }
        session.setUpdatedAt(OffsetDateTime.now());
        sessionRepository.save(session);

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("ok", true);
        result.put("session", sessionPayload(session));
        result.put("userMessage", messagePayload(userMessage));
        result.put("assistantMessage", messagePayload(assistantMessage));
        result.put("answer", assistantMessage.getContent());
        result.put("citations", assistantMessage.getCitations());
        result.put("toolTrace", assistantMessage.getToolTrace());

        userInteractionService.record(userId, ENDPOINT, request, result, System.currentTimeMillis() - started);
        return result;
    }

    @Transactional
    public Map<String, Object> clearSessions(Long userId, String listingId) {
        var cleanListingId = AgentPayloads.text(listingId);
        var sessions = sessionRepository.findByUserIdAndListingId(userId, cleanListingId);
        if (!sessions.isEmpty()) {
            messageRepository.deleteBySessionIdIn(sessions.stream().map(PropertyChatSessionEntity::getId).toList());
            sessionRepository.deleteAll(sessions);
        }
        return Map.of(
                "ok", true,
                "removed", sessions.size(),
                "listingId", cleanListingId,
                "summary", "已清空 " + sessions.size() + " 个房源问答会话。");
    }

    /** Python 服务 → 平台 LLM 直连 → 规则文案 的三级降级；平台 LLM 受账号额度限制。 */
    private Map<String, Object> generateAnswer(Map<String, Object> request, Map<String, Object> listing, String question) {
        var userId = request.get("userId") instanceof Number number ? number.longValue() : null;
        var userSettings = userId == null ? Map.<String, Object>of() : userSettingsService.getSettings(userId);
        var llm = AgentPayloads.resolveLlm(integrationSettings, userSettings, "chatModel",
                AgentPayloads.text(request.get("modelProfile"), "balanced"));
        var personal = !AgentPayloads.personalLlm(userSettings).isEmpty();
        var quotaExhausted = false;
        if (!personal && !llmQuotaService.tryConsume(userId)) {
            quotaExhausted = true;
        }
        try {
            // LLM override 只随出站请求发送，不写入被记录的 request
            var outbound = new LinkedHashMap<>(request);
            if (quotaExhausted) {
                outbound.put("llmDisabled", true);
            } else if (!llm.isEmpty()) {
                outbound.put("llm", llm);
            }
            var result = agentServiceClient.propertyChat(outbound);
            if (Boolean.TRUE.equals(result.get("ok")) && !AgentPayloads.text(result.get("content")).isEmpty()) {
                if (quotaExhausted) {
                    result.put("content", AgentPayloads.text(result.get("content"))
                            + "\n（提示：你的平台 AI 额度已用完，本次为基础回答。可在账号设置中配置个人 LLM Key 恢复完整 AI 能力。）");
                }
                return result;
            }
            log.info("Agent 服务 property-chat 返回失败：{}", result.get("summary"));
        } catch (Exception e) {
            log.warn("Agent 服务 property-chat 调用异常：{}", e.getMessage());
        }

        if (!quotaExhausted && deepSeekClient.isConfigured()) {
            try {
                var answer = deepSeekClient.chat(List.of(
                        DeepSeekClient.ChatMessage.system("""
                                你是 keyseek 平台的房源管家（精简模式），专职回答关于当前这套房源的一切问题。\
                                只能基于给定房源 JSON 回答用户问题；被问到联系方式、议价、可租状态时，\
                                如实说"以房东/平台挂牌信息为准"；回答控制在 200 字以内，先给结论再给依据；\
                                字段缺失要说明待核验。只输出回答文本。
                                房源数据：""" + listing),
                        DeepSeekClient.ChatMessage.user(question)), 0.3, 2000);
                return Map.of(
                        "content", answer,
                        "citations", defaultCitations(listing),
                        "toolTrace", List.of(Map.of(
                                "tool", "property_chat_fallback",
                                "status", "llm_direct",
                                "summary", "Agent 服务不可用，已用 DeepSeek 直连回答。")));
            } catch (Exception e) {
                log.warn("DeepSeek 直连问答失败，使用规则文案：{}", e.getMessage());
            }
        }

        var answer = "AI 服务暂不可用。基于当前房源记录：租金 " + AgentPayloads.text(listing.get("rentPrice"), "待补充")
                + " 元/月，户型 " + AgentPayloads.text(listing.get("layout"), "待补充")
                + "，最近地铁 " + AgentPayloads.text(listing.get("nearestMetro"), "待补充")
                + "。建议核验来源链接与可租状态，稍后可重试提问。";
        return Map.of(
                "content", answer,
                "citations", defaultCitations(listing),
                "toolTrace", List.of(Map.of(
                        "tool", "property_chat_fallback",
                        "status", "rules_fallback",
                        "summary", "Agent 服务与 DeepSeek 均不可用，已返回规则文案。")));
    }

    private List<Map<String, Object>> defaultCitations(Map<String, Object> listing) {
        return List.of(
                Map.of("label", "租金", "value", AgentPayloads.text(listing.get("rentPrice"), "待补充")),
                Map.of("label", "户型", "value", AgentPayloads.text(listing.get("layout"), "待补充")),
                Map.of("label", "数据来源", "value", AgentPayloads.text(listing.get("source"), "待补充")));
    }

    /**
     * 流式房源问答（SSE）：SseEmitter 逐个推送 Python 端流式 JSON 事件。
     * 事件类型：thinking（思考过程）/ content（内容增量）/ final（最终结果含 citations/toolTrace）。
     */
    public SseEmitter sendMessageStream(Long userId, long sessionId, Map<String, Object> payload) {
        var emitter = new SseEmitter(300_000L);
        var session = sessionRepository.findByIdAndUserId(sessionId, userId).orElse(null);
        if (session == null) {
            emitter.completeWithError(new RuntimeException("会话不存在"));
            return emitter;
        }
        var question = AgentPayloads.text(payload.get("message"), AgentPayloads.text(payload.get("question")));
        if (question.isEmpty()) {
            emitter.completeWithError(new RuntimeException("消息内容为空"));
            return emitter;
        }

        var listingId = AgentPayloads.text(payload.get("listingId"), session.getListingId());
        var listing = listingResolver.resolve(listingId, userId, null)
                .map(ListingResolver.ResolvedListing::listing)
                .orElseGet(() -> new LinkedHashMap<>(session.getPropertySnapshot()));
        var previousMessages = messageRepository.findTop120BySessionIdOrderByCreatedAtAscIdAsc(session.getId());
        var history = previousMessages.stream()
                .skip(Math.max(0, previousMessages.size() - 10))
                .map(message -> Map.<String, Object>of("role", message.getRole(), "content", message.getContent()))
                .toList();

        // 保存用户消息
        var userMessage = saveMessage(session, "user", question, List.of(), List.of());

        Map<String, Object> request = new LinkedHashMap<>();
        request.put("userId", userId);
        request.put("listingId", listingId);
        request.put("listing", listing);
        request.put("history", history);
        request.put("message", question);
        request.put("modelProfile", AgentPayloads.text(payload.get("modelProfile"), session.getModelProfile()));
        request.put("threadId", "chat-session-" + session.getId());
        request.put("dataScope", AgentPayloads.text(payload.get("dataScope"), "all"));
        var favoriteListingIds = com.renti.agent.modules.search.application.SearchSupport.stringList(
                payload.get("favoriteListingIds"));
        if (!favoriteListingIds.isEmpty()) {
            request.put("favoriteListingIds", favoriteListingIds.subList(0, Math.min(5, favoriteListingIds.size())));
        }

        // 平台 LLM 覆盖 + 额度
        var userSettings = userSettingsService.getSettings(userId);
        var llm = AgentPayloads.resolveLlm(integrationSettings, userSettings, "chatModel",
                AgentPayloads.text(request.get("modelProfile"), "balanced"));
        var personal = !AgentPayloads.personalLlm(userSettings).isEmpty();
        if (!personal && !llmQuotaService.tryConsume(userId)) {
            request.put("llmDisabled", true);
        } else if (!llm.isEmpty()) {
            request.put("llm", llm);
        }

        emitter.onCompletion(() -> log.info("流式问答完成 sessionId={}", sessionId));
        emitter.onTimeout(emitter::complete);
        emitter.onError(emitter::completeWithError);

        var task = new Thread(() -> {
            try {
                agentServiceClient.propertyChatStream(request, line -> {
                    try {
                        var event = objectMapper.readValue(line, Map.class);
                        emitter.send(SseEmitter.event().data(line));
                        // 收到 final 事件时持久化助手消息
                        if ("final".equals(String.valueOf(event.get("type")))) {
                            saveMessage(
                                    session,
                                    "assistant",
                                    AgentPayloads.text(event.get("content"), ""),
                                    AgentPayloads.mapList(event.get("citations")),
                                    AgentPayloads.mapList(event.get("toolTrace")),
                                    AgentPayloads.mapValue(event.get("render")));
                        }
                    } catch (Exception e) {
                        log.warn("流式事件转发失败: {}", e.getMessage());
                    }
                });
                emitter.complete();
            } catch (Exception e) {
                log.warn("流式问答异常: {}", e.getMessage());
                emitter.completeWithError(e);
            } finally {
                if (previousMessages.isEmpty()) {
                    session.setTitle(chatTitle(question));
                }
                session.setUpdatedAt(OffsetDateTime.now());
                sessionRepository.save(session);
            }
        }, "property-chat-stream-" + sessionId);
        task.setDaemon(true);
        task.start();

        return emitter;
    }

    private PropertyChatMessageEntity saveMessage(
            PropertyChatSessionEntity session,
            String role,
            String content,
            List<Map<String, Object>> citations,
            List<Map<String, Object>> toolTrace) {
        return saveMessage(session, role, content, citations, toolTrace, null);
    }

    private PropertyChatMessageEntity saveMessage(
            PropertyChatSessionEntity session,
            String role,
            String content,
            List<Map<String, Object>> citations,
            List<Map<String, Object>> toolTrace,
            Map<String, Object> render) {
        var message = new PropertyChatMessageEntity();
        message.setSessionId(session.getId());
        message.setUserId(session.getUserId());
        message.setRole(role);
        message.setContent(content.length() > 5000 ? content.substring(0, 5000) : content);
        message.setCitations(new ArrayList<>(citations));
        message.setToolTrace(new ArrayList<>(toolTrace));
        message.setRender(render == null ? null : new LinkedHashMap<>(render));
        return messageRepository.save(message);
    }

    private Map<String, Object> sessionPayload(PropertyChatSessionEntity session) {
        var messages = messageRepository.findTop120BySessionIdOrderByCreatedAtAscIdAsc(session.getId())
                .stream()
                .map(this::messagePayload)
                .toList();
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("id", String.valueOf(session.getId()));
        payload.put("listingId", session.getListingId());
        payload.put("title", session.getTitle());
        payload.put("modelProfile", session.getModelProfile());
        payload.put("propertySnapshot", session.getPropertySnapshot());
        payload.put("createdAt", session.getCreatedAt());
        payload.put("updatedAt", session.getUpdatedAt());
        payload.put("messages", messages);
        return payload;
    }

    private Map<String, Object> messagePayload(PropertyChatMessageEntity message) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("id", String.valueOf(message.getId()));
        payload.put("role", message.getRole());
        payload.put("content", message.getContent());
        payload.put("citations", message.getCitations());
        payload.put("toolTrace", message.getToolTrace());
        payload.put("render", message.getRender());
        payload.put("createdAt", message.getCreatedAt());
        return payload;
    }

    private String chatTitle(String question) {
        var text = question.replaceAll("\\s+", " ").trim();
        return text.length() > 24 ? text.substring(0, 24) + "..." : text;
    }
}
