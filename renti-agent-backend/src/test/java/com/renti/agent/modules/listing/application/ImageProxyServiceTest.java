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

    @Test
    void shouldRejectRedirectFromAllowedHostToLoopback() {
        var current = URI.create("https://image1.ljcdn.com/photo.jpg");

        assertThat(ImageProxyService.isAllowedRedirect(current, "/large/photo.jpg")).isTrue();
        assertThat(ImageProxyService.isAllowedRedirect(current, "http://127.0.0.1/internal")).isFalse();
    }
}
