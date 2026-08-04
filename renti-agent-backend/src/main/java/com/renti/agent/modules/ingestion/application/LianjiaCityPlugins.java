package com.renti.agent.modules.ingestion.application;

import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Component;

/**
 * 链家四城插件（北京/深圳/广州/成都）：同贝壳 App 列表接口，--brand lianjia 只保留链家品牌。
 * 北京链家占比过半（约 1.3 万/2 万），必须与贝壳插件配对采集才完整。
 */
final class LianjiaCityPlugins {

    private LianjiaCityPlugins() {
    }

    private static Map<String, Object> options(String cityId, String citySlug, String districts, int limit) {
        return Map.of(
                "limit", limit,
                "brand", "lianjia",
                "cityId", cityId,
                "citySlug", citySlug,
                "districts", districts,
                "requestDelayMs", 800,
                "cleanupMissing", false);
    }

    private static final List<String> CAPABILITIES =
            List.of("one_click_run", "scheduled_run", "stoppable", "open_api", "review_flow", "pagination");

    @Component
    static class LianjiaBeijingPlugin extends NodeScriptCrawlerPlugin {
        LianjiaBeijingPlugin(IngestionService ingestionService, NodeCrawlerRunner crawlerRunner,
                             ShanghaiGeocodeEnricher geocodeEnricher) {
            super(ingestionService, crawlerRunner, geocodeEnricher,
                    "lianjia_beijing", "链家北京租房", "lianjia", "北京",
                    BeikeShanghaiPlugin.SCRIPT_PATH, "https://bj.lianjia.com/zufang/",
                    "经贝壳 App 列表接口采集北京链家品牌房源（该城接口不支持行政区条件，按租金档分桶）。",
                    options("110000", "bj", "none", 24_000), CAPABILITIES);
        }
    }

    @Component
    static class LianjiaShenzhenPlugin extends NodeScriptCrawlerPlugin {
        LianjiaShenzhenPlugin(IngestionService ingestionService, NodeCrawlerRunner crawlerRunner,
                              ShanghaiGeocodeEnricher geocodeEnricher) {
            super(ingestionService, crawlerRunner, geocodeEnricher,
                    "lianjia_shenzhen", "链家深圳租房", "lianjia", "深圳",
                    BeikeShanghaiPlugin.SCRIPT_PATH, "https://sz.lianjia.com/zufang/",
                    "经贝壳 App 列表接口采集深圳链家品牌房源（该城接口不支持行政区条件，按租金档分桶）。",
                    options("440300", "sz", "none", 24_000), CAPABILITIES);
        }
    }

    @Component
    static class LianjiaGuangzhouPlugin extends NodeScriptCrawlerPlugin {
        LianjiaGuangzhouPlugin(IngestionService ingestionService, NodeCrawlerRunner crawlerRunner,
                               ShanghaiGeocodeEnricher geocodeEnricher) {
            super(ingestionService, crawlerRunner, geocodeEnricher,
                    "lianjia_guangzhou", "链家广州租房", "lianjia", "广州",
                    BeikeShanghaiPlugin.SCRIPT_PATH, "https://gz.lianjia.com/zufang/",
                    "经贝壳 App 列表接口采集广州链家品牌房源（行政区×租金档分桶）。",
                    options("440100", "gz", BeikeGuangzhouPlugin.GUANGZHOU_DISTRICTS, 40_000), CAPABILITIES);
        }
    }

    @Component
    static class LianjiaChengduPlugin extends NodeScriptCrawlerPlugin {
        LianjiaChengduPlugin(IngestionService ingestionService, NodeCrawlerRunner crawlerRunner,
                             ShanghaiGeocodeEnricher geocodeEnricher) {
            super(ingestionService, crawlerRunner, geocodeEnricher,
                    "lianjia_chengdu", "链家成都租房", "lianjia", "成都",
                    BeikeShanghaiPlugin.SCRIPT_PATH, "https://cd.lianjia.com/zufang/",
                    "经贝壳 App 列表接口采集成都链家品牌房源（行政区×租金档分桶）。",
                    options("510100", "cd", BeikeChengduPlugin.CHENGDU_DISTRICTS, 40_000), CAPABILITIES);
        }
    }
}
