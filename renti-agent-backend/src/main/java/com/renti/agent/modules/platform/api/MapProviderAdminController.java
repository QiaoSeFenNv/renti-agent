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

    /** 当前配置 + 可用性 + 调用计数（Key 只回显掩码，不返回原文） */
    @GetMapping
    public Map<String, Object> providers(@CurrentAdmin AdminPrincipal admin) {
        var chain = mapProviderRouter.providerChain();
        var chainNames = chain.stream().map(provider -> provider.name()).toList();
        var counters = mapProviderRouter.callCounters();
        var keys = integrationSettings.mapKeys();

        var rows = new ArrayList<Map<String, Object>>();
        for (var known : KNOWN) {
            var name = known.get("name");
            var provider = mapProviderRouter.providerByName(name);
            var keyList = "amap".equals(name) ? keys.amapWebServiceKeys() : keys.tiandituServerKeys();
            var key = keyList.isEmpty()
                    ? ("amap".equals(name) ? keys.amapWebServiceKey() : keys.tiandituServerKey())
                    : keyList.get(0);
            var row = new LinkedHashMap<String, Object>();
            row.put("name", name);
            row.put("label", known.get("label"));
            row.put("enabled", chainNames.contains(name));
            row.put("order", chainNames.indexOf(name) >= 0 ? chainNames.indexOf(name) : KNOWN.size());
            row.put("keyConfigured", provider.available());
            row.put("keyPoolSize", keyList.size());
            row.put("keyMasked", mask(key));
            row.put("key", key); // 第一把 key 原文，前端兼容旧逻辑用
            row.put("keysMaskedList", keyList.stream().map(MapProviderAdminController::mask).toList());
            row.put("keysList", keyList); // 完整原文数组（仅管理员会话，前端回填多行输入用）
            var calls = new LinkedHashMap<String, Long>();
            counters.forEach((counterKey, value) -> {
                if (counterKey.startsWith(name + ":")) {
                    calls.put(counterKey.substring(name.length() + 1), value);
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

    /**
     * {order:[...], enabled:{...}, keys:{tianditu:"...", amap:"..."}} → 存配置中心，即时生效。
     * keys 中留空的项不覆盖已存 Key（前端不回显原文）；传 "-" 表示清空该 Key 回落 env。
     */
    @PutMapping
    public Map<String, Object> update(@CurrentAdmin AdminPrincipal admin,
                                      @RequestBody(required = false) Map<String, Object> payload) {
        var source = payload == null ? Map.<String, Object>of() : payload;
        var config = new LinkedHashMap<>(integrationSettings.rawConfig());
        var mapProviders = config.get("mapProviders") instanceof Map<?, ?> existing
                ? new LinkedHashMap<String, Object>(castMap(existing)) : new LinkedHashMap<String, Object>();
        if (source.get("order") instanceof List<?> order) {
            mapProviders.put("order", order.stream().map(String::valueOf).toList());
        }
        if (source.get("enabled") instanceof Map<?, ?> enabled) {
            var normalized = new LinkedHashMap<String, Object>();
            enabled.forEach((key, value) -> normalized.put(String.valueOf(key), Boolean.TRUE.equals(value)));
            mapProviders.put("enabled", normalized);
        }
        if (source.get("keys") instanceof Map<?, ?> keys) {
            applyKeys(mapProviders, "tiandituServerKeys", keys.get("tianditu"));
            applyKeys(mapProviders, "amapWebServiceKeys", keys.get("amap"));
        }
        config.put("mapProviders", mapProviders);
        integrationSettings.saveRawConfig(config);
        log.info("Admin {} updated map providers: order={} enabled={}", admin.username(),
                mapProviders.get("order"), mapProviders.get("enabled"));
        return providers(admin);
    }

    /** 空值不覆盖（前端不回显原文）；"-" 清空。单字符串兼容打包为单元素列表，列表直接保存 */
    private void applyKeys(Map<String, Object> section, String field, Object value) {
        if (value == null) {
            return;
        }
        if (value instanceof List<?> list) {
            var normalized = list.stream()
                    .map(String::valueOf)
                    .filter(k -> !k.isBlank())
                    .map(k -> "-".equals(k) ? "" : k) // 空串会被过滤，此处意义不大，保留原样
                    .toList();
            section.put(field, normalized);
            return;
        }
        var text = String.valueOf(value).strip();
        if (text.isEmpty()) {
            return;
        }
        section.put(field, "-".equals(text) ? List.of() : List.of(text));
    }

    /** 兼容旧 applyKey（单 key 场景，号池迁移后仍保留生僻调用路径） */
    private void applyKey(Map<String, Object> section, String field, Object value) {
        var text = value == null ? "" : String.valueOf(value).strip();
        if (text.isEmpty()) {
            return;
        }
        section.put(field, "-".equals(text) ? "" : text);
    }

    // ---------------------------------------------------------------- 天地图瓦片 Key 池

    /** 天地图前端瓦片 Key 池（掩码展示，供管理端查看） */
    @GetMapping("/tile-keys")
    public Map<String, Object> tileKeys(@CurrentAdmin AdminPrincipal admin) {
        var keys = integrationSettings.tiandituTileKeys();
        var masked = keys.stream().map(MapProviderAdminController::mask).toList();
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("keys", keys);
        body.put("keysMasked", masked);
        body.put("poolSize", keys.size());
        return body;
    }

    /**
     * 更新天地图瓦片 Key 池：传入完整 key 列表，覆盖保存。
     * 空数组表示清空池（前端回落环境变量）。
     */
    @PutMapping("/tile-keys")
    public Map<String, Object> updateTileKeys(@CurrentAdmin AdminPrincipal admin,
                                               @RequestBody(required = false) Map<String, Object> payload) {
        var source = payload == null ? Map.<String, Object>of() : payload;
        var config = new LinkedHashMap<>(integrationSettings.rawConfig());
        var mapProviders = config.get("mapProviders") instanceof Map<?, ?> existing
                ? new LinkedHashMap<String, Object>(castMap(existing)) : new LinkedHashMap<String, Object>();
        if (source.get("keys") instanceof List<?> keys) {
            var normalized = keys.stream()
                    .map(String::valueOf)
                    .filter(k -> !k.isBlank())
                    .toList();
            mapProviders.put("tiandituTileKeys", normalized);
        }
        config.put("mapProviders", mapProviders);
        integrationSettings.saveRawConfig(config);
        log.info("Admin {} updated tianditu tile key pool: {} keys", admin.username(),
                mapProviders.get("tiandituTileKeys") instanceof List<?> list ? list.size() : 0);
        return tileKeys(admin);
    }

    /** 只露头尾，便于确认「填的是哪一把」而不泄露原文 */
    private static String mask(String key) {
        var clean = key == null ? "" : key.strip();
        if (clean.isEmpty()) {
            return "";
        }
        if (clean.length() <= 8) {
            return "*".repeat(clean.length());
        }
        return clean.substring(0, 4) + "****" + clean.substring(clean.length() - 4);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> castMap(Map<?, ?> value) {
        return (Map<String, Object>) value;
    }
}
