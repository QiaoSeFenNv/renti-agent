package com.renti.agent.modules.ingestion.application;

import java.net.URI;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Function;

import com.renti.agent.common.config.RentiProperties;
import com.renti.agent.infrastructure.client.HttpClientFactory;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.util.UriBuilder;

/**
 * 高德地理编码（爬虫坐标补全用）：小区地址 → 经纬度，key 缺失或失败时静默降级。
 *
 * <p>同一小区在一次采集里会出现几十上百次（贝壳上海单次可达上万条房源），逐条打高德会把
 * 采集时长拉到几小时并烧配额，故按「地址+城市」做进程内缓存；命中与未命中都缓存，
 * 未命中缓存空值以免对同一个查不到的地址反复重试。</p>
 *
 * <p>另外全进程按约 3 QPS 排队：2026-07-29 自如首轮采集就因为打满 key 并发，
 * 1611 条里有 609 条拿不到坐标而卡在待审核。</p>
 */
@Slf4j
@Component
public class AmapGeocoder {

    /** 缓存上限：一次全城采集的去重小区数量在千级，两万条足够覆盖且不会撑爆堆。 */
    private static final int CACHE_LIMIT = 20_000;
    /** 高德 Web 服务 key 有并发上限，超了整批返回 CUQPS_HAS_EXCEEDED_THE_LIMIT，故本地按约 3 QPS 排队。 */
    private static final long MIN_REQUEST_INTERVAL_MS = 340;
    private static final int QPS_RETRY_LIMIT = 3;
    private static final long QPS_BACKOFF_MS = 1_200;
    private static final String QPS_ERROR = "CUQPS_HAS_EXCEEDED_THE_LIMIT";

    private final RentiProperties properties;
    private final HttpClientFactory httpClientFactory;
    private final Map<String, Optional<GeocodeResult>> cache = new ConcurrentHashMap<>();
    private final Map<String, Optional<String>> districtCache = new ConcurrentHashMap<>();
    private final Object throttleLock = new Object();
    private long lastRequestAt;
    private volatile RestClient restClient;

    public AmapGeocoder(RentiProperties properties, HttpClientFactory httpClientFactory) {
        this.properties = properties;
        this.httpClientFactory = httpClientFactory;
    }

    public record GeocodeResult(double longitude, double latitude, String label, String district) {
    }

    public boolean available() {
        var key = properties.amap() == null ? null : properties.amap().webServiceKey();
        return key != null && !key.isBlank();
    }

    /** 地址 → 坐标；不可用/未命中返回 empty，失败抛 IllegalStateException（含错误消息） */
    public Optional<GeocodeResult> geocode(String address, String city) {
        if (!available()) {
            return Optional.empty();
        }
        var cacheKey = city + "|" + address;
        var cached = cache.get(cacheKey);
        if (cached != null) {
            return cached;
        }
        var result = requestGeocode(address, city);
        if (cache.size() < CACHE_LIMIT) {
            cache.put(cacheKey, result);
        }
        return result;
    }

    /** 缓存条目数（供采集日志说明命中效果）。 */
    public int cachedAddressCount() {
        return cache.size();
    }

    /**
     * 坐标 → 行政区（逆地理编码）。品牌公寓源自带坐标但地址常只写路名，行政区解析不出来时
     * 用它兜底；同样走缓存（坐标按 0.001° 归一，同一小区的多条房源只查一次）。
     */
    @SuppressWarnings("unchecked")
    public Optional<String> reverseDistrict(double longitude, double latitude) {
        if (!available() || longitude == 0.0 || latitude == 0.0) {
            return Optional.empty();
        }
        var location = String.format("%.6f,%.6f", longitude, latitude);
        var cacheKey = "regeo|" + Math.round(longitude * 1000) + "," + Math.round(latitude * 1000);
        var cached = districtCache.get(cacheKey);
        if (cached != null) {
            return cached;
        }
        Optional<String> district = Optional.empty();
        try {
            var response = callWithThrottle(uriBuilder -> uriBuilder.path("/v3/geocode/regeo")
                    .queryParam("key", properties.amap().webServiceKey())
                    .queryParam("location", location)
                    .build());
            if (response != null && "1".equals(String.valueOf(response.get("status")))
                    && response.get("regeocode") instanceof Map<?, ?> regeocode
                    && regeocode.get("addressComponent") instanceof Map<?, ?> component) {
                var name = textValue(component.get("district"));
                district = name.isEmpty() ? Optional.empty() : Optional.of(name);
            }
        } catch (Exception exception) {
            log.debug("高德逆地理编码失败 {}：{}", location, exception.getMessage());
        }
        if (districtCache.size() < CACHE_LIMIT) {
            districtCache.put(cacheKey, district);
        }
        return district;
    }

    @SuppressWarnings("unchecked")
    private Optional<GeocodeResult> requestGeocode(String address, String city) {
        var response = callWithThrottle(uriBuilder -> uriBuilder.path("/v3/geocode/geo")
                .queryParam("key", properties.amap().webServiceKey())
                .queryParam("address", address)
                .queryParam("city", city)
                .build());
        if (response == null || !"1".equals(String.valueOf(response.get("status")))) {
            var info = response == null ? "empty_response" : String.valueOf(response.get("info"));
            throw new IllegalStateException("高德地理编码失败：" + info);
        }
        if (!(response.get("geocodes") instanceof List<?> geocodes) || geocodes.isEmpty()
                || !(geocodes.get(0) instanceof Map<?, ?> geocode)) {
            return Optional.empty();
        }
        var location = String.valueOf(geocode.get("location"));
        if (!location.contains(",")) {
            return Optional.empty();
        }
        try {
            var parts = location.split(",", 2);
            return Optional.of(new GeocodeResult(
                    Double.parseDouble(parts[0]),
                    Double.parseDouble(parts[1]),
                    textValue(geocode.get("formatted_address")),
                    textValue(geocode.get("district"))));
        } catch (NumberFormatException exception) {
            return Optional.empty();
        }
    }

    /**
     * 排队 + QPS 退避后发一次请求。key 的并发上限一超，高德会对整批请求返回
     * CUQPS_HAS_EXCEEDED_THE_LIMIT，采集侧表现为大片房源缺坐标而卡在待审核，故在这里收口。
     */
    @SuppressWarnings("unchecked")
    private Map<String, Object> callWithThrottle(Function<UriBuilder, URI> uriSpec) {
        for (int attempt = 0; attempt < QPS_RETRY_LIMIT; attempt++) {
            awaitSlot(attempt == 0 ? MIN_REQUEST_INTERVAL_MS : QPS_BACKOFF_MS);
            Map<String, Object> response;
            try {
                response = client().get().uri(uriSpec::apply).retrieve().body(Map.class);
            } catch (Exception exception) {
                throw new IllegalStateException("高德地理编码请求失败：" + exception.getMessage(), exception);
            }
            if (response == null || !QPS_ERROR.equals(String.valueOf(response.get("info")))) {
                return response;
            }
            log.debug("高德 QPS 超限，第 {} 次退避重试", attempt + 1);
        }
        throw new IllegalStateException("高德地理编码失败：" + QPS_ERROR);
    }

    /** 与上一次请求至少间隔 minIntervalMs，把整个进程的高德调用压到 key 的并发上限之下。 */
    private void awaitSlot(long minIntervalMs) {
        long waitMs;
        synchronized (throttleLock) {
            var now = System.currentTimeMillis();
            waitMs = Math.max(0, lastRequestAt + minIntervalMs - now);
            lastRequestAt = now + waitMs;
        }
        if (waitMs > 0) {
            try {
                Thread.sleep(waitMs);
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
            }
        }
    }

    private RestClient client() {
        if (restClient == null) {
            synchronized (this) {
                if (restClient == null) {
                    var baseUrl = properties.amap() == null || properties.amap().baseUrl() == null
                            ? "https://restapi.amap.com" : properties.amap().baseUrl();
                    restClient = httpClientFactory.create(baseUrl, "", 4.0);
                }
            }
        }
        return restClient;
    }

    /** 高德部分字段可能返回空数组，统一转字符串 */
    private static String textValue(Object value) {
        if (value == null || value instanceof List<?> list && list.isEmpty()) {
            return "";
        }
        if (value instanceof List<?> list) {
            return String.valueOf(list.get(0));
        }
        return String.valueOf(value);
    }
}
