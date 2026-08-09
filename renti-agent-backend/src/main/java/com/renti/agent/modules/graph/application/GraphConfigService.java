package com.renti.agent.modules.graph.application;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import com.renti.agent.modules.platform.application.SystemIntegrationsConfigService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import static com.renti.agent.modules.platform.application.SystemIntegrationsConfigService.boundedDouble;
import static com.renti.agent.modules.platform.application.SystemIntegrationsConfigService.choice;
import static com.renti.agent.modules.platform.application.SystemIntegrationsConfigService.text;

/**
 * Neo4j 配置读取/保存。响应结构对齐旧 graph/config.py 的
 * neo4j_config_public_payload 与 listing_graph.py 的 update_neo4j_config_payload。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class GraphConfigService {

    private final SystemIntegrationsConfigService systemIntegrationsConfigService;
    private final IntegrationSettingsService integrationSettingsService;

    /** GET /api/admin/graph/neo4j/config */
    @Transactional(readOnly = true)
    public Map<String, Object> getPayload() {
        var body = publicPayload();
        body.put("summary", "Neo4j 配置已读取。");
        return body;
    }

    /** PUT /api/admin/graph/neo4j/config：保存到配置中心 neo4j 段 */
    @Transactional
    public Map<String, Object> updatePayload(Map<String, Object> payload) {
        var source = payload == null ? Map.<String, Object>of() : payload;
        var current = systemIntegrationsConfigService.normalizedNeo4jSection();
        var neo4j = new LinkedHashMap<String, Object>(current);
        neo4j.put("url", text(source.get("url"), text(current.get("url"), "")));
        neo4j.put("username", text(source.get("username"), text(current.get("username"), "neo4j")));
        neo4j.put("database", text(source.get("database"), text(current.get("database"), "neo4j")));
        neo4j.put("httpUrl", text(source.get("httpUrl"), ""));
        neo4j.put("proxyUrl", text(source.get("proxyUrl"), ""));
        neo4j.put("transport", choice(source.get("transport"), Set.of("auto", "bolt", "http"), "auto"));
        neo4j.put("caBundle", text(source.get("caBundle"), ""));
        neo4j.put("insecureSkipVerify", Boolean.TRUE.equals(source.get("insecureSkipVerify")));
        neo4j.put("timeoutSeconds", boundedDouble(source.get("timeoutSeconds"), 15.0, 1.0, 120.0));
        neo4j.put("auraInstanceId", text(source.get("auraInstanceId"), ""));
        neo4j.put("auraInstanceName", text(source.get("auraInstanceName"), ""));
        if (source.get("instances") instanceof Map<?, ?> updatedInstances) {
            neo4j.put("instances", updatedInstances);
        }
        var apiKey = text(source.get("apiKey"), "");
        if (Boolean.TRUE.equals(source.get("clearApiKey"))) {
            neo4j.put("apiKey", "");
        } else if (!apiKey.isEmpty()) {
            neo4j.put("apiKey", apiKey);
        }
        systemIntegrationsConfigService.mergeAndSave(Map.of("neo4j", neo4j));
        log.info("Neo4j config updated");

        var body = publicPayload();
        body.put("summary", "Neo4j 配置已保存到数据库。API key 不会在接口中回显。");
        return body;
    }

    /** 数据库配置叠加环境变量兜底后的 neo4j 生效视图 */
    @Transactional(readOnly = true)
    public Map<String, Object> effectiveNeo4j() {
        var section = new LinkedHashMap<>(systemIntegrationsConfigService.normalizedNeo4jSection());
        var typed = integrationSettingsService.neo4j();
        fallback(section, "url", typed.url());
        fallback(section, "apiKey", typed.password());
        fallback(section, "username", typed.username());
        fallback(section, "database", typed.database());
        fallback(section, "proxyUrl", typed.proxyUrl());
        return section;
    }

    public boolean configured(Map<String, Object> neo4j) {
        return !text(neo4j.get("url"), "").isEmpty() && !text(neo4j.get("apiKey"), "").isEmpty();
    }

    /** 全部城市实例（城市名 → 连接），来自 DB 段与 env NEO4J_INSTANCES 合并 */
    public Map<String, IntegrationSettingsService.Neo4jSettings> instances() {
        return integrationSettingsService.neo4j().instances();
    }

    /** 指定城市实例连接；城市空/未配置返回 null */
    public IntegrationSettingsService.Neo4jSettings instanceFor(String city) {
        if (city == null || city.isBlank()) {
            return null;
        }
        return instances().get(city.strip());
    }

    /** 城市实例连接，缺省回退默认实例（现有单库配置） */
    public IntegrationSettingsService.Neo4jSettings resolveInstance(String city) {
        var instance = instanceFor(city);
        return instance != null ? instance : integrationSettingsService.neo4j();
    }

    /** 对齐旧 neo4j_config_public_payload（不含 summary） */
    LinkedHashMap<String, Object> publicPayload() {
        var neo4j = effectiveNeo4j();
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("configured", configured(neo4j));
        body.put("urlConfigured", !text(neo4j.get("url"), "").isEmpty());
        body.put("apiKeyConfigured", !text(neo4j.get("apiKey"), "").isEmpty());
        body.put("apiKey", text(neo4j.get("apiKey"), ""));
        body.put("username", text(neo4j.get("username"), "neo4j"));
        body.put("database", text(neo4j.get("database"), "neo4j"));
        body.put("auraConfigured", !text(neo4j.get("auraInstanceId"), "").isEmpty()
                || !text(neo4j.get("auraInstanceName"), "").isEmpty());
        body.put("httpConfigured", !text(neo4j.get("httpUrl"), "").isEmpty());
        body.put("proxyConfigured", !text(neo4j.get("proxyUrl"), "").isEmpty());
        body.put("caBundleConfigured", !text(neo4j.get("caBundle"), "").isEmpty());
        body.put("transport", text(neo4j.get("transport"), "auto"));
        body.put("instances", instancesView());
        body.put("warnings", List.of());
        return body;
    }

    /** 城市实例只读视图（密钥不回显，仅 apiKeyConfigured 标记） */
    private Map<String, Object> instancesView() {
        var view = new LinkedHashMap<String, Object>();
        for (var entry : instances().entrySet()) {
            var conn = entry.getValue();
            var m = new LinkedHashMap<String, Object>();
            m.put("url", conn.url());
            m.put("username", conn.username());
            m.put("database", conn.database());
            m.put("proxyUrl", conn.proxyUrl());
            m.put("apiKeyConfigured", !conn.password().isBlank());
            m.put("apiKey", conn.password());
            m.put("insecureSkipVerify", conn.insecureSkipVerify());
            view.put(entry.getKey(), m);
        }
        return view;
    }

    /** PUT /api/admin/graph/neo4j/instances/{city}：新建或更新单个城市实例，其余实例保留 */
    @Transactional
    public Map<String, Object> updateInstance(String city, Map<String, Object> payload) {
        var source = payload == null ? Map.<String, Object>of() : payload;
        var current = systemIntegrationsConfigService.normalizedNeo4jSection();
        var neo4j = new LinkedHashMap<String, Object>(current);
        var instances = new LinkedHashMap<String, Object>();
        if (current.get("instances") instanceof Map<?, ?> raw) {
            for (var entry : raw.entrySet()) {
                instances.put(String.valueOf(entry.getKey()), entry.getValue());
            }
        }
        var existing = instances.get(city);
        var existingMap = existing instanceof Map<?, ?> m
                ? new LinkedHashMap<String, Object>((Map<String, Object>) m)
                : new LinkedHashMap<String, Object>();
        var cfg = new LinkedHashMap<String, Object>(existingMap);
        cfg.put("url", text(source.get("url"), text(existingMap.get("url"), "")));
        cfg.put("username", text(source.get("username"), text(existingMap.get("username"), "neo4j")));
        cfg.put("database", text(source.get("database"), text(existingMap.get("database"), "neo4j")));
        cfg.put("proxyUrl", text(source.get("proxyUrl"), text(existingMap.get("proxyUrl"), "")));
        cfg.put("transport", choice(source.get("transport"), Set.of("auto", "bolt", "http"),
                text(existingMap.get("transport"), "auto")));
        cfg.put("insecureSkipVerify", Boolean.TRUE.equals(source.get("insecureSkipVerify"))
                || Boolean.TRUE.equals(existingMap.get("insecureSkipVerify")));
        var apiKey = text(source.get("apiKey"), "");
        if (Boolean.TRUE.equals(source.get("clearApiKey"))) {
            cfg.put("apiKey", "");
        } else if (!apiKey.isEmpty()) {
            cfg.put("apiKey", apiKey);
        }
        instances.put(city, cfg);
        neo4j.put("instances", instances);
        systemIntegrationsConfigService.mergeAndSave(Map.of("neo4j", neo4j));
        log.info("Neo4j instance {} updated", city);

        var body = publicPayload();
        body.put("summary", "实例 " + city + " 配置已保存。");
        return body;
    }

    /** DELETE /api/admin/graph/neo4j/instances/{city}：删除单个城市实例 */
    @Transactional
    public Map<String, Object> deleteInstance(String city) {
        var current = systemIntegrationsConfigService.normalizedNeo4jSection();
        var neo4j = new LinkedHashMap<String, Object>(current);
        var instances = new LinkedHashMap<String, Object>();
        if (current.get("instances") instanceof Map<?, ?> raw) {
            for (var entry : raw.entrySet()) {
                if (city != null && city.equals(String.valueOf(entry.getKey()))) {
                    continue;
                }
                instances.put(String.valueOf(entry.getKey()), entry.getValue());
            }
        }
        neo4j.put("instances", instances);
        systemIntegrationsConfigService.mergeAndSave(Map.of("neo4j", neo4j));
        log.info("Neo4j instance {} deleted", city);

        var body = publicPayload();
        body.put("summary", "实例 " + city + " 已删除。");
        return body;
    }

    private void fallback(Map<String, Object> section, String key, String value) {
        if (text(section.get(key), "").isEmpty() && value != null && !value.isBlank()) {
            section.put(key, value);
        }
    }
}
