package com.renti.agent.modules.platform.api;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.renti.agent.common.annotation.CurrentAdmin;
import com.renti.agent.infrastructure.persistence.entity.ImportedListingEntity;
import com.renti.agent.infrastructure.persistence.repository.ImportedListingRepository;
import com.renti.agent.modules.auth.application.AdminPrincipal;
import com.renti.agent.modules.user.application.ImportedListingIndexService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * 后台「用户导入房源」管理：全量列表（按用户/城市/索引状态过滤）、查看快照、手动重试索引。
 * 与用户端 UserController 的私有导入不同，这里是管理员视角看所有用户。
 */
@Slf4j
@RestController
@RequestMapping("/api/admin/imported-listings")
@RequiredArgsConstructor
public class AdminImportedListingController {

    private final ImportedListingRepository importedListingRepository;
    private final ImportedListingIndexService importedListingIndexService;

    @GetMapping
    public Map<String, Object> list(@CurrentAdmin AdminPrincipal admin,
                                    @RequestParam(required = false) Long userId,
                                    @RequestParam(required = false) String city,
                                    @RequestParam(defaultValue = "0") int page,
                                    @RequestParam(defaultValue = "20") int size) {
        var pageable = PageRequest.of(Math.max(0, page), Math.max(1, Math.min(size, 100)),
                Sort.by(Sort.Direction.DESC, "updatedAt"));
        Page<ImportedListingEntity> result;
        if (userId != null) {
            result = city != null && !city.isBlank()
                    ? importedListingRepository.findByUserIdAndCity(userId, city, pageable)
                    : importedListingRepository.findByUserId(userId, pageable);
        } else if (city != null && !city.isBlank()) {
            result = importedListingRepository.findByCity(city, pageable);
        } else {
            result = importedListingRepository.findAll(pageable);
        }
        var rows = new ArrayList<Map<String, Object>>();
        for (var entity : result.getContent()) {
            var row = new LinkedHashMap<String, Object>();
            row.put("id", entity.getId());
            row.put("userId", entity.getUserId());
            row.put("city", entity.getCity());
            row.put("listingId", entity.getListingId());
            row.put("indexStatus", entity.getIndexStatus());
            row.put("indexError", entity.getIndexError());
            row.put("indexedAt", entity.getIndexedAt());
            row.put("createdAt", entity.getCreatedAt());
            row.put("updatedAt", entity.getUpdatedAt());
            var payload = entity.getPayload();
            var summary = new LinkedHashMap<String, Object>();
            summary.put("title", payload.getOrDefault("title", ""));
            summary.put("community", payload.getOrDefault("community", ""));
            summary.put("rentPrice", payload.getOrDefault("rentPrice", 0));
            summary.put("layout", payload.getOrDefault("layout", ""));
            row.put("summary", summary);
            rows.add(row);
        }
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("rows", rows);
        body.put("total", result.getTotalElements());
        body.put("page", result.getNumber());
        body.put("size", result.getSize());
        body.put("summary", "共 " + result.getTotalElements() + " 条用户导入房源。");
        return body;
    }

    /** 手动重试索引（对 failed 或想重建的） */
    @PostMapping("/{id}/reindex")
    public Map<String, Object> reindex(@CurrentAdmin AdminPrincipal admin, @PathVariable Long id) {
        var entity = importedListingRepository.findById(id).orElse(null);
        if (entity == null) {
            var miss = new LinkedHashMap<String, Object>();
            miss.put("ok", false);
            miss.put("code", "not_found");
            miss.put("summary", "导入房源不存在。");
            return miss;
        }
        try {
            boolean ok = importedListingIndexService.index(entity);
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", ok);
            body.put("id", id);
            body.put("indexStatus", entity.getIndexStatus());
            body.put("summary", ok ? "已重新索引。" : "重新索引未完成：" + entity.getIndexError());
            log.info("Admin {} reindex imported listing id={} ok={}", admin.username(), id, ok);
            return body;
        } catch (Exception exception) {
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", false);
            body.put("id", id);
            body.put("indexStatus", "failed");
            body.put("summary", "重新索引失败：" + exception.getMessage());
            return body;
        }
    }
}
