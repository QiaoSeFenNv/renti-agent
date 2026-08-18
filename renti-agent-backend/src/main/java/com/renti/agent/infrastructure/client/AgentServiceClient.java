package com.renti.agent.infrastructure.client;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Map;
import java.util.function.Consumer;

import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.renti.agent.common.exception.BusinessException;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * Python Agent 服务客户端（契约 §A）：rental-search / property-insight / property-chat。
 * 服务地址取自配置中心 system.agentBaseUrl（管理端可改、即时生效），未配置时回落 env。
 * 调用失败抛 BusinessException.upstream，由桥接层捕获后走降级链路。
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class AgentServiceClient {

    private static final ParameterizedTypeReference<Map<String, Object>> MAP_TYPE =
            new ParameterizedTypeReference<>() {
            };

    /** 共享 JDK HttpClient（SSE 流式调用复用连接池，避免每请求新建 TCP 连接）。 */
    private final HttpClient httpClient;

    private final HttpClientFactory httpClientFactory;
    private final ObjectMapper objectMapper;
    private final com.renti.agent.modules.platform.application.IntegrationSettingsService integrationSettings;

    public AgentServiceClient(HttpClientFactory httpClientFactory, ObjectMapper objectMapper,
                              com.renti.agent.modules.platform.application.IntegrationSettingsService integrationSettings) {
        this.httpClientFactory = httpClientFactory;
        this.objectMapper = objectMapper;
        this.integrationSettings = integrationSettings;
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(10))
                .build();
    }

    /** 运行时 Agent 服务地址：DB 配置 */
    private String agentBaseUrl() {
        return integrationSettings.system().agentBaseUrl();
    }

    /**
     * 给发往 Python 的请求统一附加运行时配置（当前是 Redis 分片信息）。
     * 放在这个唯一出口而不是各调用点，避免新增端点时漏带。
     */
    private Map<String, Object> withRuntimeConfig(Map<String, Object> payload) {
        var redis = com.renti.agent.modules.agent.application.AgentPayloads.redisConfig(integrationSettings);
        var search = com.renti.agent.modules.agent.application.AgentPayloads.searchConfig(integrationSettings);
        if (redis.isEmpty() && search.isEmpty()) {
            return payload;
        }
        var enriched = new java.util.LinkedHashMap<String, Object>(payload == null ? Map.of() : payload);
        if (!redis.isEmpty()) {
            enriched.put("redis", redis);
        }
        if (!search.isEmpty()) {
            enriched.put("search", search);
        }
        return enriched;
    }

    public Map<String, Object> health() {
        try {
            var body = client().get().uri("/health").retrieve().body(MAP_TYPE);
            return body == null ? Map.of() : body;
        } catch (Exception e) {
            throw BusinessException.upstream("Agent 服务不可用：" + e.getMessage());
        }
    }

    public Map<String, Object> rentalSearch(Map<String, Object> payload) {
        return post("/agent/rental-search", payload);
    }

    public Map<String, Object> propertyInsight(Map<String, Object> payload) {
        return post("/agent/property-insight", payload);
    }

    /** 导入房源 AI 补全：转发到 Python agent，LLM 调用地图/POI 工具补齐缺失字段 */
    public Map<String, Object> importEnrich(Map<String, Object> payload) {
        return post("/agent/import-enrich", payload);
    }

    public Map<String, Object> propertyChat(Map<String, Object> payload) {
        return post("/agent/property-chat", payload);
    }

    /**
     * 流式房源问答（SSE）：JDK HttpClient 阻塞读流，逐行回调（每行是去掉 "data: " 前缀的 JSON）。
     * 阻塞在当前线程，由调用方决定线程模型。
     *
     * @param payload 请求体
     * @param onLine  每收到一个 SSE data 行回调一次；onComplete/异常由调用方在方法返回后处理
     */
    public void propertyChatStream(Map<String, Object> payload, Consumer<String> onLine) {
        streamLines("/agent/property-chat-stream", payload, onLine);
    }

    /**
     * 流式房源洞察（SSE）：JDK HttpClient 阻塞读流，逐行回调（每行是去掉 "data: " 前缀的 JSON）。
     */
    public void propertyInsightStream(Map<String, Object> payload, Consumer<String> onLine) {
        streamLines("/agent/property-insight-stream", payload, onLine);
    }

    private void streamLines(String path, Map<String, Object> payload, Consumer<String> onLine) {
        try {
            var body = objectMapper.writeValueAsBytes(withRuntimeConfig(payload));
            var request = HttpRequest.newBuilder()
                    .uri(URI.create(agentBaseUrl().replaceAll("/+$", "") + path))
                    .timeout(Duration.ofSeconds(120))
                    .header("Content-Type", MediaType.APPLICATION_JSON_VALUE)
                    .POST(HttpRequest.BodyPublishers.ofByteArray(body))
                    .build();
            var response = httpClient.send(request, HttpResponse.BodyHandlers.ofLines());
            if (response.statusCode() != 200) {
                throw new IllegalStateException("Agent 流式端点返回 HTTP " + response.statusCode());
            }
            response.body().forEach(line -> {
                var trimmed = line.trim();
                if (trimmed.isEmpty()) {
                    return;
                }
                var data = trimmed.startsWith("data: ") ? trimmed.substring(6) : trimmed;
                if (!data.isBlank()) {
                    onLine.accept(data);
                }
            });
        } catch (Exception e) {
            throw BusinessException.upstream("Agent 流式调用失败：" + e.getMessage());
        }
    }

    private Map<String, Object> post(String path, Map<String, Object> payload) {
        try {
            var body = client().post()
                    .uri(path)
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(withRuntimeConfig(payload))
                    .retrieve()
                    .body(MAP_TYPE);
            if (body == null) {
                throw BusinessException.upstream("Agent 服务返回空响应：" + path);
            }
            return body;
        } catch (BusinessException e) {
            throw e;
        } catch (Exception e) {
            log.warn("Agent 服务调用失败 path={} error={}", path, e.getMessage());
            throw BusinessException.upstream("Agent 服务调用失败：" + e.getMessage());
        }
    }

    private RestClient client() {
        return httpClientFactory.create(agentBaseUrl(), "", 120);
    }
}
