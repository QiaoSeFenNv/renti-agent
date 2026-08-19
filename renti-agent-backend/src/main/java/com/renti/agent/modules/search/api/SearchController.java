package com.renti.agent.modules.search.api;

import java.util.Map;

import com.renti.agent.common.annotation.CurrentUser;
import com.renti.agent.infrastructure.client.MapProvider;
import com.renti.agent.modules.admin.application.RetrievalAuditService;
import com.renti.agent.modules.admin.application.UserInteractionService;
import com.renti.agent.modules.auth.application.UserPrincipal;
import com.renti.agent.modules.search.application.MapIntentService;
import com.renti.agent.modules.search.application.PlaceService;
import com.renti.agent.modules.search.application.RecommendationService;
import com.renti.agent.modules.search.application.RequirementParseService;
import com.renti.agent.modules.user.application.SearchHistoryService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/**
 * search 模块用户端点（契约 §search，需登录）。
 * 横切记录按 API-CONTRACT 横切行为表执行：
 * map-intent 记 搜索历史+检索审计+用户交互；parse/recommendations/map-target 记 用户交互。
 */
@Slf4j
@RestController
@RequiredArgsConstructor
public class SearchController {

    private final PlaceService placeService;
    private final RequirementParseService requirementParseService;
    private final RecommendationService recommendationService;
    private final MapIntentService mapIntentService;
    private final com.renti.agent.modules.search.application.ListingSearchService listingSearchService;
    private final SearchHistoryService searchHistoryService;
    private final RetrievalAuditService retrievalAuditService;
    private final UserInteractionService userInteractionService;
    private final MapProvider mapProvider;

    @PostMapping("/api/places/resolve")
    public Map<String, Object> resolvePlace(
            @CurrentUser UserPrincipal user,
            @RequestBody(required = false) Map<String, Object> payload) {
        return placeService.resolvePlacePayload(orEmpty(payload));
    }

    @PostMapping("/api/locations/geocode")
    public Map<String, Object> geocode(
            @CurrentUser UserPrincipal user,
            @RequestBody(required = false) Map<String, Object> payload) {
        return placeService.resolveLocationGeocodePayload(orEmpty(payload));
    }

    @PostMapping("/api/requirements/parse")
    public Map<String, Object> parseRequirements(
            @CurrentUser UserPrincipal user,
            @RequestBody(required = false) Map<String, Object> payload) {
        long started = System.currentTimeMillis();
        var result = requirementParseService.parsePayload(orEmpty(payload));
        userInteractionService.record(user.id(), "/api/requirements/parse",
                orEmpty(payload), result, System.currentTimeMillis() - started);
        return result;
    }

    @PostMapping("/api/recommendations/search")
    public Map<String, Object> searchRecommendations(
            @CurrentUser UserPrincipal user,
            @RequestBody(required = false) Map<String, Object> payload) {
        long started = System.currentTimeMillis();
        var result = recommendationService.searchPayload(orEmpty(payload));
        userInteractionService.record(user.id(), "/api/recommendations/search",
                orEmpty(payload), result, System.currentTimeMillis() - started);
        return result;
    }

    /** 普通查询：关键字直查 PG，不调用 LLM、不消耗 AI 额度 */
    @PostMapping("/api/search/keyword")
    public Map<String, Object> keywordSearch(
            @CurrentUser UserPrincipal user,
            @RequestBody(required = false) Map<String, Object> payload) {
        long started = System.currentTimeMillis();
        var request = orEmpty(payload);
        var result = listingSearchService.keywordSearchPayload(request);
        searchHistoryService.record(user.id(), request, result);
        userInteractionService.record(user.id(), "/api/search/keyword",
                request, result, System.currentTimeMillis() - started);
        return result;
    }

    @PostMapping("/api/search/map-intent")
    public Map<String, Object> mapIntent(
            @CurrentUser UserPrincipal user,
            @RequestBody(required = false) Map<String, Object> payload) {
        long started = System.currentTimeMillis();
        log.info("map-intent userId={}", user.id());
        var request = orEmpty(payload);
        var result = mapIntentService.handleMapIntent(user.id(), request);
        long durationMs = System.currentTimeMillis() - started;
        searchHistoryService.record(user.id(), request, result);
        retrievalAuditService.record(user.id(), "/api/search/map-intent", request, result, durationMs);
        userInteractionService.record(user.id(), "/api/search/map-intent", request, result, durationMs);
        return result;
    }

    @PostMapping("/api/search/map-target")
    public Map<String, Object> mapTarget(
            @CurrentUser UserPrincipal user,
            @RequestBody(required = false) Map<String, Object> payload) {
        long started = System.currentTimeMillis();
        var request = orEmpty(payload);
        var result = mapIntentService.handleMapTarget(user.id(), request);
        userInteractionService.record(user.id(), "/api/search/map-target",
                request, result, System.currentTimeMillis() - started);
        return result;
    }

    /** 通勤路线查询：mode ∈ driving / transit / both，返回路径坐标 + 距离 + 时长 */
    @PostMapping("/api/search/commute")
    public Map<String, Object> commute(
            @CurrentUser UserPrincipal user,
            @RequestBody(required = false) Map<String, Object> payload) {
        var source = orEmpty(payload);
        var body = new java.util.LinkedHashMap<String, Object>();
        var originLon = doubleOrNull(source.get("originLongitude"));
        var originLat = doubleOrNull(source.get("originLatitude"));
        var destLon = doubleOrNull(source.get("destinationLongitude"));
        var destLat = doubleOrNull(source.get("destinationLatitude"));
        if (originLon == null || originLat == null || destLon == null || destLat == null) {
            body.put("ok", false);
            body.put("summary", "缺少起点或终点坐标。");
            return body;
        }
        var city = source.get("city") == null ? "上海" : String.valueOf(source.get("city")).strip();
        var mode = source.get("mode") == null ? "driving" : String.valueOf(source.get("mode")).strip();

        // transit / both：公交路线（含路径坐标）
        if (!"driving".equals(mode)) {
            var transit = mapProvider.transitRoute(originLon, originLat, destLon, destLat, city);
            if (transit.isSuccess()) {
                body.put("transit", transit.dataMap());
            } else {
                body.put("transitUnavailable", firstNonEmpty(transit.message(), transit.status()));
            }
        }
        // driving / both：驾车路线（both 总是同时返回驾车；transit 仅在公交缺失时回退驾车）
        if ("driving".equals(mode) || "both".equals(mode) || ("transit".equals(mode) && body.get("transit") == null)) {
            var driving = mapProvider.distance(originLon, originLat, destLon, destLat, "1");
            if (driving.isSuccess()) {
                body.put("driving", driving.dataMap());
            }
        }
        body.put("ok", body.get("transit") != null || body.get("driving") != null);
        if (!Boolean.TRUE.equals(body.get("ok"))) {
            body.put("summary", "路线查询失败。");
        }
        return body;
    }

    private static Map<String, Object> orEmpty(Map<String, Object> payload) {
        return payload == null ? Map.of() : payload;
    }

    private static String firstNonEmpty(Object value, String fallback) {
        var text = value == null ? "" : String.valueOf(value).strip();
        return text.isEmpty() ? fallback : text;
    }

    private static Double doubleOrNull(Object value) {
        if (value instanceof Number number) return number.doubleValue();
        if (value instanceof String text && !text.isBlank()) {
            try { return Double.parseDouble(text.strip()); } catch (NumberFormatException ignored) {}
        }
        return null;
    }
}
