package com.renti.agent.infrastructure.client;

import java.util.List;

import com.renti.agent.common.exception.BusinessException;
import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

/**
 * 平台 LLM 客户端：从配置中心读取 provider/key/baseUrl/模型，经 {@link LlmGateway} 调用，
 * 管理端修改后即刻生效。类名保留 DeepSeekClient 以兼容既有引用。
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class DeepSeekClient {

    private final IntegrationSettingsService settings;
    private final LlmGateway llmGateway;

    /** 一条对话消息 */
    public record ChatMessage(String role, String content) {

        public static ChatMessage system(String content) {
            return new ChatMessage("system", content);
        }

        public static ChatMessage user(String content) {
            return new ChatMessage("user", content);
        }
    }

    /** 是否已配置可用的 API Key */
    public boolean isConfigured() {
        return !settings.llm().apiKey().isBlank();
    }

    /**
     * 同步对话补全，返回首个 choice 的文本内容。
     *
     * @throws BusinessException 上游失败或未配置时抛出（调用方决定是否降级）
     */
    @SuppressWarnings("unchecked")
    public String chat(List<ChatMessage> messages, double temperature) {
        var llm = settings.llm();
        if (llm.apiKey().isBlank()) {
            throw BusinessException.upstream("平台 LLM API Key 未配置。");
        }
        return llmGateway.chat(
                new LlmGateway.LlmEndpoint(llm.provider(), llm.baseUrl(), llm.apiKey(), llm.chatModel(), llm.timeoutSeconds()),
                messages, temperature);
    }

    /** 平台配置 + 指定模型（按用途/档位选模） */
    public String chatWithModel(String model, List<ChatMessage> messages, double temperature) {
        var llm = settings.llm();
        if (llm.apiKey().isBlank()) {
            throw BusinessException.upstream("平台 LLM API Key 未配置。");
        }
        var chosen = model == null || model.isBlank() ? llm.chatModel() : model;
        return llmGateway.chat(
                new LlmGateway.LlmEndpoint(llm.provider(), llm.baseUrl(), llm.apiKey(), chosen, llm.timeoutSeconds()),
                messages, temperature);
    }

    /**
     * 指定端点/Key/模型的对话补全（provider 默认 openai 兼容），供用户自备 LLM 场景复用。
     */
    public String chatWith(String provider, String baseUrl, String apiKey, String model, double timeoutSeconds,
                           List<ChatMessage> messages, double temperature) {
        return llmGateway.chat(new LlmGateway.LlmEndpoint(provider, baseUrl, apiKey, model, timeoutSeconds), messages, temperature);
    }

    public String chatWith(String baseUrl, String apiKey, String model, double timeoutSeconds,
                           List<ChatMessage> messages, double temperature) {
        return chatWith("openai", baseUrl, apiKey, model, timeoutSeconds, messages, temperature);
    }
}
