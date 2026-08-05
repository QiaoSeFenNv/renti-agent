package com.renti.agent.infrastructure.client;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.renti.agent.common.exception.BusinessException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;

/**
 * LLM 协议网关：屏蔽上游 API 格式差异，统一 chat(endpoint, messages, temperature) → 文本。
 *
 * <p>provider 支持：
 * <ul>
 *   <li>openai —— OpenAI 兼容 /chat/completions（DeepSeek、OpenCode Zen、各类中转网关）；</li>
 *   <li>anthropic —— Anthropic /v1/messages（x-api-key + anthropic-version，system 单独字段）。</li>
 * </ul>
 * 未来接入新格式只需在此扩展，业务层（DeepSeekClient/桥接/解析服务）无感。</p>
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class LlmGateway {

    /** 一个可调用的 LLM 端点 */
    public record LlmEndpoint(String provider, String baseUrl, String apiKey, String model, double timeoutSeconds) {

        public boolean anthropic() {
            return "anthropic".equalsIgnoreCase(provider == null ? "" : provider.trim());
        }
    }

    private final HttpClientFactory httpClientFactory;

    @SuppressWarnings("unchecked")
    public String chat(LlmEndpoint endpoint, List<DeepSeekClient.ChatMessage> messages, double temperature) {
        if (endpoint.apiKey() == null || endpoint.apiKey().isBlank()) {
            throw BusinessException.upstream("LLM API Key 未配置。");
        }
        long started = System.currentTimeMillis();
        try {
            var content = endpoint.anthropic()
                    ? chatAnthropic(endpoint, messages, temperature)
                    : chatOpenAi(endpoint, messages, temperature);
            log.info("LLM chat ok, provider={}, model={}, durationMs={}",
                    endpoint.anthropic() ? "anthropic" : "openai", endpoint.model(), System.currentTimeMillis() - started);
            return content;
        } catch (BusinessException exception) {
            throw exception;
        } catch (Exception exception) {
            log.warn("LLM chat failed after {}ms (model={}): {}", System.currentTimeMillis() - started,
                    endpoint.model(), exception.getMessage());
            throw BusinessException.upstream("LLM 调用失败：" + exception.getMessage());
        }
    }

    @SuppressWarnings("unchecked")
    private String chatOpenAi(LlmEndpoint endpoint, List<DeepSeekClient.ChatMessage> messages, double temperature) {
        var client = httpClientFactory.create(endpoint.baseUrl(), "", endpoint.timeoutSeconds());
        Map<String, Object> response = client.post()
                .uri("/chat/completions")
                .header("Authorization", "Bearer " + endpoint.apiKey())
                .contentType(MediaType.APPLICATION_JSON)
                .body(Map.of(
                        "model", endpoint.model(),
                        "messages", messages,
                        "temperature", temperature,
                        "stream", false))
                .retrieve()
                .body(Map.class);
        var choices = (List<Map<String, Object>>) (response == null ? List.of() : response.getOrDefault("choices", List.of()));
        if (choices.isEmpty()) {
            throw BusinessException.upstream("LLM 返回为空。");
        }
        var message = (Map<String, Object>) choices.getFirst().get("message");
        var content = message == null ? null : String.valueOf(message.get("content"));
        return content == null || "null".equals(content) ? "" : content;
    }

    @SuppressWarnings("unchecked")
    private String chatAnthropic(LlmEndpoint endpoint, List<DeepSeekClient.ChatMessage> messages, double temperature) {
        // system 消息在 Anthropic 协议里是独立字段；user/assistant 保序传递
        var systemParts = new ArrayList<String>();
        var turns = new ArrayList<Map<String, Object>>();
        for (var message : messages) {
            if ("system".equals(message.role())) {
                systemParts.add(message.content());
            } else {
                turns.add(Map.of("role", message.role(), "content", message.content()));
            }
        }
        var body = new LinkedHashMap<String, Object>();
        body.put("model", endpoint.model());
        body.put("max_tokens", 4096);
        body.put("temperature", temperature);
        if (!systemParts.isEmpty()) {
            body.put("system", String.join("\n", systemParts));
        }
        body.put("messages", turns);

        var client = httpClientFactory.create(endpoint.baseUrl(), "", endpoint.timeoutSeconds());
        Map<String, Object> response = client.post()
                .uri("/v1/messages")
                .header("x-api-key", endpoint.apiKey())
                .header("anthropic-version", "2023-06-01")
                .contentType(MediaType.APPLICATION_JSON)
                .body(body)
                .retrieve()
                .body(Map.class);
        if (response == null || !(response.get("content") instanceof List<?> blocks) || blocks.isEmpty()) {
            throw BusinessException.upstream("LLM 返回为空。");
        }
        var text = new StringBuilder();
        for (var block : blocks) {
            if (block instanceof Map<?, ?> map && "text".equals(String.valueOf(map.get("type")))) {
                text.append(map.get("text"));
            }
        }
        return text.toString();
    }
}
