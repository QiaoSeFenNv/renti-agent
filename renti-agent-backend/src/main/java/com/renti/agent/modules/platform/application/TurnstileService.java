package com.renti.agent.modules.platform.application;

import java.util.Map;

import com.renti.agent.common.config.RentiProperties;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;

/**
 * Cloudflare Turnstile 人机校验：后端拿前端提交的 token 调 siteverify 校验。
 *
 * <p>turnstile.enabled=false 时直接放行（本地开发 / 无网络环境）。</p>
 *
 * <p>校验接口：POST https://challenges.cloudflare.com/turnstile/v0/siteverify
 * form 参数 secret + response（+ 可选 remoteip），返回 {success: true/false, ...}。</p>
 */
@Slf4j
@Service
public class TurnstileService {

    private static final String SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

    private final RentiProperties.Turnstile config;
    private final RestClient restClient = RestClient.builder().build();

    public TurnstileService(RentiProperties properties) {
        this.config = properties.security().turnstile();
    }

    /** 前端 widget 嵌入用的站点密钥（公开值）。未启用时返回空串。 */
    public String siteKey() {
        return config == null || !config.enabled() ? "" : config.siteKey();
    }

    /** 是否启用 Turnstile 校验。 */
    public boolean enabled() {
        return config != null && config.enabled();
    }

    /**
     * 校验前端提交的 Turnstile token。
     *
     * @param token   前端 widget 生成的 cf-turnstile-response
     * @param remoteip 用户 IP（可选，提高可信度）
     * @return true 通过 / false 失败（含未启用时的直接放行）
     */
    @SuppressWarnings("unchecked")
    public boolean verify(String token, String remoteip) {
        if (!enabled()) {
            // 未启用：本地开发直接放行，不调外部接口
            return true;
        }
        if (token == null || token.isBlank()) {
            return false;
        }
        var builder = restClient.post()
                .uri(SITEVERIFY_URL)
                .body(Map.of("secret", config.secretKey(), "response", token));
        if (remoteip != null && !remoteip.isBlank()) {
            builder = builder.body(Map.of("secret", config.secretKey(), "response", token, "remoteip", remoteip));
        }
        try {
            Map<String, Object> result = builder.retrieve().body(Map.class);
            return Boolean.TRUE.equals(result.get("success"));
        } catch (Exception exception) {
            log.warn("Turnstile siteverify 失败：{}", exception.getMessage());
            // 网络异常时降级：不放行（避免绕过），返回失败
            return false;
        }
    }
}
