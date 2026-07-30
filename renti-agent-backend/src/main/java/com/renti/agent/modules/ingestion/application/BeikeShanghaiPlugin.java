package com.renti.agent.modules.ingestion.application;

import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Component;

/**
 * 贝壳找房「上海租房」插件（id=beike_shanghai, provider=beike）。
 *
 * <p>贝壳 PC 站 sh.zu.ke.com 的所有子路径（/pg2、/jingan、详情页）均 302 到 clogin.ke.com 登录墙，
 * 故改走 C 端 App 的列表接口 app.api.ke.com/Rentplat/v1/house/list（匿名开放，上海 total≈46000，
 * offset 上限 3000，靠「整租/合租 × 租金桶 × 区」分桶铺满全城）。见 scripts/beike_api_ingest.cjs。</p>
 *
 * <p>接口一次返回全部品牌，本插件用 --brand beike 取「链家」以外的房源，链家由
 * {@link LianjiaShanghaiPlugin} 单独采。详情页需登录，跳转链接给 pc_url，
 * App deeplink 存进 listing.raw.detail_scheme 备用。</p>
 */
@Component
public class BeikeShanghaiPlugin extends NodeScriptCrawlerPlugin {

    static final String SCRIPT_PATH = "scripts/beike_api_ingest.cjs";
    static final String BASE_URL = "https://sh.zu.ke.com/zufang/";

    public BeikeShanghaiPlugin(IngestionService ingestionService, NodeCrawlerRunner crawlerRunner,
                               ShanghaiGeocodeEnricher geocodeEnricher) {
        super(ingestionService, crawlerRunner, geocodeEnricher,
                "beike_shanghai", "贝壳找房上海租房", "beike", SCRIPT_PATH, BASE_URL,
                "直调贝壳 C 端公开列表接口分桶递归采集上海全城房源（不登录、不绕验证码），"
                        + "取名称/租金/位置/房源图作为中转简介，详情跳原站。",
                Map.of(
                        "limit", 40_000,
                        "brand", "beike",
                        "requestDelayMs", 800,
                        "cleanupMissing", false),
                List.of("one_click_run", "scheduled_run", "stoppable", "open_api", "review_flow", "pagination"));
    }
}
