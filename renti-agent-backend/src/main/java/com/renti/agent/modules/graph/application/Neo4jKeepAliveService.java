package com.renti.agent.modules.graph.application;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.renti.agent.infrastructure.client.Neo4jHttpClient;
import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import com.renti.agent.modules.platform.application.IntegrationSettingsService.Neo4jSettings;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/**
 * Neo4j Aura 免费实例保活：Aura Free 闲置 72h 无查询会被暂停，故每日对全部平台城市实例
 * 与用户导入实例做一轮「只读统计 + 写读删」——COUNT 查询顺带记录节点/关系水位
 * （400k 关系墙的容量监控），一轮 MERGE→读回→DELETE 验证可写路径（为 sync-city 重采做预检），
 * 节点即用即删不留痕。
 *
 * <p>RENTAI_NEO4J_KEEPALIVE=0/false 可关闭定时；管理端可手动触发并指定写读删轮数（1-5）。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class Neo4jKeepAliveService {

    private static final String KEEP_ALIVE_ID = "renti-keepalive";
    /** 用户导入图谱在结果列表中的显示名 */
    private static final String USER_IMPORT_CITY = "用户导入";

    private final GraphConfigService graphConfigService;
    private final IntegrationSettingsService integrationSettingsService;
    private final Neo4jHttpClient neo4jHttpClient;

    /** 单实例探活结果 */
    public record InstanceResult(String city, boolean ok, Long nodes, Long relationships,
                                 int writeRounds, long latencyMs, String error) {
    }

    /** 一轮完整运行 */
    public record LatestRun(OffsetDateTime ranAt, long durationMs, boolean allOk, List<InstanceResult> results) {
    }

    private volatile LatestRun latestRun;

    /** 每晚 23:03（Asia/Shanghai）自动保活，远早于 Aura 的 72h 暂停线；避开整点减少与其他任务撞车。 */
    @Scheduled(cron = "0 3 23 * * *", zone = "Asia/Shanghai")
    public void scheduledKeepAlive() {
        var flag = System.getenv("RENTAI_NEO4J_KEEPALIVE");
        if ("0".equals(flag) || "false".equalsIgnoreCase(flag)) {
            return;
        }
        try {
            runAll(1);
        } catch (Exception exception) {
            log.error("[keep-alive] 定时保活失败", exception);
        }
    }

    /**
     * 对全部城市实例跑一轮保活。单实例失败不影响其他实例。
     *
     * @param rounds 写读删轮数（1-5，定时路径固定 1）
     */
    public synchronized LatestRun runAll(int rounds) {
        int safeRounds = Math.max(1, Math.min(5, rounds));
        long start = System.currentTimeMillis();
        var results = new ArrayList<InstanceResult>();
        for (var entry : graphConfigService.instances().entrySet()) {
            results.add(keepAliveInstance(entry.getKey(), entry.getValue(), safeRounds));
        }
        // 用户导入图谱是独立的 Aura 实例，同样受 72h 暂停约束（转换方式对齐 ImportedListingIndexService）
        var userImport = integrationSettingsService.userImport();
        if (userImport.configured()) {
            var conn = new Neo4jSettings(userImport.neo4jUri(), userImport.neo4jUsername(), userImport.neo4jPassword(),
                    userImport.neo4jDatabase(), "auto", "", false, 30.0, Map.of());
            results.add(keepAliveInstance(USER_IMPORT_CITY, conn, safeRounds));
        } else {
            log.info("[keep-alive] 用户导入图谱未配置或未启用，跳过");
        }
        boolean allOk = results.stream().allMatch(InstanceResult::ok);
        latestRun = new LatestRun(OffsetDateTime.now(), System.currentTimeMillis() - start, allOk,
                List.copyOf(results));
        long failed = results.stream().filter(r -> !r.ok()).count();
        log.info("[keep-alive] 完成：{} 个实例{}，{} ms{}", results.size(),
                failed > 0 ? "，失败 " + failed : "全部正常", latestRun.durationMs(),
                allOk ? "" : " ⚠ 存在异常实例");
        return latestRun;
    }

    /** 最近一轮结果（管理端展示）。 */
    public Map<String, Object> lastRunPayload() {
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        var run = latestRun;
        if (run == null) {
            body.put("ranAt", "");
            body.put("allOk", false);
            body.put("results", List.of());
            body.put("summary", "尚未运行，等待每日 23:03 定时任务或手动触发。");
            return body;
        }
        body.put("ranAt", run.ranAt().toString());
        body.put("durationMs", run.durationMs());
        body.put("allOk", run.allOk());
        body.put("results", run.results());
        long failed = run.results().stream().filter(r -> !r.ok()).count();
        body.put("summary", failed > 0
                ? "最近一轮 " + run.results().size() + " 个实例中 " + failed + " 个异常。"
                : "最近一轮 " + run.results().size() + " 个实例全部正常。");
        return body;
    }

    // ---------- 内部 ----------

    private InstanceResult keepAliveInstance(String city, Neo4jSettings conn, int rounds) {
        long start = System.currentTimeMillis();
        try {
            // 只读统计：保活主作用 + 容量水位记录
            long nodes = countNodes(conn);
            long relationships = countRelationships(conn);
            // 写读删：验证可写路径（写入 → 读回校验 → 即删）
            for (int i = 0; i < rounds; i++) {
                writeReadDelete(conn);
            }
            return new InstanceResult(city, true, nodes, relationships, rounds,
                    System.currentTimeMillis() - start, "");
        } catch (Exception exception) {
            String message = String.valueOf(exception.getMessage());
            log.warn("[keep-alive] {} 探活失败：{}", city, message);
            return new InstanceResult(city, false, null, null, 0,
                    System.currentTimeMillis() - start, message.substring(0, Math.min(200, message.length())));
        }
    }

    private long countNodes(Neo4jSettings conn) {
        return singleCount(conn, "MATCH (n) RETURN count(n) AS c");
    }

    private long countRelationships(Neo4jSettings conn) {
        return singleCount(conn, "MATCH ()-[r]->() RETURN count(r) AS c");
    }

    private long singleCount(Neo4jSettings conn, String statement) {
        var rows = neo4jHttpClient.execute(conn, statement, Map.of());
        if (rows.isEmpty() || !(rows.get(0).get("c") instanceof Number number)) {
            throw new IllegalStateException("计数查询无返回：" + statement);
        }
        return number.longValue();
    }

    private void writeReadDelete(Neo4jSettings conn) {
        var at = OffsetDateTime.now().toString();
        var rows = neo4jHttpClient.execute(conn,
                "MERGE (k:KeepAlive {id: $id}) SET k.at = $at RETURN k.at AS at",
                Map.of("id", KEEP_ALIVE_ID, "at", at));
        if (rows.isEmpty() || !at.equals(String.valueOf(rows.get(0).get("at")))) {
            throw new IllegalStateException("写入读回不一致（round 校验失败）");
        }
        neo4jHttpClient.execute(conn, "MATCH (k:KeepAlive {id: $id}) DELETE k", Map.of("id", KEEP_ALIVE_ID));
    }
}
