package com.renti.agent.modules.rag.application;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.renti.agent.infrastructure.client.QdrantClient;
import com.renti.agent.infrastructure.client.QdrantStore;
import com.renti.agent.modules.platform.application.IntegrationSettingsService;
import com.renti.agent.modules.user.application.UserImportedListingSearchService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** 统一向量库服务：store 路由与用户导入库 point 扁平化。 */
class VectorStoreAdminServiceTest {

    private QdrantClient qdrantClient;
    private ListingIndexService listingIndexService;
    private VectorStoreAdminService service;

    @BeforeEach
    void setUp() {
        qdrantClient = mock(QdrantClient.class);
        var settings = mock(IntegrationSettingsService.class);
        listingIndexService = mock(ListingIndexService.class);
        var vectorSearchService = mock(VectorSearchService.class);
        var userImportedListingSearchService = mock(UserImportedListingSearchService.class);
        service = new VectorStoreAdminService(qdrantClient, settings, listingIndexService,
                vectorSearchService, userImportedListingSearchService);
    }

    @Test
    void addPointsToUserImportIsNotSupported() {
        var res = service.addPoints(QdrantStore.USER_IMPORT, List.of("a"));
        assertFalse((Boolean) res.get("ok"));
        assertEquals("not_supported", res.get("code"));
    }

    @Test
    void searchUserImportRequiresOwner() {
        var res = service.search(QdrantStore.USER_IMPORT, "text", "上海", 8, null);
        assertEquals("owner_required", res.get("code"));
    }

    @Test
    void platformPointsDelegateToListingIndexService() {
        service.points(QdrantStore.PLATFORM, "上海", "active", "query", 10, null);
        verify(listingIndexService).pointsPayload("上海", "active", "query", 10, null);
    }

    @Test
    void userImportPointsFlattenPayload() {
        when(qdrantClient.isConfigured(QdrantStore.USER_IMPORT)).thenReturn(true);
        when(qdrantClient.collectionName(QdrantStore.USER_IMPORT)).thenReturn("renti_user_imports");
        when(qdrantClient.countPoints(eq(QdrantStore.USER_IMPORT), any())).thenReturn(1L);

        var row = new LinkedHashMap<String, Object>();
        row.put("id", "point-1");
        row.put("payload", Map.of(
                "listingId", "L1",
                "title", "海景房",
                "community", "某小区",
                "city", "上海",
                "district", "浦东",
                "rentPrice", 3500,
                "layout", "1室1厅",
                "ownerUserId", 42,
                "document", "doc"));
        var scrollResult = new LinkedHashMap<String, Object>();
        scrollResult.put("points", List.of(row));
        scrollResult.put("next_page_offset", null);
        when(qdrantClient.scrollPoints(eq(QdrantStore.USER_IMPORT), anyInt(), any(), any()))
                .thenReturn(scrollResult);

        var res = service.points(QdrantStore.USER_IMPORT, "", "active", null, 10, null);
        assertTrue((Boolean) res.get("ok"));
        var points = (List<Map<String, Object>>) res.get("points");
        assertEquals(1, points.size());
        var p = points.get(0);
        assertEquals("L1", p.get("listingId"));
        assertEquals("海景房", p.get("title"));
        assertEquals(42, p.get("ownerUserId"));
        assertEquals("imported", p.get("status"));
    }
}
