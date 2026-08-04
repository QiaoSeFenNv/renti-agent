package com.renti.agent.modules.ingestion.application;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import lombok.extern.slf4j.Slf4j;

/**
 * Node 抓取脚本型采集插件的公共实现：起子进程跑脚本 → 坐标补全 → {@link IngestionService#importRows}
 * 进候选/发布流。六个上海源（贝壳/链家/自如/魔方/冠寓/Wellcee）只在 id、脚本路径、默认参数上有差异，
 * 全部由构造参数注入，子类只剩配置。
 *
 * <p>抓取失败/超时不抛出，降级为 {ok:false} 并记录一条 failed 任务；stopCurrentRun 杀子进程树。</p>
 */
@Slf4j
abstract class NodeScriptCrawlerPlugin implements CrawlerPlugin {

    private final IngestionService ingestionService;
    private final NodeCrawlerRunner crawlerRunner;
    private final ShanghaiGeocodeEnricher geocodeEnricher;

    private final String id;
    private final String label;
    private final String provider;
    private final String city;
    private final String scriptPath;
    private final String baseUrl;
    private final String description;
    private final Map<String, Object> defaultOptions;
    private final List<String> capabilities;

    private volatile Process currentProcess;
    private volatile boolean stopRequested;

    protected NodeScriptCrawlerPlugin(IngestionService ingestionService, NodeCrawlerRunner crawlerRunner,
                                      ShanghaiGeocodeEnricher geocodeEnricher,
                                      String id, String label, String provider, String scriptPath,
                                      String baseUrl, String description,
                                      Map<String, Object> defaultOptions, List<String> capabilities) {
        this(ingestionService, crawlerRunner, geocodeEnricher, id, label, provider, "上海",
                scriptPath, baseUrl, description, defaultOptions, capabilities);
    }

    protected NodeScriptCrawlerPlugin(IngestionService ingestionService, NodeCrawlerRunner crawlerRunner,
                                      ShanghaiGeocodeEnricher geocodeEnricher,
                                      String id, String label, String provider, String city, String scriptPath,
                                      String baseUrl, String description,
                                      Map<String, Object> defaultOptions, List<String> capabilities) {
        this.ingestionService = ingestionService;
        this.crawlerRunner = crawlerRunner;
        this.geocodeEnricher = geocodeEnricher;
        this.id = id;
        this.label = label;
        this.provider = provider;
        this.city = city == null || city.isBlank() ? "上海" : city;
        this.scriptPath = scriptPath;
        this.baseUrl = baseUrl;
        this.description = description;
        this.defaultOptions = Map.copyOf(defaultOptions);
        this.capabilities = List.copyOf(capabilities);
    }

    @Override
    public String id() {
        return id;
    }

    @Override
    public String label() {
        return label;
    }

    @Override
    public String provider() {
        return provider;
    }

    @Override
    public String city() {
        return city;
    }

    @Override
    public String description() {
        return description;
    }

    @Override
    public Map<String, Object> defaultOptions() {
        return defaultOptions;
    }

    @Override
    public List<String> capabilities() {
        return capabilities;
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
        log.info("[{}] 已请求终止抓取子进程 pid={}", id, process.pid());
        return true;
    }

    @Override
    public Map<String, Object> run(Map<String, Object> options) {
        var opts = options == null ? Map.<String, Object>of() : options;
        boolean cleanupMissing = Boolean.TRUE.equals(opts.get("cleanupMissing"));
        stopRequested = false;

        List<Map<String, Object>> items;
        try {
            items = crawlerRunner.fetchItems(scriptPath, provider, opts, process -> currentProcess = process);
        } catch (Exception exception) {
            if (exception instanceof InterruptedException) {
                Thread.currentThread().interrupt();
            }
            var message = stopRequested
                    ? label + "采集已被手动停止。"
                    : label + "采集脚本执行失败：" + exception.getMessage();
            log.warn("[{}] {}", id, message);
            return failResult(message);
        } finally {
            currentProcess = null;
        }
        if (items.isEmpty()) {
            return failResult(label + "未取回可导入的房源（列表接口可能返回空页或结构变化，稍后重试）。");
        }
        // 品牌公寓源自带坐标，此处只补贝壳/自如这类无坐标的源；同小区地址走 AmapGeocoder 进程内缓存
        log.info("[{}] 抓到 {} 条，开始坐标补全", id, items.size());
        geocodeEnricher.enrichAll(items, city());
        log.info("[{}] 坐标补全完成，开始导入", id);

        var importPayload = new LinkedHashMap<String, Object>();
        importPayload.put("items", items);
        importPayload.put("sourceName", id);
        importPayload.put("provider", provider);
        importPayload.put("sourceType", "public_listing_page");
        importPayload.put("jobType", "crawler");
        importPayload.put("city", city());
        importPayload.put("baseUrl", baseUrl);
        importPayload.put("cleanupMissing", cleanupMissing);
        var result = ingestionService.importRows(importPayload);
        result.put("summary", label + "采集完成：抓取 " + items.size() + " 条，" + result.get("summary"));
        return result;
    }

    private Map<String, Object> failResult(String message) {
        var job = ingestionService.recordFailedJob(id, provider, "public_listing_page", baseUrl, city(), message);
        var body = new LinkedHashMap<String, Object>();
        body.put("ok", false);
        body.put("jobId", job.getId());
        body.put("totalInput", 0);
        body.put("candidatesCreated", 0);
        body.put("candidatesUpdated", 0);
        body.put("summary", message);
        return body;
    }
}
