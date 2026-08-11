package com.renti.agent.infrastructure.client;

import java.util.LinkedHashMap;
import java.util.Map;

import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

/**
 * curl_cffi 转发中继客户端：嵌入/重排请求转发到本机 Python agent-service 的
 * /internal/embedding|rerank，由其中继用 Chrome TLS 指纹访问 Cloudflare 保护的网关
 * （router.tumuer.me 等），绕过对 JVM TLS 指纹（JA3）的拦截。
 * 地址取自配置中心 system.curlHelperUrl（管理端可改、即时生效），未配置时回落 env；
 * 为空时 Java 直连上游（原有路径）。
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class CurlHelperRelay {

    private final HttpClientFactory httpClientFactory;
    private final IntegrationSettingsService integrationSettings;

    public boolean enabled() {
        return !integrationSettings.system().curlHelperUrl().isBlank();
    }

    /** 转发到中继并返回上游响应；中继或上游失败抛 IllegalStateException，由调用方链式降级/重试 */
    @SuppressWarnings("unchecked")
    public Map<String, Object> forward(String endpoint, String url, String apiKey,
                                       Map<String, Object> payload, double timeoutSeconds) {
        var body = new LinkedHashMap<String, Object>();
        body.put("url", url);
        body.put("apiKey", apiKey);
        body.put("payload", payload);
        body.put("timeout", timeoutSeconds);
        // 中继是本机服务，不走代理
        var client = httpClientFactory.create(integrationSettings.system().curlHelperUrl(), null, timeoutSeconds);
        try {
            var response = client.post()
                    .uri("/internal/" + endpoint)
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(body)
                    .retrieve()
                    .body(Map.class);
            if (response == null) {
                throw new IllegalStateException("curl helper " + endpoint + " returned empty body");
            }
            return response;
        } catch (RestClientResponseException exception) {
            throw new IllegalStateException("curl helper " + endpoint + " failed: HTTP "
                    + exception.getStatusCode().value() + " " + snippet(exception.getResponseBodyAsString()));
        } catch (RestClientException exception) {
            throw new IllegalStateException("curl helper " + endpoint + " unreachable: " + exception.getMessage());
        }
    }

    private static String snippet(String text) {
        if (text == null || text.isBlank()) {
            return "";
        }
        var clean = text.strip();
        return clean.length() > 300 ? clean.substring(0, 300) : clean;
    }
}
