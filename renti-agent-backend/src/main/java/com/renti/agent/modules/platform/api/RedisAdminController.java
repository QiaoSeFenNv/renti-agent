package com.renti.agent.modules.platform.api;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Map;

import com.renti.agent.common.annotation.CurrentAdmin;
import com.renti.agent.infrastructure.redis.RedisShardRouter;
import com.renti.agent.modules.auth.application.AdminPrincipal;
import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Redis 集群连通性测试：逐实例 PING + 写读一个短 TTL 探针键 + 回显键数与内存占用，
 * 便于盯 Upstash 免费库的 256MB 水位、以及确认每个分片都真的能写。
 * 响应不含连接串与密码。
 */
@Slf4j
@RestController
@RequestMapping("/api/admin/system-integrations")
@RequiredArgsConstructor
public class RedisAdminController {

    private final RedisShardRouter router;
    private final IntegrationSettingsService integrationSettings;

    @PostMapping("/redis-test")
    public Map<String, Object> test(@CurrentAdmin AdminPrincipal admin) {
        var config = integrationSettings.redis();
        var rows = new ArrayList<Map<String, Object>>();
        for (var instance : config.instances()) {
            rows.add(probe(instance, config.keyPrefix()));
        }
        var okCount = rows.stream().filter(row -> Boolean.TRUE.equals(row.get("ok"))).count();
        log.info("Admin {} tested Redis cluster: {}/{} instance(s) healthy",
                admin.username(), okCount, rows.size());

        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("results", rows);
        body.put("summary", config.instances().isEmpty()
                ? "未配置任何 Redis 实例，缓存/限流功能当前全部禁用（业务走原路径）。"
                : "已测试 " + rows.size() + " 个实例，" + okCount + " 个可用。");
        return body;
    }

    /** 清空全部 Redis 实例数据（FLUSHDB）——上线前清理旧缓存用，会丢失所有缓存/限流/锁状态 */
    @PostMapping("/redis-flush")
    public Map<String, Object> flush(@CurrentAdmin AdminPrincipal admin) {
        var config = integrationSettings.redis();
        var cleared = 0;
        var failed = new ArrayList<String>();
        for (var instance : config.instances()) {
            var instanceCleared = router.onInstance(instance.name(), transport -> {
                transport.flushdb();
                return true;
            });
            if (Boolean.TRUE.equals(instanceCleared)) {
                cleared++;
            } else {
                failed.add(instance.name());
            }
        }
        log.info("Admin {} flushed Redis cluster: {}/{} instance(s) cleared{}", admin.username(),
                cleared, config.instances().size(), failed.isEmpty() ? "" : ", failed=" + failed);
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("cleared", cleared);
        body.put("failed", failed);
        body.put("summary", config.instances().isEmpty()
                ? "未配置任何 Redis 实例。"
                : "已清空 " + cleared + "/" + config.instances().size() + " 个实例。" + (failed.isEmpty() ? "" : " 失败实例：" + failed));
        return body;
    }

    /** 单实例探活：写一个 10 秒过期的探针键并读回，确认既能连上也能写 */
    private Map<String, Object> probe(IntegrationSettingsService.RedisInstance instance, String keyPrefix) {
        var row = new LinkedHashMap<String, Object>();
        row.put("name", instance.name());
        row.put("host", host(instance.url()));
        var startedAt = System.nanoTime();
        var probeKey = keyPrefix + "healthcheck:" + instance.name();
        try {
            var result = router.onInstance(instance.name(), transport -> {
                var detail = new LinkedHashMap<String, Object>();
                detail.put("pong", transport.ping());
                transport.setex(probeKey, 10, "ok");
                detail.put("readback", transport.get(probeKey));
                detail.put("keys", transport.dbsize());
                detail.put("memory", usedMemory(transport.infoMemory()));
                return detail;
            });
            if (result == null) {
                row.put("ok", false);
                row.put("error", "实例不可达或命令失败（详见后端日志）");
            } else if (!"ok".equals(result.get("readback"))) {
                row.put("ok", false);
                row.put("error", "可连接但写入未生效（只读实例或额度已满？）");
            } else {
                row.put("ok", true);
                row.put("keys", result.get("keys"));
                row.put("memory", result.get("memory"));
            }
        } catch (Exception exception) {
            row.put("ok", false);
            row.put("error", exception.getMessage());
        }
        row.put("latencyMs", (System.nanoTime() - startedAt) / 1_000_000);
        return row;
    }

    /** 从 INFO memory 里取 used_memory_human，取不到返回空串 */
    private static String usedMemory(String info) {
        if (info == null) {
            return "";
        }
        for (var line : info.split("\\r?\\n")) {
            if (line.startsWith("used_memory_human:")) {
                return line.substring("used_memory_human:".length()).strip();
            }
        }
        return "";
    }

    /** 只回显主机名，连接串与密码不出接口（rediss:// 与 https:// 两种写法都能解析） */
    private static String host(String url) {
        try {
            var host = java.net.URI.create(url).getHost();
            return host == null ? "" : host;
        } catch (Exception exception) {
            return "";
        }
    }
}
