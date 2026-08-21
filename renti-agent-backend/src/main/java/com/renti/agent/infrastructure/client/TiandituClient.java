package com.renti.agent.infrastructure.client;

import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.renti.agent.common.config.RentiProperties;
import com.renti.agent.common.util.GcjWgsConverter;
import com.renti.agent.infrastructure.persistence.repository.CityRepository;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

import static com.renti.agent.infrastructure.client.AmapClient.AmapResult;

/**
 * 天地图（lbs.tianditu.gov.cn）Web 服务客户端，实现 {@link MapProvider} 六能力。
 *
 * <p>天地图坐标系为 CGCS2000（≈WGS84）：本类边界上完成 GCJ02↔WGS84 双向转换，
 * 对外出入参保持 GCJ02，返回数据形状对齐 {@link AmapClient}（字段 camelCase）。</p>
 *
 * <p>与高德的行为差异（已实测）：驾车接口返回 XML（distance 单位 km、duration 秒）；
 * 周边搜索不支持“A|B”多关键词（拆词逐个查询后合并）；关键词联想用
 * 地名搜索 V2 的行政区划搜索（specify=156+adcode）实现。</p>
 */
@Slf4j
@Component
public class TiandituClient implements MapProvider {

    private static final Pattern DRIVE_DISTANCE = Pattern.compile("<distance>([\\d.]+)</distance>");
    private static final Pattern DRIVE_DURATION = Pattern.compile("<duration>([\\d.]+)</duration>");
    /** 驾车路径总坐标：<routelatlon>lng,lat;lng,lat;...</routelatlon> */
    private static final Pattern DRIVE_ROUTELATLON = Pattern.compile("<routelatlon>([^<]+)</routelatlon>");

    private final RentiProperties properties;
    private final HttpClientFactory httpClientFactory;
    private final ObjectMapper objectMapper;
    private final CityRepository cityRepository;
    private final com.renti.agent.modules.platform.application.IntegrationSettingsService integrationSettings;
    /** 城市名 → 天地图 specify 编码（156+adcode），启动后按需加载 */
    private final Map<String, String> adcodeCache = new ConcurrentHashMap<>();
    private volatile RestClient restClient;

    public TiandituClient(RentiProperties properties, HttpClientFactory httpClientFactory,
                          ObjectMapper objectMapper, CityRepository cityRepository,
                          com.renti.agent.modules.platform.application.IntegrationSettingsService integrationSettings) {
        this.properties = properties;
        this.httpClientFactory = httpClientFactory;
        this.objectMapper = objectMapper;
        this.cityRepository = cityRepository;
        this.integrationSettings = integrationSettings;
    }

    @Override
    public String name() {
        return "tianditu";
    }

    @Override
    public boolean available() {
        return !serverKeys().isEmpty();
    }

    /** 地址文本 → 坐标（/geocoder?ds=），返回 GCJ02 */
    @Override
    public AmapResult geocode(String address, String city) {
        if (!available()) {
            return AmapResult.skipped();
        }
        var cleanAddress = address == null ? "" : address.strip();
        var cleanCity = city == null ? "" : city.strip();
        // 天地图无独立 city 参数：地址不含城市名时拼上，避免跨城同名歧义
        var keyword = !cleanCity.isEmpty() && !cleanAddress.contains(cleanCity.replace("市", ""))
                ? cleanCity + cleanAddress : cleanAddress;
        Map<String, Object> payload;
        try {
            payload = getJson("/geocoder?ds=" + encode("{\"keyWord\":\"" + escapeJson(keyword) + "\"}") + "&tk=");
        } catch (Exception exception) {
            return AmapResult.error(exception.getClass().getSimpleName() + ": " + exception.getMessage());
        }
        if (!"0".equals(text(payload.get("status"))) || !(payload.get("location") instanceof Map<?, ?> location)) {
            return AmapResult.empty(firstNonEmpty(text(payload.get("msg")), "no geocode result"));
        }
        var lon = parseDouble(location.get("lon"));
        var lat = parseDouble(location.get("lat"));
        if (lon == null || lat == null) {
            return AmapResult.error("geocode result has invalid location");
        }
        var gcj = GcjWgsConverter.wgs84ToGcj02(lon, lat);
        var data = new LinkedHashMap<String, Object>();
        data.put("longitude", gcj[0]);
        data.put("latitude", gcj[1]);
        data.put("label", firstNonEmpty(text(location.get("keyWord")), keyword));
        data.put("city", cleanCity.isEmpty() ? "上海" : cleanCity);
        data.put("district", "");
        data.put("coordinateSystem", "GCJ02");
        data.put("source", "tianditu_geocode");
        return AmapResult.success(data);
    }

    /** 关键词联想：地名搜索 V2 行政区划搜索（queryType=12 + specify=156+adcode） */
    @Override
    public AmapResult inputtips(String keywords, String city, int limit) {
        if (!available()) {
            return AmapResult.skipped();
        }
        var bounded = Math.max(1, Math.min(limit <= 0 ? 10 : limit, 25));
        var specify = specifyCode(city);
        var post = "{\"keyWord\":\"" + escapeJson(keywords == null ? "" : keywords.strip())
                + "\",\"queryType\":\"12\",\"specify\":\"" + specify
                + "\",\"start\":0,\"count\":" + bounded + "}";
        Map<String, Object> payload;
        try {
            payload = getJson("/v2/search?postStr=" + encode(post) + "&type=query&tk=");
        } catch (Exception exception) {
            return AmapResult.error(exception.getClass().getSimpleName() + ": " + exception.getMessage());
        }
        var tips = new ArrayList<Map<String, Object>>();
        for (var poi : pois(payload)) {
            var lonlat = parseLonlat(poi.get("lonlat"));
            var tip = new LinkedHashMap<String, Object>();
            tip.put("id", text(poi.get("hotPointID")));
            tip.put("name", text(poi.get("name")));
            tip.put("address", text(poi.get("address")));
            tip.put("district", "");
            tip.put("adcode", "");
            tip.put("typecode", text(poi.get("poiType")));
            tip.put("longitude", lonlat == null ? null : lonlat[0]);
            tip.put("latitude", lonlat == null ? null : lonlat[1]);
            tip.put("coordinateSystem", "GCJ02");
            tip.put("source", "tianditu_search");
            tips.add(tip);
            if (tips.size() >= bounded) {
                break;
            }
        }
        return tips.isEmpty() ? AmapResult.empty("no inputtips result") : AmapResult.success(tips);
    }

    /** 坐标 → 地址（/geocoder?postStr&type=geocode）；直辖市 city 为空时回落 province */
    @Override
    public AmapResult regeo(double longitude, double latitude) {
        if (!available()) {
            return AmapResult.skipped();
        }
        var wgs = GcjWgsConverter.gcj02ToWgs84(longitude, latitude);
        Map<String, Object> payload;
        try {
            payload = getJson("/geocoder?postStr=" + encode("{\"lon\":" + wgs[0] + ",\"lat\":" + wgs[1] + ",\"ver\":1}")
                    + "&type=geocode&tk=");
        } catch (Exception exception) {
            return AmapResult.error(exception.getClass().getSimpleName() + ": " + exception.getMessage());
        }
        if (!"0".equals(text(payload.get("status"))) || !(payload.get("result") instanceof Map<?, ?> result)) {
            return AmapResult.error(firstNonEmpty(text(payload.get("msg")), "regeo failed"));
        }
        var component = result.get("addressComponent") instanceof Map<?, ?> map ? map : Map.of();
        var data = new LinkedHashMap<String, Object>();
        data.put("label", firstNonEmpty(text(result.get("formatted_address")), "地图选点"));
        data.put("city", firstNonEmpty(text(component.get("city")), text(component.get("province")), "上海").replace("市", ""));
        data.put("district", text(component.get("county")));
        data.put("coordinateSystem", "GCJ02");
        data.put("source", "tianditu_regeo");
        return AmapResult.success(data);
    }

    /** 周边 POI（地名搜索 V2 queryType=3）；“A|B”多关键词拆分逐查合并（最多 2 个词） */
    @Override
    public AmapResult searchAround(double longitude, double latitude, int radiusMeters, String keywords, int limit) {
        if (!available()) {
            return AmapResult.skipped();
        }
        var wgs = GcjWgsConverter.gcj02ToWgs84(longitude, latitude);
        var radius = Math.max(200, Math.min(radiusMeters <= 0 ? 1500 : radiusMeters, 10_000));
        var bounded = Math.max(1, Math.min(limit <= 0 ? 10 : limit, 25));
        var words = new ArrayList<String>();
        for (var word : (keywords == null || keywords.isBlank() ? "小区|商场" : keywords).split("\\|")) {
            if (!word.isBlank() && words.size() < 2) {
                words.add(word.strip());
            }
        }

        var seen = new LinkedHashSet<String>();
        var poisOut = new ArrayList<Map<String, Object>>();
        var failures = 0;
        for (var word : words) {
            var post = "{\"keyWord\":\"" + escapeJson(word) + "\",\"queryRadius\":" + radius
                    + ",\"pointLonlat\":\"" + wgs[0] + "," + wgs[1] + "\",\"queryType\":3,\"start\":0,\"count\":" + bounded + "}";
            Map<String, Object> payload;
            try {
                payload = getJson("/v2/search?postStr=" + encode(post) + "&type=query&tk=");
            } catch (Exception exception) {
                log.warn("tianditu around search failed for '{}': {}", word, exception.getMessage());
                failures++;
                continue;
            }
            for (var item : pois(payload)) {
                var key = firstNonEmpty(text(item.get("hotPointID")), text(item.get("name")));
                if (key.isEmpty() || !seen.add(key)) {
                    continue;
                }
                var lonlat = parseLonlat(item.get("lonlat"));
                var poi = new LinkedHashMap<String, Object>();
                poi.put("id", text(item.get("hotPointID")));
                poi.put("name", text(item.get("name")));
                poi.put("type", text(item.get("poiType")));
                poi.put("address", text(item.get("address")));
                poi.put("distanceM", parseDistanceMeters(item.get("distance")));
                poi.put("longitude", lonlat == null ? null : lonlat[0]);
                poi.put("latitude", lonlat == null ? null : lonlat[1]);
                poisOut.add(poi);
            }
        }
        // 所有关键词都请求失败且无结果：报 error 让路由器降级备选供应商
        if (poisOut.isEmpty() && failures == words.size() && failures > 0) {
            return AmapResult.error("all around queries failed");
        }
        poisOut.sort((a, b) -> Integer.compare(intOr(a.get("distanceM"), Integer.MAX_VALUE), intOr(b.get("distanceM"), Integer.MAX_VALUE)));
        return AmapResult.success(poisOut.size() > bounded ? new ArrayList<>(poisOut.subList(0, bounded)) : poisOut);
    }

    /** 驾车距离/时长（/drive，XML：distance 单位 km、duration 秒），含路径坐标 */
    @Override
    public AmapResult distance(double originLongitude, double originLatitude,
                               double destinationLongitude, double destinationLatitude, String distanceType) {
        if (!available()) {
            return AmapResult.skipped();
        }
        var orig = GcjWgsConverter.gcj02ToWgs84(originLongitude, originLatitude);
        var dest = GcjWgsConverter.gcj02ToWgs84(destinationLongitude, destinationLatitude);
        String xml;
        try {
            xml = getText("/drive?postStr=" + encode("{\"orig\":\"" + orig[0] + "," + orig[1]
                    + "\",\"dest\":\"" + dest[0] + "," + dest[1] + "\",\"style\":\"0\"}") + "&type=search&tk=");
        } catch (Exception exception) {
            return AmapResult.error(exception.getClass().getSimpleName() + ": " + exception.getMessage());
        }
        Double distanceKm = lastMatch(DRIVE_DISTANCE, xml);
        Double durationSeconds = lastMatch(DRIVE_DURATION, xml);
        if (distanceKm == null && durationSeconds == null) {
            return AmapResult.empty("no drive route result");
        }
        var data = new LinkedHashMap<String, Object>();
        data.put("distanceM", distanceKm == null ? null : (int) Math.round(distanceKm * 1000));
        data.put("durationSeconds", durationSeconds == null ? null : (int) Math.round(durationSeconds));
        data.put("originId", "");
        data.put("destinationId", "");
        data.put("type", distanceType == null || distanceType.isBlank() ? "1" : distanceType);
        data.put("source", "tianditu_drive");
        // 提取路径坐标（WGS84→GCJ02）
        var path = extractPolyline(xml);
        if (!path.isEmpty()) {
            data.put("path", path);
        }
        return AmapResult.success(data);
    }

    /** 从驾车 XML 响应中提取路径总坐标（<routelatlon>，WGS84→GCJ02） */
    private List<double[]> extractPolyline(String xml) {
        if (xml == null || xml.isBlank()) return List.of();
        var matcher = DRIVE_ROUTELATLON.matcher(xml);
        if (!matcher.find()) return List.of();
        String coords = matcher.group(1);
        if (coords == null || coords.isBlank()) return List.of();
        var result = new ArrayList<double[]>();
        for (var point : coords.split(";")) {
            var parts = point.strip().split(",");
            if (parts.length == 2) {
                try {
                    var wgsLng = Double.parseDouble(parts[0].strip());
                    var wgsLat = Double.parseDouble(parts[1].strip());
                    var gcj = GcjWgsConverter.wgs84ToGcj02(wgsLng, wgsLat);
                    result.add(new double[]{gcj[0], gcj[1]});
                } catch (NumberFormatException ignored) {
                }
            }
        }
        return result;
    }

    /** 公交路线（/transit）：取第一条方案，汇总分段时长/距离，收集途经线路名 */
    @Override
    @SuppressWarnings("unchecked")
    public AmapResult transitRoute(double originLongitude, double originLatitude,
                                   double destinationLongitude, double destinationLatitude, String city) {
        if (!available()) {
            return AmapResult.skipped();
        }
        var orig = GcjWgsConverter.gcj02ToWgs84(originLongitude, originLatitude);
        var dest = GcjWgsConverter.gcj02ToWgs84(destinationLongitude, destinationLatitude);
        Map<String, Object> payload;
        try {
            payload = getJson("/transit?postStr=" + encode("{\"startposition\":\"" + orig[0] + "," + orig[1]
                    + "\",\"endposition\":\"" + dest[0] + "," + dest[1] + "\",\"linetype\":\"1\"}")
                    + "&type=busline&tk=");
        } catch (Exception exception) {
            return AmapResult.error(exception.getClass().getSimpleName() + ": " + exception.getMessage());
        }
        if (intOr(payload.get("resultCode"), -1) != 0 || !(payload.get("results") instanceof List<?> results) || results.isEmpty()) {
            return AmapResult.empty("no transit route result");
        }
        // 汇总所有方案（公交/地铁 lines），最后选总时长最短且带路径的一条
        var candidates = new ArrayList<Map<String, Object>>();
        for (var resultItem : results) {
            if (!(resultItem instanceof Map<?, ?> group) || !(group.get("lines") instanceof List<?> lines)) {
                continue;
            }
            for (var lineItem : lines) {
                if (lineItem instanceof Map<?, ?> line) {
                    candidates.add((Map<String, Object>) line);
                }
            }
        }
        if (candidates.isEmpty()) {
            return AmapResult.empty("no transit route result");
        }
        Map<String, Object> bestLine = null;
        int bestDuration = Integer.MAX_VALUE;
        boolean bestHasPath = false;
        for (var candidate : candidates) {
            int candidateMinutes = 0;
            var candidateHasPath = false;
            if (candidate.get("segments") instanceof List<?> segments) {
                for (var segmentItem : segments) {
                    if (!(segmentItem instanceof Map<?, ?> segment) || !(segment.get("segmentLine") instanceof List<?> legs)) {
                        continue;
                    }
                    for (var legItem : legs) {
                        if (legItem instanceof Map<?, ?> leg) {
                            candidateMinutes += intOr(leg.get("segmentTime"), 0);
                            if (leg.get("linePoint") instanceof String lp && !lp.isBlank()) {
                                candidateHasPath = true;
                            }
                        }
                    }
                }
            }
            // 带路径的方案优先：选中一个没有 linePoint 的方案会让整条通勤线画不出来。
            // 同为带路径（或同为不带）时再比时长，时长相同保留先遍历到的。
            var better = bestLine == null
                    || (candidateHasPath && !bestHasPath)
                    || (candidateHasPath == bestHasPath && candidateMinutes < bestDuration);
            if (better) {
                bestLine = candidate;
                bestDuration = candidateMinutes;
                bestHasPath = candidateHasPath;
            }
        }
        if (bestLine == null) {
            return AmapResult.empty("no transit route result");
        }

        int totalMinutes = 0;
        int totalDistance = 0;
        int walkingDistance = 0;
        var lineNames = new ArrayList<String>();
        var transitPath = new ArrayList<double[]>();
        var transitPathParts = new ArrayList<Map<String, Object>>();
        if (bestLine.get("segments") instanceof List<?> segments) {
            for (var segmentItem : segments) {
                if (!(segmentItem instanceof Map<?, ?> segment) || !(segment.get("segmentLine") instanceof List<?> legs)) {
                    continue;
                }
                var walking = intOr(segment.get("segmentType"), 0) == 1;
                for (var legItem : legs) {
                    if (!(legItem instanceof Map<?, ?> leg)) {
                        continue;
                    }
                    totalMinutes += intOr(leg.get("segmentTime"), 0);
                    var legDistance = intOr(leg.get("segmentDistance"), 0);
                    totalDistance += legDistance;
                    if (walking) {
                        walkingDistance += legDistance;
                    }
                    var lineName = text(leg.get("lineName")).replace("|", "").strip();
                    if (!walking && !lineName.isEmpty()) {
                        lineNames.add(lineName);
                    }
                    // 按 leg 输出带类型的分段：步行段的 linePoint 只有起终点两个坐标，
                    // 调用方（MapProviderRouter）据此补真实步行几何，前端据此分样式渲染。
                    if (leg.get("linePoint") instanceof String lp && !lp.isBlank()) {
                        var legPath = parseTransitPath(lp);
                        if (!legPath.isEmpty()) {
                            transitPath.addAll(legPath);
                            var part = new LinkedHashMap<String, Object>();
                            part.put("mode", walking ? "walk" : "ride");
                            part.put("lineName", lineName);
                            part.put("distanceM", legDistance);
                            part.put("path", legPath);
                            transitPathParts.add(part);
                        }
                    }
                }
            }
        }
        if (lineNames.isEmpty()) {
            var fallbackName = text(bestLine.get("lineName")).replace("|", "").strip();
            if (!fallbackName.isEmpty()) {
                lineNames.add(fallbackName);
            }
        }
        var data = new LinkedHashMap<String, Object>();
        data.put("distanceM", totalDistance > 0 ? totalDistance : null);
        data.put("durationSeconds", totalMinutes > 0 ? totalMinutes * 60 : null);
        data.put("walkingDistanceM", walkingDistance);
        data.put("cost", "");
        data.put("lines", lineNames);
        data.put("mode", "transit");
        data.put("source", "tianditu_transit");
        if (!transitPath.isEmpty()) {
            data.put("path", transitPath);
            data.put("pathParts", transitPathParts);
        }
        return AmapResult.success(data);
    }

    /** 天地图未开放步行路径规划接口（/walk、/walking 均 404）：交由路由降级到高德 */
    @Override
    public AmapResult walkingRoute(double originLongitude, double originLatitude,
                                   double destinationLongitude, double destinationLatitude) {
        return AmapResult.skipped();
    }

    private List<double[]> parseTransitPath(String linePoint) {
        var result = new ArrayList<double[]>();
        for (var point : linePoint.split(";")) {
            var parts = point.strip().split(",");
            if (parts.length != 2) {
                continue;
            }
            try {
                var wgsLng = Double.parseDouble(parts[0].strip());
                var wgsLat = Double.parseDouble(parts[1].strip());
                var gcj = GcjWgsConverter.wgs84ToGcj02(wgsLng, wgsLat);
                result.add(new double[]{gcj[0], gcj[1]});
            } catch (NumberFormatException ignored) {
            }
        }
        return result;
    }

    // ------------------------------------------------------------------ helpers

    private String specifyCode(String city) {
        var name = city == null || city.isBlank() ? "上海" : city.replace("市", "").strip();
        return adcodeCache.computeIfAbsent(name, key ->
                cityRepository.findByName(key)
                        .map(entity -> "156" + entity.getAdcode())
                        .orElse("156310000"));
    }

    private List<Map<String, Object>> pois(Map<String, Object> payload) {
        var out = new ArrayList<Map<String, Object>>();
        if (payload.get("pois") instanceof List<?> rows) {
            for (var row : rows) {
                if (row instanceof Map<?, ?> item) {
                    var map = new LinkedHashMap<String, Object>();
                    for (var entry : item.entrySet()) {
                        map.put(String.valueOf(entry.getKey()), entry.getValue());
                    }
                    out.add(map);
                }
            }
        }
        return out;
    }

    /** "121.469,31.23"（WGS84）→ GCJ02 [lon, lat] */
    private double[] parseLonlat(Object value) {
        if (!(value instanceof String lonlat) || !lonlat.contains(",")) {
            return null;
        }
        var parts = lonlat.split(",", 2);
        try {
            return GcjWgsConverter.wgs84ToGcj02(Double.parseDouble(parts[0].strip()), Double.parseDouble(parts[1].strip()));
        } catch (NumberFormatException exception) {
            return null;
        }
    }

    /** "478m" / "1.2km" / 478 → 米 */
    private static Integer parseDistanceMeters(Object value) {
        if (value == null) {
            return null;
        }
        var textValue = String.valueOf(value).strip().toLowerCase();
        try {
            if (textValue.endsWith("km")) {
                return (int) Math.round(Double.parseDouble(textValue.substring(0, textValue.length() - 2)) * 1000);
            }
            if (textValue.endsWith("m")) {
                return (int) Math.round(Double.parseDouble(textValue.substring(0, textValue.length() - 1)));
            }
            return (int) Math.round(Double.parseDouble(textValue));
        } catch (NumberFormatException exception) {
            return null;
        }
    }

    private static Double lastMatch(Pattern pattern, String xml) {
        Double value = null;
        var matcher = pattern.matcher(xml == null ? "" : xml);
        while (matcher.find()) {
            try {
                value = Double.parseDouble(matcher.group(1));
            } catch (NumberFormatException ignored) {
                // 保留上一个可解析值
            }
        }
        return value;
    }

    private RestClient client() {
        if (restClient == null) {
            synchronized (this) {
                if (restClient == null) {
                    restClient = httpClientFactory.create(baseUrl(), "", 8.0);
                }
            }
        }
        return restClient;
    }

    private String baseUrl() {
        var tianditu = properties.tianditu();
        return tianditu == null || tianditu.baseUrl() == null || tianditu.baseUrl().isBlank()
                ? "http://api.tianditu.gov.cn" : tianditu.baseUrl();
    }

    /** Key 取自配置中心（管理端「地图供应商」页），号池按序轮询 */
    private List<String> serverKeys() {
        var keys = integrationSettings.mapKeys();
        return keys.tiandituServerKeys().isEmpty()
                ? (keys.tiandituServerKey().isBlank() ? List.of() : List.of(keys.tiandituServerKey()))
                : keys.tiandituServerKeys();
    }

    /** 号池轮询游标：成功一次向前移一位，下次请求从不同 key 打头（分摊 QPS） */
    private final java.util.concurrent.atomic.AtomicInteger cursor = new java.util.concurrent.atomic.AtomicInteger();

    /** 当前请求应使用的 key（从游标位置开始） */
    private String currentKey() {
        var keys = serverKeys();
        if (keys.isEmpty()) return "";
        return keys.get(Math.abs(cursor.get() % keys.size()));
    }

    /** 成功时旋转游标，下次从不同 key 打头 */
    private void rotate() {
        var keys = serverKeys();
        if (keys.size() > 1) {
            cursor.updateAndGet(v -> (v + 1) % keys.size());
        }
    }

    /** 带号池重试的 GET 请求：依次尝试各 key，全部失败抛异常 */
    private Map<String, Object> getJson(String pathAndQuery) throws Exception {
        var keys = serverKeys();
        if (keys.isEmpty()) throw new IllegalStateException("天地图 Key 未配置。");
        String lastError = "";
        var start = Math.abs(cursor.get() % keys.size());
        for (int i = 0; i < keys.size(); i++) {
            var idx = (start + i) % keys.size();
            var key = keys.get(idx);
            var url = pathAndQuery.replace("&tk=", "&tk=" + key);
            try {
                var body = doGetText(url);
                var value = objectMapper.readValue(body, Map.class);
                var result = new LinkedHashMap<String, Object>();
                for (var entry : ((Map<?, ?>) value).entrySet()) {
                    result.put(String.valueOf(entry.getKey()), entry.getValue());
                }
                rotate();
                return result;
            } catch (Exception exception) {
                lastError = exception.getClass().getSimpleName() + ": " + exception.getMessage();
                log.warn("[tianditu] key #{} 失败({}), 尝试下一把", idx + 1, exception.getMessage());
            }
        }
        throw new IllegalStateException("所有天地图 Key 均失败：" + lastError);
    }

    /** 带号池重试的 GET 文本请求 */
    private String getText(String pathAndQuery) {
        var keys = serverKeys();
        if (keys.isEmpty()) throw new IllegalStateException("天地图 Key 未配置。");
        String lastError = "";
        var start = Math.abs(cursor.get() % keys.size());
        for (int i = 0; i < keys.size(); i++) {
            var idx = (start + i) % keys.size();
            var key = keys.get(idx);
            var url = pathAndQuery.replace("&tk=", "&tk=" + key);
            try {
                var response = doGetText(url);
                rotate();
                return response;
            } catch (Exception exception) {
                lastError = exception.getClass().getSimpleName() + ": " + exception.getMessage();
                log.warn("[tianditu] key #{} 失败({}), 尝试下一把", idx + 1, exception.getMessage());
            }
        }
        throw new IllegalStateException("所有天地图 Key 均失败：" + lastError);
    }

    private String doGetText(String url) {
        var response = client().get()
                .uri(URI.create(url))
                .header("User-Agent", "curl/8.19.0")
                .header("Accept", "*/*")
                .retrieve()
                .body(String.class);
        return response == null ? "" : response;
    }

    private static String maskKey(String key) {
        if (key == null || key.length() < 8) return key == null ? "" : key;
        return key.substring(0, 4) + "****" + key.substring(key.length() - 4);
    }

    private static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }

    private static String escapeJson(String value) {
        return value.replace("\\", "\\\\").replace("\"", "\\\"");
    }

    private static Double parseDouble(Object value) {
        if (value == null || "".equals(value)) {
            return null;
        }
        try {
            return Double.parseDouble(String.valueOf(value));
        } catch (NumberFormatException exception) {
            return null;
        }
    }

    private static int intOr(Object value, int fallback) {
        var parsed = parseDouble(value);
        return parsed == null ? fallback : (int) Math.round(parsed);
    }

    private static String text(Object value) {
        return value == null ? "" : String.valueOf(value);
    }

    private static String firstNonEmpty(String... values) {
        for (var value : values) {
            if (value != null && !value.isEmpty()) {
                return value;
            }
        }
        return "";
    }
}
