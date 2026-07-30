package com.renti.agent.modules.ingestion.application;

import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Component;

/**
 * 链家「上海租房」插件（id=lianjia_shanghai, provider=lianjia）。
 *
 * <p>sh.lianjia.com 与贝壳同属一套登录墙策略（/zufang/pg2 起 302 到 clogin.lianjia.com），
 * 且链家房源本身就在贝壳的开放列表接口里，用 {@code app_source_brand_name == "链家"} 即可切出。
 * 因此与贝壳共用 scripts/beike_api_ingest.cjs，靠 --brand lianjia 区分。</p>
 */
@Component
public class LianjiaShanghaiPlugin extends NodeScriptCrawlerPlugin {

    public static final String BASE_URL = "https://sh.lianjia.com/zufang/";

    public LianjiaShanghaiPlugin(IngestionService ingestionService, NodeCrawlerRunner crawlerRunner,
                                 ShanghaiGeocodeEnricher geocodeEnricher) {
        super(ingestionService, crawlerRunner, geocodeEnricher,
                "lianjia_shanghai", "链家上海租房", "lianjia", BeikeShanghaiPlugin.SCRIPT_PATH, BASE_URL,
                "从贝壳 C 端公开列表接口切出链家自营房源（app_source_brand_name=链家），"
                        + "取名称/租金/位置/房源图作为中转简介，详情跳链家原站。",
                Map.of(
                        "limit", 40_000,
                        "brand", "lianjia",
                        "requestDelayMs", 800,
                        "cleanupMissing", false),
                List.of("one_click_run", "scheduled_run", "stoppable", "open_api", "review_flow", "pagination"));
    }
}
