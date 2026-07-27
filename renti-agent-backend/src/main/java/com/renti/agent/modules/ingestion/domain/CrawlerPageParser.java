package com.renti.agent.modules.ingestion.domain;

import java.net.URI;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 公开列表页解析工具：移植旧 listing_crawlers.py 的正则解析
 * （链家卡片、户型/面积/图片/地址提取、HTML 清洗）。
 */
public final class CrawlerPageParser {

    private static final Pattern LIANJIA_CARD_PATTERN = Pattern.compile(
            "<div\\s+class=\"content__list--item\"[\\s\\S]*?"
                    + "(?=<div\\s+class=\"content__list--item\"|<div\\s+class=\"content__pg\"|$)");
    private static final Pattern ANCHOR_PATTERN = Pattern.compile("<a[^>]*>([\\s\\S]*?)</a>");
    private static final Pattern IMG_TAG_PATTERN = Pattern.compile("<img\\b[^>]*>");
    private static final Pattern RAW_IMAGE_URL_PATTERN = Pattern.compile(
            "https?://[^\"')\\s]+?\\.(?:jpg|jpeg|png|webp)(?:\\?[^\"')\\s]*)?", Pattern.CASE_INSENSITIVE);

    private CrawlerPageParser() {
    }

    // ---------- 详情页相册 ----------

    /** 房源图 CDN URL（主流租房站点白名单，避免混入经纪人头像/站点 logo） */
    private static final Pattern DETAIL_IMAGE_PATTERN = Pattern.compile(
            "https://(?:[\\w.-]*ljcdn\\.com/lease-image/[^\"'\\\\\\s)<>]+"
                    + "|[\\w.-]*(?:ziroomstatic|ziroom)\\.com/[^\"'\\\\\\s)<>]+\\.(?:jpg|jpeg|png|webp)[^\"'\\\\\\s)<>]*"
                    + "|[\\w.-]*58cdn\\.com\\.cn/[^\"'\\\\\\s)<>]+\\.(?:jpg|jpeg|png|webp)[^\"'\\\\\\s)<>]*"
                    + "|[\\w.-]*5i5j\\.com/[^\"'\\\\\\s)<>]+\\.(?:jpg|jpeg|png|webp)[^\"'\\\\\\s)<>]*"
                    + "|[\\w.-]*(?:soufunimg|fangimg|cdnsfb|yzwthouse|imgwcs\\d*)\\.(?:com|cn)/[^\"'\\\\\\s)<>]+\\.(?:jpg|jpeg|png|webp)[^\"'\\\\\\s)<>]*"
                    + "|[\\w.-]*(?:mofang|morefun|boyu|qk365)\\.com/[^\"'\\\\\\s)<>]+\\.(?:jpg|jpeg|png|webp)[^\"'\\\\\\s)<>]*)");
    private static final Pattern DETAIL_IMAGE_NOISE_PATTERN = Pattern.compile(
            "logo|icon|qr|code|avatar|static/images|default[_-]?img|placeholder|sprite|badge|watermark");

    /**
     * 详情页相册提取：从 HTML 全文正则抠可信租房 CDN 的图片 URL，
     * 按完整 URL 去重并经 upgradeImageUrl 提质，上限 15 张。
     */
    public static List<String> extractDetailImages(String html) {
        var result = new ArrayList<String>();
        var seenKeys = new java.util.HashSet<String>();
        var matcher = DETAIL_IMAGE_PATTERN.matcher(html == null ? "" : html);
        while (matcher.find() && result.size() < 15) {
            var url = matcher.group();
            if (DETAIL_IMAGE_NOISE_PATTERN.matcher(url).find()) {
                continue;
            }
            if (seenKeys.add(url)) {
                result.add(ListingNormalizer.upgradeImageUrl(url));
            }
        }
        return result;
    }

    // ---------- 链家 ----------

    public static List<Map<String, Object>> parseLianjiaPage(String html, String pageUrl) {
        var rows = new ArrayList<Map<String, Object>>();
        for (var card : findAll(LIANJIA_CARD_PATTERN, html)) {
            if (isUnavailableCard(card)) {
                continue;
            }
            var externalId = match(card, "data-house_code=\"([^\"]+)\"");
            var title = cleanHtml(match(card, "content__list--item--title[\\s\\S]*?<a[^>]*>([\\s\\S]*?)</a>"));
            var href = match(card, "content__list--item--title[\\s\\S]*?<a[^>]*href=\"([^\"]+)\"");
            var sourceUrl = href.isEmpty() ? pageUrl : urlJoin(pageUrl, href);
            var location = lianjiaLocationParts(card);
            var price = match(card, "content__list--item-price\">\\s*<em>([\\d.]+)</em>");
            var area = match(card, "([\\d.]+)\\s*㎡");
            var layout = layoutFromCard(card);
            var rentType = title.contains("·") ? title.split("·", 2)[0].trim() : "整租";
            var images = imageUrlsFromCard(card, pageUrl);
            var image = images.isEmpty() ? "" : images.get(0);
            var tags = new ArrayList<String>();
            for (var value : findAllGroups(Pattern.compile(
                    "<i class=\"content__item__tag[^\"]*\">([\\s\\S]*?)</i>"), card)) {
                tags.add(cleanHtml(value));
            }
            if (title.isEmpty() || location[2].isEmpty()) {
                continue;
            }
            rows.add(row(externalId, title, location[0], location[1], location[2], price, layout, area,
                    rentType, tags, sourceUrl, image, images, "lianjia", "lianjia_shanghai"));
        }
        return rows;
    }

    // ---------- 通用工具 ----------

    public static String cleanHtml(String value) {
        var text = (value == null ? "" : value).replaceAll("<[^>]+>", " ");
        text = unescapeHtml(text);
        return text.replaceAll("\\s+", " ").trim();
    }

    public static String match(String value, String pattern) {
        var matcher = Pattern.compile(pattern).matcher(value == null ? "" : value);
        return matcher.find() ? matcher.group(1).trim() : "";
    }

    public static String urlJoin(String baseUrl, String href) {
        try {
            return URI.create(baseUrl).resolve(unescapeHtml(href).trim()).toString();
        } catch (IllegalArgumentException exception) {
            return href;
        }
    }

    public static String unescapeHtml(String value) {
        return (value == null ? "" : value)
                .replace("&amp;", "&")
                .replace("&lt;", "<")
                .replace("&gt;", ">")
                .replace("&quot;", "\"")
                .replace("&#39;", "'")
                .replace("&nbsp;", " ");
    }

    static boolean isUnavailableCard(String card) {
        var text = cleanHtml(card);
        return text.contains("已出租") || text.contains("已租") || text.contains("已下架") || text.contains("已成交");
    }

    static String layoutFromCard(String card) {
        var des = match(card, "content__list--item--des\">([\\s\\S]*?)</p>");
        var plain = cleanHtml(des.isEmpty() ? card : des);
        var full = Pattern.compile("(\\d+)\\s*室\\s*(\\d+)\\s*厅\\s*(\\d+)\\s*卫").matcher(plain);
        if (full.find()) {
            return full.group(1) + "室" + full.group(2) + "厅" + full.group(3) + "卫";
        }
        var partial = Pattern.compile("(\\d+)\\s*室\\s*(\\d+)\\s*厅").matcher(plain);
        if (partial.find()) {
            return partial.group(1) + "室" + partial.group(2) + "厅";
        }
        var rooms = Pattern.compile("(\\d+)\\s*室").matcher(plain);
        if (rooms.find()) {
            return rooms.group(1) + "室";
        }
        return "";
    }

    static List<String> imageUrlsFromCard(String card, String pageUrl) {
        var urls = new ArrayList<String>();
        for (var tag : findAll(IMG_TAG_PATTERN, card)) {
            for (var attr : List.of("data-src", "data-original", "lazy_src", "src", "data-lazy")) {
                var value = match(tag, attr + "=\"([^\"]+)\"");
                if (!value.isEmpty()) {
                    urls.add(urlJoin(pageUrl, value));
                }
            }
        }
        var rawMatcher = RAW_IMAGE_URL_PATTERN.matcher(card);
        while (rawMatcher.find()) {
            urls.add(unescapeHtml(rawMatcher.group()));
        }
        var result = new ArrayList<String>();
        for (var url : urls) {
            var clean = url.trim();
            if (!clean.isEmpty() && !result.contains(clean)) {
                result.add(clean);
            }
            if (result.size() >= 12) {
                break;
            }
        }
        return result;
    }

    private static String[] lianjiaLocationParts(String card) {
        var des = match(card, "content__list--item--des\">([\\s\\S]*?)</p>");
        var anchors = anchorTexts(des);
        return new String[]{
                anchors.size() > 0 ? anchors.get(0) : "",
                anchors.size() > 1 ? anchors.get(1) : "",
                anchors.size() > 2 ? anchors.get(2) : ""};
    }

    private static List<String> anchorTexts(String html) {
        var result = new ArrayList<String>();
        for (var value : findAllGroups(ANCHOR_PATTERN, html == null ? "" : html)) {
            result.add(cleanHtml(value));
        }
        return result;
    }

    private static List<String> findAll(Pattern pattern, String value) {
        var result = new ArrayList<String>();
        Matcher matcher = pattern.matcher(value == null ? "" : value);
        while (matcher.find()) {
            result.add(matcher.group());
        }
        return result;
    }

    private static List<String> findAllGroups(Pattern pattern, String value) {
        var result = new ArrayList<String>();
        Matcher matcher = pattern.matcher(value == null ? "" : value);
        while (matcher.find()) {
            result.add(matcher.group(1));
        }
        return result;
    }

    private static Map<String, Object> row(String externalId, String title, String district, String businessArea,
                                           String community, String price, String layout, String area,
                                           String rentType, List<String> tags, String url, String image,
                                           List<String> images, String provider, String source) {
        var rowMap = new LinkedHashMap<String, Object>();
        rowMap.put("external_id", externalId);
        rowMap.put("title", title);
        rowMap.put("district", district);
        rowMap.put("business_area", businessArea);
        rowMap.put("community", community);
        rowMap.put("price", price);
        rowMap.put("layout", layout);
        rowMap.put("area", area);
        rowMap.put("rent_type", rentType);
        rowMap.put("nearest_metro", "待补充");
        rowMap.put("metro_distance_m", 999);
        rowMap.put("tags", tags);
        rowMap.put("url", url);
        rowMap.put("image", image);
        rowMap.put("images", images);
        rowMap.put("provider", provider);
        rowMap.put("source", source);
        return rowMap;
    }
}
