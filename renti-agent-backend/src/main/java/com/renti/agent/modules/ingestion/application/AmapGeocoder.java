package com.renti.agent.modules.ingestion.application;

import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

import com.renti.agent.infrastructure.client.MapProviderRouter;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

/**
 * 采集坐标补全用地理编码（经 {@link MapProviderRouter} 走天地图/高德，坐标 GCJ02）。
 *
 * <p>三级缓存：进程内存 → PG 持久缓存（router.cachedGeocodeOnly，免节流）→ 网络请求。
 * 同一小区在一次采集里出现几十上百次，逐条打供应商会烧配额并拖慢采集；
 * 网络请求全进程按约 3 QPS 排队（高德/天地图个人 key 并发都有限）。</p>
 */
@Slf4j
@Component
public class AmapGeocoder {

    /** 缓存上限：一次全城采集的去重小区数量在千级，两万条足够覆盖且不会撑爆堆。 */
    private static final int CACHE_LIMIT = 20_000;
    private static final long MIN_REQUEST_INTERVAL_MS = 340;

    private final MapProviderRouter mapProvider;
    private final Map<String, Optional<GeocodeResult>> cache = new ConcurrentHashMap<>();
    private final Map<String, Optional<String>> districtCache = new ConcurrentHashMap<>();
    private final Object throttleLock = new Object();
    private long lastRequestAt;

    public AmapGeocoder(MapProviderRouter mapProvider) {
        this.mapProvider = mapProvider;
    }

    public record GeocodeResult(double longitude, double latitude, String label, String district) {
    }

    public boolean available() {
        return mapProvider.available();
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
        // PG 持久缓存命中不吃节流：跨重启复用历史坐标
        var persisted = mapProvider.cachedGeocodeOnly(address, city);
        Optional<GeocodeResult> result;
        if (persisted.isSuccess()) {
            result = toResult(persisted.dataMap());
        } else {
            awaitSlot(MIN_REQUEST_INTERVAL_MS);
            var response = mapProvider.geocode(address, city);
            if ("error".equals(response.status())) {
                throw new IllegalStateException("地理编码失败：" + response.message());
            }
            result = response.isSuccess() ? toResult(response.dataMap()) : Optional.empty();
        }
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
     * 用它兜底；坐标按 0.001° 归一缓存，同一小区的多条房源只查一次。
     */
    public Optional<String> reverseDistrict(double longitude, double latitude) {
        if (!available() || longitude == 0.0 || latitude == 0.0) {
            return Optional.empty();
        }
        var cacheKey = "regeo|" + Math.round(longitude * 1000) + "," + Math.round(latitude * 1000);
        var cached = districtCache.get(cacheKey);
        if (cached != null) {
            return cached;
        }
        Optional<String> district = Optional.empty();
        try {
            awaitSlot(MIN_REQUEST_INTERVAL_MS);
            var response = mapProvider.regeo(longitude, latitude);
            if (response.isSuccess()) {
                var name = String.valueOf(response.dataMap().getOrDefault("district", ""));
                district = name.isEmpty() || "null".equals(name) ? Optional.empty() : Optional.of(name);
            }
        } catch (Exception exception) {
            log.debug("逆地理编码失败 {},{}：{}", longitude, latitude, exception.getMessage());
        }
        if (districtCache.size() < CACHE_LIMIT) {
            districtCache.put(cacheKey, district);
        }
        return district;
    }

    private Optional<GeocodeResult> toResult(Map<String, Object> data) {
        try {
            var longitude = Double.parseDouble(String.valueOf(data.get("longitude")));
            var latitude = Double.parseDouble(String.valueOf(data.get("latitude")));
            return Optional.of(new GeocodeResult(
                    longitude,
                    latitude,
                    String.valueOf(data.getOrDefault("label", "")),
                    String.valueOf(data.getOrDefault("district", ""))));
        } catch (NumberFormatException | NullPointerException exception) {
            return Optional.empty();
        }
    }

    /** 与上一次网络请求至少间隔 minIntervalMs，把全进程调用压到供应商并发上限之下。 */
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
}
