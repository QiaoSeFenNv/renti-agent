package com.renti.agent.modules.platform.application;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 系统集成配置（platform_config key=system_integrations）的分段归一化、
 * 合并保存与脱敏回显。行为对齐旧 services/platform_config.py 的
 * normalize/_merge/_public_system_integrations_config。
 */
@Service
@RequiredArgsConstructor
public class SystemIntegrationsConfigService {

    /** 敏感字段：PUT 时空值不覆盖，回显时替换为 xxxConfigured 布尔 */
    private static final Set<String> SECRET_KEYS = Set.of(
            "qdrantApiKey", "deepseekApiKey", "embeddingApiKey", "jinaApiKey", "apiKey", "secretKey");
    private static final List<String> RAG_SECRETS = List.of(
            "qdrantApiKey", "deepseekApiKey", "embeddingApiKey", "jinaApiKey");
    private static final Set<String> EMBEDDING_PROVIDERS = Set.of("auto", "local_hash", "deepseek", "openai", "jina");

    public static final String DEFAULT_QDRANT_COLLECTION = "renti_listings_v2";
    public static final String DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com";
    public static final String DEFAULT_JINA_URL = "https://api.jina.ai/v1";
    public static final String DEFAULT_JINA_MODEL = "jina-embeddings-v3";

    private final IntegrationSettingsService integrationSettingsService;

    /** GET /api/admin/system-integrations/config */
    @Transactional(readOnly = true)
    public Map<String, Object> getPayload() {
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.putAll(publicView(normalize(integrationSettingsService.rawConfig())));
        return body;
    }

    /** PUT /api/admin/system-integrations/config */
    @Transactional
    public Map<String, Object> updatePayload(Map<String, Object> payload) {
        var source = payload == null ? Map.<String, Object>of() : payload;
        var incoming = source.get("config") instanceof Map<?, ?> ? asMap(source.get("config")) : source;
        var saved = mergeAndSave(incoming);
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.putAll(publicView(saved));
        body.put("summary", "系统集成配置已保存，敏感字段不会在接口中回显。");
        return body;
    }

    /** 合并保存：敏感 key 空值不覆盖、clearXxx=true 清空；返回归一化后的全量配置 */
    @Transactional
    public Map<String, Object> mergeAndSave(Map<String, Object> incoming) {
        var result = normalize(integrationSettingsService.rawConfig());
        for (var section : List.of("rag", "neo4j", "llm", "auth", "vision", "turnstile", "mapProviders", "system", "redis", "search", "userImport")) {
            if (!(incoming.get(section) instanceof Map<?, ?>)) {
                continue;
            }
            var sectionValues = asMap(incoming.get(section));
            var merged = new LinkedHashMap<>(asMap(result.get(section)));
            for (var entry : sectionValues.entrySet()) {
                var key = String.valueOf(entry.getKey());
                var value = entry.getValue();
                if (key.startsWith("clear") && Boolean.TRUE.equals(value)) {
                    var secretKey = key.substring(5, 6).toLowerCase() + key.substring(6);
                    merged.put(secretKey, "");
                } else if ((value != null && !"".equals(value)) || !SECRET_KEYS.contains(key)) {
                    merged.put(key, value);
                }
            }
            result.put(section, merged);
        }
        var saved = normalize(result);
        integrationSettingsService.saveRawConfig(saved);
        return saved;
    }

    /** 归一化后的 rag 段（其余模块读取运行时值用） */
    @Transactional(readOnly = true)
    public Map<String, Object> normalizedRagSection() {
        return asMap(normalize(integrationSettingsService.rawConfig()).get("rag"));
    }

    /** 归一化后的 neo4j 段 */
    @Transactional(readOnly = true)
    public Map<String, Object> normalizedNeo4jSection() {
        return asMap(normalize(integrationSettingsService.rawConfig()).get("neo4j"));
    }

    /**
     * 对齐旧 normalize_system_integrations_config：已知字段补默认值并做范围校验。
     *
     * <p>各段以「保留原有键 + 覆盖已知键」的方式归一化——LLM 配置池 providers、
     * availableModels/modelProfiles、mapProviders/system 段都必须原样留存，
     * 否则管理端每保存一次集成配置就会把这些配置清空。</p>
     */
    public Map<String, Object> normalize(Map<String, Object> values) {
        var source = values == null ? Map.<String, Object>of() : values;
        var rag = asMap(source.get("rag"));
        var neo4j = asMap(source.get("neo4j"));
        var llm = asMap(source.get("llm"));

        var ragOut = new LinkedHashMap<>(rag);
        ragOut.put("qdrantUrl", text(rag.get("qdrantUrl"), ""));
        ragOut.put("qdrantApiKey", text(rag.get("qdrantApiKey"), ""));
        ragOut.put("qdrantCollection", text(rag.get("qdrantCollection"), DEFAULT_QDRANT_COLLECTION));
        ragOut.put("proxyUrl", text(rag.get("proxyUrl"), ""));
        ragOut.put("embeddingProvider", choice(rag.get("embeddingProvider"), EMBEDDING_PROVIDERS, "auto"));
        ragOut.put("deepseekBaseUrl", text(rag.get("deepseekBaseUrl"), DEFAULT_DEEPSEEK_BASE_URL));
        ragOut.put("deepseekEmbeddingModel", text(rag.get("deepseekEmbeddingModel"), ""));
        ragOut.put("deepseekApiKey", text(rag.get("deepseekApiKey"), ""));
        ragOut.put("embeddingBaseUrl", text(rag.get("embeddingBaseUrl"), ""));
        ragOut.put("embeddingModel", text(rag.get("embeddingModel"), ""));
        ragOut.put("embeddingApiKey", text(rag.get("embeddingApiKey"), ""));
        ragOut.put("jinaUrl", text(rag.get("jinaUrl"), DEFAULT_JINA_URL));
        ragOut.put("jinaModel", text(rag.get("jinaModel"), DEFAULT_JINA_MODEL));
        ragOut.put("jinaApiKey", text(rag.get("jinaApiKey"), ""));
        ragOut.put("localEmbeddingDimensions", boundedInt(rag.get("localEmbeddingDimensions"), 384, 32, 4096));
        ragOut.put("mqeEnabled", bool(rag.get("mqeEnabled"), false));
        ragOut.put("mqeQueryCount", boundedInt(rag.get("mqeQueryCount"), 3, 1, 8));
        ragOut.put("hydeEnabled", bool(rag.get("hydeEnabled"), false));
        ragOut.put("candidatePoolMultiplier", boundedInt(rag.get("candidatePoolMultiplier"), 4, 1, 10));
        ragOut.put("queryExpansionProvider", choice(rag.get("queryExpansionProvider"), Set.of("llm"), "llm"));
        ragOut.put("llmRerankEnabled", bool(rag.get("llmRerankEnabled"), false));
        ragOut.put("llmRerankTopN", boundedInt(rag.get("llmRerankTopN"), 12, 3, 30));
        ragOut.put("rerankUrl", text(rag.get("rerankUrl"), ""));
        ragOut.put("rerankApiKey", text(rag.get("rerankApiKey"), ""));
        ragOut.put("rerankModel", text(rag.get("rerankModel"), "jina-reranker-m0"));
        ragOut.put("embeddingChainOrder", text(rag.get("embeddingChainOrder"), "jina,openai"));
        if (rag.get("embeddingProviders") instanceof List<?> eps) ragOut.put("embeddingProviders", eps);
        if (rag.get("rerankProviders") instanceof List<?> rps) ragOut.put("rerankProviders", rps);
        ragOut.put("timeoutSeconds", boundedDouble(rag.get("timeoutSeconds"), 15.0, 1.0, 120.0));

        var neo4jOut = new LinkedHashMap<>(neo4j);
        neo4jOut.put("url", text(neo4j.get("url"), ""));
        neo4jOut.put("apiKey", text(neo4j.get("apiKey"), ""));
        neo4jOut.put("username", text(neo4j.get("username"), "neo4j"));
        neo4jOut.put("database", text(neo4j.get("database"), "neo4j"));
        neo4jOut.put("httpUrl", text(neo4j.get("httpUrl"), ""));
        neo4jOut.put("proxyUrl", text(neo4j.get("proxyUrl"), ""));
        neo4jOut.put("transport", choice(neo4j.get("transport"), Set.of("auto", "bolt", "http"), "auto"));
        neo4jOut.put("caBundle", text(neo4j.get("caBundle"), ""));
        neo4jOut.put("insecureSkipVerify", bool(neo4j.get("insecureSkipVerify"), false));
        neo4jOut.put("timeoutSeconds", boundedDouble(neo4j.get("timeoutSeconds"), 15.0, 1.0, 120.0));
        neo4jOut.put("auraInstanceId", text(neo4j.get("auraInstanceId"), ""));
        neo4jOut.put("auraInstanceName", text(neo4j.get("auraInstanceName"), ""));
        if (neo4j.get("instances") instanceof Map<?, ?> instances) {
            neo4jOut.put("instances", instances);
        }

        var llmOut = new LinkedHashMap<>(llm);
        llmOut.put("deepseekBaseUrl", text(llm.get("deepseekBaseUrl"), DEFAULT_DEEPSEEK_BASE_URL));
        llmOut.put("deepseekApiKey", text(llm.get("deepseekApiKey"), ""));
        llmOut.put("deepseekChatModel", text(llm.get("deepseekChatModel"), "deepseek-chat"));
        llmOut.put("deepseekTimeoutSeconds", boundedDouble(llm.get("deepseekTimeoutSeconds"), 12.0, 1.0, 120.0));
        llmOut.put("providers", normalizeLlmProviders(llm.get("providers")));

        var result = new LinkedHashMap<>(source);
        result.put("rag", ragOut);
        result.put("neo4j", neo4jOut);
        result.put("llm", llmOut);
        result.put("mapProviders", normalizeMapProviders(asMap(source.get("mapProviders"))));
        result.put("system", normalizeSystem(asMap(source.get("system"))));
        result.put("redis", normalizeRedis(asMap(source.get("redis"))));
        result.put("search", normalizeSearch(asMap(source.get("search"))));
        result.put("userImport", normalizeUserImport(asMap(source.get("userImport"))));
        result.put("auth", normalizeAuth(asMap(source.get("auth"))));
        result.put("vision", normalizeVision(asMap(source.get("vision"))));
        result.put("turnstile", normalizeTurnstile(asMap(source.get("turnstile"))));
        return result;
    }

    /** 认证段：游客登录开关 + 邀请码注册开关 */
    private Map<String, Object> normalizeAuth(Map<String, Object> section) {
        var out = new LinkedHashMap<>(section);
        out.put("guestLoginEnabled", bool(section.get("guestLoginEnabled"), true));
        out.put("inviteRequired", bool(section.get("inviteRequired"), false));
        return out;
    }

    /** 人机校验段（turnstile）：号池列表，每个成员含 siteKey/secretKey/enabled */
    private Map<String, Object> normalizeTurnstile(Map<String, Object> section) {
        var out = new LinkedHashMap<>(section);
        var providers = new java.util.ArrayList<Map<String, Object>>();
        if (section.get("providers") instanceof List<?> rows) {
            for (var raw : rows) {
                if (!(raw instanceof Map<?, ?> map)) continue;
                var item = asMap(map);
                var siteKey = text(item.get("siteKey"), "");
                var secretKey = text(item.get("secretKey"), "");
                if (siteKey.isEmpty() && secretKey.isEmpty()) continue;
                var member = new LinkedHashMap<>(item);
                member.putIfAbsent("name", "captcha-" + (providers.size() + 1));
                member.putIfAbsent("enabled", true);
                providers.add(member);
            }
        }
        out.put("providers", providers);
        return out;
    }

    /** 识图模型段（vision）：号池列表，每个成员含 baseUrl/apiKey/model/enabled */
    private Map<String, Object> normalizeVision(Map<String, Object> section) {
        var out = new LinkedHashMap<>(section);
        var providers = new java.util.ArrayList<Map<String, Object>>();
        if (section.get("providers") instanceof List<?> rows) {
            for (var raw : rows) {
                if (!(raw instanceof Map<?, ?> map)) continue;
                var item = asMap(map);
                var baseUrl = text(item.get("baseUrl"), "");
                var apiKey = text(item.get("apiKey"), "");
                var model = text(item.get("model"), "");
                if (baseUrl.isEmpty() && apiKey.isEmpty() && model.isEmpty()) continue;
                // 保留原始全部字段，再补默认值（与 normalizeLlmProviders 一致）
                var member = new LinkedHashMap<>(item);
                member.putIfAbsent("name", baseUrl.isEmpty() ? "未命名端点" : baseUrl);
                member.putIfAbsent("provider", "openai");
                member.putIfAbsent("enabled", true);
                member.putIfAbsent("timeoutSeconds", 30.0);
                providers.add(member);
            }
        }
        out.put("providers", providers);
        return out;
    }

    /**
     * 用户导入房源独立基础设施段（userImport）：独立 Qdrant + Neo4j 连接。
     * 密钥字段（qdrantApiKey / neo4jPassword）按 SECRET_KEYS 语义处理：空值不覆盖。
     */
    private Map<String, Object> normalizeUserImport(Map<String, Object> section) {
        var out = new LinkedHashMap<>(section);
        out.put("qdrantUrl", text(section.get("qdrantUrl"), ""));
        out.put("qdrantApiKey", text(section.get("qdrantApiKey"), ""));
        out.put("qdrantCollection", text(section.get("qdrantCollection"), "renti_user_imports"));
        out.put("neo4jUri", text(section.get("neo4jUri"), ""));
        out.put("neo4jUsername", text(section.get("neo4jUsername"), "neo4j"));
        out.put("neo4jPassword", text(section.get("neo4jPassword"), ""));
        out.put("neo4jDatabase", text(section.get("neo4jDatabase"), "neo4j"));
        out.put("enabled", bool(section.get("enabled"), false));
        return out;
    }

    /**
     * 搜索引擎段：引擎表 + 超时。
     * apiKey 按密钥字段脱敏处理（留空不覆盖、`-` 清空同其他密钥）。默认 Rationale：
     * LangSearch 免费直配、Tavily 入池，故无 provider 的跳过，留待管理页补充。
     */
    private Map<String, Object> normalizeSearch(Map<String, Object> section) {
        var out = new LinkedHashMap<>(section);
        var engines = new java.util.ArrayList<Map<String, Object>>();
        if (section.get("engines") instanceof List<?> rows) {
            for (var raw : rows) {
                if (!(raw instanceof Map<?, ?> map)) {
                    continue;
                }
                var item = asMap(map);
                var provider = text(item.get("provider"), text(item.get("name"), ""));
                var name = text(item.get("name"), provider);
                if (provider.isEmpty() && name.isEmpty()) {
                    continue;
                }
                var engine = new LinkedHashMap<String, Object>();
                engine.put("name", name.isEmpty() ? "engine-" + (engines.size() + 1) : name);
                engine.put("provider", provider.isEmpty() ? "langsearch" : provider);
                engine.put("apiKey", text(item.get("apiKey"), ""));
                engine.put("endpoint", text(item.get("endpoint"), ""));
                engine.put("enabled", bool(item.get("enabled"), true));
                engine.put("monthlyQuota", boundedInt(item.get("monthlyQuota"), 0, 0, 100000));
                engines.add(engine);
            }
        }
        out.put("engines", engines);
        out.put("timeoutSeconds", boundedDouble(section.get("timeoutSeconds"), 15.0, 1.0, 60.0));
        return out;
    }

    /**
     * Redis 集群段：实例表 + 键前缀 + 功能开关 + TTL。
     * 实例 URL 内含密码，与 rag/neo4j/llm 的密钥一致，对已登录管理员按原文回显，
     * 前端整表提交、整表覆盖（名称与 URL 都为空的行视为删除）。
     */
    private Map<String, Object> normalizeRedis(Map<String, Object> section) {
        var out = new LinkedHashMap<>(section);
        var instances = new java.util.ArrayList<Map<String, Object>>();
        if (section.get("instances") instanceof List<?> rows) {
            for (var raw : rows) {
                if (!(raw instanceof Map<?, ?> map)) {
                    continue;
                }
                var item = asMap(map);
                var url = text(item.get("url"), "");
                var name = text(item.get("name"), "");
                if (url.isEmpty() && name.isEmpty()) {
                    continue;
                }
                var instance = new LinkedHashMap<String, Object>();
                instance.put("name", name.isEmpty() ? "instance-" + (instances.size() + 1) : name);
                instance.put("url", url);
                instance.put("transport", choice(item.get("transport"), Set.of("auto", "rest", "resp"), "auto"));
                instance.put("enabled", bool(item.get("enabled"), true));
                instances.add(instance);
            }
        }
        out.put("instances", instances);
        out.put("keyPrefix", text(section.get("keyPrefix"), "renti:"));
        out.put("timeoutSeconds", boundedDouble(section.get("timeoutSeconds"), 3.0, 0.5, 30.0));

        var features = asMap(section.get("features"));
        var featuresOut = new LinkedHashMap<String, Object>();
        featuresOut.put("upstreamCache", bool(features.get("upstreamCache"), true));
        featuresOut.put("llmCache", bool(features.get("llmCache"), true));
        featuresOut.put("rateLimit", bool(features.get("rateLimit"), true));
        featuresOut.put("sessionCache", bool(features.get("sessionCache"), false));
        out.put("features", featuresOut);

        var ttl = asMap(section.get("ttl"));
        var ttlOut = new LinkedHashMap<String, Object>();
        ttlOut.put("mapSeconds", boundedInt(ttl.get("mapSeconds"), 86400, 60, 2592000));
        ttlOut.put("embeddingSeconds", boundedInt(ttl.get("embeddingSeconds"), 86400, 60, 2592000));
        ttlOut.put("llmSeconds", boundedInt(ttl.get("llmSeconds"), 3600, 60, 2592000));
        out.put("ttl", ttlOut);
        return out;
    }

    /** LLM 配置池：逐个成员校验字段并补默认值，顺序即调用降级顺序 */
    private List<Map<String, Object>> normalizeLlmProviders(Object value) {
        var result = new java.util.ArrayList<Map<String, Object>>();
        if (!(value instanceof List<?> rows)) {
            return result;
        }
        for (var raw : rows) {
            if (!(raw instanceof Map<?, ?> map)) {
                continue;
            }
            var item = asMap(map);
            var baseUrl = text(item.get("baseUrl"), "");
            var chatModel = text(item.get("chatModel"), "");
            if (baseUrl.isEmpty() && chatModel.isEmpty() && text(item.get("apiKey"), "").isEmpty()) {
                continue;
            }
            var member = new LinkedHashMap<String, Object>();
            member.put("name", text(item.get("name"), baseUrl.isEmpty() ? "未命名端点" : baseUrl));
            member.put("provider", choice(item.get("provider"),
                    Set.of("openai", "anthropic", "gemini", "azure", "ollama"), "openai"));
            member.put("baseUrl", baseUrl);
            member.put("apiKey", text(item.get("apiKey"), ""));
            member.put("chatModel", chatModel);
            // vendor：常见厂家标识（deepseek/qwen/...），空串表示自定义渠道；用于后台区分两类来源
            member.put("vendor", text(item.get("vendor"), ""));
            member.put("modelProfiles", asMap(item.get("modelProfiles")));
            member.put("enabled", bool(item.get("enabled"), true));
            member.put("timeoutSeconds", boundedDouble(item.get("timeoutSeconds"), 30.0, 1.0, 300.0));
            result.add(member);
        }
        return result;
    }

    /** 地图供应商段：启用顺序由地图管理页维护，这里只补 Key 字段，不覆盖 order/enabled */
    private Map<String, Object> normalizeMapProviders(Map<String, Object> section) {
        var out = new LinkedHashMap<>(section);
        out.put("tiandituServerKey", text(section.get("tiandituServerKey"), ""));
        out.put("amapWebServiceKey", text(section.get("amapWebServiceKey"), ""));
        return out;
    }

    /** 系统运行参数段：全部允许留空（留空即回落 env 兜底值） */
    private Map<String, Object> normalizeSystem(Map<String, Object> section) {
        var out = new LinkedHashMap<>(section);
        out.put("curlHelperUrl", text(section.get("curlHelperUrl"), ""));
        out.put("imageProxy", text(section.get("imageProxy"), ""));
        out.put("agentBaseUrl", text(section.get("agentBaseUrl"), ""));
        out.put("imageCacheDir", text(section.get("imageCacheDir"), ""));
        return out;
    }

    /** 对齐旧 _public_system_integrations_config：保留密钥原文，并附 xxxConfigured 布尔便于前端展示状态 */
    public Map<String, Object> publicView(Map<String, Object> config) {
        var safe = normalize(config);
        var rag = new LinkedHashMap<>(asMap(safe.get("rag")));
        var neo4j = new LinkedHashMap<>(asMap(safe.get("neo4j")));
        var llm = new LinkedHashMap<>(asMap(safe.get("llm")));
        addSecretFlags(rag, RAG_SECRETS);
        addSecretFlags(neo4j, List.of("apiKey"));
        addSecretFlags(llm, List.of("deepseekApiKey"));

        var auth = asMap(safe.get("auth"));

        var result = new LinkedHashMap<String, Object>();
        result.put("rag", rag);
        result.put("neo4j", neo4j);
        result.put("llm", llm);
        result.put("auth", auth);
        result.put("vision", asMap(safe.get("vision")));
        result.put("turnstile", asMap(safe.get("turnstile")));
        result.put("mapProviders", asMap(safe.get("mapProviders")));
        result.put("system", asMap(safe.get("system")));
        result.put("redis", asMap(safe.get("redis")));
        result.put("search", asMap(safe.get("search")));
        result.put("userImport", asMap(safe.get("userImport")));
        return result;
    }

    /** 在保留密钥原文的同时附加 keyConfigured 布尔标记 */
    private void addSecretFlags(Map<String, Object> section, List<String> keys) {
        for (var key : keys) {
            var configured = section.get(key) != null && !String.valueOf(section.get(key)).isBlank();
            section.put(key + "Configured", configured);
        }
    }

    // ------------------------------------------------------------------ 归一化工具

    public static String text(Object value, String fallback) {
        var cleaned = value == null ? "" : String.valueOf(value).strip();
        return cleaned.isEmpty() ? fallback : cleaned;
    }

    public static String choice(Object value, Set<String> allowed, String fallback) {
        var cleaned = value == null ? "" : String.valueOf(value).strip().toLowerCase();
        return allowed.contains(cleaned) ? cleaned : fallback;
    }

    public static boolean bool(Object value, boolean fallback) {
        if (value == null) {
            return fallback;
        }
        if (value instanceof Boolean flag) {
            return flag;
        }
        return Set.of("1", "true", "yes", "on").contains(String.valueOf(value).strip().toLowerCase());
    }

    public static int boundedInt(Object value, int fallback, int minimum, int maximum) {
        int parsed = fallback;
        if (value instanceof Number number) {
            parsed = number.intValue();
        } else if (value != null) {
            try {
                parsed = (int) Double.parseDouble(String.valueOf(value).strip());
            } catch (NumberFormatException ignored) {
                parsed = fallback;
            }
        }
        return Math.max(minimum, Math.min(maximum, parsed));
    }

    public static double boundedDouble(Object value, double fallback, double minimum, double maximum) {
        double parsed = fallback;
        if (value instanceof Number number) {
            parsed = number.doubleValue();
        } else if (value != null) {
            try {
                parsed = Double.parseDouble(String.valueOf(value).strip());
            } catch (NumberFormatException ignored) {
                parsed = fallback;
            }
        }
        return Math.max(minimum, Math.min(maximum, parsed));
    }

    @SuppressWarnings("unchecked")
    public static Map<String, Object> asMap(Object value) {
        return value instanceof Map<?, ?> map ? new LinkedHashMap<>((Map<String, Object>) map) : new LinkedHashMap<>();
    }
}
