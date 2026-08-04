package com.renti.agent.modules.ingestion.application;

import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Component;

/**
 * 贝壳找房「深圳租房」插件（id=beike_shenzhen, provider=beike）。
 * 深圳城市接口不支持行政区条件（districts=none），仅按租金档分桶。
 */
@Component
public class BeikeShenzhenPlugin extends NodeScriptCrawlerPlugin {

    public BeikeShenzhenPlugin(IngestionService ingestionService, NodeCrawlerRunner crawlerRunner,
                               ShanghaiGeocodeEnricher geocodeEnricher) {
        super(ingestionService, crawlerRunner, geocodeEnricher,
                "beike_shenzhen", "贝壳找房深圳租房", "beike", "深圳",
                BeikeShanghaiPlugin.SCRIPT_PATH, "https://sz.zu.ke.com/zufang/",
                "直调贝壳 C 端公开列表接口按租金档分桶采集深圳房源（该城接口不支持行政区条件），详情跳原站。",
                Map.of(
                        "limit", 24_000,
                        "brand", "beike",
                        "cityId", "440300",
                        "citySlug", "sz",
                        "districts", "none",
                        "requestDelayMs", 800,
                        "cleanupMissing", false),
                List.of("one_click_run", "scheduled_run", "stoppable", "open_api", "review_flow", "pagination"));
    }
}
