package com.renti.agent.infrastructure.client;

import java.time.Duration;

import org.apache.hc.client5.http.config.ConnectionConfig;
import org.apache.hc.client5.http.impl.classic.CloseableHttpClient;
import org.apache.hc.client5.http.impl.classic.HttpClientBuilder;
import org.apache.hc.client5.http.impl.io.PoolingHttpClientConnectionManager;
import org.apache.hc.client5.http.impl.io.PoolingHttpClientConnectionManagerBuilder;
import org.apache.hc.core5.http.HttpHost;
import org.apache.hc.core5.util.TimeValue;
import org.springframework.http.client.HttpComponentsClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

/**
 * RestClient 工厂：统一超时与可选 HTTP 代理（海外服务经 127.0.0.1:7897 出站）。
 * 直连场景复用共享连接池，消除每请求 TCP 握手开销。
 */
@Component
public class HttpClientFactory {

    /** 共享连接池（无代理），所有直连 RestClient 复用 */
    private final CloseableHttpClient pooledClient;

    public HttpClientFactory() {
        var connectionManager = PoolingHttpClientConnectionManagerBuilder.create()
                .setMaxConnTotal(100)
                .setMaxConnPerRoute(20)
                .setDefaultConnectionConfig(ConnectionConfig.custom()
                        .setTimeToLive(TimeValue.ofSeconds(60))
                        .build())
                .build();
        this.pooledClient = HttpClientBuilder.create()
                .setConnectionManager(connectionManager)
                .evictExpiredConnections()
                .evictIdleConnections(TimeValue.ofSeconds(30))
                .build();
    }

    /**
     * 构建 RestClient。
     *
     * @param baseUrl        目标服务根地址
     * @param proxyUrl       形如 http://127.0.0.1:7897，空串表示直连
     * @param timeoutSeconds 连接与读取超时
     */
    public RestClient create(String baseUrl, String proxyUrl, double timeoutSeconds) {
        var timeout = Duration.ofMillis((long) (timeoutSeconds * 1000));
        HttpComponentsClientHttpRequestFactory factory;
        if (proxyUrl != null && !proxyUrl.isBlank()) {
            var uri = java.net.URI.create(proxyUrl.trim());
            int port = uri.getPort() > 0 ? uri.getPort() : 80;
            var proxyClient = HttpClientBuilder.create()
                    .setProxy(new HttpHost(uri.getHost(), port))
                    .build();
            factory = new HttpComponentsClientHttpRequestFactory(proxyClient);
        } else {
            factory = new HttpComponentsClientHttpRequestFactory(pooledClient);
        }
        factory.setConnectTimeout(timeout);
        factory.setReadTimeout(timeout);
        return RestClient.builder()
                .baseUrl(baseUrl)
                .requestFactory(factory)
                .build();
    }
}