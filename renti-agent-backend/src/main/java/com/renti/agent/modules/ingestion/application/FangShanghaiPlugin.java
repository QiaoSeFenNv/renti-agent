package com.renti.agent.modules.ingestion.application;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

/**
 * 房天下「上海租房」插件（id=fang_shanghai, provider=fang）：调用 scripts/fang_ingest.cjs
 * 无头渲染 sh.zu.fang.com 列表页，取回 items 后进程内 {@link IngestionService#importRows}。
 *
 * <p>字段质量通常可直接发布；默认不 cleanupMissing，避免分页不全误下架。</p>
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class FangShanghaiPlugin implements CrawlerPlugin {

    static final String BASE_URL = "https://sh.zu.fang.com/house/";
    static final String SCRIPT_PATH = "scripts/fang_ingest.cjs";

    private final IngestionService ingestionService;
    private final NodeCrawlerRunner crawlerRunner;
    private final ShanghaiGeocodeEnricher geocodeEnricher;

    private volatile Process currentProcess;
    private volatile boolean stopRequested;

    @Override
    public String id() {
        return "fang_shanghai";
    }

    @Override
    public String label() {
        return "房天下上海租房";
    }

    @Override
    public String provider() {
        return "fang";
    }

    @Override
    public String city() {
        return "上海";
    }

    @Override
    public String description() {
        return "用本机 Chrome 无头渲染 sh.zu.fang.com 公开租房列表页，读取房源卡片与详情相册，"
                + "进入候选审核流；字段完整时可自动发布。不登录、不绕过验证码。";
    }

    @Override
    public Map<String, Object> defaultOptions() {
        return Map.of(
                "url", BASE_URL,
                "pages", 2,
                "limit", 80,
                "detailImages", 24,
                "requestDelayMs", 8_000,
                "detailDelayMs", 3_500,
                "cleanupMissing", false);
    }

    @Override
    public List<String> capabilities() {
        return List.of("one_click_run", "scheduled_run", "stoppable", "review_flow", "pagination", "multi_image");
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
            items = crawlerRunner.fetchItems(SCRIPT_PATH, provider(), opts, process -> currentProcess = process);
        } catch (Exception exception) {
            var message = stopRequested
                    ? "房天下采集已被手动停止。"
                    : "房天下采集脚本执行失败：" + String.valueOf(exception.getMessage());
            log.warn("[{}] {}", id(), message);
            var job = ingestionService.recordFailedJob(
                    id(), provider(), "public_listing_page", BASE_URL, city(), message);
            return failResult(job.getId(), message);
        } finally {
            currentProcess = null;
        }
        if (items.isEmpty()) {
            var message = "房天下未取回可导入的房源（列表页可能返回空页、验证码或结构变化）。";
            var job = ingestionService.recordFailedJob(
                    id(), provider(), "public_listing_page", BASE_URL, city(), message);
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
        importPayload.put("baseUrl", BASE_URL);
        importPayload.put("cleanupMissing", cleanupMissing);
        var result = ingestionService.importRows(importPayload);
        result.put("summary", "房天下上海租房采集完成：抓取 " + items.size() + " 条，" + result.get("summary"));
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
