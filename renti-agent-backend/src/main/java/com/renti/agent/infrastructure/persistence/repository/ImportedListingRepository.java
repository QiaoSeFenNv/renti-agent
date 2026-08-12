package com.renti.agent.infrastructure.persistence.repository;

import java.util.List;
import java.util.Optional;

import com.renti.agent.infrastructure.persistence.entity.ImportedListingEntity;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

/** 用户自有导入房源仓储 */
public interface ImportedListingRepository extends JpaRepository<ImportedListingEntity, Long> {

    List<ImportedListingEntity> findByUserIdAndCityOrderByUpdatedAtDesc(Long userId, String city);

    Optional<ImportedListingEntity> findByUserIdAndCityAndListingId(Long userId, String city, String listingId);

    /** 跨城市按业务 ID 查（imp- 前缀全局唯一，供 ListingResolver 无 city 上下文时路由） */
    Optional<ImportedListingEntity> findByUserIdAndListingId(Long userId, String listingId);

    List<ImportedListingEntity> findByUserIdOrderByUpdatedAtDesc(Long userId);

    long deleteByUserIdAndCity(Long userId, String city);

    Page<ImportedListingEntity> findByUserId(Long userId, Pageable pageable);

    Page<ImportedListingEntity> findByCity(String city, Pageable pageable);

    Page<ImportedListingEntity> findByUserIdAndCity(Long userId, String city, Pageable pageable);
}
