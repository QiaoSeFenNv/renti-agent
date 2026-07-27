package com.renti.agent.modules.ingestion.domain;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class CrawlerHttpFetcherTest {

    @Test
    void shouldParseCrawlerProxyAndAllowExplicitDirectMode() {
        var proxy = CrawlerHttpFetcher.resolveProxyAddress("http://127.0.0.1:7897");

        assertThat(proxy).isNotNull();
        assertThat(proxy.getHostString()).isEqualTo("127.0.0.1");
        assertThat(proxy.getPort()).isEqualTo(7897);
        assertThat(CrawlerHttpFetcher.resolveProxyAddress("off")).isNull();
    }
}
