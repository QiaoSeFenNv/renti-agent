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
 * 用户邀请码（注册用）。每个已登录用户每天可生成有限数量，供他人注册。
 * <p>inviteRequired 开启时注册必须携带有效邀请码；关闭时任意注册。</p>
 */
@Entity
@Table(name = "invite_codes",
        indexes = {
                @Index(name = "idx_invite_code", columnList = "code", unique = true),
                @Index(name = "idx_invite_creator", columnList = "creator_user_id")
        })
@Getter
@Setter
@NoArgsConstructor
public class InviteCodeEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, length = 64)
    private String code;

    /** 生成者用户 id */
    @Column(name = "creator_user_id", nullable = false)
    private Long creatorUserId;

    /** 使用该邀请码注册的用户 id（未使用为空） */
    @Column(name = "used_by_user_id")
    private Long usedByUserId;

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();

    @Column(name = "expires_at")
    private OffsetDateTime expiresAt;

    @Column(name = "used_at")
    private OffsetDateTime usedAt;
}