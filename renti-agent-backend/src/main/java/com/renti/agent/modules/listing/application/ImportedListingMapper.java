package com.renti.agent.modules.listing.application;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.renti.agent.infrastructure.persistence.entity.ImportedListingEntity;
import com.renti.agent.infrastructure.persistence.entity.ListingEntity;
import com.renti.agent.modules.ingestion.domain.ListingNormalizer;
import org.springframework.stereotype.Component;

/**
 * 用户导入房源字段映射：结构化列与平台 {@link ListingEntity} 对齐，读侧共用同一套
 * camelCase 视图（{@link #listingPayload}）。提供：
 *
 * <ul>
 *   <li>{@link #listingPayload}：导入实体 → 标准房源 map（与平台 listingPayload 同构）；</li>
 *   <li>{@link #syntheticListing}：导入实体 → 内存态 {@link ListingEntity}（供详情渲染 / 通勤分析 /
 *       AI 洞察复用平台侧同一套逻辑，绝不落库为平台房源）；</li>
 *   <li>{@link #applyPayload}：标准房源 map → 导入实体结构化列 + payload 快照（保存 / 编辑补全共用）；</li>
 *   <li>{@link #applySyntheticResults}：分析后把合成实体的缓存字段回写到导入实体。</li>
 * </ul>
 */
@Component
public class ImportedListingMapper {

    /** 导入房源的来源标识（写入 source/provider，前端据此显示徽章与数据来源） */
    public static final String USER_IMPORT_SOURCE = "user_import";

    /** 实体 → 标准房源 map（与 ListingPayloadMapper.listingPayload 同构） */
    public Map<String, Object> listingPayload(ImportedListingEntity entity) {
        var listing = new LinkedHashMap<String, Object>();
        listing.put("id", entity.getListingId());
        listing.put("city", orEmpty(entity.getCity()));
        listing.put("district", orEmpty(entity.getDistrict()));
        listing.put("businessArea", orEmpty(entity.getBusinessArea()));
        listing.put("community", orEmpty(entity.getCommunity()));
        listing.put("title", orEmpty(entity.getTitle()));
        listing.put("longitude", entity.getLongitude());
        listing.put("latitude", entity.getLatitude());
        listing.put("rentPrice", entity.getRentPrice());
        listing.put("layout", orEmpty(entity.getLayout()));
        listing.put("areaSqm", entity.getAreaSqm() == null ? 0 : entity.getAreaSqm());
        listing.put("rentType", orEmpty(entity.getRentType()));
        listing.put("nearestMetro", entity.getNearestMetro() == null || entity.getNearestMetro().isEmpty()
                ? "待补充" : entity.getNearestMetro());
        listing.put("metroDistanceM", entity.getMetroDistanceM() == null ? 999 : entity.getMetroDistanceM());
        listing.put("commuteMinutes", entity.getCommuteMinutes() == null ? 45 : entity.getCommuteMinutes());
        listing.put("tags", entity.getTags() == null ? List.of() : entity.getTags());
        listing.put("riskTags", entity.getRiskTags() == null ? List.of() : entity.getRiskTags());
        listing.put("source", orEmpty(entity.getSource()));
        listing.put("sourceName", orEmpty(entity.getSourceName()));
        listing.put("sourceUrl", orEmpty(entity.getSourceUrl()));
        listing.put("provider", orEmpty(entity.getProvider()));
        listing.put("externalId", orEmpty(entity.getExternalId()));
        listing.put("image", orEmpty(entity.getImage()));
        listing.put("images", entity.getImages() == null ? List.of() : entity.getImages());
        listing.put("raw", entity.getRaw() == null ? Map.of() : entity.getRaw());
        listing.put("verified", orDefault(entity.getVerified(), "unverified"));
        listing.put("status", orDefault(entity.getStatus(), "active"));
        return listing;
    }

    /** 导入实体 → 内存态平台实体（读侧共用同一套渲染/分析逻辑，绝不持久化为平台房源） */
    public ListingEntity syntheticListing(ImportedListingEntity entity) {
        var synthetic = new ListingEntity();
        synthetic.setListingId(entity.getListingId());
        synthetic.setCity(orDefault(entity.getCity(), "上海"));
        synthetic.setDistrict(entity.getDistrict());
        synthetic.setBusinessArea(entity.getBusinessArea());
        synthetic.setCommunity(entity.getCommunity());
        synthetic.setTitle(orDefault(entity.getTitle(), entity.getListingId()));
        synthetic.setLongitude(entity.getLongitude());
        synthetic.setLatitude(entity.getLatitude());
        synthetic.setRentPrice(entity.getRentPrice());
        synthetic.setLayout(entity.getLayout());
        synthetic.setAreaSqm(entity.getAreaSqm());
        synthetic.setRentType(entity.getRentType());
        synthetic.setNearestMetro(blankToNull(entity.getNearestMetro(), "待补充"));
        synthetic.setMetroDistanceM(entity.getMetroDistanceM() == null ? 999 : entity.getMetroDistanceM());
        synthetic.setCommuteMinutes(entity.getCommuteMinutes() == null ? 45 : entity.getCommuteMinutes());
        synthetic.setTags(entity.getTags() == null ? List.of() : new ArrayList<>(entity.getTags()));
        synthetic.setRiskTags(entity.getRiskTags() == null ? List.of() : new ArrayList<>(entity.getRiskTags()));
        synthetic.setSource(orDefault(entity.getSource(), USER_IMPORT_SOURCE));
        synthetic.setSourceName(entity.getSourceName());
        synthetic.setSourceUrl(entity.getSourceUrl());
        synthetic.setProvider(orDefault(entity.getProvider(), USER_IMPORT_SOURCE));
        synthetic.setExternalId(entity.getExternalId());
        synthetic.setImage(entity.getImage());
        synthetic.setImages(entity.getImages() == null ? List.of() : new ArrayList<>(entity.getImages()));
        synthetic.setRaw(entity.getRaw() == null ? Map.of() : new LinkedHashMap<>(entity.getRaw()));
        synthetic.setStatus(orDefault(entity.getStatus(), "active"));
        synthetic.setVerified(orDefault(entity.getVerified(), "unverified"));
        synthetic.setVerifiedAt(entity.getVerifiedAt());
        synthetic.setPublishedAt(entity.getPublishedAt());
        synthetic.setUpdatedAt(entity.getUpdatedAt());
        return synthetic;
    }

    /** 标准房源 map → 导入实体结构化列（保存 / 编辑补全共用；兼容导入各 key 变体） */
    public void applyPayload(ImportedListingEntity entity, Map<String, Object> listing) {
        entity.setCity(ListingNormalizer.cleanText(pick(listing, "city"), 40));
        entity.setDistrict(ListingNormalizer.cleanText(pick(listing, "district"), 64));
        entity.setBusinessArea(ListingNormalizer.cleanText(pick(listing, "businessArea", "business_area"), 64));
        var community = ListingNormalizer.cleanText(pick(listing, "community"), 128);
        if (community.isEmpty()) {
            // 兼容仅给 location（展示串）的导入：取其中一段作为小区兜底
            community = cleanLocationSegment(ListingNormalizer.cleanText(pick(listing, "location"), 128));
        }
        entity.setCommunity(community);
        entity.setTitle(ListingNormalizer.cleanText(pick(listing, "title"), 255));
        var longitude = ListingNormalizer.floatFrom(pick(listing, "longitude"));
        var latitude = ListingNormalizer.floatFrom(pick(listing, "latitude"));
        if (longitude == null || latitude == null) {
            // 兼容 position: [lng, lat]
            var position = listing.get("position");
            if (position instanceof List<?> list && list.size() >= 2) {
                longitude = ListingNormalizer.floatFrom(list.get(0));
                latitude = ListingNormalizer.floatFrom(list.get(1));
            }
        }
        entity.setLongitude(longitude == null ? 0.0 : longitude);
        entity.setLatitude(latitude == null ? 0.0 : latitude);
        entity.setRentPrice(ListingNormalizer.intFrom(pick(listing, "rentPrice", "rent_price", "price")));
        entity.setLayout(ListingNormalizer.cleanText(pick(listing, "layout"), 32));
        entity.setAreaSqm(ListingNormalizer.intFrom(pick(listing, "areaSqm", "area_sqm")));
        entity.setRentType(ListingNormalizer.cleanText(pick(listing, "rentType", "rent_type"), 16));
        var nearestMetro = ListingNormalizer.cleanText(pick(listing, "nearestMetro", "nearest_metro"), 64);
        entity.setNearestMetro(nearestMetro.isEmpty() ? "待补充" : nearestMetro);
        int metroDistance = ListingNormalizer.intFrom(pick(listing, "metroDistanceM", "metro_distance_m"));
        entity.setMetroDistanceM(metroDistance == 0 ? 999 : metroDistance);
        int commuteMinutes = ListingNormalizer.intFrom(pick(listing, "commuteMinutes", "commute_minutes"));
        entity.setCommuteMinutes(commuteMinutes == 0 ? 45 : commuteMinutes);
        entity.setTags(ListingNormalizer.listFrom(pick(listing, "tags")));
        entity.setRiskTags(ListingNormalizer.listFrom(pick(listing, "riskTags", "risk_tags")));
        entity.setSource(ListingNormalizer.cleanText(pick(listing, "source"), 64));
        entity.setSourceName(ListingNormalizer.cleanText(pick(listing, "sourceName", "source_name"), 128));
        entity.setSourceUrl(ListingNormalizer.cleanText(pick(listing, "sourceUrl", "source_url"), 2000));
        entity.setProvider(ListingNormalizer.cleanText(pick(listing, "provider"), 64));
        entity.setExternalId(ListingNormalizer.cleanText(pick(listing, "externalId", "external_id"), 128));
        var images = imageList(pick(listing, "images"));
        var image = ListingNormalizer.cleanText(pick(listing, "image"), 2000);
        if (image.isEmpty() && !images.isEmpty()) {
            image = images.get(0);
        }
        if (!image.isEmpty() && !images.contains(image)) {
            images.add(0, image);
        }
        entity.setImage(image);
        entity.setImages(images);
    }

    /** 从多个候选 key 取第一个非空值（兼容导入端 snake_case / 展示别名） */
    private static Object pick(Map<String, Object> listing, String... keys) {
        for (var key : keys) {
            var value = listing.get(key);
            if (value != null && !String.valueOf(value).isBlank()) {
                return value;
            }
        }
        return null;
    }

    /** location 展示串（"区 · 小区"）兜底为小区：取分隔后的最后一段 */
    private static String cleanLocationSegment(String location) {
        if (location.isEmpty()) {
            return "";
        }
        var parts = location.split("[·、,，/\\s]+");
        var last = parts.length > 0 ? parts[parts.length - 1].strip() : "";
        return last.length() > 128 ? last.substring(0, 128) : last;
    }

    /** 保存 payload 快照（过滤后的用户字段，保留溯源），与结构化列保持同步 */
    public void applySnapshot(ImportedListingEntity entity, Map<String, Object> listing) {
        var snapshot = new LinkedHashMap<String, Object>();
        for (var key : SNAPSHOT_KEYS) {
            if (listing.containsKey(key)) {
                snapshot.put(key, listing.get(key));
            }
        }
        entity.setPayload(snapshot);
    }

    /** 分析结果回写：把合成实体的缓存字段落回导入实体（raw + 结构化补全字段） */
    public void applySyntheticResults(ImportedListingEntity entity, ListingEntity synthetic) {
        entity.setRaw(synthetic.getRaw() == null ? new LinkedHashMap<>() : new LinkedHashMap<>(synthetic.getRaw()));
        entity.setLongitude(synthetic.getLongitude());
        entity.setLatitude(synthetic.getLatitude());
        entity.setNearestMetro(synthetic.getNearestMetro());
        entity.setMetroDistanceM(synthetic.getMetroDistanceM());
        entity.setCommuteMinutes(synthetic.getCommuteMinutes());
        entity.setUpdatedAt(OffsetDateTime.now());
    }

    /** 用户提交快照白名单：camelCase + snake_case 兼容（保留溯源字段） */
    private static final List<String> SNAPSHOT_KEYS = List.of(
            "id", "title", "price", "location", "match", "note", "tone",
            "image", "images", "position", "detail",
            "longitude", "latitude", "rentPrice", "rent_price", "layout",
            "areaSqm", "area_sqm", "rentType", "rent_type",
            "district", "businessArea", "business_area", "community",
            "nearestMetro", "metroDistanceM", "commuteMinutes",
            "tags", "riskTags", "source", "sourceUrl", "provider", "externalId",
            "nearbyPois");

    private List<String> imageList(Object value) {
        var result = new ArrayList<String>();
        if (value instanceof List<?> list) {
            for (var item : list) {
                var cleaned = ListingNormalizer.cleanText(item, 2000);
                if (!cleaned.isEmpty() && !result.contains(cleaned)) {
                    result.add(cleaned);
                }
            }
        }
        return result;
    }

    private static String orEmpty(String value) {
        return value == null ? "" : value;
    }

    private static String orDefault(String value, String fallback) {
        return value == null || value.isBlank() ? fallback : value;
    }

    private static String blankToNull(String value, String fallback) {
        return value == null || value.isBlank() ? fallback : value;
    }
}
