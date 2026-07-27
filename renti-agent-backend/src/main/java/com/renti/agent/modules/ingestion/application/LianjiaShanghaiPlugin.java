package com.renti.agent.modules.ingestion.application;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

/**
 * 链家「上海租房」插件（id=lianjia_shanghai, provider=lianjia）。
 *
 * <p>原实现走 Jsoup 静态 HTTP 抓取，2026-06 起被间歇性反爬拦截而断粮。现改为调用
 * scripts/beike_ingest.cjs 用本机 Chrome 无头渲染 sh.lianjia.com 列表页（与贝壳同脚本，--provider 区分），
 * 恢复产出。列表页带布尔「官方核验」旗标（存 listing.raw.gov_certified）。</p>
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class LianjiaShanghaiPlugin implements CrawlerPlugin {

    public static final String DEFAULT_URL = "https://sh.lianjia.com/zufang/";

    private final IngestionService ingestionService;
    private final NodeCrawlerRunner crawlerRunner;
    private final ShanghaiGeocodeEnricher geocodeEnricher;

    private volatile Process currentProcess;
    private volatile boolean stopRequested;

    @Override
    public String id() {
        return "lianjia_shanghai";
    }

    @Override
    public String label() {
        return "链家上海公开列表";
    }

    @Override
    public String provider() {
        return "lianjia";
    }

    @Override
    public String city() {
        return "上海";
    }

    @Override
    public String description() {
        return "用本机 Chrome 无头渲染 sh.lianjia.com 公开出租列表页，读取公开房源卡片（含官方核验旗标），"
                + "进入候选审核流；不登录、不绕过验证码。支持按区多入口轮抓缓解区域倒挂。";
    }

    @Override
    public Map<String, Object> defaultOptions() {
        return Map.of(
                "pages", 1,
                "limit", 120,
                "districts", "",
                "requestDelayMs", 8_000,
                "detailDelayMs", 3_500,
                "cleanupMissing", false);
    }

    @Override
    public List<String> capabilities() {
        return List.of("one_click_run", "scheduled_run", "stoppable", "gov_certification", "review_flow", "pagination");
    }

    @Override
    public boolean supportsStop() {
        return true;
    }

    @Override
    public boolean stopCurrentRun() {
        var process = currentProcess;
        if (process == null || !process.isAlive()) {
            return false;
        }
        stopRequested = true;
        process.descendants().forEach(ProcessHandle::destroyForcibly);
        process.destroyForcibly();
        log.info("[{}] 已请求终止抓取子进程 pid={}", id(), process.pid());
        return true;
    }

    @Override
    public Map<String, Object> run(Map<String, Object> options) {
        var opts = options == null ? Map.<String, Object>of() : options;
        boolean cleanupMissing = Boolean.TRUE.equals(opts.get("cleanupMissing"));
        stopRequested = false;

        List<Map<String, Object>> items;
        try {
            items = crawlerRunner.fetchItems(provider(), opts, process -> currentProcess = process);
        } catch (Exception exception) {
            var message = stopRequested
                    ? "链家采集已被手动停止。"
                    : "链家采集脚本执行失败：" + String.valueOf(exception.getMessage());
            log.warn("[{}] {}", id(), message);
            var job = ingestionService.recordFailedJob(
                    id(), provider(), "public_listing_page", DEFAULT_URL, city(), message);
            return failResult(job.getId(), message);
        } finally {
            currentProcess = null;
        }
        if (items.isEmpty()) {
            var message = "未抓取到可解析的上海房源列表。目标站点可能返回了空页、验证码或结构变化。";
            var job = ingestionService.recordFailedJob(
                    id(), provider(), "public_listing_page", DEFAULT_URL, city(), message);
            return failResult(job.getId(), message);
        }
        geocodeEnricher.enrichAll(items, city());

        var importPayload = new LinkedHashMap<String, Object>();
        importPayload.put("items", items);
        importPayload.put("sourceName", id());
        importPayload.put("provider", provider());
        importPayload.put("sourceType", "public_listing_page");
        importPayload.put("jobType", "crawler");
        importPayload.put("city", city());
        importPayload.put("baseUrl", DEFAULT_URL);
        importPayload.put("cleanupMissing", cleanupMissing);
        var result = ingestionService.importRows(importPayload);
        result.put("summary", "链家上海公开列表采集完成：抓取 " + items.size() + " 条，" + result.get("summary"));
        return result;
    }

    private Map<String, Object> failResult(Long jobId, String message) {
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", false);
        body.put("jobId", jobId);
        body.put("totalInput", 0);
        body.put("candidatesCreated", 0);
        body.put("candidatesUpdated", 0);
        body.put("summary", message);
        return body;
    }
}
