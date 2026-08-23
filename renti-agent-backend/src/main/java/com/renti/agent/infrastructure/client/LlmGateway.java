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
 *   <li>openai —— OpenAI 兼容 /chat/completions（DeepSeek、通义、智谱、Kimi、豆包、硅基、各类中转网关）；</li>
 *   <li>openai-responses —— OpenAI Responses API /v1/responses；</li>
 *   <li>anthropic —— Anthropic /v1/messages（x-api-key + anthropic-version，system 单独字段）；</li>
 *   <li>gemini —— Google Gemini generateContent（x-goog-api-key，模型名拼进路径）；</li>
 *   <li>azure —— Azure OpenAI deployments/{model}/chat/completions（api-key 头 + api-version 查询参）；</li>
 *   <li>ollama —— Ollama 本地 /api/chat（无鉴权，model + messages）。</li>
 * </ul>
 * 未来接入新格式只需在此扩展，业务层（DeepSeekClient/桥接/解析服务）无感。</p>
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class LlmGateway {

    /** Azure OpenAI 默认 API 版本（用户在 baseUrl 覆盖时仍以此为准） */
    private static final String AZURE_API_VERSION = "2024-10-21";

    /** 一个可调用的 LLM 端点 */
    public record LlmEndpoint(String provider, String baseUrl, String apiKey, String model, double timeoutSeconds,
                              int maxTokens) {

        /** 兼容旧调用：不指定 maxTokens（0 = 用各协议默认） */
        public LlmEndpoint(String provider, String baseUrl, String apiKey, String model, double timeoutSeconds) {
            this(provider, baseUrl, apiKey, model, timeoutSeconds, 0);
        }

        /** 归一化后的协议标识，未知一律按 openai 兼容处理（向后兼容） */
        public String protocol() {
            var raw = provider == null ? "" : provider.trim().toLowerCase();
            return switch (raw) {
                case "anthropic", "gemini", "azure", "ollama", "openai-responses" -> raw;
                default -> "openai";
            };
        }

        public boolean anthropic() {
            return "anthropic".equals(protocol());
        }
    }

    private final HttpClientFactory httpClientFactory;

    @SuppressWarnings("unchecked")
    public String chat(LlmEndpoint endpoint, List<DeepSeekClient.ChatMessage> messages, double temperature) {
        var protocol = endpoint.protocol();
        // Ollama 本地不要求 Key；其余协议必须有 Key
        if (!"ollama".equals(protocol) && (endpoint.apiKey() == null || endpoint.apiKey().isBlank())) {
            throw BusinessException.upstream("LLM API Key 未配置。");
        }
        long started = System.currentTimeMillis();
        try {
            var content = switch (protocol) {
                case "anthropic" -> chatAnthropic(endpoint, messages, temperature);
                case "gemini" -> chatGemini(endpoint, messages, temperature);
                case "azure" -> chatAzure(endpoint, messages, temperature);
                case "ollama" -> chatOllama(endpoint, messages, temperature);
                case "openai-responses" -> chatOpenAiResponses(endpoint, messages, temperature);
                default -> chatOpenAi(endpoint, messages, temperature);
            };
            log.info("LLM chat ok, provider={}, model={}, durationMs={}",
                    protocol, endpoint.model(), System.currentTimeMillis() - started);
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
        var body = new LinkedHashMap<String, Object>();
        body.put("model", endpoint.model());
        body.put("messages", messages);
        body.put("temperature", temperature);
        body.put("stream", false);
        if (endpoint.maxTokens() > 0) {
            body.put("max_tokens", endpoint.maxTokens());
        }
        Map<String, Object> response = client.post()
                .uri("/chat/completions")
                .header("Authorization", "Bearer " + endpoint.apiKey())
                .contentType(MediaType.APPLICATION_JSON)
                .body(body)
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

    /**
     * OpenAI Responses API（/v1/responses）：将 messages 转换为 input 数组，
     * 响应从 output[].content[].text 提取文本。与 /chat/completions 格式不同，
     * 但 Authorization 鉴权方式相同。
     */
    @SuppressWarnings("unchecked")
    private String chatOpenAiResponses(LlmEndpoint endpoint, List<DeepSeekClient.ChatMessage> messages, double temperature) {
        var client = httpClientFactory.create(endpoint.baseUrl(), "", endpoint.timeoutSeconds());
        Map<String, Object> response = client.post()
                .uri("/v1/responses")
                .header("Authorization", "Bearer " + endpoint.apiKey())
                .contentType(MediaType.APPLICATION_JSON)
                .body(Map.of(
                        "model", endpoint.model(),
                        "input", messages,
                        "temperature", temperature,
                        "stream", false,
                        "max_output_tokens", endpoint.maxTokens() > 0 ? endpoint.maxTokens() : 4096))
                .retrieve()
                .body(Map.class);
        if (response == null) {
            throw BusinessException.upstream("LLM 返回为空。");
        }
        var output = (List<Map<String, Object>>) (response.get("output") instanceof List<?> l ? l : List.of());
        for (var item : output) {
            var content = (List<Map<String, Object>>) (item.get("content") instanceof List<?> l ? l : List.of());
            for (var part : content) {
                if ("output_text".equals(part.get("type")) && part.get("text") instanceof String text) {
                    return text;
                }
            }
        }
        throw BusinessException.upstream("LLM Responses API 返回为空。");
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
        body.put("max_tokens", endpoint.maxTokens() > 0 ? endpoint.maxTokens() : 4096);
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

    /**
     * Google Gemini generateContent：Key 走 x-goog-api-key 头，模型名拼进路径。
     * contents 结构为 {role, parts:[{text}]}，role 用 user/model；system 指令走 systemInstruction。
     */
    @SuppressWarnings("unchecked")
    private String chatGemini(LlmEndpoint endpoint, List<DeepSeekClient.ChatMessage> messages, double temperature) {
        var systemParts = new ArrayList<String>();
        var contents = new ArrayList<Map<String, Object>>();
        for (var message : messages) {
            if ("system".equals(message.role())) {
                systemParts.add(message.content());
            } else {
                // Gemini 仅认 user / model 两种角色，assistant 归为 model
                var role = "assistant".equals(message.role()) ? "model" : "user";
                contents.add(Map.of("role", role, "parts", List.of(Map.of("text", message.content()))));
            }
        }
        var body = new LinkedHashMap<String, Object>();
        body.put("contents", contents);
        var generationConfig = new LinkedHashMap<String, Object>();
        generationConfig.put("temperature", temperature);
        if (endpoint.maxTokens() > 0) {
            generationConfig.put("maxOutputTokens", endpoint.maxTokens());
        }
        body.put("generationConfig", generationConfig);
        if (!systemParts.isEmpty()) {
            body.put("systemInstruction", Map.of("parts", List.of(Map.of("text", String.join("\n", systemParts)))));
        }

        var client = httpClientFactory.create(endpoint.baseUrl(), "", endpoint.timeoutSeconds());
        Map<String, Object> response = client.post()
                .uri("/models/" + endpoint.model() + ":generateContent")
                .header("x-goog-api-key", endpoint.apiKey())
                .contentType(MediaType.APPLICATION_JSON)
                .body(body)
                .retrieve()
                .body(Map.class);
        if (response == null || !(response.get("candidates") instanceof List<?> candidates) || candidates.isEmpty()) {
            throw BusinessException.upstream("LLM 返回为空。");
        }
        var text = new StringBuilder();
        for (var candidate : candidates) {
            if (candidate instanceof Map<?, ?> map && map.get("content") instanceof Map<?, ?> contentMap
                    && contentMap.get("parts") instanceof List<?> parts) {
                for (var part : parts) {
                    if (part instanceof Map<?, ?> p && p.get("text") instanceof String t) {
                        text.append(t);
                    }
                }
            }
        }
        return text.toString();
    }

    /**
     * Azure OpenAI：路径 openai/deployments/{model}/chat/completions，鉴权用 api-key 头，
     * 必带 api-version 查询参。模型名在此协议下即 deployment 名。
     */
    @SuppressWarnings("unchecked")
    private String chatAzure(LlmEndpoint endpoint, List<DeepSeekClient.ChatMessage> messages, double temperature) {
        var client = httpClientFactory.create(endpoint.baseUrl(), "", endpoint.timeoutSeconds());
        var body = new LinkedHashMap<String, Object>();
        body.put("messages", messages);
        body.put("temperature", temperature);
        body.put("stream", false);
        if (endpoint.maxTokens() > 0) {
            body.put("max_tokens", endpoint.maxTokens());
        }
        Map<String, Object> response = client.post()
                .uri(uriBuilder -> uriBuilder
                        .path("/openai/deployments/" + endpoint.model() + "/chat/completions")
                        .queryParam("api-version", AZURE_API_VERSION)
                        .build())
                .header("api-key", endpoint.apiKey())
                .contentType(MediaType.APPLICATION_JSON)
                .body(body)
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

    /**
     * Ollama 本地：/api/chat，无鉴权，body 含 model + messages + stream=false。
     * 兼容 OpenAI 风格的 role（system/user/assistant）。
     */
    @SuppressWarnings("unchecked")
    private String chatOllama(LlmEndpoint endpoint, List<DeepSeekClient.ChatMessage> messages, double temperature) {
        var client = httpClientFactory.create(endpoint.baseUrl(), "", endpoint.timeoutSeconds());
        var options = new LinkedHashMap<String, Object>();
        options.put("temperature", temperature);
        if (endpoint.maxTokens() > 0) {
            options.put("num_predict", endpoint.maxTokens());
        }
        Map<String, Object> response = client.post()
                .uri("/api/chat")
                .contentType(MediaType.APPLICATION_JSON)
                .body(Map.of(
                        "model", endpoint.model(),
                        "messages", messages,
                        "stream", false,
                        "options", options))
                .retrieve()
                .body(Map.class);
        if (response == null) {
            throw BusinessException.upstream("LLM 返回为空。");
        }
        var message = (Map<String, Object>) response.get("message");
        var content = message == null ? null : String.valueOf(message.get("content"));
        return content == null || "null".equals(content) ? "" : content;
    }
}
