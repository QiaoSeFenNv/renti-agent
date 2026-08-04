package com.renti.agent.modules.ingestion.application;

import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Component;

/**
 * 贝壳找房「北京租房」插件（id=beike_beijing, provider=beike）。
 *
 * <p>北京城市接口不支持行政区条件（districts=none），仅按 8 个租金档分桶，
 * 单档 offset 上限 3000，覆盖上限约 2.4 万条。</p>
 */
@Component
public class BeikeBeijingPlugin extends NodeScriptCrawlerPlugin {

    public BeikeBeijingPlugin(IngestionService ingestionService, NodeCrawlerRunner crawlerRunner,
                              ShanghaiGeocodeEnricher geocodeEnricher) {
        super(ingestionService, crawlerRunner, geocodeEnricher,
                "beike_beijing", "贝壳找房北京租房", "beike", "北京",
                BeikeShanghaiPlugin.SCRIPT_PATH, "https://bj.zu.ke.com/zufang/",
                "直调贝壳 C 端公开列表接口按租金档分桶采集北京房源（该城接口不支持行政区条件），详情跳原站。",
                Map.of(
                        "limit", 24_000,
                        "brand", "beike",
                        "cityId", "110000",
                        "citySlug", "bj",
                        "districts", "none",
                        "requestDelayMs", 800,
                        "cleanupMissing", false),
                List.of("one_click_run", "scheduled_run", "stoppable", "open_api", "review_flow", "pagination"));
    }
}
