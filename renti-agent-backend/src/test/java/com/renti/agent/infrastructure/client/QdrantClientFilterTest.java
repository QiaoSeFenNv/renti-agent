package com.renti.agent.infrastructure.client;

import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** 纯函数测试：qdrantFilter 的过滤键与 document 全文匹配。 */
class QdrantClientFilterTest {

    @Test
    void emptyOrNullFiltersYieldEmptyFilter() {
        assertTrue(QdrantClient.qdrantFilter(Map.of()).isEmpty());
        assertTrue(QdrantClient.qdrantFilter(null).isEmpty());
    }

    @Test
    void platformFiltersMatchCityAndStatus() {
        var filter = QdrantClient.qdrantFilter(Map.of("city", "上海", "status", "active"));
        var must = (List<?>) filter.get("must");
        assertEquals(2, must.size());
    }

    @Test
    void ownerUserIdKeptAsNumber() {
        var filter = QdrantClient.qdrantFilter(Map.of("ownerUserId", 42L, "city", "上海"));
        var must = (List<?>) filter.get("must");
        assertEquals(2, must.size());
        var ownerAsNumber = must.stream()
                .map(item -> (Map<?, ?>) item)
                .anyMatch(item -> "ownerUserId".equals(item.get("key"))
                        && ((Map<?, ?>) item.get("match")).get("value") instanceof Number);
        assertTrue(ownerAsNumber, "ownerUserId 应以数值类型（integer 索引）匹配");
    }

    @Test
    void queryMapsToDocumentTextMatch() {
        var filter = QdrantClient.qdrantFilter(Map.of("query", "近地铁"));
        var must = (List<Map<String, Object>>) filter.get("must");
        assertEquals(1, must.size());
        var entry = must.get(0);
        assertEquals("document", entry.get("key"));
        assertEquals("近地铁", ((Map<?, ?>) entry.get("match")).get("text"));
    }
}
