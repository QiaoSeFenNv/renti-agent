package com.renti.agent.modules.listing.application;

import java.util.List;
import java.util.Optional;

import com.renti.agent.infrastructure.persistence.entity.ListingEntity;
import com.renti.agent.infrastructure.persistence.repository.ListingRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 已发布房源查询：供 search/rag/graph 等其他模块复用的公开入口。
 */
@Service
@RequiredArgsConstructor
public class ListingQueryService {

    private final ListingRepository listingRepository;

    /** 指定城市的全部在架房源 */
    @Transactional(readOnly = true)
    public List<ListingEntity> findActiveByCity(String city) {
        return listingRepository.findByCityAndStatus(city, "active");
    }

    /** 指定城市最新采集入库的在架房源：按发布时间倒序取前 limit 条（地图首屏默认展示） */
    @Transactional(readOnly = true)
    public List<ListingEntity> findLatestActive(String city, int limit) {
        return findLatestActivePage(city, 1, limit).getContent();
    }

    /**
     * 指定城市在架房源的一页（按发布时间倒序）。地图工作台的「全量展示」走这里做服务端分页——
     * 上海在架房源已是 3 万条量级，一次性拉回来客户端切片既拖慢首屏也翻不到后面的数据。
     *
     * @param page 1 基页码
     */
    @Transactional(readOnly = true)
    public Page<ListingEntity> findLatestActivePage(String city, int page, int size) {
        var pageable = PageRequest.of(Math.max(0, page - 1), size,
                Sort.by(Sort.Direction.DESC, "publishedAt", "updatedAt"));
        return listingRepository.findByCityAndStatus(city, "active", pageable);
    }

    /** 按业务 ID 查在架房源 */
    @Transactional(readOnly = true)
    public Optional<ListingEntity> findActive(String listingId) {
        return listingRepository.findById(listingId)
                .filter(listing -> "active".equals(listing.getStatus()));
    }
}
