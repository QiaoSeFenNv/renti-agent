package com.renti.agent.modules.ingestion.application;

import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Component;

/**
 * 贝壳找房「成都租房」插件（id=beike_chengdu, provider=beike）。
 * 行政区条件有效（已验证 wuhou），按主城+近郊 12 区 × 租金档分桶。
 */
@Component
public class BeikeChengduPlugin extends NodeScriptCrawlerPlugin {

    static final String CHENGDU_DISTRICTS =
            "jinjiang,qingyang,wuhou,chenghua,jinniu,gaoxin,tianfuxinqu,shuangliu,wenjiang,pidu,longquanyi,xindu";

    public BeikeChengduPlugin(IngestionService ingestionService, NodeCrawlerRunner crawlerRunner,
                              ShanghaiGeocodeEnricher geocodeEnricher) {
        super(ingestionService, crawlerRunner, geocodeEnricher,
                "beike_chengdu", "贝壳找房成都租房", "beike", "成都",
                BeikeShanghaiPlugin.SCRIPT_PATH, "https://cd.zu.ke.com/zufang/",
                "直调贝壳 C 端公开列表接口按行政区×租金档分桶采集成都房源，详情跳原站。",
                Map.of(
                        "limit", 40_000,
                        "brand", "beike",
                        "cityId", "510100",
                        "citySlug", "cd",
                        "districts", CHENGDU_DISTRICTS,
                        "requestDelayMs", 800,
                        "cleanupMissing", false),
                List.of("one_click_run", "scheduled_run", "stoppable", "open_api", "review_flow", "pagination"));
    }
}
