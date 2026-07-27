package com.renti.agent.modules.ingestion.application;

import java.util.LinkedHashMap;
import java.util.Map;

import com.renti.agent.infrastructure.persistence.repository.CrawlerScheduleRepository;
import com.renti.agent.infrastructure.persistence.repository.IngestionJobRepository;
import com.renti.agent.infrastructure.persistence.repository.ListingCandidateRepository;
import com.renti.agent.infrastructure.persistence.repository.ListingRepository;
import com.renti.agent.infrastructure.persistence.repository.UserFavoriteRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 按 provider / 插件 ID 硬删除采集相关数据（收藏 → 房源 → 候选 → 任务 → 调度）。
 * 用于下线废弃渠道（如小红书）时彻底清库，避免脏数据继续展示。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ProviderPurgeService {

    private final ListingRepository listingRepository;
    private final ListingCandidateRepository candidateRepository;
    private final UserFavoriteRepository favoriteRepository;
    private final IngestionJobRepository jobRepository;
    private final CrawlerScheduleRepository scheduleRepository;

    /**
     * 硬删除指定 provider 与可选 plugin 调度。
     *
     * @param provider  如 xiaohongshu
     * @param pluginId  如 xiaohongshu_shanghai；空则只按 provider 清
     */
    @Transactional
    public Map<String, Object> purge(String provider, String pluginId) {
        var cleanProvider = provider == null ? "" : provider.trim().toLowerCase();
        if (cleanProvider.isEmpty()) {
            throw new IllegalArgumentException("provider 不能为空");
        }
        var cleanPlugin = pluginId == null ? "" : pluginId.trim().toLowerCase().replace("-", "_");

        var listings = listingRepository.findByProvider(cleanProvider);
        var listingIds = listings.stream().map(l -> l.getListingId()).filter(id -> id != null && !id.isBlank()).toList();
        long favoritesDeleted = listingIds.isEmpty() ? 0 : favoriteRepository.deleteByListingIdIn(listingIds);
        long listingsDeleted = listingRepository.deleteByProvider(cleanProvider);
        long candidatesDeleted = candidateRepository.deleteByProvider(cleanProvider);
        long jobsByProvider = jobRepository.deleteByProvider(cleanProvider);
        long jobsBySource = 0;
        if (!cleanPlugin.isEmpty()) {
            jobsBySource = jobRepository.deleteBySourceName(cleanPlugin);
        }
        long schedulesDeleted = 0;
        if (!cleanPlugin.isEmpty()) {
            schedulesDeleted = scheduleRepository.deleteByPluginId(cleanPlugin);
        }

        log.info("Purged provider={} pluginId={}: favorites={}, listings={}, candidates={}, jobs={}, schedules={}",
                cleanProvider, cleanPlugin, favoritesDeleted, listingsDeleted, candidatesDeleted,
                jobsByProvider + jobsBySource, schedulesDeleted);

        var result = new LinkedHashMap<String, Object>();
        result.put("ok", true);
        result.put("provider", cleanProvider);
        result.put("pluginId", cleanPlugin.isEmpty() ? null : cleanPlugin);
        result.put("favoritesDeleted", favoritesDeleted);
        result.put("listingsDeleted", listingsDeleted);
        result.put("candidatesDeleted", candidatesDeleted);
        result.put("jobsDeleted", jobsByProvider + jobsBySource);
        result.put("schedulesDeleted", schedulesDeleted);
        result.put("summary", "已硬删除 provider=" + cleanProvider
                + "：房源 " + listingsDeleted + "、候选 " + candidatesDeleted
                + "、收藏 " + favoritesDeleted + "、任务 " + (jobsByProvider + jobsBySource)
                + "、调度 " + schedulesDeleted);
        return result;
    }
}
