package com.renti.agent.modules.listing.api;

import java.util.LinkedHashMap;
import java.util.Map;

import com.renti.agent.common.annotation.CurrentUser;
import com.renti.agent.modules.auth.application.UserPrincipal;
import com.renti.agent.modules.listing.application.ListingAdminService;
import com.renti.agent.modules.listing.application.ListingPayloadMapper;
import com.renti.agent.modules.listing.application.ListingQueryService;
import com.renti.agent.modules.listing.application.PropertyAnalysisService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * 用户端房源详情（需登录，路径由 SessionAuthInterceptor 保护）。
 */
@Slf4j
@RestController
@RequestMapping("/api/listings")
@RequiredArgsConstructor
public class ListingController {

    private final ListingAdminService listingAdminService;
    private final PropertyAnalysisService propertyAnalysisService;
    private final ListingQueryService listingQueryService;
    private final ListingPayloadMapper listingPayloadMapper;

    /**
     * 在架房源分页列表：按发布时间倒序，地图工作台「全量展示」的数据源。
     *
     * <p>上海在架房源已是 3 万条量级，必须服务端分页——原来固定只返回前 100 条，
     * 前端再客户端切片，导致后面的数据根本翻不到。{@code total} 是全量条数（不是本页条数），
     * 前端据此算总页数。</p>
     */
    @GetMapping("/latest")
    public Map<String, Object> latest(@RequestParam(defaultValue = "上海") String city,
                                      @RequestParam(defaultValue = "100") int limit,
                                      @RequestParam(defaultValue = "1") int page,
                                      @CurrentUser UserPrincipal user) {
        int size = Math.max(1, Math.min(200, limit));
        int pageNumber = Math.max(1, page);
        var result = listingQueryService.findLatestActivePage(city, pageNumber, size);
        var listings = result.getContent().stream()
                .map(listingPayloadMapper::listingPayload)
                .toList();
        var payload = new LinkedHashMap<String, Object>();
        payload.put("ok", true);
        payload.put("city", city);
        payload.put("listings", listings);
        payload.put("total", result.getTotalElements());
        payload.put("page", pageNumber);
        payload.put("pageSize", size);
        payload.put("totalPages", Math.max(1, result.getTotalPages()));
        return payload;
    }

    /** 房源详情：{ok, listing, detail(PropertyDetail)}；imp- 前缀经 Resolver 路由到用户导入库 */
    @GetMapping("/{listingId}")
    public Map<String, Object> detail(@PathVariable String listingId, @CurrentUser UserPrincipal user) {
        return listingAdminService.publishedDetail(listingId, user.id());
    }

    /** 房源深度分析：高德补全通勤/周边并缓存（对齐旧 property_analysis.py） */
    @PostMapping("/{listingId}/detail-analysis")
    public Map<String, Object> detailAnalysis(@PathVariable String listingId,
                                              @CurrentUser UserPrincipal user,
                                              @RequestBody(required = false) Map<String, Object> payload) {
        log.info("listing detail-analysis userId={} listingId={}", user.id(), listingId);
        var enriched = new java.util.LinkedHashMap<String, Object>(payload == null ? Map.of() : payload);
        enriched.put("userId", user.id());
        return propertyAnalysisService.analyze(listingId, enriched);
    }
}
