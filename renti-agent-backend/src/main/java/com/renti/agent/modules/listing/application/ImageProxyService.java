package com.renti.agent.modules.listing.application;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.ProxySelector;
import java.net.Socket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;

import com.renti.agent.common.exception.BusinessException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

/**
 * 房源图片代理：对齐旧 image_proxy.py。
 *
 * <p>仅允许公网 HTTP/HTTPS 地址（拒绝内网/环回/链路本地/组播 IP 与 localhost），
 * 响应体上限 4MB，校验 HTTP 2xx，非图片内容按魔数推断，主流租房 CDN 带 Referer 伪装。
 * 出站可经本地 HTTP 代理（默认 127.0.0.1:7897，与 Node 爬虫一致；设为 off/none/direct 关闭；
 * 配置的代理连不上时自动回源直连，生产无代理也能正常展示）。</p>
 */
@Slf4j
@Service
public class ImageProxyService {

    static final int MAX_IMAGE_BYTES = 4 * 1024 * 1024;
    private static final int MAX_REDIRECTS = 4;

    private static final String USER_AGENT =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                    + "AppleWebKit/537.36 (KHTML, like Gecko) "
                    + "Chrome/125.0 Safari/537.36";

    /**
     * 允许回源的图片主机后缀 —— 六个在线源的图片 CDN。新增采集源时**必须**同步这里，
     * 否则卡片会拿到 400，表现为「图片全部裂开/像是过期了」（2026-07-30 就是这么坏的：
     * 魔方/冠寓/Wellcee 三个新源没登记，图片地址本身完全正常）。
     */
    private static final List<String> ALLOWED_IMAGE_HOST_SUFFIXES = List.of(
            // 贝壳 / 链家
            "ljcdn.com", "ke.com", "lianjia.com",
            // 自如
            "ziroom.com", "ziroomstatic.com",
            // 魔方公寓（renter-file.52mf.com / imgs.52mf.com.cn）
            "52mf.com", "52mf.com.cn",
            // 龙湖冠寓（goyoo-assets.longfor.com）
            "longfor.com",
            // Wellcee（hp.wellcee.com / imageN.wellcee.com）
            "wellcee.com");

    private final com.renti.agent.modules.platform.application.IntegrationSettingsService integrationSettings;
    /** 当前生效的代理配置与对应客户端；配置变更时整体替换 */
    private volatile ProxyBinding binding;

    /** 一份代理配置 + 按它建好的客户端；source 用于判断配置是否变了 */
    private record ProxyBinding(String source, HttpClient httpClient, String description) {
    }

    public ImageProxyService(
            com.renti.agent.modules.platform.application.IntegrationSettingsService integrationSettings) {
        this.integrationSettings = integrationSettings;
    }

    /**
     * 取当前代理绑定：配置中心的 system.imageProxy 变了就重建客户端（改配置即时生效，无需重启）。
     * 探测代理进程未监听时本次绑定回源直连。
     */
    private ProxyBinding binding() {
        var configured = integrationSettings.system().imageProxy();
        var current = binding;
        if (current != null && current.source().equals(configured)) {
            return current;
        }
        synchronized (this) {
            if (binding != null && binding.source().equals(configured)) {
                return binding;
            }
            var proxyAddress = resolveProxyAddress(configured);
            if (proxyAddress != null && !proxyListening(proxyAddress)) {
                log.warn("配置的图片出站代理 {} 不可达，本次回源直连（生产无代理/本地关闭代理时正常）",
                        proxyAddress.getHostString() + ":" + proxyAddress.getPort());
                proxyAddress = null;
            }
            var builder = HttpClient.newBuilder()
                    .followRedirects(HttpClient.Redirect.NEVER)
                    .connectTimeout(Duration.ofSeconds(10));
            String description;
            if (proxyAddress != null) {
                builder.proxy(ProxySelector.of(proxyAddress));
                description = proxyAddress.getHostString() + ":" + proxyAddress.getPort();
                log.info("房源图片回源走 HTTP 代理：{}", description);
            } else {
                description = "direct";
                log.info("房源图片回源直连（未配置出站代理）");
            }
            binding = new ProxyBinding(configured, builder.build(), description);
            return binding;
        }
    }

    /** 探测代理进程是否真的在监听；连不上就回源直连，否则默认 127.0.0.1:7897 会连接拒绝 → 502 → 图片全裂。 */
    private static boolean proxyListening(InetSocketAddress address) {
        try (var socket = new Socket()) {
            socket.connect(address, 1500);
            return true;
        } catch (IOException exception) {
            log.debug("图片代理探测失败，回源直连：{} ({})", address, exception.getMessage());
            return false;
        }
    }

    /** 拉取远程图片，返回字节与 Content-Type；地址非法/内容非图片抛 400，网络/上游失败抛 502 */
    public FetchedImage fetch(String url) {
        var cleanUrl = url == null ? "" : url.trim();
        if (!isRemoteHttpUrl(cleanUrl)) {
            throw BusinessException.badRequest("图片地址必须是公网 HTTP/HTTPS URL。");
        }

        byte[] payload;
        String contentType;
        int status;
        var active = binding();
        var proxyDescription = active.description();
        var currentUri = URI.create(cleanUrl);
        try {
            int redirects = 0;
            while (true) {
                var request = HttpRequest.newBuilder(currentUri)
                        .timeout(Duration.ofSeconds(15))
                        .header("User-Agent", USER_AGENT)
                        .header("Accept", "image/avif,image/webp,image/png,image/jpeg,image/gif,image/*;q=0.8")
                        .header("Referer", refererFor(currentUri.toString()))
                        .GET()
                        .build();
                var response = active.httpClient().send(request, HttpResponse.BodyHandlers.ofInputStream());
                status = response.statusCode();
                if (isRedirectStatus(status)) {
                    response.body().close();
                    var location = response.headers().firstValue("Location").orElse("");
                    if (redirects >= MAX_REDIRECTS || !isAllowedRedirect(currentUri, location)) {
                        log.warn("Listing image unsafe/invalid redirect {} via {}: {} -> {}",
                                status, proxyDescription, currentUri, location);
                        throw BusinessException.upstream("房源图片源站返回了不安全或过多的重定向。");
                    }
                    currentUri = currentUri.resolve(location);
                    redirects++;
                    continue;
                }
                try (var body = response.body()) {
                    payload = body.readNBytes(MAX_IMAGE_BYTES + 1);
                }
                contentType = response.headers().firstValue("Content-Type").orElse("")
                        .split(";")[0].trim().toLowerCase();
                break;
            }
        } catch (IOException | InterruptedException exception) {
            if (exception instanceof InterruptedException) {
                Thread.currentThread().interrupt();
            }
            log.warn("Listing image fetch failed via {}: {} ({})",
                    proxyDescription, cleanUrl, exception.getMessage());
            throw BusinessException.upstream("房源图片暂时无法读取。");
        }

        if (status < 200 || status >= 300) {
            log.warn("Listing image non-2xx {} via {}: {}", status, proxyDescription, cleanUrl);
            throw BusinessException.upstream("房源图片源站返回 HTTP " + status + "。");
        }
        if (payload.length > MAX_IMAGE_BYTES) {
            throw BusinessException.badRequest("图片文件过大。");
        }
        contentType = normalizeContentType(contentType);
        var inferredContentType = inferContentType(payload);
        if (!inferredContentType.startsWith("image/")) {
            throw BusinessException.badRequest("远程地址未返回图片内容。");
        }
        if (!contentType.startsWith("image/") || !contentType.equals(inferredContentType)) {
            contentType = inferredContentType;
        }
        return new FetchedImage(payload, contentType);
    }

    static boolean isAllowedRedirect(URI currentUri, String location) {
        if (currentUri == null || location == null || location.isBlank()) {
            return false;
        }
        try {
            return isRemoteHttpUrl(currentUri.resolve(location).toString());
        } catch (IllegalArgumentException exception) {
            return false;
        }
    }

    private static boolean isRedirectStatus(int status) {
        return status == 301 || status == 302 || status == 303 || status == 307 || status == 308;
    }

    public record FetchedImage(byte[] payload, String contentType) {
    }

    static boolean isRemoteHttpUrl(String url) {
        URI uri;
        try {
            uri = URI.create(url);
        } catch (IllegalArgumentException exception) {
            return false;
        }
        var scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
        if (!scheme.equals("http") && !scheme.equals("https")) {
            return false;
        }
        var host = uri.getHost() == null ? "" : uri.getHost().trim().toLowerCase();
        return !host.isEmpty() && !isPrivateHost(host) && isAllowedImageHost(host);
    }

    private static boolean isAllowedImageHost(String host) {
        return ALLOWED_IMAGE_HOST_SUFFIXES.stream()
                .anyMatch(suffix -> host.equals(suffix) || host.endsWith("." + suffix));
    }

    static boolean isPrivateHost(String host) {
        var normalized = host.startsWith("[") && host.endsWith("]")
                ? host.substring(1, host.length() - 1) : host;
        if (normalized.equals("localhost") || normalized.endsWith(".localhost")) {
            return true;
        }
        if (normalized.contains(":")) {
            return isPrivateIpv6(normalized);
        }
        return isPrivateIpv4(normalized);
    }

    private static boolean isPrivateIpv4(String host) {
        var parts = host.split("\\.");
        if (parts.length != 4) {
            return false;
        }
        var octets = new int[4];
        for (int i = 0; i < 4; i++) {
            try {
                octets[i] = Integer.parseInt(parts[i]);
            } catch (NumberFormatException exception) {
                return false;
            }
            if (octets[i] < 0 || octets[i] > 255) {
                return false;
            }
        }
        int first = octets[0];
        int second = octets[1];
        return first == 0                                  // unspecified
                || first == 10                             // 10/8
                || first == 127                            // loopback
                || (first == 172 && second >= 16 && second <= 31)   // 172.16/12
                || (first == 192 && second == 168)         // 192.168/16
                || (first == 169 && second == 254)         // link-local
                || (first >= 224 && first <= 239);         // multicast
    }

    private static boolean isPrivateIpv6(String host) {
        var value = host.toLowerCase();
        return value.equals("::") || value.equals("::1")
                || value.startsWith("fe80") || value.startsWith("fc") || value.startsWith("fd")
                || value.startsWith("ff");
    }

    /**
     * 解析出站代理：off/none/direct/空串 → 直连；
     * 未显式配置时再读 HTTP(S)_PROXY 环境变量，最后默认 127.0.0.1:7897。
     */
    static InetSocketAddress resolveProxyAddress(String configured) {
        var raw = configured == null ? "" : configured.trim();
        if (raw.isEmpty()) {
            var env = firstNonBlank(System.getenv("HTTPS_PROXY"), System.getenv("HTTP_PROXY"),
                    System.getenv("https_proxy"), System.getenv("http_proxy"));
            raw = env == null || env.isBlank() ? "http://127.0.0.1:7897" : env.trim();
        }
        var lower = raw.toLowerCase();
        if (lower.equals("off") || lower.equals("none") || lower.equals("direct") || lower.equals("false")) {
            return null;
        }
        try {
            var uri = URI.create(raw.contains("://") ? raw : "http://" + raw);
            var host = uri.getHost();
            if (host == null || host.isBlank()) {
                return null;
            }
            int port = uri.getPort() > 0 ? uri.getPort() : 80;
            return new InetSocketAddress(host, port);
        } catch (Exception exception) {
            log.warn("无效的图片出站代理配置，改为直连：{} ({})", raw, exception.getMessage());
            return null;
        }
    }

    private static String firstNonBlank(String... values) {
        if (values == null) {
            return null;
        }
        for (var value : values) {
            if (value != null && !value.isBlank()) {
                return value;
            }
        }
        return null;
    }

    /** 部分 CDN 校验 Referer，按图片主机伪装成对应站点的页面来源。 */
    static String refererFor(String url) {
        var uri = URI.create(url);
        var host = uri.getHost() == null ? "" : uri.getHost().toLowerCase();
        if (host.endsWith("ljcdn.com") || host.endsWith("ke.com")) {
            return "https://sh.lianjia.com/";
        }
        if (host.contains("ziroom")) {
            return "https://sh.ziroom.com/";
        }
        if (host.endsWith("52mf.com") || host.endsWith("52mf.com.cn")) {
            return "https://www.52mf.com/";
        }
        if (host.endsWith("longfor.com")) {
            return "https://www.iguanyu.com/";
        }
        if (host.endsWith("wellcee.com")) {
            return "https://www.wellcee.com/";
        }
        return uri.getScheme() + "://" + uri.getRawAuthority() + "/";
    }

    private static String normalizeContentType(String contentType) {
        if (contentType == null || contentType.isBlank()) {
            return "";
        }
        if ("image/jpg".equals(contentType)) {
            return "image/jpeg";
        }
        return contentType;
    }

    static String inferContentType(byte[] payload) {
        if (startsWith(payload, new byte[]{(byte) 0xff, (byte) 0xd8, (byte) 0xff})) {
            return "image/jpeg";
        }
        if (startsWith(payload, new byte[]{(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'})) {
            return "image/png";
        }
        if (startsWith(payload, "GIF87a".getBytes()) || startsWith(payload, "GIF89a".getBytes())) {
            return "image/gif";
        }
        if (startsWith(payload, "RIFF".getBytes()) && matchesAt(payload, 8, "WEBP".getBytes())) {
            return "image/webp";
        }
        if (matchesAt(payload, 4, "ftypavif".getBytes()) || matchesAt(payload, 4, "ftypavis".getBytes())) {
            return "image/avif";
        }
        return "application/octet-stream";
    }

    private static boolean matchesAt(byte[] payload, int offset, byte[] expected) {
        if (offset < 0 || payload.length < offset + expected.length) {
            return false;
        }
        for (int index = 0; index < expected.length; index++) {
            if (payload[offset + index] != expected[index]) {
                return false;
            }
        }
        return true;
    }

    private static boolean startsWith(byte[] payload, byte[] prefix) {
        if (payload.length < prefix.length) {
            return false;
        }
        for (int i = 0; i < prefix.length; i++) {
            if (payload[i] != prefix[i]) {
                return false;
            }
        }
        return true;
    }
}
