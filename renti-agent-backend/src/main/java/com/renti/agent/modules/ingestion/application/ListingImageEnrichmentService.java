package com.renti.agent.modules.ingestion.application;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.renti.agent.infrastructure.persistence.entity.ListingEntity;
import com.renti.agent.infrastructure.persistence.repository.ListingCandidateRepository;
import com.renti.agent.infrastructure.persistence.repository.ListingRepository;
import com.renti.agent.modules.ingestion.domain.CrawlerHttpFetcher;
import com.renti.agent.modules.ingestion.domain.CrawlerPageParser;
import com.renti.agent.modules.listing.application.ListingImageCacheService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

/**
 * 存量房源相册回填：对图片过少的在架房源逐个访问 sourceUrl 详情页，
 * 正则抠相册（{@link CrawlerPageParser#extractDetailImages}）后更新房源与候选 payload，
 * 并预热图片缓存。随机延时限速，单次调用条数有上限，可反复调用直至补完。
 *
 * <p>历史背景：各列表页采集器早期只抓卡片缩略图（1-2 张），本服务用于把存量数据补齐；
 * 新采集已在各插件/脚本内置详情页补图。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ListingImageEnrichmentService {

    private static final int MIN_IMAGES = 4;

    private final ListingRepository listingRepository;
    private final ListingCandidateRepository candidateRepository;
    private final ListingImageCacheService imageCacheService;

    /** 单批回填（无整体事务：逐条保存，HTTP 慢请求不占长事务） */
    public Map<String, Object> enrichBatch(int limit) {
        var fetcher = new CrawlerHttpFetcher();
        var targets = listingRepository.findByStatus("active").stream()
                .filter(listing -> imageCount(listing) < MIN_IMAGES)
                .filter(listing -> String.valueOf(listing.getSourceUrl()).startsWith("http"))
                .limit(Math.max(1, Math.min(200, limit)))
                .toList();

        int enriched = 0;
        int failed = 0;
        int imagesAdded = 0;
        // 每站点连败熔断：连续 3 次失败（403/验证码/无图）后跳过该站点剩余目标，避免加重风控
        var hostFailures = new java.util.HashMap<String, Integer>();
        for (var listing : targets) {
            var host = hostOf(listing.getSourceUrl());
            if (hostFailures.getOrDefault(host, 0) >= 3) {
                continue;
            }
            try {
                var fetchUrl = listing.getSourceUrl();
                var html = fetcher.fetchHtml(fetchUrl, refererFor(fetchUrl));
                if (html.contains("请输入验证码") || html.contains("verifycode") || html.length() < 3000) {
                    throw new IllegalStateException("疑似验证码/空壳页（" + html.length() + " 字节）");
                }
                var gallery = CrawlerPageParser.extractDetailImages(html);
                if (gallery.size() > imageCount(listing)) {
                    imagesAdded += gallery.size() - imageCount(listing);
                    applyImages(listing, gallery);
                    enriched++;
                    hostFailures.put(host, 0);
                } else {
                    failed++;
                    hostFailures.merge(host, 1, Integer::sum);
                }
            } catch (Exception exception) {
                failed++;
                hostFailures.merge(host, 1, Integer::sum);
                log.info("房源相册回填失败（跳过）：{} {} ({})",
                        listing.getListingId(), listing.getSourceUrl(), exception.getMessage());
            }
            try {
                Thread.sleep(700 + (long) (Math.random() * 900));
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
                break;
            }
        }

        long remaining = listingRepository.findByStatus("active").stream()
                .filter(listing -> imageCount(listing) < MIN_IMAGES)
                .count();
        var payload = new LinkedHashMap<String, Object>();
        payload.put("ok", true);
        payload.put("targets", targets.size());
        payload.put("enriched", enriched);
        payload.put("failed", failed);
        payload.put("imagesAdded", imagesAdded);
        payload.put("remaining", remaining);
        payload.put("summary", "相册回填完成：本批处理 " + targets.size() + " 条，补图成功 " + enriched
                + " 条（新增 " + imagesAdded + " 张），剩余待补 " + remaining + " 条。");
        log.info("Listing image enrichment: {} targets, {} enriched, {} remaining", targets.size(), enriched, remaining);
        return payload;
    }

    /** 更新房源实体 + 候选 payload（防重采降级需要候选同步），并预热缓存 */
    private void applyImages(ListingEntity listing, List<String> gallery) {
        var merged = new ArrayList<>(gallery);
        for (var old : listing.getImages() == null ? List.<String>of() : listing.getImages()) {
            if (old != null && !old.isEmpty() && !merged.contains(old)) {
                merged.add(old);
            }
        }
        var capped = merged.stream().limit(15).toList();
        listing.setImages(new ArrayList<>(capped));
        listing.setImage(capped.get(0));
        listingRepository.save(listing);

        if (listing.getCandidateId() != null) {
            candidateRepository.findById(listing.getCandidateId()).ifPresent(candidate -> {
                var payload = candidate.getPayload();
                payload.put("images", capped);
                payload.put("image", capped.get(0));
                candidate.setPayload(payload);
                candidateRepository.save(candidate);
            });
        }
        imageCacheService.prewarmAsync(capped);
    }

    private static int imageCount(ListingEntity listing) {
        return listing.getImages() == null ? 0 : listing.getImages().size();
    }

    private static String refererFor(String url) {
        try {
            var uri = java.net.URI.create(url);
            return uri.getScheme() + "://" + uri.getHost() + "/";
        } catch (Exception exception) {
            return "";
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
}
