package com.renti.agent.modules.search.api;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.renti.agent.infrastructure.client.AmapClient;
import com.renti.agent.infrastructure.client.MapProvider;
import com.renti.agent.modules.graph.application.GraphQueryService;
import com.renti.agent.modules.listing.application.ListingPayloadMapper;
import com.renti.agent.modules.listing.application.ListingQueryService;
import com.renti.agent.modules.rag.application.VectorSearchService;
import com.renti.agent.modules.search.application.ListingSearchService;
import com.renti.agent.modules.search.application.PlaceService;
import com.renti.agent.modules.search.application.RequirementParseService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import static com.renti.agent.modules.search.application.SearchSupport.asMap;
import static com.renti.agent.modules.search.application.SearchSupport.cleanText;
import static com.renti.agent.modules.search.application.SearchSupport.firstNonEmpty;
import static com.renti.agent.modules.search.application.SearchSupport.intOr;
import static com.renti.agent.modules.search.application.SearchSupport.str;
import static com.renti.agent.modules.search.application.SearchSupport.stringList;

/**
 * Python agent 回调工具端点（契约 §B，X-Internal-Token 由 InternalTokenInterceptor 校验）。
 * 响应形状以 agent-service/app/tools.py 的消费方式为准。
 */
@Slf4j
@RestController
@RequestMapping("/internal/agent-tools")
@RequiredArgsConstructor
public class InternalAgentToolsController {

    private final RequirementParseService requirementParseService;
    private final PlaceService placeService;
    private final ListingSearchService listingSearchService;
    private final VectorSearchService vectorSearchService;
    private final GraphQueryService graphQueryService;
    private final ListingQueryService listingQueryService;
    private final ListingPayloadMapper listingPayloadMapper;
    private final MapProvider amapClient;
    private final com.renti.agent.modules.user.application.UserSavedPlaceService userSavedPlaceService;
    private final com.renti.agent.modules.user.application.UserWorkspaceService userWorkspaceService;

    /** {text, city} → Requirement（扁平 camelCase） */
    @PostMapping("/parse-requirement")
    public Map<String, Object> parseRequirement(@RequestBody(required = false) Map<String, Object> payload) {
        var source = orEmpty(payload);
        var requirement = requirementParseService.parseRequirementText(str(source.get("text")), null);
        var city = cleanText(source.get("city"), 40);
        if (!city.isEmpty()) {
            requirement.put("city", city);
        }
        return requirement;
    }

    /** {locationText, city} → {ok, longitude, latitude, label, district, source} / {ok:false, code} */
    @PostMapping("/geocode")
    public Map<String, Object> geocode(@RequestBody(required = false) Map<String, Object> payload) {
        var source = orEmpty(payload);
        var result = placeService.resolveLocationGeocodePayload(Map.of(
                "city", cleanText(source.get("city"), 40),
                "address", cleanText(source.get("locationText"), 160)));
        var body = new LinkedHashMap<String, Object>();
        if (!Boolean.TRUE.equals(result.get("ok"))) {
            body.put("ok", false);
            body.put("code", firstNonEmpty(str(result.get("code")), "geocode_failed"));
            body.put("summary", str(result.get("summary")));
            return body;
        }
        var location = asMap(result.get("location"));
        body.put("ok", true);
        body.put("longitude", location.get("longitude"));
        body.put("latitude", location.get("latitude"));
        body.put("label", location.get("label"));
        body.put("district", location.get("district"));
        body.put("source", location.get("source"));
        return body;
    }

    /** 主库条件检索 → {listings, total} */
    @PostMapping("/search-listings-sql")
    public Map<String, Object> searchListingsSql(@RequestBody(required = false) Map<String, Object> payload) {
        return listingSearchService.internalSqlSearchPayload(orEmpty(payload));
    }

    /** {text, city, limit} → {hits:[{listingId, score, ...}]} */
    @PostMapping("/search-listings-vector")
    public Map<String, Object> searchListingsVector(@RequestBody(required = false) Map<String, Object> payload) {
        var source = orEmpty(payload);
        var body = new LinkedHashMap<String, Object>();
        try {
            body.put("hits", vectorSearchService.search(
                    str(source.get("text")), cleanText(source.get("city"), 40),
                    Math.max(1, Math.min(intOr(source.get("limit"), 20), 50))));
        } catch (Exception exception) {
            log.warn("internal vector search failed: {}", exception.getMessage());
            body.put("hits", List.of());
            body.put("warning", exception.getMessage());
        }
        return body;
    }

    /** {listingIds, city} → {related:[{listingId, neighbors, relatedListings}]} */
    @PostMapping("/search-listings-graph")
    public Map<String, Object> searchListingsGraph(@RequestBody(required = false) Map<String, Object> payload) {
        var source = orEmpty(payload);
        var body = new LinkedHashMap<String, Object>();
        try {
            var result = graphQueryService.related(stringList(source.get("listingIds")),
                    cleanText(source.get("city"), 40));
            body.put("related", result.get("items") instanceof List<?> items ? items : List.of());
            body.put("summary", str(result.get("summary")));
        } catch (Exception exception) {
            log.warn("internal graph search failed: {}", exception.getMessage());
            body.put("related", List.of());
            body.put("warning", exception.getMessage());
        }
        return body;
    }

    /** {listingId} → {ok, listing} */
    @PostMapping("/listing-detail")
    public Map<String, Object> listingDetail(@RequestBody(required = false) Map<String, Object> payload) {
        var listingId = cleanText(orEmpty(payload).get("listingId"), 64);
        var body = new LinkedHashMap<String, Object>();
        var entity = listingQueryService.findActive(listingId).orElse(null);
        if (entity == null) {
            body.put("ok", false);
            body.put("code", "not_found");
            return body;
        }
        body.put("ok", true);
        body.put("listing", listingPayloadMapper.listingPayload(entity));
        return body;
    }

    /** {listingIds} → {listings:[...]}，一次最多 10 套 */
    @PostMapping("/listing-details")
    public Map<String, Object> listingDetails(@RequestBody(required = false) Map<String, Object> payload) {
        var ids = stringList(orEmpty(payload).get("listingIds"));
        var listings = new java.util.ArrayList<Map<String, Object>>();
        for (var id : ids) {
            if (listings.size() >= 10) {
                break;
            }
            listingQueryService.findActive(cleanText(id, 64))
                    .ifPresent(entity -> listings.add(listingPayloadMapper.listingPayload(entity)));
        }
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("listings", listings);
        body.put("truncated", ids.size() > 10);
        return body;
    }

    /** {longitude,latitude | locationText, city, keywords, radiusM, limit} → {ok, pois} */
    @PostMapping("/around-poi")
    public Map<String, Object> aroundPoi(@RequestBody(required = false) Map<String, Object> payload) {
        var source = orEmpty(payload);
        var body = new LinkedHashMap<String, Object>();
        var point = resolvePoint(source, body);
        if (point == null) {
            return body;
        }
        var result = amapClient.searchAround(point[0], point[1],
                Math.max(200, Math.min(intOr(source.get("radiusM"), 1500), 5000)),
                cleanText(source.get("keywords"), 120),
                Math.max(1, Math.min(intOr(source.get("limit"), 10), 25)));
        if (!result.isSuccess()) {
            body.put("ok", false);
            body.put("code", result.status());
            body.put("summary", result.message());
            return body;
        }
        body.put("ok", true);
        body.put("longitude", point[0]);
        body.put("latitude", point[1]);
        body.put("pois", result.dataList());
        return body;
    }

    /**
     * {originLongitude, originLatitude, destinationText | destinationLongitude/Latitude, city, mode}
     * → {ok, destination, transit?, driving?}。mode=transit（默认，失败时降级驾车距离）/ driving / both。
     */
    @PostMapping("/commute")
    public Map<String, Object> commute(@RequestBody(required = false) Map<String, Object> payload) {
        var source = orEmpty(payload);
        var body = new LinkedHashMap<String, Object>();
        var originLon = doubleOrNull(source.get("originLongitude"));
        var originLat = doubleOrNull(source.get("originLatitude"));
        if (originLon == null || originLat == null) {
            body.put("ok", false);
            body.put("code", "origin_required");
            body.put("summary", "缺少起点坐标。");
            return body;
        }
        var city = cleanText(source.get("city"), 40);
        double[] dest;
        var destLon = doubleOrNull(source.get("destinationLongitude"));
        var destLat = doubleOrNull(source.get("destinationLatitude"));
        var destLabel = cleanText(source.get("destinationText"), 160);
        if (destLon != null && destLat != null) {
            dest = new double[]{destLon, destLat};
        } else {
            var geocoded = placeService.resolveLocationGeocodePayload(Map.of("city", city, "address", destLabel));
            if (!Boolean.TRUE.equals(geocoded.get("ok"))) {
                body.put("ok", false);
                body.put("code", "destination_not_resolved");
                body.put("summary", "无法解析目的地：" + destLabel);
                return body;
            }
            var location = asMap(geocoded.get("location"));
            dest = new double[]{
                    Double.parseDouble(String.valueOf(location.get("longitude"))),
                    Double.parseDouble(String.valueOf(location.get("latitude")))};
            destLabel = firstNonEmpty(str(location.get("label")), destLabel);
        }
        var destination = new LinkedHashMap<String, Object>();
        destination.put("label", destLabel);
        destination.put("longitude", dest[0]);
        destination.put("latitude", dest[1]);
        body.put("destination", destination);

        var mode = firstNonEmpty(cleanText(source.get("mode"), 20), "transit");
        if (!"driving".equals(mode)) {
            var transit = amapClient.transitRoute(originLon, originLat, dest[0], dest[1], city);
            if (transit.isSuccess()) {
                body.put("transit", transit.dataMap());
            } else {
                body.put("transitUnavailable", firstNonEmpty(transit.message(), transit.status()));
            }
        }
        if (!"transit".equals(mode) || body.get("transit") == null) {
            var driving = amapClient.distance(originLon, originLat, dest[0], dest[1], "1");
            if (driving.isSuccess()) {
                body.put("driving", driving.dataMap());
            }
        }
        body.put("ok", body.get("transit") != null || body.get("driving") != null);
        if (!Boolean.TRUE.equals(body.get("ok"))) {
            body.put("code", "route_failed");
            body.put("summary", "高德路线规划暂不可用。");
        }
        return body;
    }

    /** 支持 longitude/latitude 直传或 locationText geocode 兜底 */
    private double[] resolvePoint(Map<String, Object> source, Map<String, Object> body) {
        var lon = doubleOrNull(source.get("longitude"));
        var lat = doubleOrNull(source.get("latitude"));
        if (lon != null && lat != null) {
            return new double[]{lon, lat};
        }
        var text = cleanText(source.get("locationText"), 160);
        var geocoded = placeService.resolveLocationGeocodePayload(Map.of(
                "city", cleanText(source.get("city"), 40), "address", text));
        if (Boolean.TRUE.equals(geocoded.get("ok"))) {
            var location = asMap(geocoded.get("location"));
            try {
                return new double[]{
                        Double.parseDouble(String.valueOf(location.get("longitude"))),
                        Double.parseDouble(String.valueOf(location.get("latitude")))};
            } catch (NumberFormatException ignored) {
                // fall through
            }
        }
        body.put("ok", false);
        body.put("code", "location_not_resolved");
        body.put("summary", "无法解析地点：" + text);
        return null;
    }

    private static Double doubleOrNull(Object value) {
        if (value == null || "".equals(value)) {
            return null;
        }
        try {
            return Double.parseDouble(String.valueOf(value));
        } catch (NumberFormatException exception) {
            return null;
        }
    }

    /** {userId} → {ok, places:[{label,address,city,longitude,latitude}]} */
    @PostMapping("/saved-places")
    public Map<String, Object> savedPlaces(@RequestBody(required = false) Map<String, Object> payload) {
        var userId = longOrNull(orEmpty(payload).get("userId"));
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", true);
        body.put("places", userSavedPlaceService.internalPlaces(userId));
        return body;
    }

    /** {userId} → {ok, favorites:[{listingId, listing, ...}]} */
    @PostMapping("/favorites")
    public Map<String, Object> favorites(@RequestBody(required = false) Map<String, Object> payload) {
        var userId = longOrNull(orEmpty(payload).get("userId"));
        if (userId == null || userId <= 0) {
            var body = new LinkedHashMap<String, Object>();
            body.put("ok", true);
            body.put("favorites", List.of());
            return body;
        }
        return userWorkspaceService.listFavoritesPayload(userId);
    }

    private static Long longOrNull(Object value) {
        if (value == null || "".equals(value)) {
            return null;
        }
        try {
            return (long) Double.parseDouble(String.valueOf(value));
        } catch (NumberFormatException exception) {
            return null;
        }
    }

    private static Map<String, Object> orEmpty(Map<String, Object> payload) {
        return payload == null ? Map.of() : payload;
    }
}
