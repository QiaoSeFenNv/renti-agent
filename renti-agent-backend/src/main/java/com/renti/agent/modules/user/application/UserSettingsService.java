package com.renti.agent.modules.user.application;

import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import com.renti.agent.infrastructure.persistence.entity.UserSettingsEntity;
import com.renti.agent.infrastructure.persistence.repository.UserSettingsRepository;
import com.renti.agent.infrastructure.client.LlmGateway;
import com.renti.agent.infrastructure.client.DeepSeekClient;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 用户地图工作台设置：默认值与归一化对齐旧版 user_workspace.py 的
 * DEFAULT_USER_SETTINGS / _normalize_settings。
 */
@Service
@RequiredArgsConstructor
public class UserSettingsService {

    private static final Set<String> SORT_OPTIONS = Set.of("score_desc", "price_asc");
    private static final Set<String> MAP_STYLES = Set.of("normal", "light");
    private static final Set<String> ANALYSIS_FOCUS = Set.of("balanced", "commute", "price", "amenities");
    private static final String DEFAULT_SORT = "score_desc";
    private static final String DEFAULT_MAP_STYLE = "normal";
    private static final String DEFAULT_ANALYSIS_FOCUS = "balanced";

    private final UserSettingsRepository userSettingsRepository;
    private final WorkspaceConfigService workspaceConfigService;
    private final LlmQuotaService llmQuotaService;
    private final com.renti.agent.modules.platform.application.IntegrationSettingsService integrationSettings;
    private final LlmGateway llmGateway;

    /** 测试个人 LLM 连通性：按用户填的配置发最小对话探活，返回是否可用/延迟 */
    @Transactional(readOnly = true)
    public Map<String, Object> testPersonalLlm(Long userId) {
        var settings = normalize(userSettingsRepository.findById(userId)
                .map(UserSettingsEntity::getSettings).orElse(Map.of()), Map.of());
        var apiKey = String.valueOf(settings.getOrDefault("personalLlmApiKey", "")).strip();
        var baseUrl = String.valueOf(settings.getOrDefault("personalLlmBaseUrl", "")).strip();
        var model = String.valueOf(settings.getOrDefault("personalLlmModel", "")).strip();
        var provider = "anthropic".equalsIgnoreCase(String.valueOf(settings.get("personalLlmProvider"))) ? "anthropic" : "openai";
        if (apiKey.isEmpty() || model.isEmpty()) {
            var err = new LinkedHashMap<String, Object>();
            err.put("ok", false);
            err.put("code", "llm_not_configured");
            err.put("summary", "请先填写个人 LLM 的 API Key 与模型名。");
            return err;
        }
        var endpoint = new LlmGateway.LlmEndpoint(provider, baseUrl, apiKey, model, 30.0);
        var startedAt = System.currentTimeMillis();
        try {
            var reply = llmGateway.chat(endpoint, List.of(DeepSeekClient.ChatMessage.user("ping")), 0.0);
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", reply != null && !reply.isBlank());
            body.put("reply", snippet(reply));
            body.put("latencyMs", System.currentTimeMillis() - startedAt);
            body.put("consumesTokens", true);
            body.put("summary", (reply != null && !reply.isBlank() ? "个人 LLM 连通正常。" : "个人 LLM 无返回（请检查模型名/接口地址）")
                    + " 本次测试会消耗少量 token。");
            return body;
        } catch (RuntimeException exception) {
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", false);
            body.put("error", snippet(exception.getMessage()));
            body.put("latencyMs", System.currentTimeMillis() - startedAt);
            body.put("consumesTokens", true);
            body.put("summary", "个人 LLM 连通失败：" + snippet(exception.getMessage()) + "（测试消耗了少量 token）。");
            return body;
        }
    }

    private static String snippet(String text) {
        var clean = text == null ? "" : text.strip();
        return clean.length() > 200 ? clean.substring(0, 200) : clean;
    }

    /** 归一化后的当前设置（无记录时返回默认值） */
    @Transactional(readOnly = true)
    public Map<String, Object> getSettings(Long userId) {
        var config = workspaceConfigService.config();
        var stored = userSettingsRepository.findById(userId)
                .map(UserSettingsEntity::getSettings)
                .orElse(Map.of());
        return normalize(stored, config);
    }

    /** GET /api/user/settings 响应 */
    @Transactional(readOnly = true)
    public Map<String, Object> settingsPayload(Long userId) {
        var config = workspaceConfigService.config();
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("settings", getSettings(userId));
        body.put("modelOptions", workspaceConfigService.enabledModelOptions(config));
        body.put("listingPageSizeOptions", workspaceConfigService.listingPageSizeOptions(config));
        body.put("defaultListingPageSize", workspaceConfigService.defaultListingPageSize(config));
        body.put("usesPlatformDefault", true);
        body.put("llmQuota", llmQuotaService.quotaPayload(userId));
        body.put("llmModelOptions", integrationSettings.llmAvailableModels());
        return body;
    }

    /** PUT /api/user/settings：payload 可为 {settings:{...}} 或直接为设置对象 */
    @Transactional
    @SuppressWarnings("unchecked")
    public Map<String, Object> updateSettings(Long userId, Map<String, Object> payload) {
        var config = workspaceConfigService.config();
        var incoming = payload != null && payload.get("settings") instanceof Map<?, ?> nested
                ? (Map<String, Object>) nested
                : payload == null ? Map.<String, Object>of() : payload;

        var merged = new LinkedHashMap<>(getSettings(userId));
        merged.putAll(incoming);
        var settings = normalize(merged, config);

        var entity = userSettingsRepository.findById(userId).orElseGet(() -> {
            var created = new UserSettingsEntity();
            created.setUserId(userId);
            return created;
        });
        entity.setSettings(settings);
        entity.setUpdatedAt(OffsetDateTime.now());
        userSettingsRepository.save(entity);

        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("settings", settings);
        body.put("modelOptions", workspaceConfigService.enabledModelOptions(config));
        body.put("listingPageSizeOptions", workspaceConfigService.listingPageSizeOptions(config));
        body.put("defaultListingPageSize", workspaceConfigService.defaultListingPageSize(config));
        body.put("usesPlatformDefault", true);
        body.put("summary", "设置已保存。");
        return body;
    }

    /** 对齐旧版 _normalize_settings（已精简：只保留实际使用的个人 LLM 配置） */
    public Map<String, Object> normalize(Map<String, Object> values, Map<String, Object> config) {
        var source = values == null ? Map.<String, Object>of() : values;
        var settings = new LinkedHashMap<String, Object>();
        // 个人自备 LLM（仅本人请求使用；空串表示未配置）
        settings.put("personalLlmApiKey", cleanSecret(source.get("personalLlmApiKey")));
        settings.put("personalLlmBaseUrl", cleanUrl(source.get("personalLlmBaseUrl")));
        settings.put("personalLlmModel", cleanShort(source.get("personalLlmModel")));
        settings.put("personalLlmProvider",
                "anthropic".equalsIgnoreCase(String.valueOf(source.getOrDefault("personalLlmProvider", ""))) ? "anthropic" : "openai");
        return settings;
    }

    private static String modelChoice(Object value, java.util.List<String> available) {
        var text = value == null ? "" : String.valueOf(value).strip();
        return available.contains(text) ? text : "";
    }

    private static String cleanSecret(Object value) {
        var text = value == null ? "" : String.valueOf(value).strip();
        return text.length() > 200 ? text.substring(0, 200) : text;
    }

    private static String cleanUrl(Object value) {
        var text = value == null ? "" : String.valueOf(value).strip();
        if (text.isEmpty()) {
            return "";
        }
        return text.startsWith("http://") || text.startsWith("https://") ? (text.length() > 300 ? text.substring(0, 300) : text) : "";
    }

    private static String cleanShort(Object value) {
        var text = value == null ? "" : String.valueOf(value).strip();
        return text.length() > 80 ? text.substring(0, 80) : text;
    }

    private String choice(Object value, Set<String> allowed, String fallback) {
        var item = value == null || String.valueOf(value).isBlank() ? fallback : String.valueOf(value);
        return allowed.contains(item) ? item : fallback;
    }

    /** 旧版仅允许 300 米 */
    private int radius(Object value) {
        var parsed = WorkspaceConfigService.asInt(value);
        return parsed != null && parsed == WorkspaceConfigService.DEFAULT_RADIUS_METERS
                ? parsed : WorkspaceConfigService.DEFAULT_RADIUS_METERS;
    }

    private int pageSize(Object value, Map<String, Object> config) {
        var parsed = WorkspaceConfigService.asInt(value);
        if (parsed == null) {
            return workspaceConfigService.defaultListingPageSize(config);
        }
        return workspaceConfigService.listingPageSizeOptions(config).contains(parsed)
                ? parsed : workspaceConfigService.defaultListingPageSize(config);
    }

    /**
     * 旧版 bool(merged.get(...))：缺省键因先合入 DEFAULT_USER_SETTINGS 而为 true，
     * 显式传 false 则关闭；这里缺省值由调用方指定为 true。
     */
    private boolean truthy(Object value, boolean fallback) {
        if (value == null) {
            return fallback;
        }
        if (value instanceof Boolean flag) {
            return flag;
        }
        if (value instanceof Number number) {
            return number.doubleValue() != 0;
        }
        var text = String.valueOf(value).strip().toLowerCase();
        return !text.isEmpty() && !"false".equals(text) && !"0".equals(text) && !"no".equals(text);
    }
}
