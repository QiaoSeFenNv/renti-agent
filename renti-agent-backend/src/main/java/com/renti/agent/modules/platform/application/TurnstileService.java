package com.renti.agent.modules.platform.application;

import java.util.List;
import java.util.Map;

import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;

/**
 * hCaptcha 人机校验：后端拿前端提交的 token 调 siteverify 校验。
 *
 * <p>配置由数据库 turnstile.providers 号池控制（接口提供商页「人机校验」标签页），
 * 取第一个启用的提供商。号池空或全部禁用时关闭人机校验。</p>
 *
 * <p>校验接口：POST https://hcaptcha.com/siteverify
 * form/form 参数 secret + response（+ 可选 remoteip），返回 {success: true/false, ...}。</p>
 */
@Slf4j
@Service
public class TurnstileService {

    private static final String SITEVERIFY_URL = "https://hcaptcha.com/siteverify";

    private final IntegrationSettingsService integrationSettings;
    private final RestClient restClient = RestClient.builder().build();

    public TurnstileService(IntegrationSettingsService integrationSettings) {
        this.integrationSettings = integrationSettings;
    }

    /** 当前启用的第一个人机校验提供商，无可用时返回 null */
    private IntegrationSettingsService.TurnstileProvider activeProvider() {
        var providers = integrationSettings.turnstileProviders();
        return providers.isEmpty() ? null : providers.get(0);
    }

    /** 前端 widget 嵌入用的站点密钥（公开值）。未启用时返回空串。 */
    public String siteKey() {
        var p = activeProvider();
        return p == null ? "" : p.siteKey();
    }

    /** 是否启用 hCaptcha 校验：号池中有启用的提供商。 */
    public boolean enabled() {
        return activeProvider() != null;
    }

    /**
     * 校验前端提交的 hCaptcha token。
     *
     * @param token    前端 widget 生成的 h-captcha-response
     * @param remoteip 用户 IP（可选，提高可信度）
     * @return true 通过 / false 失败（含未启用时的直接放行）
     */
    @SuppressWarnings("unchecked")
    public boolean verify(String token, String remoteip) {
        var provider = activeProvider();
        if (provider == null) {
            return true;
        }
        if (token == null || token.isBlank()) {
            return false;
        }
        // hCaptcha siteverify 只接受 application/x-www-form-urlencoded 表单，不是 JSON
        var form = "secret=" + formEncode(provider.secretKey())
                + "&response=" + formEncode(token);
        if (remoteip != null && !remoteip.isBlank()) {
            form += "&remoteip=" + formEncode(remoteip);
        }
        try {
            var result = restClient.post()
                    .uri(SITEVERIFY_URL)
                    .contentType(org.springframework.http.MediaType.APPLICATION_FORM_URLENCODED)
                    .body(form)
                    .retrieve()
                    .body(Map.class);
            return Boolean.TRUE.equals(result == null ? Boolean.FALSE : result.get("success"));
        } catch (Exception exception) {
            // 网络异常时降级：不放行（避免绕过），返回失败
            log.warn("hCaptcha siteverify 失败：{}", exception.getMessage());
            return false;
        }
    }

    private static String formEncode(String value) {
        return java.net.URLEncoder.encode(value == null ? "" : value, java.nio.charset.StandardCharsets.UTF_8);
    }
}
