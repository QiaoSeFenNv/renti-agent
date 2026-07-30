package com.renti.agent.modules.ingestion.domain;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * 房源规范化：移植旧 listing_ingestion.py 的 normalize_listing_candidate /
 * _quality_report / _listing_id / _dedupe_key 及其字段清洗工具。
 *
 * <p>规范化后的 payload 统一使用 camelCase 字段：
 * id/city/district/businessArea/community/title/longitude/latitude/rentPrice/layout/
 * areaSqm/rentType/nearestMetro/metroDistanceM/commuteMinutes/tags/riskTags/source/
 * updatedAt/sourceUrl/provider/externalId/image/images/raw。</p>
 */
public final class ListingNormalizer {

    public static final String DEFAULT_SOURCE_NAME = "manual_import";
    public static final String DEFAULT_PROVIDER = "manual";

    /** 图片 URL 最大长度（CDN 签名参数常超过 500，截断会导致裂图） */
    public static final int IMAGE_URL_LIMIT = 2048;

    /**
     * 发布必填字段（camelCase）。平台定位为「中转聚合」——只展示简介、详情跳原站，
     * 因此只强制卡片渲染与地图落点必需的字段；businessArea/community/layout/areaSqm/
     * rentType/地铁字段有就存、没有不拦（品牌公寓源常常拿不到）。
     */
    public static final List<String> REQUIRED_FIELDS = List.of(
            "city", "district", "title", "longitude", "latitude", "rentPrice");

    private static final Pattern NUMBER_PATTERN = Pattern.compile("\\d+(?:\\.\\d+)?");
    private static final Pattern LIST_SPLIT_PATTERN = Pattern.compile("[,，/、;；|]");
    private static final Pattern IMAGE_SPLIT_PATTERN = Pattern.compile("[\\n\\r,，;；|]+");

    private ListingNormalizer() {
    }

    /** 规范化候选结果 */
    public record Normalized(Map<String, Object> listing, Map<String, Object> quality, String dedupeKey,
                             String fingerprint) {
    }

    @SuppressWarnings("unchecked")
    public static Normalized normalize(Map<String, Object> raw, Map<String, String> context) {
        var ctx = context == null ? Map.<String, String>of() : context;
        var provider = cleanText(firstNonNull(first(raw, "provider"), ctx.get("provider"), DEFAULT_PROVIDER), 80);
        var sourceName = cleanText(firstNonNull(first(raw, "source", "source_name"), ctx.get("sourceName"), DEFAULT_SOURCE_NAME), 80);
        var city = cleanText(firstNonNull(first(raw, "city"), ctx.get("city"), "上海"), 40);
        var externalId = cleanText(first(raw, "external_id", "externalId", "id", "listing_id"), 120);
        var sourceUrl = cleanText(first(raw, "source_url", "sourceUrl", "url", "link"), 500);

        var district = cleanText(first(raw, "district", "行政区"), 40);
        var businessArea = cleanText(first(raw, "business_area", "businessArea", "商圈", "板块"), 80);
        var community = cleanText(first(raw, "community", "小区", "community_name"), 120);
        var title = cleanText(firstNonNull(first(raw, "title", "标题", "name"), community), 160);
        int rentPrice = intFrom(first(raw, "rent_price", "rentPrice", "price", "租金"));
        int areaSqm = intFrom(first(raw, "area_sqm", "areaSqm", "area", "面积"));
        Double longitude = floatFrom(first(raw, "longitude", "lng", "lon", "经度"));
        Double latitude = floatFrom(first(raw, "latitude", "lat", "纬度"));
        var layout = cleanText(first(raw, "layout", "户型", "room"), 40);
        var rentType = cleanText(firstNonNull(first(raw, "rent_type", "rentType", "出租方式"), "整租"), 40);
        var nearestMetro = cleanText(firstNonNull(first(raw, "nearest_metro", "nearestMetro", "metro", "地铁"), "待补充"), 80);
        int metroDistanceM = intFrom(first(raw, "metro_distance_m", "metroDistanceM", "metro_distance", "地铁距离"));
        int commuteMinutes = intFrom(first(raw, "commute_minutes", "commuteMinutes", "commute", "通勤"));
        var tags = listFrom(first(raw, "tags", "标签"));
        var riskTags = listFrom(first(raw, "risk_tags", "riskTags", "风险"));
        var updatedAt = dateText(first(raw, "updated_at", "updatedAt", "published_at", "发布时间"));
        var image = upgradeImageUrl(cleanImageUrl(first(raw, "image", "cover", "cover_url", "图片")));
        var imageCandidates = new ArrayList<String>();
        if (ListingQualityPolicy.isListingImageUrl(provider, image)) {
            imageCandidates.add(image);
        }
        imageCandidates.addAll(imageListFromSource(raw).stream()
                .map(ListingNormalizer::upgradeImageUrl)
                .filter(url -> ListingQualityPolicy.isListingImageUrl(provider, url))
                .toList());
        var images = dedupeListingImages(provider, imageCandidates);
        image = images.isEmpty() ? "" : images.get(0);

        var listingId = listingId(provider, externalId, sourceUrl, community, title, rentPrice, layout, areaSqm);
        var listing = new LinkedHashMap<String, Object>();
        listing.put("id", listingId);
        listing.put("city", city);
        listing.put("district", district);
        listing.put("businessArea", businessArea);
        listing.put("community", community);
        listing.put("title", title);
        listing.put("longitude", longitude);
        listing.put("latitude", latitude);
        listing.put("rentPrice", rentPrice);
        listing.put("layout", layout);
        listing.put("areaSqm", areaSqm);
        listing.put("rentType", rentType);
        listing.put("nearestMetro", nearestMetro);
        listing.put("metroDistanceM", metroDistanceM == 0 ? 999 : metroDistanceM);
        listing.put("commuteMinutes", commuteMinutes == 0 ? 45 : commuteMinutes);
        listing.put("tags", tags);
        listing.put("riskTags", riskTags);
        listing.put("source", sourceName);
        listing.put("updatedAt", updatedAt);
        listing.put("sourceUrl", sourceUrl);
        listing.put("provider", provider);
        listing.put("externalId", externalId);
        listing.put("image", image);
        listing.put("images", images);
        listing.put("raw", raw);

        var fingerprint = fingerprint(community, layout, rentPrice, areaSqm, longitude, latitude);
        listing.put("fingerprint", fingerprint);

        return new Normalized(
                listing,
                qualityReport(listing),
                dedupeKey(provider, externalId, sourceUrl, community, title, rentPrice, layout, areaSqm),
                fingerprint);
    }

    /** 严格质量报告：所有发布入口均以 publishable 为唯一准入结果。 */
    public static Map<String, Object> qualityReport(Map<String, Object> listing) {
        return ListingQualityPolicy.evaluate(listing);
    }

    /** 房源业务 ID：sh-{provider-slug}-{sha1[:12]}（对齐旧 _listing_id） */
    public static String listingId(String provider, String externalId, String sourceUrl,
                                   String community, String title, int rentPrice, String layout, int areaSqm) {
        var raw = !externalId.isEmpty() ? externalId
                : !sourceUrl.isEmpty() ? sourceUrl
                : community + ":" + title + ":" + rentPrice + ":" + layout + ":" + areaSqm;
        var slug = slug(provider.isEmpty() ? DEFAULT_PROVIDER : provider);
        return "sh-" + slug + "-" + sha1Hex(raw).substring(0, 12);
    }

    /** 去重键：external_id > source_url > 组合字段，sha256（对齐旧 _dedupe_key） */
    public static String dedupeKey(String provider, String externalId, String sourceUrl,
                                   String community, String title, int rentPrice, String layout, int areaSqm) {
        String raw;
        if (!externalId.isEmpty()) {
            raw = provider + "|external_id|" + externalId;
        } else if (!sourceUrl.isEmpty()) {
            raw = provider + "|source_url|" + sourceUrl;
        } else {
            raw = String.join("|", provider, community, title, String.valueOf(rentPrice), layout, String.valueOf(areaSqm));
        }
        return sha256Hex(raw);
    }

    /**
     * 物理房源指纹（与 provider 无关）：用于跨源去重——同一套房子在贝壳/链家/安居客上被识别为同一物理房源。
     * 组成：小区 + 户型 + 面积档（就近 5㎡）+ 租金档（就近 100 元）+ 坐标格（geohash≈150m）。
     * 小区为空时返回空串（不参与跨源合并，避免误合并信息不全的房源）。
     */
    public static String fingerprint(String community, String layout, int rentPrice, int areaSqm,
                                     Double longitude, Double latitude) {
        var comm = community == null ? "" : community.replaceAll("\\s+", "");
        if (comm.isEmpty()) {
            return "";
        }
        int areaBucket = areaSqm <= 0 ? 0 : Math.round(areaSqm / 5.0f) * 5;
        int rentBucket = rentPrice <= 0 ? 0 : Math.round(rentPrice / 100.0f) * 100;
        var geoCell = geoCell(longitude, latitude);
        var raw = String.join("|", comm, layout == null ? "" : layout,
                String.valueOf(areaBucket), String.valueOf(rentBucket), geoCell);
        return sha256Hex(raw);
    }

    /** 坐标网格：经纬度各截断到 0.002°（≈150-220m），容忍不同源坐标的细微差异；无坐标返回空串。 */
    private static String geoCell(Double longitude, Double latitude) {
        if (longitude == null || latitude == null || longitude == 0.0 || latitude == 0.0) {
            return "";
        }
        long lonCell = Math.round(longitude / 0.002);
        long latCell = Math.round(latitude / 0.002);
        return lonCell + "," + latCell;
    }

    public static boolean isEmpty(Object value) {
        if (value == null || "".equals(value)) {
            return true;
        }
        return value instanceof Number number && number.doubleValue() == 0.0;
    }

    /** 取第一个非空键值（对齐旧 _first） */
    public static Object first(Map<String, Object> source, String... keys) {
        for (var key : keys) {
            if (!source.containsKey(key)) {
                continue;
            }
            var value = source.get(key);
            if (value != null && !"".equals(value)) {
                return value;
            }
        }
        return null;
    }

    /** 文本清洗（对齐旧 _clean_text：falsy 归空串、strip、截断） */
    public static String cleanText(Object value, int limit) {
        if (value == null || Boolean.FALSE.equals(value)
                || (value instanceof Number number && number.doubleValue() == 0.0)) {
            return "";
        }
        var text = stringOf(value).trim();
        return text.length() > limit ? text.substring(0, limit) : text;
    }

    /** 整数提取：去千分位后取首个数字（对齐旧 _int_from） */
    public static int intFrom(Object value) {
        if (value == null || "".equals(value)) {
            return 0;
        }
        var text = stringOf(value).replace(",", "");
        var matcher = NUMBER_PATTERN.matcher(text);
        if (!matcher.find()) {
            return 0;
        }
        return (int) Double.parseDouble(matcher.group());
    }

    /** 浮点解析（对齐旧 _float_from） */
    public static Double floatFrom(Object value) {
        if (value == null || "".equals(value)) {
            return null;
        }
        if (value instanceof Number number) {
            return number.doubleValue();
        }
        try {
            return Double.parseDouble(String.valueOf(value).trim());
        } catch (NumberFormatException exception) {
            return null;
        }
    }

    /** 标签列表解析（对齐旧 _list_from） */
    public static List<String> listFrom(Object value) {
        var result = new ArrayList<String>();
        if (value instanceof List<?> list) {
            for (var item : list) {
                var cleaned = cleanText(item, 40);
                if (!cleaned.isEmpty()) {
                    result.add(cleaned);
                }
            }
        } else if (value instanceof String text) {
            for (var part : LIST_SPLIT_PATTERN.split(text)) {
                var cleaned = cleanText(part, 40);
                if (!cleaned.isEmpty()) {
                    result.add(cleaned);
                }
            }
        }
        return result;
    }

    /** 贝壳/链家 CDN 的卡片缩略档，换成同一套渲染里可用的大图档。 */
    private static final String LJCDN_LARGE_RENDITION = ".780x439.jpg";
    /** 冠寓 OSS 的卡片档：原图 4-6MB，压到 s_1080 约 340KB。 */
    private static final String GUANYU_CARD_RENDITION = "?x-oss-process=image/resize,s_1080/interlace,1/format,jpg";

    /**
     * CDN 缩略图 → 大图（实测有效，2026-07）：
     * 链家/贝壳 ljcdn 把末尾 .NNNxNNN.jpg 尺寸档换成 .780x439.jpg（列表页给的 .280x210.jpg 只有 13KB；
     * 直接去掉尺寸档在 /lease-image/ 可用，但 /110000-inspection/ 会 403，故统一换档而非剥离）；
     * 魔方 renter-file 去掉末尾 _qNN 压缩档即原图（与 pictureList.originPic 一致）；
     * 冠寓 OSS 原图 4-6MB、卡片用不上，补上 s_1080 缩放档（已带处理参数的原样保留）。
     * 其余域名原样返回。
     */
    public static String upgradeImageUrl(String url) {
        if (url == null || url.isEmpty()) {
            return url;
        }
        if (url.contains("ljcdn.com/")) {
            return url.replaceFirst("\\.\\d{2,4}x\\d{2,4}\\.(?:jpg|jpeg|png|webp)$", LJCDN_LARGE_RENDITION);
        }
        if (url.contains("renter-file.52mf.com/")) {
            return url.replaceFirst("_q\\d+$", "");
        }
        if (url.contains("goyoo-assets.longfor.com/") && !url.contains("x-oss-process=")) {
            return url + GUANYU_CARD_RENDITION;
        }
        return url;
    }

    /** 图片 URL 专用清洗：允许更长的签名参数，避免 500 截断导致裂图 */
    public static String cleanImageUrl(Object value) {
        return cleanText(value, IMAGE_URL_LIMIT);
    }

    /** 图片列表提取（对齐旧 _image_list_from_source，含中英文别名键） */
    public static List<String> imageListFromSource(Map<String, Object> source) {
        var values = new ArrayList<String>();
        for (var key : List.of("images", "image_urls", "imageUrls", "photos", "gallery", "图片列表")) {
            if (source.containsKey(key)) {
                values.addAll(imageValuesFrom(source.get(key), true));
            }
        }
        for (var key : List.of("image", "cover", "cover_url", "coverUrl", "图片")) {
            if (source.containsKey(key)) {
                values.addAll(imageValuesFrom(source.get(key), false));
            }
        }
        return dedupeTextValues(values, 24, IMAGE_URL_LIMIT);
    }

    public static boolean hasImageListField(Map<String, Object> source) {
        return List.of("images", "image_urls", "imageUrls", "photos", "gallery", "图片列表").stream()
                .anyMatch(source::containsKey);
    }

    @SuppressWarnings("unchecked")
    private static List<String> imageValuesFrom(Object value, boolean splitText) {
        var result = new ArrayList<String>();
        if (value instanceof List<?> list) {
            for (var item : list) {
                result.addAll(imageValuesFrom(item, false));
            }
        } else if (value instanceof Map<?, ?> map) {
            result.addAll(imageValuesFrom(
                    first((Map<String, Object>) map, "url", "src", "href", "image", "cover"),
                    false));
        } else if (value instanceof String text) {
            var parts = splitText ? IMAGE_SPLIT_PATTERN.split(text) : new String[]{text};
            for (var part : parts) {
                var cleaned = cleanImageUrl(part);
                if (!cleaned.isEmpty()) {
                    result.add(cleaned);
                }
            }
        }
        return result;
    }

    /** 去重保序（对齐旧 _dedupe_text_values） */
    public static List<String> dedupeTextValues(List<String> values, Integer limit, int textLimit) {
        var result = new ArrayList<String>();
        for (var value : values) {
            var cleaned = cleanText(value, textLimit);
            if (!cleaned.isEmpty() && !result.contains(cleaned)) {
                result.add(cleaned);
            }
            if (limit != null && result.size() >= limit) {
                break;
            }
        }
        return result;
    }

    private static ArrayList<String> dedupeListingImages(String provider, List<String> values) {
        var result = new ArrayList<String>();
        var positions = new LinkedHashMap<String, Integer>();
        for (var value : values) {
            var identity = ListingQualityPolicy.imageIdentity(provider, value);
            if (identity.isEmpty()) {
                continue;
            }
            var existingIndex = positions.get(identity);
            if (existingIndex == null) {
                positions.put(identity, result.size());
                result.add(value);
            } else if (ListingQualityPolicy.imageVariantPixels(value)
                    > ListingQualityPolicy.imageVariantPixels(result.get(existingIndex))) {
                result.set(existingIndex, value);
            }
            if (result.size() >= 24) {
                break;
            }
        }
        return result;
    }

    public static String dateText(Object value) {
        var cleaned = cleanText(value, 40);
        return cleaned.isEmpty() ? today() : cleaned;
    }

    public static String today() {
        return LocalDate.now(ZoneOffset.UTC).toString();
    }

    /** 简易 slug（对齐旧 _slug：非字母数字转 -，压缩、去首尾、限 32） */
    public static String slug(String value) {
        var raw = value.toLowerCase().trim();
        var builder = new StringBuilder();
        for (var ch : raw.toCharArray()) {
            builder.append(Character.isLetterOrDigit(ch) ? ch : '-');
        }
        var result = builder.toString();
        while (result.contains("--")) {
            result = result.replace("--", "-");
        }
        result = result.replaceAll("^-+|-+$", "");
        if (result.length() > 32) {
            result = result.substring(0, 32);
        }
        return result.isEmpty() ? "source" : result;
    }

    public static String sha1Hex(String value) {
        return digestHex("SHA-1", value);
    }

    public static String sha256Hex(String value) {
        return digestHex("SHA-256", value);
    }

    private static String digestHex(String algorithm, String value) {
        try {
            var digest = MessageDigest.getInstance(algorithm);
            return HexFormat.of().formatHex(digest.digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception exception) {
            throw new IllegalStateException("摘要算法不可用: " + algorithm, exception);
        }
    }

    /** Python 风格 str()：浮点整数值输出如 121.0，避免与旧行为偏差过大即可 */
    private static String stringOf(Object value) {
        if (value instanceof Double d && d == Math.floor(d) && !d.isInfinite()) {
            return d.doubleValue() == d.longValue() ? String.valueOf(d.longValue()) + ".0" : String.valueOf(d);
        }
        return String.valueOf(value);
    }

    private static Object firstNonNull(Object... values) {
        for (var value : values) {
            if (value != null && !"".equals(value)) {
                return value;
            }
        }
        return null;
    }
}
