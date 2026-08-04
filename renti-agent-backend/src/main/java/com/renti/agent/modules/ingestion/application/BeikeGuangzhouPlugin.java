package com.renti.agent.modules.ingestion.application;

import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Component;

/**
 * 贝壳找房「广州租房」插件（id=beike_guangzhou, provider=beike）。
 * 行政区条件有效（已验证 tianhe），按 11 区 × 租金档分桶铺满全城。
 */
@Component
public class BeikeGuangzhouPlugin extends NodeScriptCrawlerPlugin {

    static final String GUANGZHOU_DISTRICTS =
            "tianhe,yuexiu,liwan,haizhu,baiyun,huangpu,panyu,huadu,nansha,conghua,zengcheng";

    public BeikeGuangzhouPlugin(IngestionService ingestionService, NodeCrawlerRunner crawlerRunner,
                                ShanghaiGeocodeEnricher geocodeEnricher) {
        super(ingestionService, crawlerRunner, geocodeEnricher,
                "beike_guangzhou", "贝壳找房广州租房", "beike", "广州",
                BeikeShanghaiPlugin.SCRIPT_PATH, "https://gz.zu.ke.com/zufang/",
                "直调贝壳 C 端公开列表接口按行政区×租金档分桶采集广州全城房源，详情跳原站。",
                Map.of(
                        "limit", 40_000,
                        "brand", "beike",
                        "cityId", "440100",
                        "citySlug", "gz",
                        "districts", GUANGZHOU_DISTRICTS,
                        "requestDelayMs", 800,
                        "cleanupMissing", false),
                List.of("one_click_run", "scheduled_run", "stoppable", "open_api", "review_flow", "pagination"));
    }
}
