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

    /** LLM 配置：provider ∈ openai（Chat Completions）| openai-responses（Responses API）| anthropic */
    public record LlmSettings(String provider, String apiKey, String baseUrl, String chatModel, double timeoutSeconds) {
    }

    /**
     * LLM 配置池成员：一个可用的上游端点，自带模型名与档位映射。
     * 调用方按 {@link #llmProviders()} 的顺序依次尝试，失败降级下一个。
     */
    public record LlmProvider(String name, String provider, String baseUrl, String apiKey,
                              String chatModel, Map<String, String> modelProfiles, double timeoutSeconds) {

        /** 按档位取模型名：成员档位映射 &gt; 成员默认模型 */
        public String modelForProfile(String profile) {
            if (profile != null && !profile.isBlank() && modelProfiles != null) {
                var mapped = modelProfiles.get(profile);
                if (mapped != null && !mapped.isBlank()) {
                    return mapped.trim();
                }
            }
            return chatModel;
        }
    }

    /** 地图供应商 Key：DB 优先、env 兜底，改后即时生效 */
    public record MapKeys(String tiandituServerKey, String amapWebServiceKey) {
    }

    /**
     * 系统运行参数：DB 优先、env 兜底。
     * curlHelperUrl / imageProxy / agentBaseUrl 即时生效；imageCacheDir 首次用到后固定，改后需重启。
     */
    public record SystemSettings(String curlHelperUrl, String imageProxy,
                                 String agentBaseUrl, String imageCacheDir) {
    }

    /**
     * Redis 集群的一个实例（Upstash 等小容量库，按一致性哈希分片叠加容量）。
     * transport：auto（Upstash 走 HTTPS REST、其余走原生协议）| rest | resp。
     */
    public record RedisInstance(String name, String url, String transport) {
    }

    /**
     * 用户导入房源的独立基础设施（userImport 段）：与平台房源物理隔离。
     * 所有用户导入的数据共用这一套 Qdrant + Neo4j，库内按 ownerUserId 过滤隔离。
     */
    public record UserImportSettings(
            String qdrantUrl, String qdrantApiKey, String qdrantCollection,
            String neo4jUri, String neo4jUsername, String neo4jPassword, String neo4jDatabase,
            boolean enabled) {

        public boolean configured() {
            return enabled
                    && !qdrantUrl.isBlank() && !qdrantApiKey.isBlank() && !qdrantCollection.isBlank()
                    && !neo4jUri.isBlank();
        }
    }

    /** 搜索引擎配置：一个引擎（Tavily 入池、LangSearch 免费直配）；monthlyQuota 用于 Tavily 额度限流 */
    public record SearchEngine(String name, String provider, String apiKey, String endpoint,
                               boolean enabled, long monthlyQuota) {
    }

    /**
     * 搜索引擎配置（search 段）。引擎列表空 = 整个搜索工具禁用。
     * apiKey 按密钥字段脱敏；monthlyQuota 单位为每月可用次数，0 = 不限。
     */
    public record SearchSettings(List<SearchEngine> engines, double timeoutSeconds) {

        public boolean enabled() {
            return engines != null && !engines.isEmpty();
        }
    }

    /**
     * Redis 集群配置。Redis 是「可失去的热层」：整段留空即全局禁用，
     * 任一实例不可用时业务自动回落原路径（PG / 直连上游），只损性能不损功能。
     * 故不设 env 兜底——库里没配就是没有。
     */
    public record RedisSettings(List<RedisInstance> instances, String keyPrefix, double timeoutSeconds,
                                boolean upstreamCache, boolean llmCache, boolean rateLimit, boolean sessionCache,
                                long mapTtlSeconds, long embeddingTtlSeconds, long llmTtlSeconds) {

        /** 是否有可用实例（无实例 = 整体禁用） */
        public boolean enabled() {
            return instances != null && !instances.isEmpty();
        }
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
                str(section, "deepseekApiKey", ""),
                str(section, "deepseekBaseUrl", "https://api.deepseek.com"),
                str(section, "deepseekChatModel", "deepseek-chat"),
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

    /** 模型档位映射（llm.modelProfiles.{fast|balanced|deep}）；未配置回落主端点默认模型 */
    public String llmModelForProfile(String profile) {
        var chain = llmProviders();
        if (!chain.isEmpty()) {
            return chain.get(0).modelForProfile(profile);
        }
        return globalModelProfiles().getOrDefault(profile == null ? "" : profile, llm().chatModel());
    }

    /**
     * LLM 调用链：llm.providers 中「已启用且填写完整」的成员，按配置顺序返回。
     * 池为空时回落到单端点旧配置（llm.deepseekXxx / env），保证既有部署零改动可用。
     */
    @SuppressWarnings("unchecked")
    public List<LlmProvider> llmProviders() {
        var section = section("llm");
        var global = globalModelProfiles();
        var result = new java.util.ArrayList<LlmProvider>();
        if (section.get("providers") instanceof List<?> rows) {
            for (var raw : rows) {
                if (!(raw instanceof Map<?, ?> map)) {
                    continue;
                }
                var item = (Map<String, Object>) map;
                if (item.get("enabled") instanceof Boolean enabled && !enabled) {
                    continue;
                }
                var baseUrl = str(item.get("baseUrl"), "");
                var apiKey = str(item.get("apiKey"), "");
                var chatModel = str(item.get("chatModel"), "");
                var provider = normalizeProvider(str(item.get("provider"), "openai"));
                // Ollama 本地无 Key，放行空 apiKey；其余协议仍要求 Key 完整
                var keyless = "ollama".equals(provider);
                if (baseUrl.isBlank() || chatModel.isBlank() || (!keyless && apiKey.isBlank())) {
                    continue;
                }
                var profiles = new LinkedHashMap<>(global);
                profiles.putAll(profileMap(item.get("modelProfiles")));
                result.add(new LlmProvider(
                        str(item.get("name"), baseUrl),
                        provider,
                        baseUrl, apiKey, chatModel, Map.copyOf(profiles),
                        item.get("timeoutSeconds") instanceof Number number ? number.doubleValue() : 30.0));
            }
        }
        if (!result.isEmpty()) {
            return List.copyOf(result);
        }
        var legacy = llm();
        if (legacy.apiKey().isBlank()) {
            return List.of();
        }
        return List.of(new LlmProvider("默认端点", legacy.provider(), legacy.baseUrl(), legacy.apiKey(),
                legacy.chatModel(), global, legacy.timeoutSeconds()));
    }

    /** 协议归一化：对齐 LlmGateway 支持的协议，未知值回落 openai 兼容 */
    private static String normalizeProvider(String raw) {
        var text = raw == null ? "" : raw.trim().toLowerCase();
        return switch (text) {
            case "anthropic", "gemini", "azure", "ollama", "openai-responses" -> text;
            default -> "openai";
        };
    }

    /** 全局档位映射（llm.modelProfiles），作为池成员未配档位时的兜底 */
    private Map<String, String> globalModelProfiles() {
        return profileMap(section("llm").get("modelProfiles"));
    }

    private Map<String, String> profileMap(Object value) {
        var result = new LinkedHashMap<String, String>();
        if (value instanceof Map<?, ?> map) {
            map.forEach((key, item) -> {
                if (item instanceof String text && !text.isBlank()) {
                    result.put(String.valueOf(key), text.trim());
                }
            });
        }
        return result;
    }

    /** 地图 Key：DB（mapProviders 段）配置，无 env 兜底 */
    public MapKeys mapKeys() {
        var section = section("mapProviders");
        return new MapKeys(
                str(section, "tiandituServerKey", ""),
                str(section, "amapWebServiceKey", ""));
    }

    /** 系统运行参数：DB（system 段）配置，无 env 兜底 */
    public SystemSettings system() {
        var section = section("system");
        return new SystemSettings(
                str(section, "curlHelperUrl", ""),
                str(section, "imageProxy", ""),
                str(section, "agentBaseUrl", ""),
                str(section, "imageCacheDir", "data/listing-images"));
    }

    /** Redis 集群配置（redis 段）：无实例即禁用，不回落 env */
    @SuppressWarnings("unchecked")
    public RedisSettings redis() {
        var section = section("redis");
        var instances = new java.util.ArrayList<RedisInstance>();
        if (section.get("instances") instanceof List<?> rows) {
            for (var raw : rows) {
                if (!(raw instanceof Map<?, ?> map)) {
                    continue;
                }
                var item = (Map<String, Object>) map;
                if (item.get("enabled") instanceof Boolean enabled && !enabled) {
                    continue;
                }
                var url = str(item.get("url"), "");
                if (url.isBlank()) {
                    continue;
                }
                instances.add(new RedisInstance(str(item.get("name"), url), url,
                        str(item.get("transport"), "auto")));
            }
        }
        var features = section.get("features") instanceof Map<?, ?> map
                ? (Map<String, Object>) map : Map.<String, Object>of();
        var ttl = section.get("ttl") instanceof Map<?, ?> map ? (Map<String, Object>) map : Map.<String, Object>of();
        return new RedisSettings(
                List.copyOf(instances),
                str(section, "keyPrefix", "renti:"),
                num(section, "timeoutSeconds", 3.0),
                bool(features, "upstreamCache", true),
                bool(features, "llmCache", true),
                bool(features, "rateLimit", true),
                bool(features, "sessionCache", false),
                (long) num(ttl, "mapSeconds", 86400),
                (long) num(ttl, "embeddingSeconds", 86400),
                (long) num(ttl, "llmSeconds", 3600));
    }

    /** 搜索引擎配置（search 段）：空列表即禁用搜索工具 */
    @SuppressWarnings("unchecked")
    public SearchSettings search() {
        var section = section("search");
        var engines = new java.util.ArrayList<SearchEngine>();
        if (section.get("engines") instanceof List<?> rows) {
            for (var raw : rows) {
                if (!(raw instanceof Map<?, ?> map)) {
                    continue;
                }
                var item = (Map<String, Object>) map;
                if (item.get("enabled") instanceof Boolean enabled && !enabled) {
                    continue;
                }
                var provider = str(item.get("provider"), str(item.get("name"), ""));
                if (provider.isBlank()) {
                    continue;
                }
                engines.add(new SearchEngine(
                        str(item.get("name"), provider),
                        provider,
                        str(item.get("apiKey"), ""),
                        str(item.get("endpoint"), ""),
                        true,
                        item.get("monthlyQuota") instanceof Number n ? n.longValue() : 0L));
            }
        }
        return new SearchSettings(List.copyOf(engines), num(section, "timeoutSeconds", 15.0));
    }

    /** 用户导入房源独立基础设施（userImport 段）：独立 Qdrant + Neo4j，与平台物理隔离 */
    public UserImportSettings userImport() {
        var section = section("userImport");
        return new UserImportSettings(
                str(section, "qdrantUrl", ""),
                str(section, "qdrantApiKey", ""),
                str(section, "qdrantCollection", "renti_user_imports"),
                str(section, "neo4jUri", ""),
                str(section, "neo4jUsername", "neo4j"),
                str(section, "neo4jPassword", ""),
                str(section, "neo4jDatabase", "neo4j"),
                bool(section, "enabled", false));
    }

    public RagSettings rag() {
        var section = section("rag");
        return new RagSettings(
                str(section, "qdrantUrl", ""),
                str(section, "qdrantApiKey", ""),
                str(section, "qdrantCollection", "renti_listings_v2"),
                str(section, "jinaUrl", "https://api.jina.ai/v1/embeddings"),
                str(section, "jinaApiKey", ""),
                str(section, "jinaModel", "jina-embeddings-v3"),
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
                str(section, "url", ""),
                str(section, "username", "neo4j"),
                firstNonBlank(str(section, "apiKey", ""), str(section, "password", "")),
                str(section, "database", "neo4j"),
                str(section, "transport", "http"),
                str(section, "proxyUrl", ""),
                bool(section, "insecureSkipVerify", false),
                num(section, "timeoutSeconds", 15.0),
                mergedNeo4jInstances(section));
    }

    /** 按城市独立实例：DB 段 instances（数据库配置，无 env 兜底） */
    @SuppressWarnings("unchecked")
    private Map<String, Neo4jSettings> mergedNeo4jInstances(Map<String, Object> section) {
        var merged = new LinkedHashMap<String, Object>();
        if (section.get("instances") instanceof Map<?, ?> dbInstances) {
            merged.putAll((Map<String, Object>) dbInstances);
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
    /** 认证配置：游客登录开关 + 邀请码注册开关 */
    @SuppressWarnings("unchecked")
    public AuthSettings auth() {
        var section = section("auth");
        return new AuthSettings(
                bool(section, "guestLoginEnabled", true),
                bool(section, "inviteRequired", false));
    }

    /** 认证配置：游客登录开关 + 邀请码注册开关 */
    public record AuthSettings(boolean guestLoginEnabled, boolean inviteRequired) {
    }

    /** 识图模型号池成员 */
    public record VisionProvider(String name, String provider, String baseUrl,
                                 String apiKey, String model, boolean enabled, double timeoutSeconds) {
    }

    /** 人机校验（Turnstile/hCaptcha）号池成员 */
    public record TurnstileProvider(String name, String siteKey, String secretKey, boolean enabled) {
    }

    /** 识图配置（vision 段）：号池列表，按顺序尝试 */
    @SuppressWarnings("unchecked")
    public List<VisionProvider> visionProviders() {
        var section = section("vision");
        var result = new java.util.ArrayList<VisionProvider>();
        if (section.get("providers") instanceof List<?> rows) {
            for (var raw : rows) {
                if (!(raw instanceof Map<?, ?> map)) continue;
                var item = (Map<String, Object>) map;
                if (item.get("enabled") instanceof Boolean enabled && !enabled) continue;
                var baseUrl = str(item.get("baseUrl"), "");
                var apiKey = str(item.get("apiKey"), "");
                var model = str(item.get("model"), "");
                if (baseUrl.isBlank() || apiKey.isBlank() || model.isBlank()) continue;
                result.add(new VisionProvider(
                        str(item.get("name"), baseUrl),
                        str(item.get("provider"), "openai"),
                        baseUrl, apiKey, model,
                        true,
                        item.get("timeoutSeconds") instanceof Number n ? n.doubleValue() : 30.0));
            }
        }
        return List.copyOf(result);
    }

    /** 人机校验（Turnstile/hCaptcha）配置：从 DB 的 turnstile 段读取号池，第一个启用的生效 */
    @SuppressWarnings("unchecked")
    public List<TurnstileProvider> turnstileProviders() {
        var section = section("turnstile");
        var result = new java.util.ArrayList<TurnstileProvider>();
        if (section.get("providers") instanceof List<?> rows) {
            for (var raw : rows) {
                if (!(raw instanceof Map<?, ?> map)) continue;
                var item = (Map<String, Object>) map;
                if (item.get("enabled") instanceof Boolean enabled && !enabled) continue;
                var siteKey = str(item.get("siteKey"), "");
                var secretKey = str(item.get("secretKey"), "");
                if (siteKey.isBlank() || secretKey.isBlank()) continue;
                result.add(new TurnstileProvider(
                        str(item.get("name"), "captcha-" + (result.size() + 1)),
                        siteKey, secretKey, true));
            }
        }
        return List.copyOf(result);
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
