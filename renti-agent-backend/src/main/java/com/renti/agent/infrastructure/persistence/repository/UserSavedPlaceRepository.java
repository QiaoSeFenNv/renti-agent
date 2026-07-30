package com.renti.agent.infrastructure.persistence.repository;

import java.util.List;
import java.util.Optional;

import com.renti.agent.infrastructure.persistence.entity.UserSavedPlaceEntity;
import org.springframework.data.jpa.repository.JpaRepository;

public interface UserSavedPlaceRepository extends JpaRepository<UserSavedPlaceEntity, Long> {

    List<UserSavedPlaceEntity> findByUserIdOrderByUpdatedAtDesc(Long userId);

    Optional<UserSavedPlaceEntity> findByUserIdAndLabel(Long userId, String label);

    long deleteByUserIdAndId(Long userId, Long id);
}
