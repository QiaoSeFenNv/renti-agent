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

/**
 * 采集房源的统一发布门槛。未通过任一硬性校验的候选都不得发布。
 *
 * <p>平台是「中转聚合」：只展示简介、详情跳原站，因此门槛只卡卡片能渲染、地图能落点、
 * 图片确实是房源实拍这三件事。字段完整度由 {@link ListingNormalizer#REQUIRED_FIELDS} 决定。</p>
 */
public final class ListingQualityPolicy {

    /** 中转卡片只需要一张真实房源图；宁缺毋滥由 {@link #IMAGE_RULES} 的域名白名单保证。 */
    public static final int MIN_IMAGE_COUNT = 1;
    public static final int MIN_RENT_PRICE = 500;
    public static final int MAX_RENT_PRICE = 200_000;
    public static final int MIN_AREA_SQM = 5;
    public static final int MAX_AREA_SQM = 1_000;

    /** 来源链接必须落在渠道自己的域名下（链家房源的规范链接由贝壳接口给出，故两者互认）。 */
    private static final Map<String, Set<String>> PROVIDER_HOSTS = Map.of(
            "beike", Set.of("ke.com", "lianjia.com"),
            "lianjia", Set.of("lianjia.com", "ke.com"),
            "ziroom", Set.of("ziroom.com"),
            "mofang", Set.of("52mf.com"),
            "guanyu", Set.of("iguanyu.com"),
            "wellcee", Set.of("wellcee.com"));

    private static final Map<String, CoordinateBounds> CITY_BOUNDS = Map.ofEntries(
            Map.entry("上海", new CoordinateBounds(120.80, 122.20, 30.60, 31.90)),
            Map.entry("上海市", new CoordinateBounds(120.80, 122.20, 30.60, 31.90)),
            Map.entry("福州", new CoordinateBounds(118.60, 120.20, 25.10, 26.80)),
            Map.entry("福州市", new CoordinateBounds(118.60, 120.20, 25.10, 26.80)),
            Map.entry("北京", new CoordinateBounds(115.30, 117.60, 39.30, 41.10)),
            Map.entry("北京市", new CoordinateBounds(115.30, 117.60, 39.30, 41.10)),
            Map.entry("深圳", new CoordinateBounds(113.60, 114.80, 22.30, 22.95)),
            Map.entry("深圳市", new CoordinateBounds(113.60, 114.80, 22.30, 22.95)),
            Map.entry("广州", new CoordinateBounds(112.80, 114.20, 22.50, 23.95)),
            Map.entry("广州市", new CoordinateBounds(112.80, 114.20, 22.50, 23.95)),
            Map.entry("成都", new CoordinateBounds(102.90, 105.00, 30.00, 31.50)),
            Map.entry("成都市", new CoordinateBounds(102.90, 105.00, 30.00, 31.50)));

    private static final Pattern ZIROOM_PROPERTY_RENDITION = Pattern.compile(
            "_C_(\\d{3,4})_(\\d{3,4})_Q\\d+", Pattern.CASE_INSENSITIVE);
    /** 魔方图片按 CDN 后缀出多档（原图 / _q50 压缩图），去重时归一到同一张。 */
    private static final Pattern MOFANG_RENDITION = Pattern.compile("_q\\d+$", Pattern.CASE_INSENSITIVE);

    /**
     * 按渠道的房源图判定规则：每个源的图片 CDN 上既有房源实拍，也混着品牌 logo、标签图标、
     * 头像和占位图。只认白名单主机 + 房源相册路径，其余一律不计入有效图。
     *
     * @param hosts    该渠道存放房源实拍的图片主机
     * @param pathMust 路径必须包含的片段（空表示不限）
     * @param pathDeny 命中即判定为非房源图的路径片段
     */
    private record ImageRule(Set<String> hosts, List<String> pathMust, List<String> pathDeny) {
        private boolean accepts(URI uri) {
            var host = uri.getHost().toLowerCase(Locale.ROOT);
            if (!hosts.contains(host)) {
                return false;
            }
            var path = uri.getPath() == null ? "" : uri.getPath().toLowerCase(Locale.ROOT);
            if (pathDeny.stream().anyMatch(path::contains)) {
                return false;
            }
            return pathMust.isEmpty() || pathMust.stream().anyMatch(path::contains);
        }
    }

    private static final Map<String, ImageRule> IMAGE_RULES = Map.of(
            // 房源图统一在 ke-image.ljcdn.com（/lease-image/ 贝壳优选、/rent-front-image/ 链家、/wanjia/ 公寓）；
            // 同名路径下的 image1.ljcdn.com 是列表页标签图标（~2KB），不在白名单内
            "beike", new ImageRule(Set.of("ke-image.ljcdn.com"), List.of(), List.of()),
            "lianjia", new ImageRule(Set.of("ke-image.ljcdn.com"), List.of(), List.of()),
            // 自如另有 VR 场景帧，房源相册衍生图带 _C_宽_高_Q 尺寸标记
            "ziroom", new ImageRule(Set.of("imgpro.ziroom.com", "resbimg.ziroom.com", "vr.ziroom.com"),
                    List.of(), List.of()),
            // renter-file.52mf.com/brand/ 是品牌 logo；imgs.52mf.com.cn 全是设施图标
            "mofang", new ImageRule(Set.of("renter-file.52mf.com"), List.of("/store/"), List.of("/brand/")),
            // s.longfor.com / s1.longfor.com 是站点素材，房源图走 OSS 资源桶
            "guanyu", new ImageRule(Set.of("goyoo-assets.longfor.com"), List.of(), List.of()),
            // hsp/static 是文章与站点素材，qnimg1 是用户头像；房源相册在 hp（新）与 imageN（旧房源）
            "wellcee", new ImageRule(
                    Set.of("hp.wellcee.com", "image1.wellcee.com", "image2.wellcee.com",
                            "image3.wellcee.com", "image4.wellcee.com", "image5.wellcee.com"),
                    List.of(), List.of()));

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

    /**
     * 是否为该渠道的真实房源图。各站图片 CDN 上混着品牌图、标签图标、头像和占位图，
     * 只认 {@link #IMAGE_RULES} 白名单；未登记的渠道一律不认，避免脏图进卡片。
     */
    public static boolean isListingImageUrl(String provider, String value) {
        var uri = httpUri(value);
        if (uri == null) {
            return false;
        }
        var key = ListingNormalizer.cleanText(provider, 80).toLowerCase(Locale.ROOT);
        var rule = IMAGE_RULES.get(key);
        if (rule == null || !rule.accepts(uri)) {
            return false;
        }
        if ("ziroom".equals(key)) {
            var path = uri.getPath() == null ? "" : uri.getPath();
            return "vr.ziroom.com".equals(uri.getHost().toLowerCase(Locale.ROOT))
                    ? path.contains("/realsee_edit/media_files/")
                    : ZIROOM_PROPERTY_RENDITION.matcher(path).find();
        }
        return true;
    }

    /** 同一张图的不同尺寸档归一为同一身份，避免「一张图当多张」凑数。 */
    static String imageIdentity(String provider, String value) {
        var uri = httpUri(value);
        if (uri == null) {
            return "";
        }
        var key = ListingNormalizer.cleanText(provider, 80).toLowerCase(Locale.ROOT);
        var path = uri.getPath() == null ? "" : uri.getPath();
        if ("ziroom".equals(key)) {
            var matcher = ZIROOM_PROPERTY_RENDITION.matcher(path);
            if (matcher.find()) {
                path = path.substring(0, matcher.start());
            }
        } else if ("mofang".equals(key)) {
            path = MOFANG_RENDITION.matcher(path).replaceFirst("");
        } else {
            return uri.normalize().toString();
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
