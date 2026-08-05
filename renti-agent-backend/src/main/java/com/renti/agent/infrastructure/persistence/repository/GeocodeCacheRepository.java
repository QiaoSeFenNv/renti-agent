package com.renti.agent.infrastructure.persistence.repository;

import java.util.Optional;

import com.renti.agent.infrastructure.persistence.entity.GeocodeCacheEntity;
import org.springframework.data.jpa.repository.JpaRepository;

public interface GeocodeCacheRepository extends JpaRepository<GeocodeCacheEntity, Long> {

    Optional<GeocodeCacheEntity> findByCacheKey(String cacheKey);
}
