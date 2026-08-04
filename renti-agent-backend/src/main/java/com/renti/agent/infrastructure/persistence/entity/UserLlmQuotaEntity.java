package com.renti.agent.infrastructure.persistence.entity;

import java.time.OffsetDateTime;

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

/**
 * 平台 LLM 调用额度（按次）。个人自备 LLM 不消耗额度。
 */
@Entity
@Table(name = "user_llm_quota", uniqueConstraints = @UniqueConstraint(
        name = "uk_user_llm_quota_user", columnNames = {"user_id"}))
@Getter
@Setter
@NoArgsConstructor
public class UserLlmQuotaEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "user_id", nullable = false)
    private Long userId;

    /** 分配的总额度（次），负数=不限制（默认），管理员可调 */
    @Column(name = "total_quota", nullable = false)
    private Integer totalQuota = -1;

    @Column(name = "used_count", nullable = false)
    private Integer usedCount = 0;

    @Column(name = "updated_at", nullable = false)
    private OffsetDateTime updatedAt = OffsetDateTime.now();
}
