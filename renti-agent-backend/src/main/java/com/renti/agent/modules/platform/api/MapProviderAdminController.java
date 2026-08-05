package com.renti.agent.modules.platform.api;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.renti.agent.common.annotation.CurrentAdmin;
import com.renti.agent.infrastructure.client.MapProviderRouter;
import com.renti.agent.modules.auth.application.AdminPrincipal;
import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * 地图/接口提供商管理：勾选启用 + 排序，按序调用、失败降级。
 * 配置存 platform_config 的 system_integrations.mapProviders 段，保存后即时生效
 * （含 LLM 工具链——internal agent-tools 的地图能力同样经过 MapProviderRouter）。
 */
@Slf4j
@RestController
@RequestMapping("/api/admin/map-providers")
@RequiredArgsConstructor
public class MapProviderAdminController {

    private static final List<Map<String, String>> KNOWN = List.of(
            Map.of("name", "tianditu", "label", "天地图（国家平台，免费）"),
            Map.of("name", "amap", "label", "高德地图"));

    private final IntegrationSettingsService integrationSettings;
    private final MapProviderRouter mapProviderRouter;

    /** 当前配置 + 可用性 + 调用计数 */
    @GetMapping
    public Map<String, Object> providers(@CurrentAdmin AdminPrincipal admin) {
        var chain = mapProviderRouter.providerChain();
        var chainNames = chain.stream().map(provider -> provider.name()).toList();
        var counters = mapProviderRouter.callCounters();

        var rows = new ArrayList<Map<String, Object>>();
        for (var known : KNOWN) {
            var name = known.get("name");
            var provider = mapProviderRouter.providerByName(name);
            var row = new LinkedHashMap<String, Object>();
            row.put("name", name);
            row.put("label", known.get("label"));
            row.put("enabled", chainNames.contains(name));
            row.put("order", chainNames.indexOf(name) >= 0 ? chainNames.indexOf(name) : KNOWN.size());
            row.put("keyConfigured", provider.available());
            var calls = new LinkedHashMap<String, Long>();
            counters.forEach((key, value) -> {
                if (key.startsWith(name + ":")) {
                    calls.put(key.substring(name.length() + 1), value);
                }
            });
            row.put("calls", calls);
            rows.add(row);
        }
        rows.sort((a, b) -> Integer.compare((int) a.get("order"), (int) b.get("order")));
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("providers", rows);
        body.put("activeChain", chainNames);
        return body;
    }

    /** {order:["tianditu","amap"], enabled:{"tianditu":true,"amap":true}} → 存配置中心，即时生效 */
    @PutMapping
    public Map<String, Object> update(@CurrentAdmin AdminPrincipal admin,
                                      @RequestBody(required = false) Map<String, Object> payload) {
        var source = payload == null ? Map.<String, Object>of() : payload;
        var mapProviders = new LinkedHashMap<String, Object>();
        if (source.get("order") instanceof List<?> order) {
            mapProviders.put("order", order.stream().map(String::valueOf).toList());
        }
        if (source.get("enabled") instanceof Map<?, ?> enabled) {
            var normalized = new LinkedHashMap<String, Object>();
            enabled.forEach((key, value) -> normalized.put(String.valueOf(key), Boolean.TRUE.equals(value)));
            mapProviders.put("enabled", normalized);
        }
        var config = new LinkedHashMap<>(integrationSettings.rawConfig());
        config.put("mapProviders", mapProviders);
        integrationSettings.saveRawConfig(config);
        integrationSettings.invalidate();
        log.info("Admin {} updated map providers: {}", admin.username(), mapProviders);
        return providers(admin);
    }
}
