package com.renti.agent.modules.platform.api;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.renti.agent.common.annotation.CurrentAdmin;
import com.renti.agent.infrastructure.client.DeepSeekClient;
import com.renti.agent.infrastructure.client.LlmGateway;
import com.renti.agent.modules.auth.application.AdminPrincipal;
import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * LLM 配置池连通性测试：逐个调用池内端点做最小对话探活，返回每个端点是否可用。
 * 用于配置页保存后确认「降级链上每一环都真的能打通」，避免故障时才发现备用端点也是坏的。
 */
@Slf4j
@RestController
@RequestMapping("/api/admin/system-integrations")
@RequiredArgsConstructor
public class LlmPoolTestController {

    /** 最小探活提示：只要模型回一个字就算通 */
    private static final List<DeepSeekClient.ChatMessage> PING = List.of(
            DeepSeekClient.ChatMessage.user("ping"));

    private final IntegrationSettingsService integrationSettings;
    private final LlmGateway llmGateway;

    @PostMapping("/llm-test")
    public Map<String, Object> test(@CurrentAdmin AdminPrincipal admin) {
        var chain = integrationSettings.llmProviders();
        var rows = new ArrayList<Map<String, Object>>();
        for (var member : chain) {
            var row = new LinkedHashMap<String, Object>();
            row.put("name", member.name());
            row.put("baseUrl", member.baseUrl());
            row.put("chatModel", member.chatModel());
            var startedAt = System.nanoTime();
            try {
                var reply = llmGateway.chat(new LlmGateway.LlmEndpoint(member.provider(), member.baseUrl(),
                        member.apiKey(), member.chatModel(), member.timeoutSeconds()), PING, 0.0);
                row.put("ok", true);
                row.put("reply", snippet(reply));
            } catch (RuntimeException exception) {
                row.put("ok", false);
                row.put("error", snippet(exception.getMessage()));
            }
            row.put("latencyMs", (System.nanoTime() - startedAt) / 1_000_000);
            rows.add(row);
        }
        log.info("Admin {} tested LLM pool: {} endpoint(s)", admin.username(), rows.size());
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("results", rows);
        body.put("summary", chain.isEmpty()
                ? "配置池为空（当前回落单端点配置）。"
                : "已测试 " + rows.size() + " 个端点，"
                        + rows.stream().filter(row -> Boolean.TRUE.equals(row.get("ok"))).count() + " 个可用。");
        return body;
    }

    private static String snippet(String text) {
        var clean = text == null ? "" : text.strip();
        return clean.length() > 200 ? clean.substring(0, 200) : clean;
    }
}
