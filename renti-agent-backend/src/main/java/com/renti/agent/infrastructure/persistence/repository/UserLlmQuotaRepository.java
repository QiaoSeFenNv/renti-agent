package com.renti.agent.infrastructure.persistence.repository;

import java.util.Optional;

import com.renti.agent.infrastructure.persistence.entity.UserLlmQuotaEntity;
import org.springframework.data.jpa.repository.JpaRepository;

public interface UserLlmQuotaRepository extends JpaRepository<UserLlmQuotaEntity, Long> {

    Optional<UserLlmQuotaEntity> findByUserId(Long userId);
}
