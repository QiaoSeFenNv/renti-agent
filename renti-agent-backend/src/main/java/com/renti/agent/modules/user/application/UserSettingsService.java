package com.renti.agent.modules.user.application;

import java.time.OffsetDateTime;
import java.util.ArrayList;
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

    /** 个人 LLM 模式：常见厂家预设 / 第三方自定义 */
    private static final String LLM_MODE_VENDOR = "vendor";
    private static final String LLM_MODE_CUSTOM = "custom";
    private static final Set<String> LLM_MODES = Set.of(LLM_MODE_VENDOR, LLM_MODE_CUSTOM);

    /** 第三方自定义支持的协议（对齐 LlmGateway.protocol()） */
    private static final Set<String> LLM_PROTOCOLS = Set.of("openai", "openai-responses", "anthropic", "gemini", "azure", "ollama");

    /**
     * 常见厂家预设表：vendor → {provider, baseUrl, models}。
     * 均为国内主流 LLM 服务商的 OpenAI 兼容端点（Anthropic Claude 走原生协议）。
     * key：厂家英文标识（前端下拉 value）；label 由前端维护中文展示。
     */
    private static final Map<String, VendorPreset> LLM_VENDORS = Map.of(
            "deepseek", new VendorPreset("openai", "https://api.deepseek.com", List.of("deepseek-chat", "deepseek-reasoner")),
            "qwen", new VendorPreset("openai", "https://dashscope.aliyuncs.com/compatible-mode", List.of("qwen-plus", "qwen-turbo", "qwen-max")),
            "zhipu", new VendorPreset("openai", "https://open.bigmodel.cn/api/paas/v4", List.of("glm-4-plus", "glm-4-flash", "glm-4-air")),
            "kimi", new VendorPreset("openai", "https://api.moonshot.cn", List.of("moonshot-v1-8k", "moonshot-v1-32k", "moonshot-v1-128k")),
            "doubao", new VendorPreset("openai", "https://ark.cn-beijing.volces.com/api/v3", List.of("doubao-pro-32k", "doubao-lite-32k")),
            "siliconflow", new VendorPreset("openai", "https://api.siliconflow.cn/v1", List.of("Qwen/Qwen2.5-7B-Instruct", "deepseek-ai/DeepSeek-V3")),
            "openai", new VendorPreset("openai", "https://api.openai.com/v1", List.of("gpt-4o", "gpt-4o-mini", "gpt-4.1")),
            "anthropic", new VendorPreset("anthropic", "https://api.anthropic.com", List.of("claude-sonnet-4-5", "claude-opus-4-1", "claude-haiku-4-5"))
    );

    /** 常见厂家预设：协议 + Base URL + 默认模型清单 */
    private record VendorPreset(String provider, String baseUrl, List<String> models) {
    }

    private final UserSettingsRepository userSettingsRepository;
    private final WorkspaceConfigService workspaceConfigService;
    private final LlmQuotaService llmQuotaService;
    private final com.renti.agent.modules.platform.application.IntegrationSettingsService integrationSettings;
    private final LlmGateway llmGateway;

    /** 测试个人 LLM 连通性：按当前模式（常见厂家/第三方自定义）解析端点后发最小对话探活 */
    @Transactional(readOnly = true)
    public Map<String, Object> testPersonalLlm(Long userId) {
        var settings = normalize(userSettingsRepository.findById(userId)
                .map(UserSettingsEntity::getSettings).orElse(Map.of()), Map.of());
        var apiKey = String.valueOf(settings.getOrDefault("personalLlmApiKey", "")).strip();
        var model = String.valueOf(settings.getOrDefault("personalLlmModel", "")).strip();
        var mode = String.valueOf(settings.getOrDefault("personalLlmMode", LLM_MODE_VENDOR));
        // Ollama 本地无 Key，其余模式必须有 Key
        var provider = resolveProtocol(settings, mode);
        boolean ollama = "ollama".equals(provider);
        if ((!ollama && apiKey.isEmpty()) || model.isEmpty()) {
            var err = new LinkedHashMap<String, Object>();
            err.put("ok", false);
            err.put("code", "llm_not_configured");
            err.put("summary", ollama
                    ? "请先填写个人 LLM 的模型名。"
                    : "请先填写个人 LLM 的 API Key 与模型名。");
            return err;
        }
        var baseUrl = resolveBaseUrl(settings, mode);
        var endpoint = new LlmGateway.LlmEndpoint(provider, baseUrl, apiKey, model, 30.0, 16);
        var startedAt = System.currentTimeMillis();
        try {
            // 探活指令明确约束输出：裸 "ping" 会被部分模型自由发挥成数百字科普，测试从秒级膨胀到十几秒
            var reply = llmGateway.chat(endpoint,
                    List.of(DeepSeekClient.ChatMessage.user("请只回复两个字母：OK。不要任何解释、标点或其他内容。")), 0.0);
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", reply != null && !reply.isBlank());
            body.put("reply", snippet(reply));
            body.put("latencyMs", System.currentTimeMillis() - startedAt);
            body.put("consumesTokens", !ollama);
            body.put("summary", (reply != null && !reply.isBlank() ? "个人 LLM 连通正常。" : "个人 LLM 无返回（请检查模型名/接口地址）")
                    + (ollama ? "" : " 本次测试会消耗少量 token。"));
            return body;
        } catch (RuntimeException exception) {
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", false);
            body.put("error", snippet(exception.getMessage()));
            body.put("latencyMs", System.currentTimeMillis() - startedAt);
            body.put("consumesTokens", !ollama);
            body.put("summary", "个人 LLM 连通失败：" + snippet(exception.getMessage())
                    + (ollama ? "" : "（测试消耗了少量 token）。"));
            return body;
        }
    }

    /** 按模式解析协议标识：vendor 模式取预设 provider；custom 模式取用户填的（归一化为合法值） */
    private static String resolveProtocol(Map<String, Object> settings, String mode) {
        if (LLM_MODE_CUSTOM.equals(mode)) {
            var raw = String.valueOf(settings.getOrDefault("personalLlmProvider", "openai")).trim().toLowerCase();
            return LLM_PROTOCOLS.contains(raw) ? raw : "openai";
        }
        var vendor = String.valueOf(settings.getOrDefault("personalLlmVendor", "")).trim().toLowerCase();
        var preset = LLM_VENDORS.get(vendor);
        return preset == null ? "openai" : preset.provider();
    }

    /** 按模式解析 Base URL：vendor 模式取预设；custom 模式取用户填的 */
    private static String resolveBaseUrl(Map<String, Object> settings, String mode) {
        if (LLM_MODE_CUSTOM.equals(mode)) {
            return String.valueOf(settings.getOrDefault("personalLlmBaseUrl", "")).strip();
        }
        var vendor = String.valueOf(settings.getOrDefault("personalLlmVendor", "")).trim().toLowerCase();
        var preset = LLM_VENDORS.get(vendor);
        return preset == null ? "" : preset.baseUrl();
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
        body.put("llmVendors", vendorPresets());
        return body;
    }

    /** 常见厂家预设清单（供前端下拉渲染：value/label/protocol/baseUrl/models） */
    private static List<Map<String, Object>> vendorPresets() {
        var order = List.of("deepseek", "qwen", "zhipu", "kimi", "doubao", "siliconflow", "openai", "anthropic");
        var labels = Map.of(
                "deepseek", "DeepSeek",
                "qwen", "通义千问",
                "zhipu", "智谱清言",
                "kimi", "Kimi 月之暗面",
                "doubao", "豆包火山方舟",
                "siliconflow", "硅基流动",
                "openai", "OpenAI",
                "anthropic", "Anthropic Claude");
        var list = new ArrayList<Map<String, Object>>();
        for (var key : order) {
            var preset = LLM_VENDORS.get(key);
            if (preset == null) {
                continue;
            }
            var entry = new LinkedHashMap<String, Object>();
            entry.put("value", key);
            entry.put("label", labels.getOrDefault(key, key));
            entry.put("protocol", preset.provider());
            entry.put("baseUrl", preset.baseUrl());
            entry.put("models", preset.models());
            list.add(entry);
        }
        return list;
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

    /** 对齐旧版 _normalize_settings（已精简：只保留实际使用的个人 LLM 配置，分两类） */
    public Map<String, Object> normalize(Map<String, Object> values, Map<String, Object> config) {
        var source = values == null ? Map.<String, Object>of() : values;
        var settings = new LinkedHashMap<String, Object>();
        // 模式：常见厂家预设(vendor) / 第三方自定义(custom)；默认 vendor
        var rawMode = String.valueOf(source.getOrDefault("personalLlmMode", "")).trim().toLowerCase();
        var mode = LLM_MODES.contains(rawMode) ? rawMode : LLM_MODE_VENDOR;
        settings.put("personalLlmMode", mode);
        // 常见厂家标识（vendor 模式下使用，必须在预设表内）
        var vendor = String.valueOf(source.getOrDefault("personalLlmVendor", "")).trim().toLowerCase();
        settings.put("personalLlmVendor", LLM_VENDORS.containsKey(vendor) ? vendor : "");
        // 个人自备 LLM（仅本人请求使用；空串表示未配置）
        settings.put("personalLlmApiKey", cleanSecret(source.get("personalLlmApiKey")));
        settings.put("personalLlmBaseUrl", cleanUrl(source.get("personalLlmBaseUrl")));
        settings.put("personalLlmModel", cleanShort(source.get("personalLlmModel")));
        // 第三方自定义协议：归一化为 5 种合法值之一
        var rawProvider = String.valueOf(source.getOrDefault("personalLlmProvider", "openai")).trim().toLowerCase();
        settings.put("personalLlmProvider", LLM_PROTOCOLS.contains(rawProvider) ? rawProvider : "openai");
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
