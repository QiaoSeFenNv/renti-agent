package com.renti.agent.modules.agent.application;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.renti.agent.infrastructure.persistence.entity.ListingEntity;

/**
 * agent 模块内的 payload 组装工具：ListingEntity → 契约 camelCase Map 等。
 */
public final class AgentPayloads {

    private AgentPayloads() {
    }

    public static Map<String, Object> listingMap(ListingEntity entity) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("listingId", entity.getListingId());
        map.put("id", entity.getListingId());
        map.put("city", entity.getCity());
        map.put("district", entity.getDistrict());
        map.put("businessArea", entity.getBusinessArea());
        map.put("community", entity.getCommunity());
        map.put("title", entity.getTitle());
        map.put("longitude", entity.getLongitude());
        map.put("latitude", entity.getLatitude());
        map.put("rentPrice", entity.getRentPrice());
        map.put("layout", entity.getLayout());
        map.put("areaSqm", entity.getAreaSqm());
        map.put("rentType", entity.getRentType());
        map.put("nearestMetro", entity.getNearestMetro());
        map.put("metroDistanceM", entity.getMetroDistanceM());
        map.put("commuteMinutes", entity.getCommuteMinutes());
        map.put("tags", entity.getTags() == null ? List.of() : entity.getTags());
        map.put("riskTags", entity.getRiskTags() == null ? List.of() : entity.getRiskTags());
        map.put("source", entity.getSource());
        map.put("sourceName", entity.getSourceName());
        map.put("sourceUrl", entity.getSourceUrl());
        map.put("provider", entity.getProvider());
        map.put("image", entity.getImage());
        map.put("images", entity.getImages() == null ? List.of() : entity.getImages());
        map.put("publishedAt", entity.getPublishedAt());
        map.put("updatedAt", entity.getUpdatedAt());
        return map;
    }

    /** 用户自备 LLM 配置：apiKey 非空才生效，随请求透传给 Python（不落日志） */
    public static Map<String, Object> personalLlm(Map<String, Object> settings) {
        var source = settings == null ? Map.<String, Object>of() : settings;
        var apiKey = text(source.get("personalLlmApiKey"));
        if (apiKey.isEmpty()) {
            return Map.of();
        }
        Map<String, Object> llm = new java.util.LinkedHashMap<>();
        llm.put("provider", "anthropic".equalsIgnoreCase(text(source.get("personalLlmProvider"))) ? "anthropic" : "openai");
        llm.put("apiKey", apiKey);
        llm.put("baseUrl", text(source.get("personalLlmBaseUrl")));
        llm.put("model", text(source.get("personalLlmModel")));
        return llm;
    }

    /**
     * 解析本次请求应使用的 LLM override：个人自备 Key 优先；否则取平台 LLM 配置池的首个端点
     * + 按用途模型（用户按用途自选 &gt; modelProfile 档位映射 &gt; 该端点默认模型），
     * 池内其余端点作为 fallbacks 一并透传，由 Python 侧顺序降级。
     */
    public static Map<String, Object> resolveLlm(
            com.renti.agent.modules.platform.application.IntegrationSettingsService integrationSettings,
            Map<String, Object> userSettings, String purposeModelKey, String modelProfile) {
        var personal = personalLlm(userSettings);
        if (!personal.isEmpty()) {
            return personal;
        }
        var chain = integrationSettings.llmProviders();
        if (chain.isEmpty()) {
            return Map.of();
        }
        var purposeModel = text(userSettings == null ? null : userSettings.get(purposeModelKey));
        Map<String, Object> llm = new java.util.LinkedHashMap<>(
                endpointPayload(chain.get(0), purposeModel, modelProfile));
        var fallbacks = chain.stream().skip(1)
                .map(member -> endpointPayload(member, purposeModel, modelProfile))
                .toList();
        if (!fallbacks.isEmpty()) {
            llm.put("fallbacks", fallbacks);
        }
        return llm;
    }

    /** 单个池成员 → Python 侧可直接使用的端点 payload */
    private static Map<String, Object> endpointPayload(
            com.renti.agent.modules.platform.application.IntegrationSettingsService.LlmProvider member,
            String purposeModel, String modelProfile) {
        Map<String, Object> payload = new java.util.LinkedHashMap<>();
        payload.put("provider", member.provider());
        payload.put("apiKey", member.apiKey());
        payload.put("baseUrl", member.baseUrl());
        payload.put("model", purposeModel.isEmpty() ? member.modelForProfile(modelProfile) : purposeModel);
        return payload;
    }

    /**
     * Redis 配置透传给 Python：实例表 + 键前缀 + TTL。
     * 由请求携带而非 Python 自己读库——改配置立刻对两侧同时生效，也免得 Python 再连一次 PG。
     * 未启用或未开上游缓存时返回空表，Python 侧即视为禁用。
     */
    public static Map<String, Object> redisConfig(
            com.renti.agent.modules.platform.application.IntegrationSettingsService integrationSettings) {
        var config = integrationSettings.redis();
        if (!config.enabled() || !config.upstreamCache()) {
            return Map.of();
        }
        var instances = new java.util.ArrayList<Map<String, Object>>();
        for (var instance : config.instances()) {
            instances.add(Map.of("name", instance.name(), "url", instance.url()));
        }
        Map<String, Object> payload = new java.util.LinkedHashMap<>();
        payload.put("instances", instances);
        payload.put("keyPrefix", config.keyPrefix());
        payload.put("ttl", Map.of("mapSeconds", config.mapTtlSeconds()));
        return payload;
    }

    /**
     * 搜索引擎配置透传给 Python：启用的引擎表 + 超时。
     * 与 redisConfig 相同的透传模式——改配置立刻对两侧同时生效，Python 不自己连库。
     * 未启用时返回空表，Python 侧视为禁用搜索工具。
     */
    public static Map<String, Object> searchConfig(
            com.renti.agent.modules.platform.application.IntegrationSettingsService integrationSettings) {
        var config = integrationSettings.search();
        if (!config.enabled()) {
            return Map.of();
        }
        var engines = new java.util.ArrayList<Map<String, Object>>();
        for (var engine : config.engines()) {
            engines.add(Map.of(
                    "name", engine.name(),
                    "provider", engine.provider(),
                    "apiKey", engine.apiKey(),
                    "endpoint", engine.endpoint(),
                    "monthlyQuota", engine.monthlyQuota()));
        }
        Map<String, Object> payload = new java.util.LinkedHashMap<>();
        payload.put("engines", engines);
        payload.put("timeoutSeconds", config.timeoutSeconds());
        return payload;
    }

    public static String text(Object value) {
        return value == null ? "" : String.valueOf(value).trim();
    }

    public static String text(Object value, String fallback) {
        var cleaned = text(value);
        return cleaned.isEmpty() ? fallback : cleaned;
    }

    public static Integer optionalInt(Object value) {
        if (value instanceof Number number) {
            return number.intValue();
        }
        try {
            var cleaned = text(value);
            return cleaned.isEmpty() ? null : (int) Double.parseDouble(cleaned);
        } catch (NumberFormatException e) {
            return null;
        }
    }

    @SuppressWarnings("unchecked")
    public static Map<String, Object> mapValue(Object value) {
        return value instanceof Map<?, ?> map ? (Map<String, Object>) map : Map.of();
    }

    @SuppressWarnings("unchecked")
    public static List<Map<String, Object>> mapList(Object value) {
        if (value instanceof List<?> list) {
            return list.stream()
                    .filter(item -> item instanceof Map<?, ?>)
                    .map(item -> (Map<String, Object>) item)
                    .toList();
        }
        return List.of();
    }
}
