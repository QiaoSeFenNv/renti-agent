package com.renti.agent.modules.user.application;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import com.renti.agent.infrastructure.persistence.entity.ImportedListingEntity;
import com.renti.agent.infrastructure.persistence.entity.UserFavoriteEntity;
import com.renti.agent.infrastructure.persistence.repository.ImportedListingRepository;
import com.renti.agent.infrastructure.persistence.repository.UserFavoriteRepository;
import com.renti.agent.modules.agent.application.ListingResolver;
import com.renti.agent.modules.listing.application.ImportedListingMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 用户工作台：收藏 + 自有导入房源。行为对齐旧版 user_workspace.py。
 */
@Service
@RequiredArgsConstructor
public class UserWorkspaceService {

    /** 收藏快照白名单（含旧 snake_case 与新 camelCase 变体，快照按传入原样保留白名单键） */
    private static final Set<String> FAVORITE_SNAPSHOT_KEYS = Set.of(
            "id", "title", "price", "location", "match", "image", "position", "detail",
            "rent_price", "rentPrice", "district", "business_area", "businessArea",
            "community", "distance_m", "distanceM", "within_radius", "withinRadius");

    private static final String DEFAULT_CITY = "上海";

    private final UserFavoriteRepository userFavoriteRepository;
    private final ImportedListingRepository importedListingRepository;
    private final ImportedListingIndexService importedListingIndexService;
    private final ImportedListingMapper importedListingMapper;
    private final ListingResolver listingResolver;
    private final com.renti.agent.infrastructure.client.AgentServiceClient agentServiceClient;
    private final UserSettingsService userSettingsService;
    private final LlmQuotaService llmQuotaService;
    private final com.renti.agent.modules.platform.application.IntegrationSettingsService integrationSettings;

    // ---------------------------------------------------------------- favorites

    @Transactional(readOnly = true)
    public Map<String, Object> listFavoritesPayload(Long userId) {
        var rows = userFavoriteRepository.findByUserIdOrderByUpdatedAtDesc(userId).stream()
                .map(this::favoriteToMap)
                .toList();
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("favorites", rows);
        body.put("total", rows.size());
        return body;
    }

    @Transactional
    public Map<String, Object> saveFavoritePayload(Long userId, Map<String, Object> payload) {
        var request = payload == null ? Map.<String, Object>of() : payload;
        var snapshot = snapshotFrom(request);
        if (snapshot == null) {
            return invalidListing("缺少可收藏的房源信息。");
        }
        var listingId = listingIdFrom(snapshot, request);
        if (listingId.isEmpty()) {
            return invalidListing("缺少房源 ID。");
        }

        var favorite = userFavoriteRepository.findByUserIdAndListingId(userId, listingId)
                .orElseGet(() -> {
                    var created = new UserFavoriteEntity();
                    created.setUserId(userId);
                    created.setListingId(listingId);
                    return created;
                });
        favorite.setListingSnapshot(filterKeys(snapshot, FAVORITE_SNAPSHOT_KEYS));
        favorite.setUpdatedAt(OffsetDateTime.now());
        userFavoriteRepository.save(favorite);

        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("favorite", favoriteToMap(favorite));
        body.put("summary", "已收藏该房源。");
        return body;
    }

    @Transactional
    public Map<String, Object> deleteFavoritePayload(Long userId, String listingId) {
        var removed = userFavoriteRepository.deleteByUserIdAndListingId(userId, listingId) > 0;
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("removed", removed);
        body.put("summary", removed ? "已取消收藏。" : "该房源不在收藏列表中。");
        return body;
    }

    // ---------------------------------------------------------- imported listings

    @Transactional(readOnly = true)
    public Map<String, Object> listImportedPayload(Long userId, String city, Integer page, Integer size, String keyword) {
        var selectedCity = cleanCity(city);
        var pageIndex = page == null || page < 1 ? 0 : page - 1;
        var pageSize = size == null || size < 1 ? 10 : Math.min(size, 100);
        var pageable = org.springframework.data.domain.PageRequest.of(pageIndex, pageSize,
                org.springframework.data.domain.Sort.by(org.springframework.data.domain.Sort.Direction.DESC, "updatedAt"));
        var trimmedQ = keyword == null ? "" : keyword.strip();
        var pageResult = trimmedQ.isEmpty()
                ? importedListingRepository.findByUserIdAndCity(userId, selectedCity, pageable)
                : importedListingRepository.searchByKeyword(userId, selectedCity, trimmedQ, pageable);
        var rows = pageResult.getContent().stream().map(this::importedToMap).toList();
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("city", selectedCity);
        body.put("query", trimmedQ);
        body.put("listings", rows);
        body.put("total", pageResult.getTotalElements());
        body.put("page", pageResult.getNumber() + 1);
        body.put("size", pageResult.getSize());
        body.put("totalPages", pageResult.getTotalPages());
        return body;
    }

    /** 单条删除：先清独立 Qdrant 向量点，再删 PG 记录 */
    @Transactional
    public Map<String, Object> deleteImportedPayload(Long userId, String listingId) {
        var cleanId = listingId == null ? "" : listingId.strip();
        if (cleanId.isEmpty()) {
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", false);
            body.put("code", "missing_id");
            body.put("summary", "缺少房源 ID。");
            return body;
        }
        var existing = importedListingRepository.findByUserIdAndListingId(userId, cleanId).orElse(null);
        if (existing == null) {
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", false);
            body.put("code", "not_found");
            body.put("summary", "未找到该房源（可能已被删除）。");
            return body;
        }
        importedListingIndexService.removeIndex(userId, existing.getCity(), existing.getListingId());
        var removed = importedListingRepository.deleteByUserIdAndListingId(userId, cleanId);
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("removed", removed);
        body.put("summary", "已删除该自有房源。");
        return body;
    }

    /** 导入房源 AI 补全：把用户填的基础字段转发 Python agent，LLM 调地图/POI 工具补齐缺失字段 */
    public Map<String, Object> enrichImported(Long userId, Map<String, Object> payload) {
        var source = payload == null ? Map.<String, Object>of() : payload;
        var listing = source.get("listing") instanceof Map<?, ?> map ? (Map<String, Object>) map : source;
        var request = new LinkedHashMap<>(listing);
        request.put("city", cleanCity(source.get("city") == null ? null : String.valueOf(source.get("city"))));

        // LLM override 随请求透传（个人 LLM 优先；平台 LLM 先扣额度），Python 侧据此生成补全说明
        var userSettings = userSettingsService.getSettings(userId);
        var llm = com.renti.agent.modules.agent.application.AgentPayloads.resolveLlm(
                integrationSettings, userSettings, "chatModel", "balanced");
        if (!llm.isEmpty()) {
            if (!com.renti.agent.modules.agent.application.AgentPayloads.personalLlm(userSettings).isEmpty()) {
                request.put("llm", llm);
            } else if (llmQuotaService.tryConsume(userId)) {
                request.put("llm", llm);
            } else {
                request.put("llmDisabled", true);
            }
        }
        try {
            return agentServiceClient.importEnrich(request);
        } catch (Exception exception) {
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", false);
            body.put("code", "enrich_failed");
            body.put("summary", "AI 补全失败：" + exception.getMessage());
            return body;
        }
    }

    /**
     * 导入房源单条详情：与平台 {@code /api/listings/{id}} 同形状 {listing, detail}，
     * 前端 {@code normalizeDetail} 直接可渲染。经统一 ListingResolver 路由（imp- 前缀 → 本库）。
     */
    @Transactional(readOnly = true)
    public Map<String, Object> importedDetailPayload(Long userId, String city, String listingId) {
        var cleanId = listingId == null ? "" : listingId.strip();
        if (cleanId.isEmpty()) {
            return invalidListing("缺少房源 ID。");
        }
        var resolved = listingResolver.resolve(cleanId, userId, cleanCity(city)).orElse(null);
        if (resolved == null || !resolved.isImported()) {
            var miss = new LinkedHashMap<String, Object>();
            miss.put("ok", false);
            miss.put("code", "not_found");
            miss.put("summary", "导入房源不存在或不属于当前用户。");
            return miss;
        }
        var listing = new LinkedHashMap<>(resolved.listing());
        listing.put("source", ImportedListingMapper.USER_IMPORT_SOURCE);
        listing.put("provider", ImportedListingMapper.USER_IMPORT_SOURCE);
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("listing", listing);
        var detail = new LinkedHashMap<String, Object>();
        detail.put("source", ImportedListingMapper.USER_IMPORT_SOURCE);
        detail.put("provider", ImportedListingMapper.USER_IMPORT_SOURCE);
        detail.put("sourceUrl", listing.getOrDefault("sourceUrl", ""));
        detail.put("dataSource", Map.of("provider", ImportedListingMapper.USER_IMPORT_SOURCE, "label", "用户导入"));
        body.put("detail", detail);
        return body;
    }

    /**
     * 保存导入房源：写入与平台一致的结构化列 + payload 快照。
     *
     * <p><b>ID 前缀路由</b>：已带 {@code imp-} 前缀视为既有房源（编辑补全原地更新），
     * 否则生成新的 {@code imp-} 业务 ID（原 id 保留为 externalId）。</p>
     *
     * <p><b>必填校验</b>：标题、城市缺失阻断保存；坐标 / 租金缺失不阻断，返回
     * {@code needsCompletion=true} 引导用户后续补全（详情页完整度卡片）。</p>
     */
    @Transactional
    public Map<String, Object> saveImportedPayload(Long userId, Map<String, Object> payload) {
        var request = payload == null ? Map.<String, Object>of() : payload;
        var selectedCity = cleanCity(request.get("city") == null ? null : String.valueOf(request.get("city")));
        var snapshot = snapshotFrom(request);
        if (snapshot == null) {
            return invalidListing("缺少可保存的自有房源信息。");
        }
        var title = String.valueOf(snapshot.getOrDefault("title", "")).strip();
        if (title.isEmpty()) {
            return fieldError("title_required", "请填写房源标题。");
        }
        var providedId = truncate(listingIdFrom(snapshot, request), 96);
        var isUpdate = ListingResolver.isUserImport(providedId);

        var listing = isUpdate
                ? importedListingRepository.findByUserIdAndListingId(userId, providedId)
                        .orElseGet(() -> newEntity(userId, selectedCity, providedId))
                : newEntity(userId, selectedCity, nextImportId());

        importedListingMapper.applyPayload(listing, snapshot);
        // snapshot 不含 city（按城市工作台分组），applyPayload 不会写；这里回设请求作用域城市
        listing.setCity(selectedCity);
        if (listing.getSource().isEmpty() || ImportedListingMapper.USER_IMPORT_SOURCE.equals(listing.getSource())) {
            listing.setSource(ImportedListingMapper.USER_IMPORT_SOURCE);
            listing.setProvider(ImportedListingMapper.USER_IMPORT_SOURCE);
        }
        if (listing.getExternalId() == null || listing.getExternalId().isEmpty()) {
            if (!providedId.isEmpty() && !providedId.equals(listing.getListingId())) {
                listing.setExternalId(providedId);
            }
        }
        if (listing.getStatus() == null || listing.getStatus().isBlank()) {
            listing.setStatus("active");
        }
        if (listing.getPublishedAt() == null) {
            listing.setPublishedAt(OffsetDateTime.now());
        }

        // 必填校验（补全发生在导入环节）：标题/城市/坐标/租金 缺失即阻断保存
        var missing = requiredFieldErrors(listing);
        if (!missing.isEmpty()) {
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", false);
            body.put("code", "required_fields_missing");
            body.put("summary", "以下必填信息缺失，请在导入表单中补齐后再保存：");
            body.put("fieldErrors", missing);
            return body;
        }

        importedListingMapper.applySnapshot(listing, snapshot);
        listing.setUpdatedAt(OffsetDateTime.now());
        importedListingRepository.save(listing);
        // 异步向量化入独立 Qdrant（userImport 段）：等事务提交后再触发，
        // 否则异步线程读不到刚插入的记录（READ COMMITTED 下主事务未提交不可见）。
        final var savedCity = listing.getCity();
        final var savedListingId = listing.getListingId();
        org.springframework.transaction.support.TransactionSynchronizationManager.registerSynchronization(
                new org.springframework.transaction.support.TransactionSynchronization() {
                    @Override
                    public void afterCommit() {
                        importedListingIndexService.indexAsync(userId, savedCity, savedListingId);
                    }
                });

        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("city", listing.getCity());
        body.put("listing", importedToMap(listing));
        body.put("summary", "自有房源已保存到当前城市工作台。");
        return body;
    }

    @Transactional
    public Map<String, Object> clearImportedPayload(Long userId, String city) {
        var selectedCity = cleanCity(city);
        // 先逐条清理独立 Qdrant 中的向量点，再删 PG 记录
        var existing = importedListingRepository.findByUserIdAndCityOrderByUpdatedAtDesc(userId, selectedCity);
        for (var row : existing) {
            importedListingIndexService.removeIndex(userId, selectedCity, row.getListingId());
        }
        var removed = importedListingRepository.deleteByUserIdAndCity(userId, selectedCity);
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("city", selectedCity);
        body.put("removed", removed);
        body.put("summary", "已清空 " + selectedCity + " 的 " + removed + " 条自有房源。");
        return body;
    }

    // ------------------------------------------------------------------ helpers

    @SuppressWarnings("unchecked")
    private Map<String, Object> snapshotFrom(Map<String, Object> payload) {
        if (payload.get("listing") instanceof Map<?, ?> listing) {
            return (Map<String, Object>) listing;
        }
        if (payload.get("snapshot") instanceof Map<?, ?> snapshot) {
            return (Map<String, Object>) snapshot;
        }
        return null;
    }

    private String listingIdFrom(Map<String, Object> snapshot, Map<String, Object> payload) {
        var fromSnapshot = snapshot.get("id");
        if (fromSnapshot != null && !String.valueOf(fromSnapshot).isBlank()) {
            return String.valueOf(fromSnapshot).strip();
        }
        var fromPayload = payload.get("listingId");
        return fromPayload == null ? "" : String.valueOf(fromPayload).strip();
    }

    private Map<String, Object> filterKeys(Map<String, Object> snapshot, Set<String> allowed) {
        var filtered = new LinkedHashMap<String, Object>();
        snapshot.forEach((key, value) -> {
            if (allowed.contains(key)) {
                filtered.put(key, value);
            }
        });
        return filtered;
    }

    private Map<String, Object> favoriteToMap(UserFavoriteEntity entity) {
        var row = new LinkedHashMap<String, Object>();
        row.put("listingId", entity.getListingId());
        row.put("listing", entity.getListingSnapshot());
        row.put("createdAt", entity.getCreatedAt());
        row.put("updatedAt", entity.getUpdatedAt());
        return row;
    }

    private Map<String, Object> importedToMap(ImportedListingEntity entity) {
        var row = new LinkedHashMap<String, Object>();
        row.put("listingId", entity.getListingId());
        row.put("city", entity.getCity());
        row.put("listing", importedListingMapper.listingPayload(entity));
        row.put("indexStatus", entity.getIndexStatus());
        row.put("createdAt", entity.getCreatedAt());
        row.put("updatedAt", entity.getUpdatedAt());
        return row;
    }

    /** 新导入房源：默认来源标识 + 未核验状态 */
    private ImportedListingEntity newEntity(Long userId, String city, String listingId) {
        var created = new ImportedListingEntity();
        created.setUserId(userId);
        created.setCity(city);
        created.setListingId(listingId);
        created.setSource(ImportedListingMapper.USER_IMPORT_SOURCE);
        created.setProvider(ImportedListingMapper.USER_IMPORT_SOURCE);
        created.setStatus("active");
        created.setVerified("unverified");
        return created;
    }

    /** 生成 imp- 前缀业务 ID（ID 前缀路由决策），8 位十六进制 + 时间随机因子防碰撞 */
    private String nextImportId() {
        var random = java.util.concurrent.ThreadLocalRandom.current();
        var suffix = Integer.toHexString(random.nextInt(0x10000)) + Long.toHexString(System.nanoTime() % 0x1000000L);
        return ListingResolver.USER_IMPORT_PREFIX + suffix;
    }

    /** 必填校验：标题/城市/坐标/租金 缺失时返回字段级错误（补全发生在导入环节，缺失阻断保存） */
    private Map<String, Object> requiredFieldErrors(ImportedListingEntity entity) {
        var missing = new LinkedHashMap<String, Object>();
        if (entity.getTitle() == null || entity.getTitle().isBlank()) {
            missing.put("title", "请填写房源标题。");
        }
        if (entity.getCity() == null || entity.getCity().isBlank()) {
            missing.put("city", "请选择城市。");
        }
        if (entity.getLongitude() == 0.0 && entity.getLatitude() == 0.0) {
            missing.put("longitude", "请提供房源位置坐标（可点「AI 补全」或手动填写经纬度）。");
        }
        if (entity.getRentPrice() <= 0) {
            missing.put("rentPrice", "请填写月租金。");
        }
        return missing;
    }

    private Map<String, Object> invalidListing(String summary) {
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", false);
        body.put("code", "invalid_listing");
        body.put("summary", summary);
        return body;
    }

    private Map<String, Object> fieldError(String code, String summary) {
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", false);
        body.put("code", code);
        body.put("summary", summary);
        return body;
    }

    /** 对齐旧版 _clean_city：压缩空白、截断 40 字符、空值回退“上海” */
    public static String cleanCity(String value) {
        var raw = value == null ? "" : value.strip();
        var collapsed = String.join(" ", raw.split("\\s+"));
        var cleaned = collapsed.length() > 40 ? collapsed.substring(0, 40) : collapsed;
        return cleaned.isEmpty() ? DEFAULT_CITY : cleaned;
    }

    private String truncate(String value, int limit) {
        return value.length() <= limit ? value : value.substring(0, limit);
    }
}
