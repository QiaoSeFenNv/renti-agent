package com.renti.agent.infrastructure.persistence.repository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

import com.renti.agent.infrastructure.persistence.entity.ListingVectorEntity;
import org.springframework.data.jpa.repository.JpaRepository;

/** 房源向量备份仓储 */
public interface ListingVectorRepository extends JpaRepository<ListingVectorEntity, Long> {

    boolean existsByListingId(String listingId);

    Optional<ListingVectorEntity> findByListingId(String listingId);

    List<ListingVectorEntity> findAllByListingIdIn(Collection<String> listingIds);
}
