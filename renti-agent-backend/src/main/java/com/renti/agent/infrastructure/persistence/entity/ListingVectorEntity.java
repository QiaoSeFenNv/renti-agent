package com.renti.agent.infrastructure.persistence.entity;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;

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
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/**
 * 房源向量备份：本地 Postgres 单独落一份 1024 维向量 + payload，
 * 防止云端 Qdrant 崩/过期/被回收后数据丢失。
 */
@Entity
@Table(name = "listing_vectors", indexes = @Index(name = "idx_listing_vectors_listing_id", columnList = "listing_id", unique = true))
@Getter
@Setter
@NoArgsConstructor
public class ListingVectorEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "listing_id", nullable = false, length = 64)
    private String listingId;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "vector", columnDefinition = "jsonb")
    private List<Double> vector;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "payload", columnDefinition = "jsonb")
    private Map<String, Object> payload;

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();

    @Column(name = "updated_at", nullable = false)
    private OffsetDateTime updatedAt = OffsetDateTime.now();
}
