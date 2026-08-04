package com.renti.agent.modules.ingestion.application;

import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Component;

/**
 * 链家「福州租房」插件（id=lianjia_fuzhou, provider=lianjia）。
 * 同贝壳福州接口，--brand lianjia 只保留链家品牌房源，详情跳 fz.lianjia.com。
 */
@Component
public class LianjiaFuzhouPlugin extends NodeScriptCrawlerPlugin {

    public LianjiaFuzhouPlugin(IngestionService ingestionService, NodeCrawlerRunner crawlerRunner,
                               ShanghaiGeocodeEnricher geocodeEnricher) {
        super(ingestionService, crawlerRunner, geocodeEnricher,
                "lianjia_fuzhou", "链家福州租房", "lianjia", "福州",
                BeikeShanghaiPlugin.SCRIPT_PATH, "https://fz.lianjia.com/zufang/",
                "经贝壳 App 列表接口采集福州链家品牌房源（--brand lianjia），详情跳链家原站。",
                Map.of(
                        "limit", 20_000,
                        "brand", "lianjia",
                        "cityId", "350100",
                        "citySlug", "fz",
                        "districts", BeikeFuzhouPlugin.FUZHOU_DISTRICTS,
                        "requestDelayMs", 800,
                        "cleanupMissing", false),
                List.of("one_click_run", "scheduled_run", "stoppable", "open_api", "review_flow", "pagination"));
    }
}
