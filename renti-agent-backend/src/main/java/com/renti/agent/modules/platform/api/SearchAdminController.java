package com.renti.agent.modules.platform.api;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Map;

import com.renti.agent.common.annotation.CurrentAdmin;
import com.renti.agent.modules.auth.application.AdminPrincipal;
import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import com.renti.agent.modules.platform.application.IntegrationSettingsService.SearchEngine;
import com.renti.agent.modules.platform.application.IntegrationSettingsService.SearchSettings;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 搜索引擎连通性测试：逐引擎用固定测试查询探活，返回是否可用/延迟/结果条数。
 * 响应不含 apiKey。用于后台「搜索引擎」分区保存后确认每把 key 都真的能用。
 *
 * <p>注意：这里是从 JVM 直接发请求做探活；真正的搜索由 Python 用 curl_cffi 发出
 * （过 Cloudflare 等风控）。个别网络下 JVM 握手可能被掐断而 Python 不受影响——
 * 若测试报失败但实际搜索正常，以实际聊天搜索结果为准。</p>
 */
@Slf4j
@RestController
@RequestMapping("/api/admin/system-integrations")
@RequiredArgsConstructor
public class SearchAdminController {

    private static final String TEST_QUERY = "上海 租房 测试";

    private final IntegrationSettingsService integrationSettings;
    private final ObjectMapper objectMapper;
    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .build();

    @PostMapping("/search-test")
    public Map<String, Object> test(@CurrentAdmin AdminPrincipal admin) {
        SearchSettings config = integrationSettings.search();
        var rows = new ArrayList<Map<String, Object>>();
        for (SearchEngine engine : config.engines()) {
            rows.add(probe(engine));
        }
        var okCount = rows.stream().filter(row -> Boolean.TRUE.equals(row.get("ok"))).count();
        log.info("Admin {} tested search engines: {}/{} usable", admin.username(), okCount, rows.size());

        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("results", rows);
        body.put("summary", config.engines().isEmpty()
                ? "未配置任何搜索引擎，搜索工具当前禁用（聊天页「联网查询」开关不会生效）。"
                : "已测试 " + rows.size() + " 个引擎，" + okCount + " 个可用。");
        return body;
    }

    private Map<String, Object> probe(SearchEngine engine) {
        var row = new LinkedHashMap<String, Object>();
        row.put("name", engine.name());
        row.put("provider", engine.provider());
        var startedAt = System.nanoTime();
        try {
            int count = switch (engine.provider().toLowerCase()) {
                case "langsearch" -> probeLangsearch(engine);
                case "tavily" -> probeTavily(engine);
                default -> throw new IllegalStateException("未知 provider: " + engine.provider());
            };
            row.put("ok", true);
            row.put("results", count);
        } catch (Exception exception) {
            row.put("ok", false);
            row.put("error", snippet(exception.getMessage()));
        }
        row.put("latencyMs", (System.nanoTime() - startedAt) / 1_000_000);
        return row;
    }

    private int probeLangsearch(SearchEngine engine) throws Exception {
        var endpoint = engine.endpoint().isBlank() ? "https://api.langsearch.com/v1/web-search" : engine.endpoint();
        var body = objectMapper.writeValueAsBytes(Map.of("query", TEST_QUERY, "count", 1, "summary", false));
        var request = HttpRequest.newBuilder(URI.create(endpoint))
                .timeout(Duration.ofSeconds(15))
                .header("Authorization", "Bearer " + engine.apiKey())
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArray(body))
                .build();
        var response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() != 200) {
            throw new IllegalStateException("HTTP " + response.statusCode());
        }
        var pages = objectMapper.readTree(response.body()).path("data").path("webPages").path("value");
        return pages.isArray() ? pages.size() : 0;
    }

    private int probeTavily(SearchEngine engine) throws Exception {
        var endpoint = engine.endpoint().isBlank() ? "https://api.tavily.com/search" : engine.endpoint();
        var body = objectMapper.writeValueAsBytes(Map.of(
                "api_key", engine.apiKey(),
                "query", TEST_QUERY,
                "max_results", 1,
                "search_depth", "basic"));
        var request = HttpRequest.newBuilder(URI.create(endpoint))
                .timeout(Duration.ofSeconds(15))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArray(body))
                .build();
        var response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() != 200) {
            throw new IllegalStateException("HTTP " + response.statusCode());
        }
        var results = objectMapper.readTree(response.body()).path("results");
        return results.isArray() ? results.size() : 0;
    }

    private static String snippet(String text) {
        var clean = text == null ? "" : text.strip();
        return clean.length() > 200 ? clean.substring(0, 200) : clean;
    }
}
