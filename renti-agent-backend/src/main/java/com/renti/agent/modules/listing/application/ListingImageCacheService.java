package com.renti.agent.modules.listing.application;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import com.renti.agent.modules.ingestion.domain.ListingNormalizer;
import jakarta.annotation.PreDestroy;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

/**
 * 房源图片磁盘读穿缓存：key = sha256(url)，正文存 {hash}.img、Content-Type 存 {hash}.type。
 *
 * <p>动机：源站图片 URL 会随房源下架失效、防盗链策略随时收紧，纯 URL 存储会让历史房源变裂图。
 * 数据库仍只存源 URL（可溯源），磁盘仅为缓存层——首次代理访问落盘，之后直接读本地；
 * 候选发布时异步预热 cover+images，趁 URL 新鲜时把图片固化下来。缓存目录丢失可随时重建。</p>
 */
@Slf4j
@Service
public class ListingImageCacheService {

    private static final int PREWARM_LIMIT_PER_LISTING = 12;

    private final ImageProxyService imageProxyService;
    private final com.renti.agent.modules.platform.application.IntegrationSettingsService integrationSettings;
    /** 首次用到时按配置中心 system.imageCacheDir 解析并建目录；解析后固定，改配置需重启 */
    private volatile Path cacheDir;
    private final ExecutorService prewarmPool = Executors.newFixedThreadPool(2, runnable -> {
        var thread = new Thread(runnable, "listing-image-prewarm");
        thread.setDaemon(true);
        return thread;
    });
    /** 预热去重：进行中/已提交的 URL 不重复排队 */
    private final Set<String> inFlight = ConcurrentHashMap.newKeySet();

    public ListingImageCacheService(
            ImageProxyService imageProxyService,
            com.renti.agent.modules.platform.application.IntegrationSettingsService integrationSettings) {
        this.imageProxyService = imageProxyService;
        this.integrationSettings = integrationSettings;
    }

    /** 缓存目录：懒加载（避免启动期读库），解析一次后固定 */
    private Path cacheDir() {
        var current = cacheDir;
        if (current != null) {
            return current;
        }
        synchronized (this) {
            if (cacheDir == null) {
                var resolved = Path.of(integrationSettings.system().imageCacheDir()).toAbsolutePath();
                try {
                    Files.createDirectories(resolved);
                } catch (IOException exception) {
                    log.warn("图片缓存目录创建失败，缓存降级为直连代理：{} ({})", resolved, exception.getMessage());
                }
                cacheDir = resolved;
            }
            return cacheDir;
        }
    }

    /** 读穿：命中磁盘直接返回，未命中回源拉取并落盘（落盘失败不影响返回） */
    public ImageProxyService.FetchedImage fetchCached(String url) {
        var cleanUrl = url == null ? "" : url.trim();
        var hash = ListingNormalizer.sha256Hex(cleanUrl);
        var cached = readCache(hash);
        if (cached != null) {
            return cached;
        }
        var fetched = imageProxyService.fetch(cleanUrl);
        writeCache(hash, fetched);
        return fetched;
    }

    /**
     * 发布预热：异步把封面+相册落盘（每套上限 12 张）。
     * 调用方应把封面放在集合首位；失败记 info（带 host）便于排查，展示时读穿仍会兜底。
     */
    public void prewarmAsync(Collection<String> urls) {
        if (urls == null || urls.isEmpty()) {
            return;
        }
        var pending = new LinkedHashSet<String>();
        for (var url : urls) {
            var cleanUrl = url == null ? "" : url.trim();
            if (pending.size() >= PREWARM_LIMIT_PER_LISTING) {
                break;
            }
            if (ImageProxyService.isRemoteHttpUrl(cleanUrl)
                    && !Files.isRegularFile(payloadPath(ListingNormalizer.sha256Hex(cleanUrl)))
                    && inFlight.add(cleanUrl)) {
                pending.add(cleanUrl);
            }
        }
        for (var url : pending) {
            prewarmPool.submit(() -> {
                try {
                    fetchCached(url);
                } catch (Exception exception) {
                    log.info("图片预热失败（忽略）：host={} url={} ({})",
                            hostOf(url), abbreviate(url, 120), exception.getMessage());
                } finally {
                    inFlight.remove(url);
                }
            });
        }
    }

    private static String hostOf(String url) {
        try {
            var host = java.net.URI.create(url).getHost();
            return host == null ? "" : host;
        } catch (Exception exception) {
            return "";
        }
    }

    private static String abbreviate(String value, int max) {
        if (value == null) {
            return "";
        }
        return value.length() <= max ? value : value.substring(0, max) + "…";
    }

    private ImageProxyService.FetchedImage readCache(String hash) {
        var payloadPath = payloadPath(hash);
        var typePath = typePath(hash);
        if (!Files.isRegularFile(payloadPath)) {
            return null;
        }
        try {
            var payload = Files.readAllBytes(payloadPath);
            var contentType = Files.isRegularFile(typePath)
                    ? Files.readString(typePath, StandardCharsets.UTF_8).trim() : "";
            if (payload.length == 0) {
                return null;
            }
            var inferredContentType = ImageProxyService.inferContentType(payload);
            if (!inferredContentType.startsWith("image/")) {
                deleteInvalidCache(payloadPath, typePath);
                return null;
            }
            return new ImageProxyService.FetchedImage(payload,
                    contentType.equals(inferredContentType) ? contentType : inferredContentType);
        } catch (IOException exception) {
            return null;
        }
    }

    private void deleteInvalidCache(Path payloadPath, Path typePath) {
        try {
            Files.deleteIfExists(payloadPath);
            Files.deleteIfExists(typePath);
        } catch (IOException exception) {
            log.debug("无效图片缓存删除失败（忽略）：{} ({})", payloadPath, exception.getMessage());
        }
    }

    private void writeCache(String hash, ImageProxyService.FetchedImage image) {
        try {
            var tmp = cacheDir().resolve(hash + ".tmp");
            Files.write(tmp, image.payload());
            Files.move(tmp, payloadPath(hash), StandardCopyOption.REPLACE_EXISTING);
            Files.writeString(typePath(hash), image.contentType(), StandardCharsets.UTF_8);
        } catch (IOException exception) {
            log.debug("图片缓存写入失败（忽略）：{} ({})", hash, exception.getMessage());
        }
    }

    private Path payloadPath(String hash) {
        return cacheDir().resolve(hash + ".img");
    }

    private Path typePath(String hash) {
        return cacheDir().resolve(hash + ".type");
    }

    @PreDestroy
    void shutdown() {
        prewarmPool.shutdownNow();
    }
}
