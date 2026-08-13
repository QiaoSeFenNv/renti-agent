package com.renti.agent.modules.rag.api;

import java.util.List;
import java.util.Map;

import com.renti.agent.common.annotation.CurrentAdmin;
import com.renti.agent.infrastructure.client.QdrantStore;
import com.renti.agent.modules.auth.application.AdminPrincipal;
import com.renti.agent.modules.rag.application.VectorStoreAdminService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * 管理端「向量库 Qdrant」统一接口：平台库与用户导入库共用同一套端点，
 * 由路径参数 store ∈ {platform, userImport} 在后端路由到对应库。
 */
@Slf4j
@RestController
@RequestMapping("/api/admin/vector-stores")
@RequiredArgsConstructor
public class AdminVectorStoreController {

    private final VectorStoreAdminService vectorStoreAdminService;

    private QdrantStore store(String raw) {
        return "userImport".equalsIgnoreCase(raw) || "user_import".equalsIgnoreCase(raw)
                ? QdrantStore.USER_IMPORT : QdrantStore.PLATFORM;
    }

    @GetMapping("/{store}/status")
    public Map<String, Object> status(@CurrentAdmin AdminPrincipal admin, @PathVariable String store) {
        return vectorStoreAdminService.status(store(store));
    }

    @GetMapping("/{store}/points")
    public Map<String, Object> points(@CurrentAdmin AdminPrincipal admin, @PathVariable String store,
                                      @RequestParam(defaultValue = "") String city,
                                      @RequestParam(defaultValue = "active") String status,
                                      @RequestParam(required = false) String query,
                                      @RequestParam(required = false) Integer limit,
                                      @RequestParam(required = false) String offset) {
        return vectorStoreAdminService.points(store(store), city, status, query, limit, offset);
    }

    @GetMapping("/{store}/points/{id}")
    public Map<String, Object> pointDetail(@CurrentAdmin AdminPrincipal admin,
                                           @PathVariable String store, @PathVariable String id) {
        return vectorStoreAdminService.pointDetail(store(store), id);
    }

    @DeleteMapping("/{store}/points/{id}")
    public Map<String, Object> deletePoint(@CurrentAdmin AdminPrincipal admin,
                                           @PathVariable String store, @PathVariable String id) {
        log.info("Admin {} deleting vector point {} from store {}", admin.username(), id, store);
        return vectorStoreAdminService.deletePoint(store(store), id);
    }

    @PostMapping("/{store}/points/batch")
    public Map<String, Object> addPoints(@CurrentAdmin AdminPrincipal admin, @PathVariable String store,
                                         @RequestBody(required = false) Map<String, Object> payload) {
        var source = payload == null ? Map.<String, Object>of() : payload;
        var ids = source.get("listingIds") instanceof List<?> list
                ? list.stream().map(String::valueOf).toList() : List.<String>of();
        log.info("Admin {} adding {} listings to vector store {}", admin.username(), ids.size(), store);
        return vectorStoreAdminService.addPoints(store(store), ids);
    }

    @PostMapping("/{store}/search")
    public Map<String, Object> search(@CurrentAdmin AdminPrincipal admin, @PathVariable String store,
                                      @RequestBody(required = false) Map<String, Object> payload) {
        var source = payload == null ? Map.<String, Object>of() : payload;
        var text = String.valueOf(source.get("text") == null ? "" : source.get("text"));
        var city = String.valueOf(source.get("city") == null ? "" : source.get("city"));
        var limit = source.get("limit") instanceof Number number ? number.intValue() : null;
        var ownerUserId = source.get("ownerUserId") instanceof Number number ? number.longValue() : null;
        return vectorStoreAdminService.search(store(store), text, city, limit, ownerUserId);
    }
}
