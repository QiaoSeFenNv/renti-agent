package com.renti.agent.modules.user.application;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import com.renti.agent.infrastructure.client.JinaEmbeddingClient;
import com.renti.agent.infrastructure.client.Neo4jHttpClient;
import com.renti.agent.infrastructure.client.QdrantClient;
import com.renti.agent.infrastructure.client.QdrantStore;
import com.renti.agent.infrastructure.persistence.entity.ImportedListingEntity;
import com.renti.agent.infrastructure.persistence.repository.ImportedListingRepository;
import com.renti.agent.modules.listing.application.ImportedListingMapper;
import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import com.renti.agent.modules.platform.application.IntegrationSettingsService.Neo4jSettings;
import com.renti.agent.modules.platform.application.IntegrationSettingsService.UserImportSettings;
import jakarta.annotation.PreDestroy;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 用户导入房源的异步索引：保存导入房源后，把这条数据写入独立的 Qdrant（向量）与 Neo4j（图谱），
 * 两者与平台房源物理隔离（userImport 段）。所有用户共用这一套库，库内按 ownerUserId 隔离。
 *
 * <p><b>并行 + 原子回滚</b>：Qdrant upsert 与 Neo4j 建节点并行执行；任一失败则回滚另一侧
 * （删已写入的 Qdrant 点 / 删已建 Neo4j 节点），整体标 failed 待重试——不留半成品索引。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ImportedListingIndexService {

    /** 导入房源专用建节点 Cypher：带 ownerUserId 维度隔离，避免不同用户的同 id 房源互相覆盖 */
    static final String UPSERT_USER_IMPORT_CYPHER = """
            UNWIND $rows AS row
            MERGE (listing:Listing {id: row.id, ownerUserId: row.ownerUserId})
            SET listing.title = row.title,
                listing.city = row.city,
                listing.district = row.district,
                listing.community = row.community,
                listing.rentPrice = row.rentPrice,
                listing.layout = row.layout,
                listing.areaSqm = row.areaSqm,
                listing.rentType = row.rentType,
                listing.longitude = row.longitude,
                listing.latitude = row.latitude,
                listing.source = row.source,
                listing.sourceUrl = row.sourceUrl,
                listing.updatedAt = row.updatedAt
            MERGE (city:City {name: row.city})
            MERGE (listing)-[:IN_CITY]->(city)
            FOREACH (_ IN CASE WHEN row.district <> '' THEN [1] ELSE [] END |
              MERGE (district:District {name: row.district, city: row.city})
              MERGE (listing)-[:IN_DISTRICT]->(district)
            )
            FOREACH (_ IN CASE WHEN row.community <> '' THEN [1] ELSE [] END |
              MERGE (community:Community {name: row.community, city: row.city})
              MERGE (listing)-[:IN_COMMUNITY]->(community)
            )
            FOREACH (tagName IN row.tags |
              MERGE (tag:ListingTag {name: tagName})
              MERGE (listing)-[:HAS_TAG]->(tag)
            )
            """;

    static final String DELETE_USER_IMPORT_CYPHER = """
            MATCH (listing:Listing {id: $id, ownerUserId: $ownerUserId})
            DETACH DELETE listing
            """;

    /** 并行写入线程池（Qdrant + Neo4j 双任务） */
    private static final ExecutorService PARALLEL_POOL = Executors.newFixedThreadPool(2, runnable -> {
        var thread = new Thread(runnable, "user-import-index");
        thread.setDaemon(true);
        return thread;
    });

    /**
     * 索引点 id：确定性 UUID（Qdrant 要求 unsigned int 或 UUID，不接受任意字符串）。
     * 同一 (userId, listingId) 稳定生成同一 id，删除/重试可反查。
     */
    public static String pointId(Long userId, String listingId) {
        return java.util.UUID.nameUUIDFromBytes(
                ("user:" + userId + ":" + listingId).getBytes(java.nio.charset.StandardCharsets.UTF_8)).toString();
    }

    private final ImportedListingRepository importedListingRepository;
    private final ImportedListingMapper importedListingMapper;
    private final JinaEmbeddingClient jinaEmbeddingClient;
    private final QdrantClient qdrantClient;
    private final Neo4jHttpClient neo4jHttpClient;
    private final IntegrationSettingsService settings;

    /** 经 curl_cffi 中继执行 Cypher：JVM 直连 Aura 会被 TLS 握手掐断，中继 Chrome 指纹不受影响 */
    private List<Map<String, Object>> executeNeo4j(UserImportSettings cfg, String statement, Map<String, Object> parameters) {
        var relayUrl = settings.system().curlHelperUrl();
        if (relayUrl == null || relayUrl.isBlank()) {
            // 无中继时回退直连（服务器网络通常无 TLS 掐断）
            return neo4jHttpClient.execute(userImportNeo4j(cfg), statement, parameters);
        }
        var endpoint = relayUrl.replaceAll("/+$", "") + "/internal/neo4j";
        var body = new LinkedHashMap<String, Object>();
        body.put("url", "https://" + java.net.URI.create(cfg.neo4jUri()).getHost() + "/db/" + cfg.neo4jDatabase() + "/query/v2");
        body.put("username", cfg.neo4jUsername());
        body.put("password", cfg.neo4jPassword());
        body.put("statement", statement);
        body.put("parameters", parameters);
        body.put("timeout", 30);
        try {
            var client = java.net.http.HttpClient.newBuilder()
                    .connectTimeout(java.time.Duration.ofSeconds(10))
                    .build();
            var request = java.net.http.HttpRequest.newBuilder(java.net.URI.create(endpoint))
                    .timeout(java.time.Duration.ofSeconds(35))
                    .header("Content-Type", "application/json")
                    .POST(java.net.http.HttpRequest.BodyPublishers.ofString(objectMapper().writeValueAsString(body)))
                    .build();
            var response = client.send(request, java.net.http.HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() >= 400) {
                throw new IllegalStateException("neo4j relay HTTP " + response.statusCode() + ": " + response.body().substring(0, Math.min(response.body().length(), 200)));
            }
            var parsed = objectMapper().readValue(response.body(), Map.class);
            var results = parsed.get("results");
            return results instanceof List<?> list ? list.stream()
                    .filter(item -> item instanceof Map<?, ?>)
                    .map(item -> (Map<String, Object>) item)
                    .toList() : List.of();
        } catch (Exception exception) {
            throw new IllegalStateException("neo4j relay 调用失败：" + exception.getMessage(), exception);
        }
    }

    private com.fasterxml.jackson.databind.ObjectMapper objectMapper() {
        return com.fasterxml.jackson.databind.json.JsonMapper.builder().build();
    }

    /** 保存导入房源后触发：异步向量化 + 建图谱，失败落状态待重试 */
    @Async
    @Transactional
    public void indexAsync(Long userId, String city, String listingId) {
        var entity = importedListingRepository.findByUserIdAndCityAndListingId(userId, city, listingId).orElse(null);
        if (entity == null) {
            return;
        }
        try {
            index(entity);
        } catch (Exception exception) {
            entity.setIndexStatus("failed");
            var message = exception.getMessage();
            entity.setIndexError(message == null ? exception.getClass().getSimpleName()
                    : message.substring(0, Math.min(message.length(), 500)));
            importedListingRepository.save(entity);
            log.warn("导入房源索引失败 userId={} listingId={}: {}", userId, listingId, exception.getMessage());
        }
    }

    /** 同步执行（后台重试用）：Qdrant + Neo4j 并行写入，任一失败回滚另一侧；成功返回 true */
    @Transactional
    public boolean index(ImportedListingEntity entity) {
        var cfg = settings.userImport();
        if (!cfg.configured()) {
            entity.setIndexStatus("failed");
            entity.setIndexError("用户导入 Qdrant 未配置。");
            importedListingRepository.save(entity);
            return false;
        }
        var payload = importedListingMapper.listingPayload(entity);
        var text = buildVectorText(payload, entity);
        var vector = jinaEmbeddingClient.embedDocumentsStrict(List.of(text)).stream()
                .findFirst().orElse(null);
        if (vector == null || vector.isEmpty()) {
            throw new IllegalStateException("嵌入失败：未返回向量");
        }
        qdrantClient.ensureCollection(QdrantStore.USER_IMPORT, 1024);

        var pointId = pointId(entity.getUserId(), entity.getListingId());
        var point = buildPoint(entity, vector, text, pointId);
        var row = buildNeo4jRow(entity);

        // Qdrant 与 Neo4j 并行写入；任一失败回滚另一侧，保证双写原子
        var qdrantFuture = CompletableFuture.runAsync(
                () -> qdrantClient.upsertPoints(QdrantStore.USER_IMPORT, List.of(point)), PARALLEL_POOL);
        var neo4jFuture = CompletableFuture.runAsync(
                () -> executeNeo4j(cfg, UPSERT_USER_IMPORT_CYPHER, Map.of("rows", List.of(row))),
                PARALLEL_POOL);

        try {
            CompletableFuture.allOf(qdrantFuture, neo4jFuture).join();
        } catch (Exception exception) {
            // 回滚：删除已成功写入的那一侧，整体标 failed，等待重试
            rollback(pointId, entity.getUserId(), entity.getListingId(), qdrantFuture, neo4jFuture);
            throw new IllegalStateException("并行索引失败（已回滚）：" + rootMessage(exception), exception);
        }

        entity.setIndexStatus("indexed");
        entity.setIndexError(null);
        entity.setVectorText(text);
        entity.setIndexedAt(OffsetDateTime.now());
        importedListingRepository.save(entity);
        log.info("导入房源已索引 userId={} listingId={} city={}", entity.getUserId(), entity.getListingId(), entity.getCity());
        return true;
    }

    /** 删除导入房源时同步清理独立 Qdrant 点与 Neo4j 节点 */
    @Transactional
    public void removeIndex(Long userId, String city, String listingId) {
        var cfg = settings.userImport();
        if (cfg.configured()) {
            try {
                qdrantClient.deletePoint(QdrantStore.USER_IMPORT, pointId(userId, listingId));
            } catch (Exception exception) {
                log.warn("删除导入房源向量失败（忽略）userId={} listingId={}: {}", userId, listingId, exception.getMessage());
            }
            try {
                executeNeo4j(cfg, DELETE_USER_IMPORT_CYPHER, Map.of("id", listingId, "ownerUserId", userId));
            } catch (Exception exception) {
                log.warn("删除导入房源图谱节点失败（忽略）userId={} listingId={}: {}", userId, listingId, exception.getMessage());
            }
        }
    }

    // ------------------------------------------------------------------ 双写回滚

    /** 并行任务任一失败时：删除已成功写入的那一侧（Qdrant 点 / Neo4j 节点） */
    private void rollback(String pointId, Long userId, String listingId,
                          CompletableFuture<Void> qdrantFuture, CompletableFuture<Void> neo4jFuture) {
        if (!qdrantFuture.isCompletedExceptionally()) {
            try {
                qdrantClient.deletePoint(QdrantStore.USER_IMPORT, pointId);
                log.warn("回滚：已删除 Qdrant 点 {}", pointId);
            } catch (Exception exception) {
                log.warn("回滚 Qdrant 点失败（忽略）：{}", exception.getMessage());
            }
        }
        if (!neo4jFuture.isCompletedExceptionally()) {
            try {
                var cfg = settings.userImport();
                executeNeo4j(cfg, DELETE_USER_IMPORT_CYPHER, Map.of("id", listingId, "ownerUserId", userId));
                log.warn("回滚：已删除 Neo4j 节点 {} (owner={})", listingId, userId);
            } catch (Exception exception) {
                log.warn("回滚 Neo4j 节点失败（忽略）：{}", exception.getMessage());
            }
        }
    }

    /** 把 userImport 段构造成 Neo4jHttpClient 可用的连接 */
    private Neo4jSettings userImportNeo4j(UserImportSettings cfg) {
        return new Neo4jSettings(
                cfg.neo4jUri(), cfg.neo4jUsername(), cfg.neo4jPassword(), cfg.neo4jDatabase(),
                "auto", "", false, 30.0, Map.of());
    }

    // ------------------------------------------------------------------ 数据组装

    /** Qdrant 点：{id, vector, payload} 平铺（与平台 QdrantClient 一致，读结构化列） */
    private Map<String, Object> buildPoint(ImportedListingEntity entity, List<Double> vector,
                                           String text, String pointId) {
        var view = importedListingMapper.listingPayload(entity);
        var payloadOut = new LinkedHashMap<String, Object>();
        payloadOut.put("ownerUserId", entity.getUserId());
        payloadOut.put("city", entity.getCity());
        payloadOut.put("listingId", entity.getListingId());
        payloadOut.put("title", view.getOrDefault("title", ""));
        payloadOut.put("community", view.getOrDefault("community", ""));
        payloadOut.put("rentPrice", view.getOrDefault("rentPrice", 0));
        payloadOut.put("layout", view.getOrDefault("layout", ""));
        payloadOut.put("district", view.getOrDefault("district", ""));
        payloadOut.put("document", text);

        var point = new LinkedHashMap<String, Object>();
        point.put("id", pointId);
        point.put("vector", vector);
        point.put("payload", payloadOut);
        return point;
    }

    /** Neo4j MERGE 行：字段与平台 UPSERT_LISTINGS_CYPHER 对齐，加 ownerUserId 隔离维度（读结构化列） */
    private Map<String, Object> buildNeo4jRow(ImportedListingEntity entity) {
        var view = importedListingMapper.listingPayload(entity);
        var row = new LinkedHashMap<String, Object>();
        row.put("id", entity.getListingId());
        row.put("ownerUserId", entity.getUserId());
        row.put("title", view.getOrDefault("title", ""));
        row.put("city", entity.getCity());
        row.put("district", view.getOrDefault("district", ""));
        row.put("community", view.getOrDefault("community", ""));
        row.put("rentPrice", view.getOrDefault("rentPrice", 0));
        row.put("layout", view.getOrDefault("layout", ""));
        row.put("areaSqm", view.getOrDefault("areaSqm", 0));
        row.put("rentType", view.getOrDefault("rentType", ""));
        row.put("longitude", view.getOrDefault("longitude", 0));
        row.put("latitude", view.getOrDefault("latitude", 0));
        row.put("source", ImportedListingMapper.USER_IMPORT_SOURCE);
        row.put("sourceUrl", view.getOrDefault("sourceUrl", ""));
        row.put("updatedAt", OffsetDateTime.now().toString());
        var tags = view.get("tags");
        row.put("tags", tags instanceof List<?> list
                ? list.stream().map(String::valueOf).limit(3).toList() : List.of());
        return row;
    }

    private static String rootMessage(Throwable throwable) {
        var current = throwable;
        while (current.getCause() != null) {
            current = current.getCause();
        }
        var message = current.getMessage();
        return message == null || message.isBlank() ? current.getClass().getSimpleName() : message;
    }

    /** 拼 embedding 文本：城市+标题+小区+户型+面积+价格+标签，与平台房源检索语义一致 */
    static String buildVectorText(Map<String, Object> payload, ImportedListingEntity entity) {
        var parts = new ArrayList<String>();
        parts.add(entity.getCity());
        appendIf(parts, payload, "title");
        appendIf(parts, payload, "community");
        appendIf(parts, payload, "district");
        appendIf(parts, payload, "layout");
        appendIf(parts, payload, "areaSqm", "平方米");
        var price = payload.get("rentPrice");
        if (price != null && !String.valueOf(price).isBlank() && !"0".equals(String.valueOf(price))) {
            parts.add("月租" + price + "元");
        }
        appendIf(parts, payload, "tags");
        return String.join(" ", parts).replaceAll("\\s+", " ").strip();
    }

    private static void appendIf(List<String> parts, Map<String, Object> payload, String key, String suffix) {
        var value = payload.get(key);
        if (value != null && !String.valueOf(value).isBlank()) {
            parts.add(String.valueOf(value).strip() + (suffix == null ? "" : suffix));
        }
    }

    private static void appendIf(List<String> parts, Map<String, Object> payload, String key) {
        appendIf(parts, payload, key, null);
    }

    @PreDestroy
    void shutdown() {
        PARALLEL_POOL.shutdownNow();
    }
}
