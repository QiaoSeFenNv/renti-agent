package com.renti.agent.modules.ingestion.domain;

import java.net.URI;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/** 采集房源的统一发布门槛。未通过任一硬性校验的候选都不得发布。 */
public final class ListingQualityPolicy {

    public static final int MIN_IMAGE_COUNT = 4;
    public static final int MIN_RENT_PRICE = 500;
    public static final int MAX_RENT_PRICE = 200_000;
    public static final int MIN_AREA_SQM = 5;
    public static final int MAX_AREA_SQM = 1_000;

    private static final Map<String, Set<String>> PROVIDER_HOSTS = Map.of(
            "beike", Set.of("ke.com"),
            "fang", Set.of("fang.com"),
            "lianjia", Set.of("lianjia.com"),
            "ziroom", Set.of("ziroom.com"));

    private static final Map<String, CoordinateBounds> CITY_BOUNDS = Map.of(
            "上海", new CoordinateBounds(120.80, 122.20, 30.60, 31.90),
            "上海市", new CoordinateBounds(120.80, 122.20, 30.60, 31.90));

    private static final Set<String> ZIROOM_PROPERTY_IMAGE_HOSTS = Set.of(
            "imgpro.ziroom.com", "resbimg.ziroom.com");
    private static final Pattern ZIROOM_PROPERTY_RENDITION = Pattern.compile(
            "_C_(\\d{3,4})_(\\d{3,4})_Q\\d+", Pattern.CASE_INSENSITIVE);

    private ListingQualityPolicy() {
    }

    public static Map<String, Object> evaluate(Map<String, Object> listing) {
        var missing = ListingNormalizer.REQUIRED_FIELDS.stream()
                .filter(field -> ListingNormalizer.isEmpty(listing.get(field)))
                .toList();
        var blockingReasons = new ArrayList<String>();

        var provider = ListingNormalizer.cleanText(listing.get("provider"), 80)
                .toLowerCase(Locale.ROOT);
        var trustedHosts = PROVIDER_HOSTS.get(provider);
        if (trustedHosts == null) {
            blockingReasons.add("来源渠道不受信任");
        }

        var sourceUri = httpUri(ListingNormalizer.cleanText(listing.get("sourceUrl"), 2_000));
        if (sourceUri == null || sourceUri.getPath() == null || sourceUri.getPath().isBlank()
                || "/".equals(sourceUri.getPath())) {
            blockingReasons.add("来源链接无效");
        } else if (trustedHosts != null && trustedHosts.stream().noneMatch(host -> hostMatches(sourceUri, host))) {
            blockingReasons.add("来源链接与渠道不匹配");
        }

        int validImageCount = validImageCount(provider, listing.get("images"));
        if (validImageCount < MIN_IMAGE_COUNT) {
            blockingReasons.add("有效图片少于 " + MIN_IMAGE_COUNT + " 张");
        }

        var city = ListingNormalizer.cleanText(listing.get("city"), 40);
        var longitude = ListingNormalizer.floatFrom(listing.get("longitude"));
        var latitude = ListingNormalizer.floatFrom(listing.get("latitude"));
        var bounds = CITY_BOUNDS.get(city);
        if (bounds == null) {
            blockingReasons.add("城市尚未配置坐标范围");
        } else if (!ListingNormalizer.isEmpty(longitude) && !ListingNormalizer.isEmpty(latitude)
                && !bounds.contains(longitude, latitude)) {
            blockingReasons.add("坐标不在城市范围内");
        }

        int rentPrice = ListingNormalizer.intFrom(listing.get("rentPrice"));
        if (rentPrice > 0 && (rentPrice < MIN_RENT_PRICE || rentPrice > MAX_RENT_PRICE)) {
            blockingReasons.add("租金超出合理范围");
        }

        int areaSqm = ListingNormalizer.intFrom(listing.get("areaSqm"));
        if (areaSqm > 0 && (areaSqm < MIN_AREA_SQM || areaSqm > MAX_AREA_SQM)) {
            blockingReasons.add("面积超出合理范围");
        }

        var quality = new LinkedHashMap<String, Object>();
        quality.put("publishable", missing.isEmpty() && blockingReasons.isEmpty());
        quality.put("missingFields", missing);
        quality.put("blockingReasons", List.copyOf(blockingReasons));
        quality.put("warnings", List.copyOf(blockingReasons));
        quality.put("validImageCount", validImageCount);
        quality.put("score", Math.max(0, 100 - missing.size() * 14 - blockingReasons.size() * 10));
        return quality;
    }

    private static int validImageCount(String provider, Object value) {
        if (!(value instanceof List<?> images)) {
            return 0;
        }
        var distinct = new HashSet<String>();
        for (var image : images) {
            var url = ListingNormalizer.cleanImageUrl(image);
            if (isListingImageUrl(provider, url)) {
                distinct.add(imageIdentity(provider, url));
            }
        }
        return distinct.size();
    }

    /** 自如详情页会混入品牌图、头像和控件图；只认官网真实相册衍生图及 VR 场景帧。 */
    public static boolean isListingImageUrl(String provider, String value) {
        var uri = httpUri(value);
        if (uri == null) {
            return false;
        }
        if (!"ziroom".equalsIgnoreCase(ListingNormalizer.cleanText(provider, 80))) {
            return true;
        }
        var host = uri.getHost().toLowerCase(Locale.ROOT);
        var path = uri.getPath() == null ? "" : uri.getPath();
        if ("vr.ziroom.com".equals(host)) {
            return path.contains("/realsee_edit/media_files/");
        }
        return ZIROOM_PROPERTY_IMAGE_HOSTS.contains(host)
                && ZIROOM_PROPERTY_RENDITION.matcher(path).find();
    }

    static String imageIdentity(String provider, String value) {
        var uri = httpUri(value);
        if (uri == null) {
            return "";
        }
        if (!"ziroom".equalsIgnoreCase(ListingNormalizer.cleanText(provider, 80))) {
            return uri.normalize().toString();
        }
        var path = uri.getPath() == null ? "" : uri.getPath();
        var matcher = ZIROOM_PROPERTY_RENDITION.matcher(path);
        if (matcher.find()) {
            path = path.substring(0, matcher.start());
        }
        return uri.getHost().toLowerCase(Locale.ROOT) + path;
    }

    static int imageVariantPixels(String value) {
        var uri = httpUri(value);
        if (uri == null || uri.getPath() == null) {
            return 0;
        }
        var matcher = ZIROOM_PROPERTY_RENDITION.matcher(uri.getPath());
        return matcher.find() ? Integer.parseInt(matcher.group(1)) * Integer.parseInt(matcher.group(2)) : 0;
    }

    private static URI httpUri(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        try {
            var uri = URI.create(value.trim());
            var scheme = uri.getScheme();
            if (scheme == null || uri.getHost() == null
                    || !("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme))) {
                return null;
            }
            return uri;
        } catch (IllegalArgumentException exception) {
            return null;
        }
    }

    private static boolean hostMatches(URI uri, String expectedHost) {
        var host = uri.getHost().toLowerCase(Locale.ROOT);
        return host.equals(expectedHost) || host.endsWith("." + expectedHost);
    }

    private record CoordinateBounds(double minLongitude, double maxLongitude,
                                    double minLatitude, double maxLatitude) {
        private boolean contains(double longitude, double latitude) {
            return Double.isFinite(longitude) && Double.isFinite(latitude)
                    && longitude >= minLongitude && longitude <= maxLongitude
                    && latitude >= minLatitude && latitude <= maxLatitude;
        }
    }
}
