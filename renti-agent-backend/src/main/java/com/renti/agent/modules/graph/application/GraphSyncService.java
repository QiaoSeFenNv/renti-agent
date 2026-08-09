package com.renti.agent.modules.graph.application;

import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicReference;

import com.renti.agent.infrastructure.client.Neo4jHttpClient;
import com.renti.agent.infrastructure.persistence.entity.ListingEntity;
import com.renti.agent.infrastructure.persistence.repository.ListingRepository;
import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import com.renti.agent.modules.rag.application.ListingIndexService;
import jakarta.annotation.PreDestroy;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 发布房源 → Neo4j 图谱同步。节点/关系模型与 Cypher 照移植旧
 * graph/neo4j_store.py 的 _UPSERT_LISTINGS_CYPHER 与 listing_graph.py 的 _listing_graph_row。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class GraphSyncService {

    static final String UPSERT_LISTINGS_CYPHER = """
            UNWIND $rows AS row
            MERGE (listing:Listing {id: row.id})
            SET listing.title = row.title,
                listing.city = row.city,
                listing.district = row.district,
                listing.businessArea = row.businessArea,
                listing.community = row.community,
                listing.rentPrice = row.rentPrice,
                listing.layout = row.layout,
                listing.areaSqm = row.areaSqm,
                listing.rentType = row.rentType,
                listing.longitude = row.longitude,
                listing.latitude = row.latitude,
                listing.nearestMetro = row.nearestMetro,
                listing.metroDistanceM = row.metroDistanceM,
                listing.source = row.source,
                listing.sourceUrl = row.sourceUrl,
                listing.provider = row.provider,
                listing.updatedAt = row.updatedAt
            MERGE (city:City {name: row.city})
            MERGE (listing)-[:IN_CITY]->(city)
            FOREACH (_ IN CASE WHEN row.district <> '' THEN [1] ELSE [] END |
              MERGE (district:District {name: row.district, city: row.city})
              MERGE (listing)-[:IN_DISTRICT]->(district)
            )
            FOREACH (_ IN CASE WHEN row.businessArea <> '' THEN [1] ELSE [] END |
              MERGE (area:BusinessArea {name: row.businessArea, city: row.city})
              MERGE (listing)-[:IN_BUSINESS_AREA]->(area)
            )
            FOREACH (_ IN CASE WHEN row.community <> '' THEN [1] ELSE [] END |
              MERGE (community:Community {name: row.community, city: row.city})
              MERGE (listing)-[:IN_COMMUNITY]->(community)
            )
            FOREACH (_ IN CASE WHEN row.nearestMetro <> '' THEN [1] ELSE [] END |
              MERGE (metro:MetroStation {name: row.nearestMetro, city: row.city})
              MERGE (listing)-[:NEAR_METRO]->(metro)
            )
            FOREACH (tagName IN row.tags |
              MERGE (tag:ListingTag {name: tagName})
              MERGE (listing)-[:HAS_TAG]->(tag)
            )
            FOREACH (riskName IN row.riskTags |
              MERGE (risk:RiskTag {name: riskName})
              MERGE (listing)-[:HAS_RISK]->(risk)
            )
            """;

    private static final int GRAPH_BATCH = 100;

    /** 图谱每房源最多保留的标签数：控制 HAS_TAG 关系量，避免 Aura Free 40 万关系上限超限 */
    private static final int MAX_GRAPH_TAGS = 3;

    /** 图谱同步工作线程池：城市并行（每城独立实例，互不影响），最多 6 城并发 */
    private final ExecutorService graphSyncPool = Executors.newFixedThreadPool(6, runnable -> {
        var thread = new Thread(runnable, "neo4j-graph-sync");
        thread.setDaemon(true);
        return thread;
    });

    /** 全量同步协调线程：负责任务分发与收尾聚合，不占用工作线程（避免与城市任务互等死锁） */
    private final ExecutorService graphSyncCoordinator = Executors.newSingleThreadExecutor(runnable -> {
        var thread = new Thread(runnable, "neo4j-graph-sync-coordinator");
        thread.setDaemon(true);
        return thread;
    });

    /** 全量图谱同步任务状态：cities 记录每个城市 {total, processed, status} */
    public record GraphSyncState(boolean running, long startedAtMillis, int total, int processed, String message,
                                 Map<String, Object> cities) {
    }

    private final AtomicReference<GraphSyncState> graphSyncState =
            new AtomicReference<>(new GraphSyncState(false, 0, 0, 0, "", Map.of()));

    private final Neo4jHttpClient neo4jHttpClient;
    private final GraphConfigService graphConfigService;
    private final ListingRepository listingRepository;
    private final ListingIndexService listingIndexService;

    /** POST /api/admin/graph/neo4j/clear：清空图谱全部节点与关系（全量重建前调用） */
    public Map<String, Object> clearGraph(String city) {
        var conn = graphConfigService.resolveInstance(city);
        neo4jHttpClient.execute(conn, "MATCH (n) DETACH DELETE n", Map.of());
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("summary", city == null || city.isBlank() ? "Neo4j 默认图谱已清空。"
                : "Neo4j %s 图谱已清空。".formatted(city));
        return body;
    }

    /** POST /api/admin/graph/neo4j/sync-all：后台按城市分库同步全部在架房源到图谱 */
    public Map<String, Object> startFullGraphSync() {
        if (graphSyncState.get().running()) {
            return error("sync_running", "全量图谱同步已在运行中。");
        }
        if (graphConfigService.instances().isEmpty()
                && !graphConfigService.configured(graphConfigService.effectiveNeo4j())) {
            return error("not_configured", "Neo4j URL 或 API key 未配置，无法同步房源图谱。");
        }
        graphSyncState.set(new GraphSyncState(true, System.currentTimeMillis(), 0, 0, "正在准备…", new LinkedHashMap<>()));
        graphSyncCoordinator.submit(this::runFullGraphSync);
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("summary", "全量图谱同步已启动（后台执行），可刷新查看进度。");
        return body;
    }

    /** POST /api/admin/graph/neo4j/sync-city/{city}：单城市分库全量同步 */
    public Map<String, Object> startCityGraphSync(String city) {
        if (city == null || city.isBlank()) {
            return error("invalid_city", "请指定要同步的城市。");
        }
        if (graphSyncState.get().running()) {
            return error("sync_running", "图谱同步已在运行中。");
        }
        if (graphConfigService.instanceFor(city) == null) {
            return error("no_instance", "未配置 %s 的 Neo4j 实例。".formatted(city));
        }
        graphSyncState.set(new GraphSyncState(true, System.currentTimeMillis(), 0, 0, "正在准备 %s…".formatted(city),
                new LinkedHashMap<>()));
        graphSyncPool.submit(() -> runCityGraphSync(city));
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("summary", "%s 图谱同步已启动（后台执行）。".formatted(city));
        return body;
    }

    /** GET /api/admin/graph/neo4j/sync-status */
    public Map<String, Object> fullGraphSyncStatus() {
        var state = graphSyncState.get();
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("running", state.running());
        body.put("startedAt", state.startedAtMillis());
        int total = 0;
        int processed = 0;
        for (var value : state.cities().values()) {
            if (value instanceof Map<?, ?> city) {
                total += num(city.get("total"));
                processed += num(city.get("processed"));
            }
        }
        if (total == 0) {
            total = state.total();
            processed = state.processed();
        }
        body.put("total", total);
        body.put("processed", processed);
        body.put("message", state.message());
        body.put("cities", state.cities());
        return body;
    }

    private void runFullGraphSync() {
        try {
            var instances = graphConfigService.instances();
            if (instances.isEmpty()) {
                runLegacyFullGraphSync();
                return;
            }
            var started = graphSyncState.get().startedAtMillis();
            int grandTotal = instances.keySet().stream()
                    .mapToInt(city -> (int) listingRepository.countByCityAndStatus(city, "active"))
                    .sum();
            var cities = new ConcurrentHashMap<String, Object>();
            graphSyncState.set(new GraphSyncState(true, started, grandTotal, 0, "开始…", cities));
            var futures = new ArrayList<java.util.concurrent.Future<?>>();
            for (var entry : instances.entrySet()) {
                futures.add(graphSyncPool.submit(
                        () -> runCitySyncTask(entry.getKey(), entry.getValue(), cities)));
            }
            for (var future : futures) {
                try {
                    future.get();
                } catch (Exception ignored) {
                    // 单城失败已在该城任务内记录，不影响其他城市
                }
            }
            int processed = cities.values().stream()
                    .filter(Map.class::isInstance)
                    .mapToInt(value -> num(((Map<?, ?>) value).get("processed")))
                    .sum();
            graphSyncState.set(new GraphSyncState(false, started, grandTotal, processed,
                    "全量图谱同步完成，共 %d 条。".formatted(processed), cities));
        } catch (Exception exception) {
            log.warn("Neo4j full sync failed: {}", exception.getMessage());
            var current = graphSyncState.get();
            graphSyncState.set(new GraphSyncState(false, current.startedAtMillis(), current.total(), current.processed(),
                    "全量图谱同步失败（已同步 %d 条）：%s".formatted(current.processed(), exception.getMessage()),
                    current.cities()));
        }
    }

    /** 单城同步任务（工作线程）：只更新该城进度，失败仅标记该城，不阻断其他城市 */
    private void runCitySyncTask(String city, IntegrationSettingsService.Neo4jSettings conn,
                                 Map<String, Object> cities) {
        int cityTotal = (int) listingRepository.countByCityAndStatus(city, "active");
        if (cityTotal == 0) {
            markCity(cities, city, 0, 0, "empty");
            return;
        }
        try {
            int processed = syncCity(conn, city, cp -> markCity(cities, city, cityTotal, cp, "syncing"));
            markCity(cities, city, cityTotal, processed, "ok");
        } catch (Exception exception) {
            log.warn("Neo4j {} 同步失败: {}", city, exception.getMessage());
            markCity(cities, city, cityTotal, 0, "failed:" + exception.getClass().getSimpleName());
        }
    }

    /** 无 instances 配置时的兜底：全部在架房源同步到默认实例（对齐旧行为） */
    private void runLegacyFullGraphSync() {
        int total = (int) listingRepository.countByStatus("active");
        graphSyncState.set(new GraphSyncState(true, graphSyncState.get().startedAtMillis(), total, 0, "开始…",
                new LinkedHashMap<>()));
        try {
            int processed = 0;
            for (int page = 0; ; page++) {
                var batch = listingRepository.findByStatus("active",
                        PageRequest.of(page, GRAPH_BATCH, Sort.by(Sort.Direction.ASC, "listingId")));
                if (batch.isEmpty()) {
                    break;
                }
                var rows = new ArrayList<Map<String, Object>>();
                for (var listing : batch.getContent()) {
                    rows.add(graphRow(listing));
                }
                syncBatchWithRetry(graphConfigService.resolveInstance(null), rows);
                processed += rows.size();
                graphSyncState.set(new GraphSyncState(true, graphSyncState.get().startedAtMillis(), total, processed,
                        "已同步 %d/%d 条".formatted(processed, total), graphSyncState.get().cities()));
                if (batch.getNumberOfElements() < GRAPH_BATCH) {
                    break;
                }
            }
            var done = graphSyncState.get();
            graphSyncState.set(new GraphSyncState(false, done.startedAtMillis(), total, processed,
                    "全量图谱同步完成，共 %d 条。".formatted(processed), done.cities()));
        } catch (Exception exception) {
            log.warn("Neo4j full sync failed: {}", exception.getMessage());
            var current = graphSyncState.get();
            graphSyncState.set(new GraphSyncState(false, current.startedAtMillis(), current.total(), current.processed(),
                    "全量图谱同步失败（已同步 %d 条）：%s".formatted(current.processed(), exception.getMessage()),
                    current.cities()));
        }
    }

    private void runCityGraphSync(String city) {
        try {
            var conn = graphConfigService.instanceFor(city);
            int cityTotal = (int) listingRepository.countByCityAndStatus(city, "active");
            var cities = new LinkedHashMap<String, Object>();
            graphSyncState.set(new GraphSyncState(true, graphSyncState.get().startedAtMillis(), cityTotal, 0,
                    "开始同步 %s…".formatted(city), cities));
            int processed = syncCity(conn, city, p -> {
                markCity(cities, city, cityTotal, p, "syncing");
                graphSyncState.set(new GraphSyncState(true, graphSyncState.get().startedAtMillis(), cityTotal, p,
                        "已同步 %d/%d 条".formatted(p, cityTotal), cities));
            });
            markCity(cities, city, cityTotal, processed, "ok");
            var done = graphSyncState.get();
            graphSyncState.set(new GraphSyncState(false, done.startedAtMillis(), cityTotal, processed,
                    "%s 图谱同步完成，共 %d 条。".formatted(city, processed), cities));
        } catch (Exception exception) {
            log.warn("Neo4j {} 同步失败: {}", city, exception.getMessage());
            var current = graphSyncState.get();
            graphSyncState.set(new GraphSyncState(false, current.startedAtMillis(), current.total(), current.processed(),
                    "%s 图谱同步失败（已同步 %d 条）：%s".formatted(city, current.processed(), exception.getMessage()),
                    current.cities()));
        }
    }

    /** 同步单个城市全部在架房源到指定实例，onBatch 每批后回调（城市已同步条数），返回同步条数 */
    private int syncCity(IntegrationSettingsService.Neo4jSettings conn, String city,
                         java.util.function.IntConsumer onBatch) {
        int processed = 0;
        for (int page = 0; ; page++) {
            var batch = listingRepository.findByCityAndStatus(city, "active",
                    PageRequest.of(page, GRAPH_BATCH, Sort.by(Sort.Direction.ASC, "listingId")));
            if (batch.isEmpty()) {
                break;
            }
            var rows = new ArrayList<Map<String, Object>>();
            for (var listing : batch.getContent()) {
                rows.add(graphRow(listing));
            }
            syncBatchWithRetry(conn, rows);
            processed += rows.size();
            if (onBatch != null) {
                onBatch.accept(processed);
            }
            if (batch.getNumberOfElements() < GRAPH_BATCH) {
                break;
            }
        }
        return processed;
    }

    private void markCity(Map<String, Object> cities, String city, int total, int processed, String status) {
        var m = new LinkedHashMap<String, Object>();
        m.put("total", total);
        m.put("processed", processed);
        m.put("status", status);
        cities.put(city, m);
    }

    private static int num(Object value) {
        return value instanceof Number number ? number.intValue() : 0;
    }

    /** 单批 MERGE 到 Aura：握手/超时等瞬时失败退避重试 */
    private void syncBatchWithRetry(IntegrationSettingsService.Neo4jSettings conn, List<Map<String, Object>> rows) {
        for (int attempt = 0; ; attempt++) {
            try {
                neo4jHttpClient.execute(conn, UPSERT_LISTINGS_CYPHER, Map.of("rows", rows));
                return;
            } catch (Exception exception) {
                if (attempt >= 4) {
                    throw exception;
                }
                log.warn("图谱批次同步失败（第 {} 次，退避后重试）：{}", attempt + 1, exception.getMessage());
                try {
                    Thread.sleep(5000L * (attempt + 1));
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                    throw new IllegalStateException("图谱同步被中断", interrupted);
                }
            }
        }
    }

    @PreDestroy
    void shutdown() {
        graphSyncPool.shutdownNow();
        graphSyncCoordinator.shutdownNow();
    }

    /** POST /api/admin/graph/neo4j/sync-listings {city, query, limit, listingIds}，对齐旧 sync_published_listings_to_neo4j_payload */
    @Transactional(readOnly = true)
    public Map<String, Object> syncListings(String city, String query, Integer limit, List<String> listingIds) {
        var conn = graphConfigService.resolveInstance(city);
        if (conn == null || conn.url().isBlank() || conn.password().isBlank()) {
            return error("not_configured", "Neo4j URL 或 API key 未配置，无法同步房源图谱。");
        }
        List<ListingEntity> listings;
        if (listingIds != null && !listingIds.isEmpty()) {
            listings = listingIndexService.loadListingsByIds(listingIds);
        } else {
            int selectedLimit = Math.max(1, Math.min(limit == null ? 200 : limit, 1000));
            listings = listingIndexService.loadPublishedListings(city, query, selectedLimit);
        }
        if (listings.isEmpty()) {
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", true);
            body.put("synced", 0);
            body.put("summary", "没有需要同步到 Neo4j 的已发布房源。");
            return body;
        }
        var rows = new ArrayList<Map<String, Object>>();
        for (var listing : listings) {
            rows.add(graphRow(listing));
        }
        try {
            neo4jHttpClient.execute(conn, UPSERT_LISTINGS_CYPHER, Map.of("rows", rows));
            log.info("Synced {} listings into Neo4j graph", rows.size());
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", true);
            body.put("synced", rows.size());
            body.put("summary", "已同步 Neo4j 房源图谱 %d 套房源。".formatted(rows.size()));
            return body;
        } catch (Exception exception) {
            log.warn("Neo4j sync failed: {}", exception.getMessage());
            return error("sync_failed", "Neo4j 同步失败：" + exception.getClass().getSimpleName());
        }
    }

    /** 对齐旧 _listing_graph_row */
    Map<String, Object> graphRow(ListingEntity listing) {
        var row = new LinkedHashMap<String, Object>();
        row.put("id", nz(listing.getListingId()));
        row.put("title", nz(listing.getTitle()));
        row.put("city", nz(listing.getCity()));
        row.put("district", nz(listing.getDistrict()));
        row.put("businessArea", nz(listing.getBusinessArea()));
        row.put("community", nz(listing.getCommunity()));
        row.put("rentPrice", listing.getRentPrice());
        row.put("layout", nz(listing.getLayout()));
        row.put("areaSqm", listing.getAreaSqm() == null ? 0 : listing.getAreaSqm());
        row.put("rentType", nz(listing.getRentType()));
        row.put("longitude", listing.getLongitude());
        row.put("latitude", listing.getLatitude());
        row.put("nearestMetro", nz(listing.getNearestMetro()));
        row.put("metroDistanceM", listing.getMetroDistanceM() == null ? 0 : listing.getMetroDistanceM());
        row.put("source", nz(listing.getSource()));
        row.put("sourceUrl", nz(listing.getSourceUrl()));
        row.put("provider", !nz(listing.getProvider()).isEmpty() ? listing.getProvider() : nz(listing.getSource()));
        row.put("updatedAt", listing.getUpdatedAt() == null ? ""
                : listing.getUpdatedAt().format(DateTimeFormatter.ISO_OFFSET_DATE_TIME));
        row.put("tags", cleanTags(listing.getTags(), MAX_GRAPH_TAGS));
        row.put("riskTags", cleanTags(listing.getRiskTags(), 0));
        return row;
    }

    private List<String> cleanTags(List<String> tags, int max) {
        var result = new ArrayList<String>();
        for (var tag : tags == null ? List.<String>of() : tags) {
            if (tag != null && !tag.strip().isEmpty()) {
                result.add(tag);
                if (max > 0 && result.size() >= max) {
                    break;
                }
            }
        }
        return result;
    }

    private static String nz(String value) {
        return value == null ? "" : value;
    }

    private static Map<String, Object> error(String code, String summary) {
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", false);
        body.put("code", code);
        body.put("summary", summary);
        return body;
    }
}
