package com.renti.agent.modules.ingestion.domain;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

class ListingNormalizerTest {

    @Test
    void shouldPreserveCommaDelimitedCdnParametersInsideImageListItems() {
        var imageUrl = "https://ke-image.ljcdn.com/photo.jpg!m_fill,w_250,h_182,l_fbk,o_auto";

        var images = ListingNormalizer.imageListFromSource(Map.of("images", List.of(imageUrl)));

        assertThat(images).containsExactly(imageUrl);
    }

    @Test
    void shouldRemoveZiroomUiAssetsAndPromoteTheFirstPropertyPhoto() {
        var logo = "https://webimg.ziroom.com/8784bda4-3d5a-4f8b-9cee-bddd37f613c5.png";
        var firstPhoto = "https://imgpro.ziroom.com/room-1.jpg_C_800_600_Q90.jpg_C_800_600_Q90.webp";
        var secondPhoto = "https://imgpro.ziroom.com/room-2.jpeg_C_800_600_Q90.jpeg_C_800_600_Q90.webp";
        var vrPhoto = "https://vr.ziroom.com/vr/123/realsee_edit/media_files/room-3.jpg?imageMogr2/thumbnail/1024x";
        var fourthPhoto = "https://resbimg.ziroom.com/room-4.jpg_C_800_600_Q100.jpg";
        var raw = new LinkedHashMap<String, Object>();
        raw.put("provider", "ziroom");
        raw.put("source_url", "https://sh.ziroom.com/x/123.html");
        raw.put("image", logo);
        raw.put("images", List.of(
                logo,
                firstPhoto,
                "https://static8.ziroom.com/phoenix/pc/images/2019/vr.gif",
                secondPhoto,
                "https://image.ziroom.com/g2m1/M00/64/78/ChAFBluE_FaATtIRAAAoKZ4EKLY876.png",
                vrPhoto,
                "https://phpimg.ziroom.com/ab335b67-0b7b-4636-a3cc-c97df8b70925.png",
                fourthPhoto));

        var listing = ListingNormalizer.normalize(raw, Map.of()).listing();

        assertThat(listing.get("image")).isEqualTo(firstPhoto);
        assertThat(listing.get("images")).isEqualTo(List.of(firstPhoto, secondPhoto, vrPhoto, fourthPhoto));
    }

    @Test
    void shouldKeepZiroomCoverPositionWhileReplacingItsThumbnailWithTheLargeVariant() {
        var coverThumbnail = "https://imgpro.ziroom.com/cover.jpeg_C_380_285_Q80.jpeg_C_380_285_Q80.webp";
        var coverLarge = "https://imgpro.ziroom.com/cover.jpeg_C_800_600_Q90.jpeg_C_800_600_Q90.webp";
        var floorPlan = "https://imgpro.ziroom.com/floor.png_C_800_600_Q90.png_C_800_600_Q90.webp";
        var raw = new LinkedHashMap<String, Object>();
        raw.put("provider", "ziroom");
        raw.put("image", coverThumbnail);
        raw.put("images", List.of(coverThumbnail, floorPlan, coverLarge));

        var listing = ListingNormalizer.normalize(raw, Map.of()).listing();

        assertThat(listing.get("image")).isEqualTo(coverLarge);
        assertThat(listing.get("images")).isEqualTo(List.of(coverLarge, floorPlan));
    }

    @Test
    void shouldRejectListingWithFewerThanFourDistinctHttpImages() {
        var listing = validListing();
        listing.put("images", List.of(
                "https://img.example.com/1.jpg",
                "https://img.example.com/2.jpg",
                "https://img.example.com/3.jpg",
                "https://img.example.com/3.jpg",
                "data:image/jpeg;base64,AAAA"));

        var quality = ListingNormalizer.qualityReport(listing);

        assertThat(quality).containsEntry("publishable", false);
        assertThat(reasons(quality)).contains("有效图片少于 4 张");
    }

    @Test
    void shouldRejectNonHttpSourceUrl() {
        var listing = validListing();
        listing.put("sourceUrl", "javascript:alert(1)");

        var quality = ListingNormalizer.qualityReport(listing);

        assertThat(quality).containsEntry("publishable", false);
        assertThat(reasons(quality)).contains("来源链接无效");
    }

    @Test
    void shouldRejectSourceUrlThatDoesNotMatchProvider() {
        var listing = validListing();
        listing.put("sourceUrl", "https://sh.lianjia.com/zufang/123.html");

        var quality = ListingNormalizer.qualityReport(listing);

        assertThat(quality).containsEntry("publishable", false);
        assertThat(reasons(quality)).contains("来源链接与渠道不匹配");
    }

    @Test
    void shouldRejectUnsupportedProvider() {
        var listing = validListing();
        listing.put("provider", "manual");

        var quality = ListingNormalizer.qualityReport(listing);

        assertThat(quality).containsEntry("publishable", false);
        assertThat(reasons(quality)).contains("来源渠道不受信任");
    }

    @Test
    void shouldRejectCoordinatesOutsideConfiguredCityBounds() {
        var listing = validListing();
        listing.put("longitude", 118.0);

        var quality = ListingNormalizer.qualityReport(listing);

        assertThat(quality).containsEntry("publishable", false);
        assertThat(reasons(quality)).contains("坐标不在城市范围内");
    }

    @Test
    void shouldRejectUnreasonableRent() {
        var listing = validListing();
        listing.put("rentPrice", 300);

        var quality = ListingNormalizer.qualityReport(listing);

        assertThat(quality).containsEntry("publishable", false);
        assertThat(reasons(quality)).contains("租金超出合理范围");
    }

    @Test
    void shouldRejectUnreasonableArea() {
        var listing = validListing();
        listing.put("areaSqm", 1_500);

        var quality = ListingNormalizer.qualityReport(listing);

        assertThat(quality).containsEntry("publishable", false);
        assertThat(reasons(quality)).contains("面积超出合理范围");
    }

    @Test
    void shouldAcceptStrictListingFromEveryRetainedProvider() {
        var providerUrls = Map.of(
                "beike", "https://sh.zu.ke.com/zufang/123.html",
                "fang", "https://sh.zu.fang.com/chuzu/3_123_1.htm",
                "lianjia", "https://sh.lianjia.com/zufang/SH123.html",
                "ziroom", "https://sh.ziroom.com/x/123.html");

        providerUrls.forEach((provider, sourceUrl) -> {
            var listing = validListing();
            listing.put("provider", provider);
            listing.put("sourceUrl", sourceUrl);
            if ("ziroom".equals(provider)) {
                listing.put("images", ziroomPropertyImages());
            }

            var quality = ListingNormalizer.qualityReport(listing);

            assertThat(quality)
                    .as(provider)
                    .containsEntry("publishable", true);
            assertThat(reasons(quality)).as(provider).isEmpty();
        });
    }

    private static Map<String, Object> validListing() {
        var listing = new LinkedHashMap<String, Object>();
        listing.put("city", "上海");
        listing.put("district", "徐汇");
        listing.put("businessArea", "徐家汇");
        listing.put("community", "示例小区");
        listing.put("title", "徐家汇精装两居室");
        listing.put("longitude", 121.47);
        listing.put("latitude", 31.23);
        listing.put("rentPrice", 6_500);
        listing.put("layout", "2室1厅");
        listing.put("areaSqm", 60);
        listing.put("rentType", "整租");
        listing.put("provider", "beike");
        listing.put("sourceUrl", "https://sh.zu.ke.com/zufang/123.html");
        listing.put("images", List.of(
                "https://img.example.com/1.jpg",
                "https://img.example.com/2.jpg",
                "https://img.example.com/3.jpg",
                "https://img.example.com/4.jpg"));
        return listing;
    }

    private static List<String> ziroomPropertyImages() {
        return List.of(
                "https://imgpro.ziroom.com/1.jpg_C_800_600_Q90.jpg_C_800_600_Q90.webp",
                "https://imgpro.ziroom.com/2.jpeg_C_800_600_Q90.jpeg_C_800_600_Q90.webp",
                "https://resbimg.ziroom.com/3.jpg_C_800_600_Q100.jpg",
                "https://vr.ziroom.com/vr/123/realsee_edit/media_files/4.jpg");
    }

    @SuppressWarnings("unchecked")
    private static List<String> reasons(Map<String, Object> quality) {
        return new ArrayList<>((List<String>) quality.getOrDefault("blockingReasons", List.of()));
    }
}
