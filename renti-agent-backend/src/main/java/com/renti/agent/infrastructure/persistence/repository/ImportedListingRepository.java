package com.renti.agent.infrastructure.persistence.repository;

import java.util.List;
import java.util.Optional;

import com.renti.agent.infrastructure.persistence.entity.ImportedListingEntity;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** 用户自有导入房源仓储 */
public interface ImportedListingRepository extends JpaRepository<ImportedListingEntity, Long> {

    List<ImportedListingEntity> findByUserIdAndCityOrderByUpdatedAtDesc(Long userId, String city);

    Optional<ImportedListingEntity> findByUserIdAndCityAndListingId(Long userId, String city, String listingId);

    /** 跨城市按业务 ID 查（imp- 前缀全局唯一，供 ListingResolver 无 city 上下文时路由） */
    Optional<ImportedListingEntity> findByUserIdAndListingId(Long userId, String listingId);

    List<ImportedListingEntity> findByUserIdOrderByUpdatedAtDesc(Long userId);

    long deleteByUserIdAndCity(Long userId, String city);

    /** 单条删除：按用户 + 业务 ID（city 非必须，imp- 前缀全局唯一） */
    long deleteByUserIdAndListingId(Long userId, String listingId);

    Page<ImportedListingEntity> findByUserId(Long userId, Pageable pageable);

    Page<ImportedListingEntity> findByCity(String city, Pageable pageable);

    Page<ImportedListingEntity> findByUserIdAndCity(Long userId, String city, Pageable pageable);

    /** 关键词检索（标题/小区/行政区/商圈 LIKE），按更新时间倒序分页 */
    @Query("select e from ImportedListingEntity e where e.userId = :userId and e.city = :city " +
            "and (lower(e.title) like lower(concat('%', :q, '%')) " +
            "or lower(e.community) like lower(concat('%', :q, '%')) " +
            "or lower(e.district) like lower(concat('%', :q, '%')) " +
            "or lower(e.businessArea) like lower(concat('%', :q, '%'))) " +
            "order by e.updatedAt desc")
    Page<ImportedListingEntity> searchByKeyword(@Param("userId") Long userId,
                                                  @Param("city") String city,
                                                  @Param("q") String keyword,
                                                  Pageable pageable);
}
