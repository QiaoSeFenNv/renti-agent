package com.renti.agent.modules.ingestion.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;

import com.renti.agent.infrastructure.persistence.entity.ListingEntity;
import com.renti.agent.infrastructure.persistence.repository.CrawlerScheduleRepository;
import com.renti.agent.infrastructure.persistence.repository.IngestionJobRepository;
import com.renti.agent.infrastructure.persistence.repository.ListingCandidateRepository;
import com.renti.agent.infrastructure.persistence.repository.ListingRepository;
import com.renti.agent.infrastructure.persistence.repository.UserFavoriteRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class ProviderPurgeServiceTest {

    private ListingRepository listingRepository;
    private ListingCandidateRepository candidateRepository;
    private UserFavoriteRepository favoriteRepository;
    private IngestionJobRepository jobRepository;
    private CrawlerScheduleRepository scheduleRepository;
    private ProviderPurgeService service;

    @BeforeEach
    void setUp() {
        listingRepository = mock(ListingRepository.class);
        candidateRepository = mock(ListingCandidateRepository.class);
        favoriteRepository = mock(UserFavoriteRepository.class);
        jobRepository = mock(IngestionJobRepository.class);
        scheduleRepository = mock(CrawlerScheduleRepository.class);
        service = new ProviderPurgeService(
                listingRepository,
                candidateRepository,
                favoriteRepository,
                jobRepository,
                scheduleRepository);
    }

    @Test
    void shouldNormalizeIdentifiersAndDeleteAllProviderDataInDependencyOrder() {
        var first = listing("sh-xhs-1");
        var second = listing("sh-xhs-2");
        when(listingRepository.findByProvider("xiaohongshu")).thenReturn(List.of(first, second));
        when(favoriteRepository.deleteByListingIdIn(List.of("sh-xhs-1", "sh-xhs-2"))).thenReturn(3L);
        when(listingRepository.deleteByProvider("xiaohongshu")).thenReturn(2L);
        when(candidateRepository.deleteByProvider("xiaohongshu")).thenReturn(4L);
        when(jobRepository.deleteByProvider("xiaohongshu")).thenReturn(1L);
        when(jobRepository.deleteBySourceName("xiaohongshu_shanghai")).thenReturn(2L);
        when(scheduleRepository.deleteByPluginId("xiaohongshu_shanghai")).thenReturn(1L);

        var result = service.purge("  XiaoHongShu  ", " XiaoHongShu-Shanghai ");

        assertThat(result)
                .containsEntry("ok", true)
                .containsEntry("provider", "xiaohongshu")
                .containsEntry("pluginId", "xiaohongshu_shanghai")
                .containsEntry("favoritesDeleted", 3L)
                .containsEntry("listingsDeleted", 2L)
                .containsEntry("candidatesDeleted", 4L)
                .containsEntry("jobsDeleted", 3L)
                .containsEntry("schedulesDeleted", 1L);

        var order = inOrder(
                listingRepository,
                favoriteRepository,
                candidateRepository,
                jobRepository,
                scheduleRepository);
        order.verify(listingRepository).findByProvider("xiaohongshu");
        order.verify(favoriteRepository).deleteByListingIdIn(List.of("sh-xhs-1", "sh-xhs-2"));
        order.verify(listingRepository).deleteByProvider("xiaohongshu");
        order.verify(candidateRepository).deleteByProvider("xiaohongshu");
        order.verify(jobRepository).deleteByProvider("xiaohongshu");
        order.verify(jobRepository).deleteBySourceName("xiaohongshu_shanghai");
        order.verify(scheduleRepository).deleteByPluginId("xiaohongshu_shanghai");
    }

    @Test
    void shouldSkipPluginSpecificDeletesWhenPluginIdIsBlank() {
        when(listingRepository.findByProvider("fang")).thenReturn(List.of());

        var result = service.purge("fang", "  ");

        assertThat(result).containsEntry("pluginId", null);
        verify(favoriteRepository, never()).deleteByListingIdIn(List.of());
        verify(jobRepository, never()).deleteBySourceName(org.mockito.ArgumentMatchers.anyString());
        verify(scheduleRepository, never()).deleteByPluginId(org.mockito.ArgumentMatchers.anyString());
    }

    private ListingEntity listing(String listingId) {
        var listing = new ListingEntity();
        listing.setListingId(listingId);
        return listing;
    }
}
