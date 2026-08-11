package com.renti.agent.infrastructure.client;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Function;

import com.renti.agent.common.config.RentiProperties;
import com.renti.agent.infrastructure.persistence.entity.GeocodeCacheEntity;
import com.renti.agent.infrastructure.persistence.repository.GeocodeCacheRepository;
import com.renti.agent.infrastructure.redis.RedisCacheService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.annotation.Primary;
import org.springframework.stereotype.Component;

import static com.renti.agent.infrastructure.client.AmapClient.AmapResult;

/**
 * 地图供应商路由：按管理端配置的启用顺序链式调用（默认 tianditu → amap），
 * 前一家 error/skipped 时降级下一家（success/empty 视为已给出答案）；
 * geocode 命中 PG 持久缓存直接返回。LLM 工具链（internal agent-tools）同样经过本路由。
 *
 * <p>调用方统一注入本类（{@link Primary}），坐标一律 GCJ02；调整供应商 = 后台勾选排序，即时生效。</p>
 */
@Slf4j
@Primary
@Component
public class MapProviderRouter implements MapProvider {

    private final RentiProperties properties;
    private final TiandituClient tiandituClient;
    private final AmapClient amapClient;
    private final GeocodeCacheRepository geocodeCacheRepository;
    private final com.renti.agent.modules.platform.application.IntegrationSettingsService integrationSettings;
    private final com.renti.agent.infrastructure.redis.RedisCacheService redisCache;
    /** 缓存回读用的类型标记 */
    private static final com.fasterxml.jackson.core.type.TypeReference<AmapResult> MAP_RESULT_TYPE =
            new com.fasterxml.jackson.core.type.TypeReference<>() {
            };
    /** 调用计数：provider:capability → 次数，管理页展示配额消耗 */
    private final Map<String, AtomicLong> counters = new ConcurrentHashMap<>();

    public MapProviderRouter(RentiProperties properties, TiandituClient tiandituClient,
                             AmapClient amapClient, GeocodeCacheRepository geocodeCacheRepository,
                             com.renti.agent.modules.platform.application.IntegrationSettingsService integrationSettings,
                             com.renti.agent.infrastructure.redis.RedisCacheService redisCache) {
        this.properties = properties;
        this.tiandituClient = tiandituClient;
        this.amapClient = amapClient;
        this.geocodeCacheRepository = geocodeCacheRepository;
        this.integrationSettings = integrationSettings;
        this.redisCache = redisCache;
    }

    @Override
    public String name() {
        return "router(" + String.join(">", providerChain().stream().map(MapProvider::name).toList()) + ")";
    }

    @Override
    public boolean available() {
        return providerChain().stream().anyMatch(MapProvider::available);
    }

    /** 当前生效的供应商链（已启用 + 按序），供管理页与降级路由使用 */
    public List<MapProvider> providerChain() {
        var order = integrationSettings.mapProviderOrder(configuredProvider());
        var chain = new java.util.ArrayList<MapProvider>();
        for (var nameItem : order) {
            chain.add("amap".equals(nameItem) ? amapClient : tiandituClient);
        }
        return chain;
    }

    public MapProvider providerByName(String providerName) {
        return "amap".equalsIgnoreCase(providerName) ? amapClient : tiandituClient;
    }

    @Override
    public AmapResult geocode(String address, String city) {
        var cleanCity = city == null ? "" : city.strip();
        var cleanAddress = address == null ? "" : address.strip();
        var cacheKey = truncate(cleanCity + "|" + cleanAddress, 480);
        if (!cleanAddress.isEmpty()) {
            try {
                var cached = geocodeCacheRepository.findByCacheKey(cacheKey).orElse(null);
                if (cached != null) {
                    return AmapResult.success(cachedPayload(cached));
                }
            } catch (Exception exception) {
                log.debug("geocode cache read failed: {}", exception.getMessage());
            }
        }
        var result = route("geocode", provider -> provider.geocode(cleanAddress, cleanCity));
        if (result.isSuccess() && !cleanAddress.isEmpty()) {
            saveGeocodeCache(cacheKey, cleanCity, cleanAddress, result.dataMap());
        }
        return result;
    }

    /** 仅查 PG 持久缓存（不发网络请求）：批量补坐标场景先走这里可跳过 QPS 节流 */
    public AmapResult cachedGeocodeOnly(String address, String city) {
        var cleanCity = city == null ? "" : city.strip();
        var cleanAddress = address == null ? "" : address.strip();
        if (cleanAddress.isEmpty()) {
            return AmapResult.empty("empty address");
        }
        try {
            var cached = geocodeCacheRepository.findByCacheKey(truncate(cleanCity + "|" + cleanAddress, 480)).orElse(null);
            if (cached != null) {
                return AmapResult.success(cachedPayload(cached));
            }
        } catch (Exception exception) {
            log.debug("geocode cache read failed: {}", exception.getMessage());
        }
        return AmapResult.empty("cache miss");
    }

    @Override
    public AmapResult inputtips(String keywords, String city, int limit) {
        return cached("inputtips", key(keywords, city, limit),
                () -> route("inputtips", provider -> provider.inputtips(keywords, city, limit)));
    }

    @Override
    public AmapResult regeo(double longitude, double latitude) {
        return cached("regeo", key(longitude, latitude),
                () -> route("regeo", provider -> provider.regeo(longitude, latitude)));
    }

    @Override
    public AmapResult searchAround(double longitude, double latitude, int radiusMeters, String keywords, int limit) {
        return cached("around", key(longitude, latitude, radiusMeters, keywords, limit),
                () -> route("around", provider -> provider.searchAround(longitude, latitude, radiusMeters, keywords, limit)));
    }

    @Override
    public AmapResult distance(double originLongitude, double originLatitude,
                               double destinationLongitude, double destinationLatitude, String distanceType) {
        return cached("distance", key(originLongitude, originLatitude, destinationLongitude, destinationLatitude, distanceType),
                () -> route("distance", provider ->
                        provider.distance(originLongitude, originLatitude, destinationLongitude, destinationLatitude, distanceType)));
    }

    @Override
    public AmapResult transitRoute(double originLongitude, double originLatitude,
                                   double destinationLongitude, double destinationLatitude, String city) {
        return cached("transit", key(originLongitude, originLatitude, destinationLongitude, destinationLatitude, city),
                () -> route("transit", provider ->
                        provider.transitRoute(originLongitude, originLatitude, destinationLongitude, destinationLatitude, city)));
    }

    /**
     * 上游结果的 Redis 热缓存：命中直接返回，未命中调用上游并把 success 结果写回。
     * 只缓存 success——把 error/skipped 缓存下来会把一次偶发故障放大成一整段时间的假故障；
     * empty（真实查无结果）同样不缓存，避免上游数据更新后长期读到旧的空结果。
     * geocode 不走这里：它已有 PG 持久缓存。
     */
    private AmapResult cached(String capability, String parameters, java.util.function.Supplier<AmapResult> loader) {
        var config = integrationSettings.redis();
        if (!config.enabled() || !config.upstreamCache()) {
            return loader.get();
        }
        var cacheKey = "map:" + capability + ":" + RedisCacheService.digest(parameters);
        var hit = redisCache.get(cacheKey, MAP_RESULT_TYPE);
        if (hit != null) {
            return hit;
        }
        var result = loader.get();
        if (result != null && result.isSuccess()) {
            redisCache.put(cacheKey, result, config.mapTtlSeconds());
        }
        return result;
    }

    /** 把调用参数拼成缓存键素材（顺序固定，避免同参数生成不同键） */
    private static String key(Object... parts) {
        var joined = new StringBuilder();
        for (var part : parts) {
            joined.append(part == null ? "" : String.valueOf(part)).append('|');
        }
        return joined.toString();
    }

    /** 观测用：各供应商×能力累计调用次数 */
    public Map<String, Long> callCounters() {
        var snapshot = new LinkedHashMap<String, Long>();
        counters.forEach((key, value) -> snapshot.put(key, value.get()));
        return snapshot;
    }

    // ------------------------------------------------------------------ routing

    private AmapResult route(String capability, Function<MapProvider, AmapResult> call) {
        AmapResult last = null;
        MapProvider lastTried = null;
        for (var provider : providerChain()) {
            if (!provider.available()) {
                continue;
            }
            if (lastTried != null) {
                log.info("map provider {} {} failed ({}), fallback to {}",
                        lastTried.name(), capability, last == null ? "" : last.message(), provider.name());
            }
            count(provider.name(), capability);
            var result = call.apply(provider);
            // success/empty 都视为该供应商已给出答案（empty 是真实“查无结果”）；仅 error/skipped 继续降级
            if (result.isSuccess() || "empty".equals(result.status())) {
                return result;
            }
            last = result;
            lastTried = provider;
        }
        return last != null ? last : AmapResult.skipped();
    }

    private String configuredProvider() {
        var value = properties.mapProvider();
        return value == null || value.isBlank() ? "tianditu" : value;
    }

    private void count(String provider, String capability) {
        counters.computeIfAbsent(provider + ":" + capability, key -> new AtomicLong()).incrementAndGet();
    }

    // ------------------------------------------------------------------ cache

    private Map<String, Object> cachedPayload(GeocodeCacheEntity cached) {
        var data = new LinkedHashMap<String, Object>();
        data.put("longitude", cached.getLongitude());
        data.put("latitude", cached.getLatitude());
        data.put("label", cached.getLabel() == null ? cached.getAddress() : cached.getLabel());
        data.put("city", cached.getCity());
        data.put("district", cached.getDistrict() == null ? "" : cached.getDistrict());
        data.put("coordinateSystem", "GCJ02");
        data.put("source", "geocode_cache:" + cached.getProvider());
        return data;
    }

    private void saveGeocodeCache(String cacheKey, String city, String address, Map<String, Object> data) {
        try {
            var longitude = toDouble(data.get("longitude"));
            var latitude = toDouble(data.get("latitude"));
            if (longitude == null || latitude == null || geocodeCacheRepository.findByCacheKey(cacheKey).isPresent()) {
                return;
            }
            var entity = new GeocodeCacheEntity();
            entity.setCacheKey(cacheKey);
            entity.setCity(city.isEmpty() ? "上海" : truncate(city, 40));
            entity.setAddress(truncate(address, 400));
            entity.setLongitude(longitude);
            entity.setLatitude(latitude);
            entity.setLabel(truncate(String.valueOf(data.getOrDefault("label", "")), 200));
            entity.setDistrict(truncate(String.valueOf(data.getOrDefault("district", "")), 80));
            var source = String.valueOf(data.getOrDefault("source", ""));
            entity.setProvider(source.contains("tianditu") ? "tianditu" : "amap");
            geocodeCacheRepository.save(entity);
        } catch (Exception exception) {
            // 缓存写入失败不影响主流程（并发唯一键冲突等）
            log.debug("geocode cache write failed: {}", exception.getMessage());
        }
    }

    private static Double toDouble(Object value) {
        if (value == null || "".equals(value)) {
            return null;
        }
        try {
            return Double.parseDouble(String.valueOf(value));
        } catch (NumberFormatException exception) {
            return null;
        }
    }

    private static String truncate(String value, int limit) {
        return value == null ? "" : value.length() <= limit ? value : value.substring(0, limit);
    }
}
