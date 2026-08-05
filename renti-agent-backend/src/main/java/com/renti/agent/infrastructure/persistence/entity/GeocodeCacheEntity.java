package com.renti.agent.infrastructure.persistence.entity;

import java.time.OffsetDateTime;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/**
 * 地理编码持久缓存：城市+地址 → GCJ02 坐标。跨重启复用，重跑采集不再重复消耗任何供应商配额。
 */
@Entity
@Table(name = "geocode_cache", indexes = @Index(name = "uk_geocode_cache_key", columnList = "cache_key", unique = true))
@Getter
@Setter
@NoArgsConstructor
public class GeocodeCacheEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    /** city|address（截断 480） */
    @Column(name = "cache_key", nullable = false, length = 512)
    private String cacheKey;

    @Column(name = "city", nullable = false, length = 40)
    private String city;

    @Column(name = "address", nullable = false, length = 400)
    private String address;

    @Column(name = "longitude", nullable = false)
    private Double longitude;

    @Column(name = "latitude", nullable = false)
    private Double latitude;

    @Column(name = "label", length = 200)
    private String label;

    @Column(name = "district", length = 80)
    private String district;

    /** 命中来源：amap / tianditu */
    @Column(name = "provider", nullable = false, length = 20)
    private String provider;

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();
}
