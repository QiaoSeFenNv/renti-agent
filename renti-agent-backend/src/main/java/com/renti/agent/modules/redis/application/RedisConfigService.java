package com.renti.agent.modules.redis.application;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import com.renti.agent.modules.platform.application.SystemIntegrationsConfigService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import static com.renti.agent.modules.platform.application.SystemIntegrationsConfigService.asMap;

/**
 * Redis 集群配置读取/保存。仅操作 system_integrations.redis 段，
 * 与 GraphConfigService 对等，不侵入其他模块的保存逻辑。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class RedisConfigService {

    private final SystemIntegrationsConfigService systemIntegrationsConfigService;
    private final IntegrationSettingsService integrationSettingsService;

    @Transactional(readOnly = true)
    public Map<String, Object> getPayload() {
        var body = publicPayload();
        body.put("summary", "Redis 集群配置已读取。");
        return body;
    }

    @Transactional
    public Map<String, Object> updatePayload(Map<String, Object> payload) {
        var source = payload == null ? Map.<String, Object>of() : payload;
        var redis = new LinkedHashMap<>(asMap(integrationSettingsService.rawConfig().get("redis")));
        if (source.get("instances") instanceof List<?> incoming) {
            redis.put("instances", incoming);
        }
        if (source.containsKey("keyPrefix")) redis.put("keyPrefix", source.get("keyPrefix"));
        if (source.containsKey("timeoutSeconds")) redis.put("timeoutSeconds", source.get("timeoutSeconds"));
        if (source.get("features") instanceof Map<?, ?> features) redis.put("features", features);
        if (source.get("ttl") instanceof Map<?, ?> ttl) redis.put("ttl", ttl);
        systemIntegrationsConfigService.mergeAndSave(Map.of("redis", redis));
        integrationSettingsService.invalidate();
        log.info("Redis cluster config updated");
        var body = publicPayload();
        body.put("summary", "Redis 集群配置已保存，即时生效。");
        return body;
    }

    @Transactional
    public Map<String, Object> deleteInstance(String name) {
        var typed = integrationSettingsService.redis();
        var kept = new java.util.ArrayList<Map<String, Object>>();
        for (var inst : typed.instances()) {
            if (name != null && name.equals(inst.name())) continue;
            var item = new LinkedHashMap<String, Object>();
            item.put("name", inst.name());
            item.put("url", inst.url());
            item.put("transport", inst.transport());
            item.put("enabled", true);
            kept.add(item);
        }
        var redis = new LinkedHashMap<>(asMap(integrationSettingsService.rawConfig().get("redis")));
        redis.put("instances", kept);
        systemIntegrationsConfigService.mergeAndSave(Map.of("redis", redis));
        integrationSettingsService.invalidate();
        log.info("Redis instance {} deleted", name);
        var body = publicPayload();
        body.put("summary", "实例 " + name + " 已删除。");
        return body;
    }

    LinkedHashMap<String, Object> publicPayload() {
        var typed = integrationSettingsService.redis();
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("configured", typed.enabled());
        body.put("keyPrefix", typed.keyPrefix());
        body.put("timeoutSeconds", typed.timeoutSeconds());

        var features = new LinkedHashMap<String, Object>();
        features.put("upstreamCache", typed.upstreamCache());
        features.put("llmCache", typed.llmCache());
        features.put("rateLimit", typed.rateLimit());
        features.put("sessionCache", typed.sessionCache());
        body.put("features", features);

        var ttl = new LinkedHashMap<String, Object>();
        ttl.put("mapSeconds", typed.mapTtlSeconds());
        ttl.put("embeddingSeconds", typed.embeddingTtlSeconds());
        ttl.put("llmSeconds", typed.llmTtlSeconds());
        body.put("ttl", ttl);

        var instances = new java.util.ArrayList<Map<String, Object>>();
        for (var inst : typed.instances()) {
            var item = new LinkedHashMap<String, Object>();
            item.put("name", inst.name());
            item.put("url", inst.url());
            item.put("transport", inst.transport());
            item.put("enabled", true);
            instances.add(item);
        }
        body.put("instances", instances);
        return body;
    }
}