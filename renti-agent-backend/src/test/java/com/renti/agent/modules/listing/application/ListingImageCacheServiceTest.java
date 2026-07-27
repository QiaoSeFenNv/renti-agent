package com.renti.agent.modules.listing.application;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import com.renti.agent.modules.ingestion.domain.ListingNormalizer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class ListingImageCacheServiceTest {

    @TempDir
    Path cacheDir;

    @Test
    void shouldRefetchWhenCachedPayloadIsNotAnImage() throws Exception {
        var url = "https://image1.ljcdn.com/test/photo.jpg";
        var hash = ListingNormalizer.sha256Hex(url);
        Files.writeString(cacheDir.resolve(hash + ".img"), "<html>403 forbidden</html>", StandardCharsets.UTF_8);
        Files.writeString(cacheDir.resolve(hash + ".type"), "image/jpeg", StandardCharsets.UTF_8);

        var proxy = mock(ImageProxyService.class);
        var freshPayload = new byte[]{(byte) 0xff, (byte) 0xd8, (byte) 0xff, 0x01};
        when(proxy.fetch(url)).thenReturn(new ImageProxyService.FetchedImage(freshPayload, "image/jpeg"));
        var service = new ListingImageCacheService(proxy, cacheDir.toString());

        try {
            var image = service.fetchCached(url);

            assertThat(image.payload()).containsExactly(freshPayload);
            verify(proxy).fetch(url);
        } finally {
            service.shutdown();
        }
    }
}
