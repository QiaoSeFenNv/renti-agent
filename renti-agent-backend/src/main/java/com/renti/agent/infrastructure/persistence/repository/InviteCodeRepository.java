package com.renti.agent.infrastructure.persistence.repository;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;

import com.renti.agent.infrastructure.persistence.entity.InviteCodeEntity;

public interface InviteCodeRepository extends JpaRepository<InviteCodeEntity, Long> {

    Optional<InviteCodeEntity> findByCode(String code);

    /** 某用户今日已生成的邀请码数（用于每日限额） */
    long countByCreatorUserIdAndCreatedAtGreaterThanEqual(Long creatorUserId, OffsetDateTime since);

    /** 某用户的有效（未使用且未过期）邀请码 */
    List<InviteCodeEntity> findByCreatorUserIdAndUsedByUserIdIsNullOrderByCreatedAtDesc(Long creatorUserId);

    /** 某用户的有效邀请码中未被使用的数量 */
    long countByCreatorUserIdAndUsedByUserIdIsNullAndExpiresAtAfter(Long creatorUserId, OffsetDateTime now);
}