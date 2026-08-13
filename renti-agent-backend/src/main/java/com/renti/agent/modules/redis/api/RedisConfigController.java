package com.renti.agent.modules.redis.api;

import java.util.LinkedHashMap;
import java.util.Map;

import com.renti.agent.common.annotation.CurrentAdmin;
import com.renti.agent.infrastructure.redis.RedisShardRouter;
import com.renti.agent.modules.auth.application.AdminPrincipal;
import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import com.renti.agent.modules.redis.application.RedisConfigService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Redis 集群管理端：配置、状态、批量/单实例连通性测试、实例增删。
 * 旧 /api/admin/system-integrations/* 端点保留向后兼容。
 */
@Slf4j
@RestController
@RequestMapping("/api/admin/redis")
@RequiredArgsConstructor
public class RedisConfigController {

    private final RedisConfigService redisConfigService;
    private final RedisShardRouter router;
    private final IntegrationSettingsService integrationSettings;

    @GetMapping("/config")
    public Map<String, Object> config(@CurrentAdmin AdminPrincipal admin) {
        return redisConfigService.getPayload();
    }

    @PutMapping("/config")
    public Map<String, Object> updateConfig(@CurrentAdmin AdminPrincipal admin,
                                            @RequestBody(required = false) Map<String, Object> payload) {
        log.info("Admin {} updated Redis cluster config", admin.username());
        return redisConfigService.updatePayload(payload);
    }

    /** 逐实例连通状态（PING + key 数 + 内存 + 延迟），只读不写 */
    @GetMapping("/status")
    public Map<String, Object> status(@CurrentAdmin AdminPrincipal admin) {
        var config = integrationSettings.redis();
        var rows = new java.util.ArrayList<Map<String, Object>>();
        for (var instance : config.instances()) {
            rows.add(pingOnly(instance));
        }
        var okCount = rows.stream().filter(row -> Boolean.TRUE.equals(row.get("ok"))).count();
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("instances", rows);
        body.put("summary", config.instances().isEmpty()
                ? "未配置任何 Redis 实例。"
                : rows.size() + " 个实例，" + okCount + " 个可用。");
        return body;
    }

    /** 批量连通性 + 读写探针 */
    @PostMapping("/test")
    public Map<String, Object> testAll(@CurrentAdmin AdminPrincipal admin) {
        var config = integrationSettings.redis();
        var rows = new java.util.ArrayList<Map<String, Object>>();
        for (var instance : config.instances()) {
            rows.add(probe(instance, config.keyPrefix()));
        }
        var okCount = rows.stream().filter(row -> Boolean.TRUE.equals(row.get("ok"))).count();
        log.info("Admin {} tested Redis cluster: {}/{} healthy", admin.username(), okCount, rows.size());
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("results", rows);
        body.put("summary", config.instances().isEmpty()
                ? "未配置任何 Redis 实例。"
                : rows.size() + " 个实例，" + okCount + " 个可用。");
        return body;
    }

    /** 单实例读写探针 */
    @PostMapping("/test/{name}")
    public Map<String, Object> testOne(@CurrentAdmin AdminPrincipal admin, @PathVariable String name) {
        var config = integrationSettings.redis();
        var found = config.instances().stream()
                .filter(inst -> name.equals(inst.name())).findFirst().orElse(null);
        if (found == null) {
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", false);
            body.put("summary", "实例 " + name + " 不存在。");
            return body;
        }
        var row = probe(found, config.keyPrefix());
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", Boolean.TRUE.equals(row.get("ok")));
        body.put("result", row);
        body.put("summary", Boolean.TRUE.equals(row.get("ok")) ? "实例 " + name + " 连通正常。" : "实例 " + name + " 异常：" + row.get("error"));
        return body;
    }

    @DeleteMapping("/instances/{name}")
    public Map<String, Object> deleteInstance(@CurrentAdmin AdminPrincipal admin, @PathVariable String name) {
        log.info("Admin {} deleted Redis instance {}", admin.username(), name);
        return redisConfigService.deleteInstance(name);
    }

    private Map<String, Object> pingOnly(IntegrationSettingsService.RedisInstance instance) {
        var row = new LinkedHashMap<String, Object>();
        row.put("name", instance.name());
        row.put("host", host(instance.url()));
        var t0 = System.nanoTime();
        try {
            router.onInstance(instance.name(), t -> { t.ping(); return null; });
            row.put("ok", true);
        } catch (Exception e) {
            row.put("ok", false);
            row.put("error", e.getMessage());
        }
        row.put("latencyMs", (System.nanoTime() - t0) / 1_000_000);
        return row;
    }

    private Map<String, Object> probe(IntegrationSettingsService.RedisInstance instance, String keyPrefix) {
        var row = new LinkedHashMap<String, Object>();
        row.put("name", instance.name());
        row.put("host", host(instance.url()));
        var t0 = System.nanoTime();
        var probeKey = keyPrefix + "healthcheck:" + instance.name();
        try {
            var result = router.onInstance(instance.name(), t -> {
                var d = new LinkedHashMap<String, Object>();
                d.put("pong", t.ping());
                t.setex(probeKey, 10, "ok");
                d.put("readback", t.get(probeKey));
                d.put("keys", t.dbsize());
                d.put("memory", usedMemory(t.infoMemory()));
                return d;
            });
            if (result == null) {
                row.put("ok", false); row.put("error", "实例不可达");
            } else if (!"ok".equals(result.get("readback"))) {
                row.put("ok", false); row.put("error", "可连接但写入未生效");
            } else {
                row.put("ok", true);
                row.put("keys", result.get("keys"));
                row.put("memory", result.get("memory"));
            }
        } catch (Exception e) {
            row.put("ok", false);
            row.put("error", e.getMessage());
        }
        row.put("latencyMs", (System.nanoTime() - t0) / 1_000_000);
        return row;
    }

    private static String usedMemory(String info) {
        if (info == null) return "";
        for (var line : info.split("\\r?\\n"))
            if (line.startsWith("used_memory_human:"))
                return line.substring("used_memory_human:".length()).strip();
        return "";
    }

    private static String host(String url) {
        try { var h = java.net.URI.create(url).getHost(); return h == null ? "" : h; }
        catch (Exception e) { return ""; }
    }
}