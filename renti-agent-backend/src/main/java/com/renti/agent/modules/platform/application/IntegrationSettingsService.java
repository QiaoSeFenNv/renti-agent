package com.renti.agent.modules.platform.application;

import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.renti.agent.common.config.RentiProperties;
import com.renti.agent.infrastructure.persistence.entity.PlatformConfigEntity;
import com.renti.agent.infrastructure.persistence.repository.PlatformConfigRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 集成配置中心：system_integrations 配置的读取/保存，数据库优先、环境变量兜底。
 *
 * <p>所有外部客户端（DeepSeek/Jina/Qdrant/Neo4j）在每次调用前从这里取运行时配置，
 * 管理端保存后调用 {@link #invalidate()} 即刻生效，无需重启。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class IntegrationSettingsService {

    public static final String CONFIG_KEY = "system_integrations";

    private final PlatformConfigRepository platformConfigRepository;
    private final RentiProperties properties;
    private final ObjectMapper objectMapper;

    private final AtomicReference<Map<String, Object>> cache = new AtomicReference<>();

    /** LLM 配置：provider ∈ openai（OpenAI 兼容，含 DeepSeek/OpenCode 网关）| anthropic */
    public record LlmSettings(String provider, String apiKey, String baseUrl, String chatModel, double timeoutSeconds) {
    }

    /** RAG（Jina/Qdrant/检索策略）配置 */
    public record RagSettings(
            String qdrantUrl, String qdrantApiKey, String qdrantCollection,
            String jinaUrl, String jinaApiKey, String jinaModel,
            String embeddingProvider, int localEmbeddingDimensions,
            String embeddingBaseUrl, String embeddingModel, String embeddingApiKey,
            int candidatePoolMultiplier, boolean mqeEnabled, int mqeQueryCount, boolean hydeEnabled,
            boolean llmRerankEnabled, int llmRerankTopN, String queryExpansionProvider,
            String rerankUrl, String rerankApiKey, String rerankModel,
            String embeddingChainOrder,
            List<?> embeddingProviders, List<?> rerankProviders,
            String proxyUrl, double timeoutSeconds) {
    }

    /** Neo4j 配置：默认实例 + 按城市的独立实例（instances，键为城市名） */
    public record Neo4jSettings(
            String url, String username, String password, String database,
            String transport, String proxyUrl, boolean insecureSkipVerify, double timeoutSeconds,
            Map<String, Neo4jSettings> instances) {
    }

    /** 原始配置文档（管理端展示/编辑用） */
    @Transactional(readOnly = true)
    public Map<String, Object> rawConfig() {
        var cached = cache.get();
        if (cached != null) {
            return cached;
        }
        Map<String, Object> loaded = platformConfigRepository.findById(CONFIG_KEY)
                .map(PlatformConfigEntity::getConfigJson)
                .orElseGet(LinkedHashMap::new);
        cache.set(loaded);
        return loaded;
    }

    /** 保存整份配置文档并失效缓存 */
    @Transactional
    public void saveRawConfig(Map<String, Object> config) {
        var entity = platformConfigRepository.findById(CONFIG_KEY).orElseGet(() -> {
            var created = new PlatformConfigEntity();
            created.setConfigKey(CONFIG_KEY);
            return created;
        });
        entity.setConfigJson(config);
        entity.setUpdatedAt(OffsetDateTime.now());
        platformConfigRepository.save(entity);
        invalidate();
    }

    public void invalidate() {
        cache.set(null);
    }

    public LlmSettings llm() {
        var section = section("llm");
        return new LlmSettings(
                str(section, "provider", "openai"),
                str(section, "deepseekApiKey", properties.deepseek().apiKey()),
                str(section, "deepseekBaseUrl", properties.deepseek().baseUrl()),
                str(section, "deepseekChatModel", properties.deepseek().chatModel()),
                num(section, "deepseekTimeoutSeconds", 30.0));
    }

    /** 平台提供给用户选择的模型 ID 列表（llm.availableModels）；未配置返回空表 */
    public java.util.List<String> llmAvailableModels() {
        var section = section("llm");
        if (section.get("availableModels") instanceof java.util.List<?> list) {
            return list.stream().map(String::valueOf).filter(item -> !item.isBlank()).distinct().toList();
        }
        return java.util.List.of();
    }

    /** 模型档位映射（llm.modelProfiles.{fast|balanced|deep}）；未配置回落 chatModel */
    @SuppressWarnings("unchecked")
    public String llmModelForProfile(String profile) {
        var section = section("llm");
        if (section.get("modelProfiles") instanceof Map<?, ?> profiles) {
            var value = ((Map<String, Object>) profiles).get(profile == null ? "" : profile);
            if (value instanceof String text && !text.isBlank()) {
                return text.trim();
            }
        }
        return llm().chatModel();
    }

    public RagSettings rag() {
        var section = section("rag");
        return new RagSettings(
                str(section, "qdrantUrl", properties.qdrant().url()),
                str(section, "qdrantApiKey", properties.qdrant().apiKey()),
                str(section, "qdrantCollection", properties.qdrant().collection()),
                str(section, "jinaUrl", properties.jina().url()),
                str(section, "jinaApiKey", properties.jina().apiKey()),
                str(section, "jinaModel", properties.jina().model()),
                str(section, "embeddingProvider", "auto"),
                (int) num(section, "localEmbeddingDimensions", 384),
                str(section, "embeddingBaseUrl", ""),
                str(section, "embeddingModel", ""),
                str(section, "embeddingApiKey", ""),
                (int) num(section, "candidatePoolMultiplier", 4),
                bool(section, "mqeEnabled", false),
                (int) num(section, "mqeQueryCount", 3),
                bool(section, "hydeEnabled", false),
                bool(section, "llmRerankEnabled", false),
                (int) num(section, "llmRerankTopN", 12),
                str(section, "queryExpansionProvider", "llm"),
                str(section, "rerankUrl", ""),
                str(section, "rerankApiKey", ""),
                str(section, "rerankModel", "jina-reranker-m0"),
                str(section, "embeddingChainOrder", "jina,openai"),
                list(section, "embeddingProviders"),
                list(section, "rerankProviders"),
                str(section, "proxyUrl", ""),
                num(section, "timeoutSeconds", 15.0));
    }

    public Neo4jSettings neo4j() {
        var section = section("neo4j");
        return new Neo4jSettings(
                str(section, "url", properties.neo4j().uri()),
                str(section, "username", properties.neo4j().username()),
                firstNonBlank(str(section, "apiKey", ""), str(section, "password", ""),
                        properties.neo4j().password()),
                str(section, "database", properties.neo4j().database()),
                str(section, "transport", "http"),
                str(section, "proxyUrl", properties.neo4j().proxyUrl()),
                bool(section, "insecureSkipVerify", properties.neo4j().insecureSkipVerify()),
                num(section, "timeoutSeconds", 15.0),
                neo4jInstances(section));
    }

    /** 合并 DB 段 instances 与 env NEO4J_INSTANCES（JSON），同城 env 优先覆盖 */
    @SuppressWarnings("unchecked")
    private Map<String, Neo4jSettings> neo4jInstances(Map<String, Object> section) {
        var merged = new LinkedHashMap<String, Object>();
        if (section.get("instances") instanceof Map<?, ?> dbInstances) {
            merged.putAll((Map<String, Object>) dbInstances);
        }
        var envJson = properties.neo4j().instances();
        if (envJson != null && !envJson.isBlank()) {
            try {
                Map<String, Object> envInstances = objectMapper.readValue(envJson,
                        objectMapper.getTypeFactory().constructMapType(LinkedHashMap.class, String.class, Object.class));
                if (envInstances != null) {
                    merged.putAll(envInstances);
                }
            } catch (Exception exception) {
                log.warn("NEO4J_INSTANCES JSON 解析失败: {}", exception.getMessage());
            }
        }
        var result = new LinkedHashMap<String, Neo4jSettings>();
        for (var entry : merged.entrySet()) {
            if (entry.getValue() instanceof Map<?, ?> conn) {
                result.put(entry.getKey(), fromNeo4jMap(conn));
            }
        }
        return result;
    }

    private Neo4jSettings fromNeo4jMap(Map<?, ?> conn) {
        return new Neo4jSettings(
                str(conn.get("url"), ""),
                str(conn.get("username"), "neo4j"),
                firstNonBlank(str(conn.get("apiKey"), ""), str(conn.get("password"), "")),
                str(conn.get("database"), "neo4j"),
                str(conn.get("transport"), "http"),
                str(conn.get("proxyUrl"), ""),
                conn.get("insecureSkipVerify") instanceof Boolean flag ? flag : true,
                conn.get("timeoutSeconds") instanceof Number number ? number.doubleValue() : 15.0,
                Map.of());
    }

    /** SMTP 邮件配置 */
    public record MailSettings(
            boolean enabled, String host, int port, String username, String password,
            String from, boolean ssl, double timeoutSeconds) {
    }

    /** 认证配置：游客登录开关 + SMTP */
    public record AuthSettings(boolean guestLoginEnabled, MailSettings smtp) {
    }

    @SuppressWarnings("unchecked")
    public AuthSettings auth() {
        var section = section("auth");
        var smtpRaw = section.get("smtp") instanceof Map<?, ?> map ? (Map<String, Object>) map : Map.<String, Object>of();
        return new AuthSettings(
                bool(section, "guestLoginEnabled", true),
                new MailSettings(
                        bool(smtpRaw, "enabled", false),
                        str(smtpRaw, "host", ""),
                        (int) Math.round(num(smtpRaw, "port", 465)),
                        str(smtpRaw, "username", ""),
                        str(smtpRaw, "password", ""),
                        str(smtpRaw, "from", ""),
                        bool(smtpRaw, "ssl", true),
                        num(smtpRaw, "timeoutSeconds", 10.0)));
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> section(String name) {
        var value = rawConfig().get(name);
        return value instanceof Map<?, ?> map ? (Map<String, Object>) map : Map.of();
    }

    /**
     * 地图供应商启用顺序（管理端可配）：section mapProviders
     * {"order": ["tianditu","amap"], "enabled": {"tianditu": true, "amap": true}}。
     * 未配置时按 fallbackPrimary 优先、另一家兜底；全部被禁用时同样回退默认，保证地图能力不失联。
     */
    @SuppressWarnings("unchecked")
    public java.util.List<String> mapProviderOrder(String fallbackPrimary) {
        var known = java.util.List.of("tianditu", "amap");
        var section = section("mapProviders");
        var order = new java.util.ArrayList<String>();
        if (section.get("order") instanceof java.util.List<?> configured) {
            for (var item : configured) {
                var name = String.valueOf(item).toLowerCase().trim();
                if (known.contains(name) && !order.contains(name)) {
                    order.add(name);
                }
            }
        }
        for (var name : known) {
            if (!order.contains(name)) {
                order.add(name);
            }
        }
        var enabled = section.get("enabled") instanceof Map<?, ?> map ? (Map<String, Object>) map : Map.<String, Object>of();
        var result = order.stream()
                .filter(name -> !(enabled.get(name) instanceof Boolean flag) || flag)
                .toList();
        if (result.isEmpty()) {
            var primary = known.contains(fallbackPrimary) ? fallbackPrimary : "tianditu";
            return primary.equals("tianditu") ? java.util.List.of("tianditu", "amap") : java.util.List.of("amap", "tianditu");
        }
        // 未显式配置 order 时，把 fallbackPrimary 提到最前
        if (!(section.get("order") instanceof java.util.List<?>) && result.contains(fallbackPrimary)) {
            var reordered = new java.util.ArrayList<String>();
            reordered.add(fallbackPrimary);
            result.stream().filter(name -> !name.equals(fallbackPrimary)).forEach(reordered::add);
            return reordered;
        }
        return result;
    }

    private String str(Map<String, Object> section, String key, String fallback) {
        var value = section.get(key);
        if (value instanceof String text && !text.isBlank()) {
            return text.trim();
        }
        return fallback == null ? "" : fallback;
    }

    private String str(Object value, String fallback) {
        if (value instanceof String text && !text.isBlank()) {
            return text.trim();
        }
        return fallback == null ? "" : fallback;
    }

    /** 读取配置里的列表字段（如 embeddingProviders / rerankProviders） */
    private List<?> list(Map<String, Object> section, String key) {
        return section.get(key) instanceof List<?> list ? list : List.of();
    }

    private double num(Map<String, Object> section, String key, double fallback) {
        if (section.get(key) instanceof Number number) {
            return number.doubleValue();
        }
        return fallback;
    }

    private boolean bool(Map<String, Object> section, String key, boolean fallback) {
        if (section.get(key) instanceof Boolean flag) {
            return flag;
        }
        return fallback;
    }

    private String firstNonBlank(String... values) {
        for (String value : values) {
            if (value != null && !value.isBlank()) {
                return value;
            }
        }
        return "";
    }
}
