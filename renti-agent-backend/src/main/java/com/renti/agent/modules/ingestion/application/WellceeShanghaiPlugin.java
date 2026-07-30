package com.renti.agent.modules.ingestion.application;

import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Component;

/**
 * Wellcee（唯心所寓）「上海」插件（id=wellcee_shanghai, provider=wellcee）：调用
 * scripts/wellcee_ingest.cjs 走站点 sitemap + 详情页服务端渲染解析。
 *
 * <p>Wellcee 网页端没有房源列表页，/api/v3/frontend 的列表类接口全部要求 SSR 端签名（签名逻辑不在
 * 前端 JS 内）。可行路线是 __sitemap__/global-houses.xml 的房源详情页逐个解析：详情页 title 已含
 * 城市/行政区/户型/整合租/租金/地铁，og:image 为封面实拍。sitemap 为全国，脚本按城市过滤上海。</p>
 *
 * <p>sitemap 约 1.2 万条、上海占比约两成，脚本用 scripts/.wellcee-cursor.json 记录扫描进度，
 * limit 控制单次入库条数，可分多次续跑不重复。</p>
 */
@Component
public class WellceeShanghaiPlugin extends NodeScriptCrawlerPlugin {

    static final String SCRIPT_PATH = "scripts/wellcee_ingest.cjs";
    static final String BASE_URL = "https://www.wellcee.com/en/shanghai/rent-apartment";

    public WellceeShanghaiPlugin(IngestionService ingestionService, NodeCrawlerRunner crawlerRunner,
                                 ShanghaiGeocodeEnricher geocodeEnricher) {
        super(ingestionService, crawlerRunner, geocodeEnricher,
                "wellcee_shanghai", "Wellcee 上海租房", "wellcee", SCRIPT_PATH, BASE_URL,
                "按 Wellcee 官方 sitemap 逐个解析房源详情页的服务端渲染数据，过滤出上海房源；"
                        + "带游标可分批续跑，详情跳原站房源页。",
                Map.of(
                        "limit", 300,
                        "requestDelayMs", 1_500,
                        "cleanupMissing", false),
                List.of("one_click_run", "scheduled_run", "stoppable", "resumable", "review_flow"));
    }
}
