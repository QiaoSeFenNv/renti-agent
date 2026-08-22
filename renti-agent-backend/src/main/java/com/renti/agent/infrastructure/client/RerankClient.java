package com.renti.agent.infrastructure.client;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;

/**
 * 候选重排序客户端：调用配置的重排序 API（jina-reranker 风格 POST {url}/rerank）。
 * 用于替代/优先于 LLM 重排；未配置时返回空 map（调用方降级 LLM）。
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class RerankClient {

    private static final String BROWSER_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36";

    private final HttpClientFactory httpClientFactory;
    private final IntegrationSettingsService settings;
    private final CurlHelperRelay relay;

    /** 是否已配置重排序服务（仅依赖 rerankProviders 池） */
    public boolean configured() {
        var rag = settings.rag();
        return rag.rerankProviders() != null && !rag.rerankProviders().isEmpty();
    }

    /**
     * 调用重排序接口（按 rerankProviders 顺序依次尝试，任一成功即返回）。
     *
     * @return {results:[{index,relevance_score,document}]} 或空 map（未配置 / 失败）
     */
    @SuppressWarnings("unchecked")
    public Map<String, Object> rerank(String query, List<String> documents, int topN) {
        if (query == null || documents == null || documents.isEmpty()) {
            return Map.of();
        }
        var rag = settings.rag();
        var providers = rag.rerankProviders();
        if (providers == null || providers.isEmpty()) {
            return Map.of();
        }
        for (var raw : providers) {
            if (!(raw instanceof Map<?, ?>)) {
                continue;
            }
            var pm = (Map<String, Object>) raw;
            var url = pm.get("url") == null ? "" : String.valueOf(pm.get("url")).strip();
            var apiKey = pm.get("apiKey") == null ? "" : String.valueOf(pm.get("apiKey")).strip();
            var model = pm.get("model") == null ? "" : String.valueOf(pm.get("model")).strip();
            if (url.isEmpty() || apiKey.isEmpty() || model.isEmpty()) {
                continue;
            }
            var result = callRerank(url, apiKey, model, query, documents, topN);
            if (!result.isEmpty()) {
                return result;
            }
        }
        return Map.of();
    }

    private Map<String, Object> callRerank(String url, String apiKey, String model,
                                           String query, List<String> documents, int topN) {
        try {
            var rag = settings.rag();
            var body = new LinkedHashMap<String, Object>();
            body.put("model", model);
            body.put("query", query);
            body.put("documents", documents);
            body.put("top_n", Math.max(1, topN));
            Map<String, Object> response;
            if (relay.enabled()) {
                // 中继用 Chrome TLS 指纹访问 Cloudflare 保护的网关，绕过 JVM JA3 拦截
                response = relay.forward("rerank", rerankUrl(url), apiKey, body, rag.timeoutSeconds());
            } else {
                var client = httpClientFactory.create(rerankUrl(url), rag.proxyUrl(), rag.timeoutSeconds());
                response = client.post()
                        .header("Authorization", "Bearer " + apiKey)
                        .header("User-Agent", BROWSER_UA)
                        .contentType(MediaType.APPLICATION_JSON)
                        .body(body)
                        .retrieve()
                        .body(Map.class);
            }
            return response == null ? Map.of() : response;
        } catch (Exception exception) {
            log.warn("Rerank API failed: {}", exception.getMessage());
            return Map.of();
        }
    }

    /**
     * 逐个探活池内渠道（管理端「测试连通」用）：每个渠道独立发一次最小重排，
     * 返回每环的可用性与延迟，不触发降级链。
     */
    public List<Map<String, Object>> probeProviders() {
        var rows = new java.util.ArrayList<Map<String, Object>>();
        var providers = settings.rag().rerankProviders();
        if (providers == null) {
            return rows;
        }
        for (var raw : providers) {
            if (!(raw instanceof Map<?, ?>)) {
                continue;
            }
            var pm = (Map<String, Object>) raw;
            var url = pm.get("url") == null ? "" : String.valueOf(pm.get("url")).strip();
            var apiKey = pm.get("apiKey") == null ? "" : String.valueOf(pm.get("apiKey")).strip();
            var model = pm.get("model") == null ? "" : String.valueOf(pm.get("model")).strip();
            var row = new LinkedHashMap<String, Object>();
            row.put("name", model.isBlank() ? url : model);
            row.put("url", url);
            var startedAt = System.nanoTime();
            try {
                if (url.isEmpty() || apiKey.isEmpty() || model.isEmpty()) {
                    throw new IllegalStateException("配置不完整（URL / API Key / 模型存在缺失）");
                }
                var result = callRerank(url, apiKey, model, "上海租房", List.of("静安一居室", "浦东两居室"), 2);
                var ok = result.containsKey("results");
                row.put("ok", ok);
                if (ok && result.get("results") instanceof List<?> list) {
                    row.put("scores", list.size());
                } else if (!ok) {
                    row.put("error", "响应缺少 results 字段");
                }
            } catch (Exception exception) {
                row.put("ok", false);
                row.put("error", exception.getMessage() == null ? "未知错误" : exception.getMessage());
            }
            row.put("latencyMs", (System.nanoTime() - startedAt) / 1_000_000);
            rows.add(row);
        }
        return rows;
    }

    /** base 未以 rerank 路径结尾时追加 /v1/rerank（OpenAI 兼容网关格式） */
    static String rerankUrl(String baseUrl) {
        var clean = (baseUrl == null ? "" : baseUrl).strip();
        while (clean.endsWith("/")) {
            clean = clean.substring(0, clean.length() - 1);
        }
        if (clean.endsWith("/rerank") || clean.endsWith("/v1/rerank")) {
            return clean;
        }
        return clean + "/v1/rerank";
    }
}
