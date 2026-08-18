package com.renti.agent.modules.rag.application;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.renti.agent.infrastructure.client.QdrantClient;
import com.renti.agent.infrastructure.client.QdrantStore;
import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import com.renti.agent.modules.user.application.UserImportedListingSearchService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import static com.renti.agent.modules.platform.application.SystemIntegrationsConfigService.text;

/**
 * 管理端「向量库 Qdrant」统一服务：按 store（platform / userImport）路由到平台库
 * 或用户导入库，浏览 / 详情 / 删除 / 语义检索共用一套接口，由后端按 store 分派。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class VectorStoreAdminService {

    private final QdrantClient qdrantClient;
    private final IntegrationSettingsService settings;
    private final ListingIndexService listingIndexService;
    private final VectorSearchService vectorSearchService;
    private final UserImportedListingSearchService userImportedListingSearchService;

    public Map<String, Object> status(QdrantStore store) {
        return store == QdrantStore.USER_IMPORT ? userImportStatus() : listingIndexService.statusPayload();
    }

    public Map<String, Object> points(QdrantStore store, String city, String status, String query, Integer limit, String offset) {
        if (store == QdrantStore.USER_IMPORT) {
            return userImportPoints(limit, offset);
        }
        return listingIndexService.pointsPayload(city, status, query, limit, offset);
    }

    public Map<String, Object> pointDetail(QdrantStore store, String id) {
        if (store == QdrantStore.USER_IMPORT) {
            return userImportPointDetail(id);
        }
        return listingIndexService.pointDetail(id);
    }

    public Map<String, Object> deletePoint(QdrantStore store, String id) {
        if (store == QdrantStore.USER_IMPORT) {
            return userImportDeletePoint(id);
        }
        return listingIndexService.deletePoint(id);
    }

    public Map<String, Object> addPoints(QdrantStore store, List<String> listingIds) {
        if (store == QdrantStore.USER_IMPORT) {
            return error("not_supported", "用户导入向量库不支持手动新增，请通过导入流程索引。");
        }
        return listingIndexService.addListingsByIds(listingIds);
    }

    public Map<String, Object> search(QdrantStore store, String text, String city, Integer limit, Long ownerUserId) {
        if (store == QdrantStore.USER_IMPORT) {
            if (ownerUserId == null) {
                return error("owner_required", "用户导入向量库检索需指定 ownerUserId。");
            }
            return userImportedListingSearchService.search(ownerUserId, text, city, limit);
        }
        return vectorSearchService.searchPayload(text, city, limit);
    }

    // ------------------------------------------------------------------ 用户导入库

    private Map<String, Object> userImportStatus() {
        var cfg = settings.userImport();
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", false);
        // 状态页只检查 Qdrant 是否连通，不要求 Neo4j（Neo4j 在「图谱 Neo4j」页配置）
        body.put("configured", qdrantClient.isConfigured(QdrantStore.USER_IMPORT));
        body.put("qdrantConfigured", qdrantClient.isConfigured(QdrantStore.USER_IMPORT));
        body.put("collection", cfg.qdrantCollection());
        body.put("collectionExists", false);
        body.put("pointsCount", 0);
        body.put("indexedVectorsCount", 0);
        body.put("vectorSize", 0);
        body.put("distance", "");
        body.put("summary", "");
        if (!qdrantClient.isConfigured(QdrantStore.USER_IMPORT)) {
            body.put("summary", "用户导入 Qdrant URL 或 API key 未配置。");
            return body;
        }
        try {
            var collections = qdrantClient.listCollections(QdrantStore.USER_IMPORT);
            var exists = collections.contains(cfg.qdrantCollection());
            var info = exists ? qdrantClient.collectionInfo(QdrantStore.USER_IMPORT) : Map.<String, Object>of();
            var vectorParams = ListingIndexService.vectorParams(info);
            body.put("ok", true);
            body.put("collectionExists", exists);
            body.put("pointsCount", intOf(info.get("points_count")));
            body.put("indexedVectorsCount", intOf(info.get("indexed_vectors_count")));
            body.put("vectorSize", intOf(vectorParams.get("size")));
            body.put("distance", text(vectorParams.get("distance"), ""));
            body.put("summary", "用户导入 Qdrant 已连通，collection 数量 %d。".formatted(collections.size()));
            return body;
        } catch (Exception exception) {
            log.warn("user-import Qdrant status failed: {}", exception.getMessage());
            body.put("summary", "用户导入 Qdrant 连通失败：" + exception.getClass().getSimpleName());
            return body;
        }
    }

    private Map<String, Object> userImportPoints(Integer limit, String offset) {
        if (!qdrantClient.isConfigured(QdrantStore.USER_IMPORT)) {
            return error("not_configured", "用户导入 Qdrant 未配置。");
        }
        try {
            int effectiveLimit = limit == null ? 20 : Math.max(1, Math.min(limit, 100));
            var result = qdrantClient.scrollPoints(QdrantStore.USER_IMPORT, effectiveLimit, Map.of(),
                    offset == null || offset.isBlank() ? null : offset);
            var rows = result.get("points") instanceof List<?> list ? list : List.of();
            var points = new ArrayList<Map<String, Object>>();
            for (var row : rows) {
                if (row instanceof Map<?, ?>) {
                    points.add(userImportPointFromRow(asMap(row)));
                }
            }
            long total = qdrantClient.countPoints(QdrantStore.USER_IMPORT, Map.of());
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", true);
            body.put("collection", qdrantClient.collectionName(QdrantStore.USER_IMPORT));
            body.put("points", points);
            body.put("nextPageOffset", result.get("next_page_offset"));
            body.put("total", total);
            body.put("totalPages", (int) Math.ceil((double) total / effectiveLimit));
            body.put("summary", "已读取用户导入向量点 %d 条。".formatted(points.size()));
            return body;
        } catch (Exception exception) {
            log.warn("user-import Qdrant points failed: {}", exception.getMessage());
            return error("points_failed", "用户导入向量点读取失败：" + exception.getClass().getSimpleName());
        }
    }

    private Map<String, Object> userImportPointDetail(String id) {
        if (!qdrantClient.isConfigured(QdrantStore.USER_IMPORT)) {
            return error("not_configured", "用户导入 Qdrant 未配置。");
        }
        var row = qdrantClient.getPoint(QdrantStore.USER_IMPORT, id);
        if (row.isEmpty() || row.get("id") == null) {
            return error("point_not_found", "向量点不存在：" + id);
        }
        var value = userImportPointFromRow(row);
        value.put("vector", row.get("vector"));
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("point", value);
        body.put("summary", "已读取用户导入向量点。");
        return body;
    }

    private Map<String, Object> userImportDeletePoint(String id) {
        if (!qdrantClient.isConfigured(QdrantStore.USER_IMPORT)) {
            return error("not_configured", "用户导入 Qdrant 未配置。");
        }
        try {
            qdrantClient.deletePoint(QdrantStore.USER_IMPORT, id);
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", true);
            body.put("deleted", true);
            body.put("summary", "已删除用户导入向量点：" + id);
            return body;
        } catch (Exception exception) {
            log.warn("user-import Qdrant delete failed: {}", exception.getMessage());
            return error("delete_failed", "用户导入删除失败：" + exception.getMessage());
        }
    }

    /** 用户导入库 point → 与平台库一致的扁平结构（camelCase payload） */
    private Map<String, Object> userImportPointFromRow(Map<String, Object> row) {
        var payload = asMap(row.get("payload"));
        var document = text(payload.get("document"), "");
        var value = new LinkedHashMap<String, Object>();
        value.put("pointId", String.valueOf(row.get("id") == null ? "" : row.get("id")));
        value.put("listingId", text(payload.get("listingId"), text(payload.get("id"), "")));
        value.put("title", text(payload.get("title"), ""));
        value.put("community", text(payload.get("community"), ""));
        value.put("city", text(payload.get("city"), ""));
        value.put("district", text(payload.get("district"), ""));
        value.put("rentPrice", payload.get("rentPrice"));
        value.put("layout", text(payload.get("layout"), ""));
        value.put("ownerUserId", payload.get("ownerUserId"));
        value.put("status", "imported");
        value.put("document", document);
        value.put("documentPreview", document.length() > 260 ? document.substring(0, 260) : document);
        return value;
    }

    private static int intOf(Object value) {
        return value instanceof Number number ? number.intValue() : 0;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> asMap(Object value) {
        return value instanceof Map<?, ?> map ? (Map<String, Object>) map : new LinkedHashMap<>();
    }

    private static Map<String, Object> error(String code, String summary) {
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", false);
        body.put("code", code);
        body.put("summary", summary);
        return body;
    }
}
