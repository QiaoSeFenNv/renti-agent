package com.renti.agent.modules.platform.api;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.renti.agent.common.annotation.CurrentAdmin;
import com.renti.agent.infrastructure.client.JinaEmbeddingClient;
import com.renti.agent.infrastructure.client.MapProviderRouter;
import com.renti.agent.infrastructure.client.RerankClient;
import com.renti.agent.infrastructure.client.AmapClient;
import com.renti.agent.infrastructure.client.TiandituClient;
import com.renti.agent.modules.auth.application.AdminPrincipal;
import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import com.renti.agent.infrastructure.client.HttpClientFactory;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 接口提供商页：剩余三类外部能力（嵌入 / 重排 / 地图）的连通性测试。
 * LLM 配置池测试见 LlmPoolTestController，搜索见 SearchAdminController——前端直接复用现有端点。
 */
@Slf4j
@RestController
@RequestMapping("/api/admin/system-integrations")
@RequiredArgsConstructor
public class ProviderTestController {

    private final JinaEmbeddingClient jinaEmbeddingClient;
    private final RerankClient rerankClient;
    private final MapProviderRouter mapRouter;
    private final AmapClient amapClient;
    private final TiandituClient tiandituClient;
    private final IntegrationSettingsService integrationSettings;
    private final HttpClientFactory httpClientFactory;
    private final ObjectMapper objectMapper;

    /** 嵌入测试：逐个探活池内渠道（每个号独立发一次最小嵌入），返回可用性、向量维数、延迟 */
    @PostMapping("/embedding-test")
    public Map<String, Object> embeddingTest(@CurrentAdmin AdminPrincipal admin) {
        var rows = jinaEmbeddingClient.probeProviders();
        var okCount = rows.stream().filter(r -> Boolean.TRUE.equals(r.get("ok"))).count();
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("results", rows);
        body.put("summary", rows.isEmpty()
                ? "嵌入池为空，请先在下方添加渠道。"
                : "已测试 " + rows.size() + " 个嵌入渠道，" + okCount + " 个可用。");
        return body;
    }

    /** 重排测试：逐个探活池内渠道（每个号独立发一次最小重排），返回可用性、score 数、延迟 */
    @PostMapping("/rerank-test")
    public Map<String, Object> rerankTest(@CurrentAdmin AdminPrincipal admin) {
        var rows = rerankClient.probeProviders();
        var okCount = rows.stream().filter(r -> Boolean.TRUE.equals(r.get("ok"))).count();
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("results", rows);
        body.put("summary", rows.isEmpty()
                ? "重排池为空，请先在下方添加渠道。"
                : "已测试 " + rows.size() + " 个重排渠道，" + okCount + " 个可用。");
        return body;
    }

    /** 地图测试：逐个 geocode 探活（有缓存走缓存），返回各家可用性、坐标、延迟 */
    @PostMapping("/map-test")
    public Map<String, Object> mapTest(@CurrentAdmin AdminPrincipal admin) {
        var rows = new java.util.ArrayList<Map<String, Object>>();
        for (var provider : List.<com.renti.agent.infrastructure.client.MapProvider>of(tiandituClient, amapClient)) {
            var row = new LinkedHashMap<String, Object>();
            row.put("name", provider.name());
            row.put("available", provider.available());
            var startedAt = System.nanoTime();
            try {
                if (!provider.available()) {
                    row.put("ok", false);
                    row.put("error", "未配置 Key / 不可用");
                } else {
                    var result = mapRouter.geocode("陆家嘴", "上海");
                    if (result.isSuccess()) {
                        row.put("ok", true);
                        row.put("source", result.dataMap().get("source"));
                    } else {
                        row.put("ok", false);
                        row.put("status", result.status());
                        row.put("message", result.message());
                    }
                }
            } catch (RuntimeException exception) {
                row.put("ok", false);
                row.put("error", snippet(exception.getMessage()));
            }
            row.put("latencyMs", (System.nanoTime() - startedAt) / 1_000_000);
            rows.add(row);
        }
        var okCount = rows.stream().filter(r -> Boolean.TRUE.equals(r.get("ok"))).count();
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("results", rows);
        body.put("summary", "已测试 " + rows.size() + " 个地图渠道，" + okCount + " 个可用。");
        return body;
    }

    /** 识图测试：遍历 vision 号池，每个号发一次简单 chat/completions 探活 */
    @PostMapping("/vision-test")
    public Map<String, Object> visionTest(@CurrentAdmin AdminPrincipal admin) {
        var providers = integrationSettings.visionProviders();
        var rows = new java.util.ArrayList<Map<String, Object>>();
        for (var p : providers) {
            var row = new LinkedHashMap<String, Object>();
            row.put("name", p.name());
            row.put("model", p.model());
            var startedAt = System.nanoTime();
            try {
                var client = httpClientFactory.create(p.baseUrl(), "", p.timeoutSeconds());
                var request = new LinkedHashMap<String, Object>();
                request.put("model", p.model());
                // 识图模型需要 image 内容，送一个 1x1 透明像素 base64 避免被拒
                var tinyPixel = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
                request.put("messages", List.of(Map.of("role", "user", "content", List.of(
                        Map.of("type", "text", "text", "respond with OK"),
                        Map.of("type", "image_url", "image_url", Map.of("url", tinyPixel))))));
                request.put("max_tokens", 10);
                var response = client.post()
                        .uri("/chat/completions")
                        .header("Authorization", "Bearer " + p.apiKey())
                        .contentType(org.springframework.http.MediaType.APPLICATION_JSON)
                        .body(request)
                        .retrieve()
                        .body(Map.class);
                var ok = response != null && response.get("choices") instanceof List<?> cl && !cl.isEmpty();
                row.put("ok", ok);
                if (!ok) row.put("error", "响应异常");
            } catch (Exception e) {
                row.put("ok", false);
                row.put("error", snippet(e.getMessage()));
            }
            row.put("latencyMs", (System.nanoTime() - startedAt) / 1_000_000);
            rows.add(row);
        }
        var okCount = rows.stream().filter(r -> Boolean.TRUE.equals(r.get("ok"))).count();
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("results", rows);
        body.put("summary", "已测试 " + rows.size() + " 个识图号，" + okCount + " 个可用。");
        return body;
    }

    private static String snippet(String text) {
        var clean = text == null ? "" : text.strip();
        return clean.length() > 200 ? clean.substring(0, 200) : clean;
    }
}