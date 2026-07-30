package com.renti.agent.modules.ingestion.application;

import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Component;

/**
 * 魔方公寓「上海」插件（id=mofang_shanghai, provider=mofang）：调用 scripts/mofang_ingest.cjs
 * 直调 legacy.52mf.com 的 pc-api（无签名、无 cookie、匿名可调）。
 *
 * <p>魔方是品牌长租公寓，公开面到「门店 × 房型」粒度（单间房号需登录 App）。上海 262 家门店，
 * 每家 4-7 个房型，每个房型出一条中转房源：门店名 · 房型名、起租价、门店坐标、房型实拍图，
 * 详情跳 www.52mf.com/storeDetail/{storeCode}。</p>
 */
@Component
public class MofangShanghaiPlugin extends NodeScriptCrawlerPlugin {

    static final String SCRIPT_PATH = "scripts/mofang_ingest.cjs";
    static final String BASE_URL = "https://www.52mf.com/searchRoom?cityName=上海";

    public MofangShanghaiPlugin(IngestionService ingestionService, NodeCrawlerRunner crawlerRunner,
                                ShanghaiGeocodeEnricher geocodeEnricher) {
        super(ingestionService, crawlerRunner, geocodeEnricher,
                "mofang_shanghai", "魔方公寓上海", "mofang", SCRIPT_PATH, BASE_URL,
                "直调魔方公寓官网公开门店与房型接口，按「门店 × 房型」入库上海全部在租房型；"
                        + "自带门店坐标与房型实拍图，详情跳原站门店页。",
                Map.of(
                        "limit", 3_000,
                        // 实测详情接口间隔 <2s 会被静默拒绝，3.5s 稳定
                        "requestDelayMs", 3_500,
                        "cleanupMissing", false),
                List.of("one_click_run", "scheduled_run", "stoppable", "open_api", "self_operated",
                        "review_flow", "pagination"));
    }
}
