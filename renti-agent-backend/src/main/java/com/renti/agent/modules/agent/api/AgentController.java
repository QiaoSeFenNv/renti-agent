package com.renti.agent.modules.agent.api;

import java.util.Map;

import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import com.renti.agent.common.annotation.CurrentUser;
import com.renti.agent.modules.agent.application.AgentSearchService;
import com.renti.agent.modules.agent.application.PropertyChatService;
import com.renti.agent.modules.agent.application.PropertyInsightService;
import com.renti.agent.modules.auth.application.UserPrincipal;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * AI Agent 接入层：rental-search / property-insight / property-chat（契约 §C）。
 */
@Slf4j
@RestController
@RequestMapping("/api/agent")
@RequiredArgsConstructor
public class AgentController {

    private final AgentSearchService agentSearchService;
    private final PropertyInsightService propertyInsightService;
    private final PropertyChatService propertyChatService;

    @PostMapping("/rental-search")
    public Map<String, Object> rentalSearch(
            @CurrentUser UserPrincipal user,
            @RequestBody(required = false) Map<String, Object> payload) {
        log.info("agent rental-search userId={}", user.id());
        return agentSearchService.rentalSearch(user.id(), payload == null ? Map.of() : payload);
    }

    /** 流式租房搜索：meta 事件先上推荐列表，content/final 流式补总结（契约 §C 的 SSE 变体）。 */
    @PostMapping(value = "/rental-search-stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter rentalSearchStream(
            @CurrentUser UserPrincipal user,
            @RequestBody(required = false) Map<String, Object> payload) {
        log.info("agent rental-search stream userId={}", user.id());
        return agentSearchService.rentalSearchStream(user.id(), payload == null ? Map.of() : payload);
    }

    @PostMapping("/property-insight")
    public Map<String, Object> propertyInsight(
            @CurrentUser UserPrincipal user,
            @RequestBody(required = false) Map<String, Object> payload) {
        log.info("agent property-insight userId={}", user.id());
        return propertyInsightService.insight(user.id(), payload == null ? Map.of() : payload);
    }

    @PostMapping(value = "/property-insight-stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter propertyInsightStream(
            @CurrentUser UserPrincipal user,
            @RequestBody(required = false) Map<String, Object> payload) {
        log.info("agent property-insight stream userId={}", user.id());
        return propertyInsightService.insightStream(user.id(), payload == null ? Map.of() : payload);
    }

    @GetMapping("/property-chat/sessions")
    public Map<String, Object> chatSessions(
            @CurrentUser UserPrincipal user,
            @RequestParam(name = "listingId", required = false, defaultValue = "") String listingId) {
        return propertyChatService.sessionsPayload(user.id(), listingId);
    }

    @PostMapping("/property-chat/sessions")
    public Map<String, Object> createChatSession(
            @CurrentUser UserPrincipal user,
            @RequestBody(required = false) Map<String, Object> payload) {
        return propertyChatService.createSession(user.id(), payload == null ? Map.of() : payload);
    }

    @PostMapping("/property-chat/sessions/{sessionId}/messages")
    public Map<String, Object> sendChatMessage(
            @CurrentUser UserPrincipal user,
            @PathVariable long sessionId,
            @RequestBody(required = false) Map<String, Object> payload) {
        log.info("agent property-chat message userId={} sessionId={}", user.id(), sessionId);
        return propertyChatService.sendMessage(user.id(), sessionId, payload == null ? Map.of() : payload);
    }

    @PostMapping(value = "/property-chat/sessions/{sessionId}/messages-stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter sendChatMessageStream(
            @CurrentUser UserPrincipal user,
            @PathVariable long sessionId,
            @RequestBody(required = false) Map<String, Object> payload) {
        log.info("agent property-chat stream userId={} sessionId={}", user.id(), sessionId);
        return propertyChatService.sendMessageStream(user.id(), sessionId, payload == null ? Map.of() : payload);
    }

    @DeleteMapping("/property-chat/sessions")
    public Map<String, Object> clearChatSessions(
            @CurrentUser UserPrincipal user,
            @RequestParam(name = "listingId", required = false, defaultValue = "") String listingId) {
        return propertyChatService.clearSessions(user.id(), listingId);
    }
}
