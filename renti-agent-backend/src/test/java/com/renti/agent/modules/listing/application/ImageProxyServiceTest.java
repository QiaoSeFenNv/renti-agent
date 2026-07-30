package com.renti.agent.modules.listing.application;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;

import org.junit.jupiter.api.Test;

class ImageProxyServiceTest {

    @Test
    void shouldRejectHostsOutsideListingImageAllowlist() {
        assertThat(ImageProxyService.isRemoteHttpUrl("https://images.example.com/photo.jpg")).isFalse();
    }

    @Test
    void shouldRejectIntegerEncodedLoopbackAddress() {
        assertThat(ImageProxyService.isRemoteHttpUrl("http://2130706433/photo.jpg")).isFalse();
    }

    @Test
    void shouldAllowKnownListingImageHost() {
        assertThat(ImageProxyService.isRemoteHttpUrl("https://image1.ljcdn.com/photo.jpg")).isTrue();
    }

    /**
     * 六个在线源的图片 CDN 都必须在白名单里。2026-07-30 就是漏了魔方/冠寓/Wellcee 三个新源，
     * 代理对它们一律返回 400，页面上表现为「图片全部过期/裂开」，但图片地址本身完全正常。
     */
    @Test
    void shouldAllowEveryLiveSourceImageCdn() {
        assertThat(ImageProxyService.isRemoteHttpUrl("https://ke-image.ljcdn.com/lease-image/house/a.jpg")).isTrue();
        assertThat(ImageProxyService.isRemoteHttpUrl("https://imgpro.ziroom.com/a.jpg_C_800_600_Q90.jpg")).isTrue();
        assertThat(ImageProxyService.isRemoteHttpUrl("https://renter-file.52mf.com/store/a.png")).isTrue();
        assertThat(ImageProxyService.isRemoteHttpUrl("https://imgs.52mf.com.cn/a.png")).isTrue();
        assertThat(ImageProxyService.isRemoteHttpUrl("https://goyoo-assets.longfor.com/prod/CMS/a.jpg")).isTrue();
        assertThat(ImageProxyService.isRemoteHttpUrl("https://hp.wellcee.com/20260719/a.jpg")).isTrue();
        assertThat(ImageProxyService.isRemoteHttpUrl("https://image3.wellcee.com/20240925/a.jpg")).isTrue();
    }

    @Test
    void shouldSpoofRefererPerImageCdn() {
        assertThat(ImageProxyService.refererFor("https://ke-image.ljcdn.com/a.jpg")).isEqualTo("https://sh.lianjia.com/");
        assertThat(ImageProxyService.refererFor("https://imgpro.ziroom.com/a.jpg")).isEqualTo("https://sh.ziroom.com/");
        assertThat(ImageProxyService.refererFor("https://renter-file.52mf.com/a.png")).isEqualTo("https://www.52mf.com/");
        assertThat(ImageProxyService.refererFor("https://goyoo-assets.longfor.com/a.jpg"))
                .isEqualTo("https://www.iguanyu.com/");
        assertThat(ImageProxyService.refererFor("https://hp.wellcee.com/a.jpg")).isEqualTo("https://www.wellcee.com/");
    }

    @Test
    void shouldRejectRetiredSourceImageHosts() {
        // 房天下等已下线源的 CDN 不再放行，避免白名单无限膨胀
        assertThat(ImageProxyService.isRemoteHttpUrl("https://cdnsfb.soufunimg.com/viewimage/a.jpg")).isFalse();
    }

    @Test
    void shouldRejectRedirectFromAllowedHostToLoopback() {
        var current = URI.create("https://image1.ljcdn.com/photo.jpg");

        assertThat(ImageProxyService.isAllowedRedirect(current, "/large/photo.jpg")).isTrue();
        assertThat(ImageProxyService.isAllowedRedirect(current, "http://127.0.0.1/internal")).isFalse();
    }
}
