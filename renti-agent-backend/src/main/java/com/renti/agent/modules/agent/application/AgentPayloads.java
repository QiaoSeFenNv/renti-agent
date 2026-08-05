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
     * 解析本次请求应使用的 LLM override：个人自备 Key 优先；否则平台配置 + 按用途模型
     * （用户按用途自选 > modelProfile 档位映射 > 平台默认模型）。返回 {override, personal}。
     */
    public static Map<String, Object> resolveLlm(
            com.renti.agent.modules.platform.application.IntegrationSettingsService integrationSettings,
            Map<String, Object> userSettings, String purposeModelKey, String modelProfile) {
        var personal = personalLlm(userSettings);
        if (!personal.isEmpty()) {
            return personal;
        }
        var cfg = integrationSettings.llm();
        if (cfg.apiKey().isBlank()) {
            return Map.of();
        }
        var purposeModel = text(userSettings == null ? null : userSettings.get(purposeModelKey));
        var model = !purposeModel.isEmpty() ? purposeModel : integrationSettings.llmModelForProfile(modelProfile);
        Map<String, Object> llm = new java.util.LinkedHashMap<>();
        llm.put("provider", cfg.provider());
        llm.put("apiKey", cfg.apiKey());
        llm.put("baseUrl", cfg.baseUrl());
        llm.put("model", model);
        return llm;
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
