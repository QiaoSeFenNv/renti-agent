package com.renti.agent.infrastructure.persistence.entity;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/**
 * 用户自有导入房源（user_import 模式，按城市分组）。
 *
 * <p><b>结构化列与平台 {@link ListingEntity} 对齐</b>：导入房源与平台采集房源共享同一套
 * 字段 schema，读侧（详情 / 分析 / 问答检索）按 listingId 前缀路由到不同库，字段映射共用同一套
 * 代码。{@code payload} 保留用户提交的原始快照作为溯源；{@code raw} 存放系统生成的分析缓存
 * （通勤周边 / AI 洞察），与平台 {@code listing.raw} 语义一致。</p>
 */
@Entity
@Table(name = "imported_listings", uniqueConstraints = @UniqueConstraint(
        name = "uk_imported_listings_user_city_listing", columnNames = {"user_id", "city", "listing_id"}))
@Getter
@Setter
@NoArgsConstructor
public class ImportedListingEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "user_id", nullable = false)
    private Long userId;

    @Column(nullable = false, length = 40)
    private String city;

    @Column(name = "listing_id", nullable = false, length = 96)
    private String listingId;

    // ---------------- 结构化列（与 ListingEntity 对齐，读侧共用一套字段映射） ----------------

    @Column(length = 64)
    private String district;

    @Column(name = "business_area", length = 64)
    private String businessArea;

    @Column(length = 128)
    private String community;

    @Column(length = 255)
    private String title;

    @Column(nullable = false, columnDefinition = "double precision not null default 0")
    private double longitude;

    @Column(nullable = false, columnDefinition = "double precision not null default 0")
    private double latitude;

    @Column(name = "rent_price", nullable = false, columnDefinition = "integer not null default 0")
    private int rentPrice;

    @Column(length = 32)
    private String layout;

    @Column(name = "area_sqm")
    private Integer areaSqm;

    @Column(name = "rent_type", length = 16)
    private String rentType;

    @Column(name = "nearest_metro", length = 64)
    private String nearestMetro;

    @Column(name = "metro_distance_m")
    private Integer metroDistanceM;

    @Column(name = "commute_minutes")
    private Integer commuteMinutes;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "jsonb")
    private List<String> tags = new ArrayList<>();

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "risk_tags", columnDefinition = "jsonb")
    private List<String> riskTags = new ArrayList<>();

    @Column(length = 64)
    private String source;

    @Column(name = "source_name", length = 128)
    private String sourceName;

    @Column(name = "source_url", columnDefinition = "text")
    private String sourceUrl;

    @Column(length = 64)
    private String provider;

    @Column(name = "external_id", length = 128)
    private String externalId;

    @Column(columnDefinition = "text")
    private String image;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "jsonb")
    private List<String> images = new ArrayList<>();

    /** 用户提交的原始快照（溯源），与结构化列保持同步 */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(nullable = false, columnDefinition = "jsonb")
    private Map<String, Object> payload = new LinkedHashMap<>();

    /** 系统生成的分析缓存（通勤周边 / AI 洞察），与平台 listing.raw 语义一致 */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "jsonb")
    private Map<String, Object> raw = new LinkedHashMap<>();

    /** active | unavailable */
    @Column(nullable = false, length = 16)
    private String status = "active";

    /** 官方核验状态（导入房源一般为 unverified，保留列与平台对齐） */
    @Column(length = 24)
    private String verified;

    @Column(name = "verified_at")
    private OffsetDateTime verifiedAt;

    @Column(name = "published_at")
    private OffsetDateTime publishedAt;

    /** 索引状态：pending / indexed / failed（向量化入 Qdrant + 建 Neo4j 节点的进度） */
    @Column(name = "index_status", nullable = false, length = 16)
    private String indexStatus = "pending";

    @Column(name = "index_error", columnDefinition = "text")
    private String indexError;

    /** 已用于 embedding 的文本快照（重跑时保持一致） */
    @Column(name = "vector_text", columnDefinition = "text")
    private String vectorText;

    @Column(name = "indexed_at")
    private OffsetDateTime indexedAt;

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();

    @Column(name = "updated_at", nullable = false)
    private OffsetDateTime updatedAt = OffsetDateTime.now();
}
