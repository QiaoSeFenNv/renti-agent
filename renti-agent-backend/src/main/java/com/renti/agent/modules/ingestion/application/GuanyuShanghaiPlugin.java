package com.renti.agent.modules.ingestion.application;

import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Component;

/**
 * 龙湖冠寓「上海」插件（id=guanyu_shanghai, provider=guanyu）：调用 scripts/guanyu_ingest.cjs
 * 解析 www.iguanyu.com 的 Nuxt 服务端渲染负载（window.__NUXT__），无需接口逆向。
 *
 * <p>冠寓是龙湖旗下品牌长租公寓，上海 18 个项目，公开面到「项目 × 房型」粒度。项目列表页
 * /sh/houselist 的 SSR 负载已含坐标、地址、起租价与实拍图；房型在项目详情页的 layoutList。
 * 详情跳 www.iguanyu.com/sh/guanyudetail/73/{itemId}。</p>
 */
@Component
public class GuanyuShanghaiPlugin extends NodeScriptCrawlerPlugin {

    static final String SCRIPT_PATH = "scripts/guanyu_ingest.cjs";
    static final String BASE_URL = "https://www.iguanyu.com/sh/houselist";

    public GuanyuShanghaiPlugin(IngestionService ingestionService, NodeCrawlerRunner crawlerRunner,
                                ShanghaiGeocodeEnricher geocodeEnricher) {
        super(ingestionService, crawlerRunner, geocodeEnricher,
                "guanyu_shanghai", "龙湖冠寓上海", "guanyu", SCRIPT_PATH, BASE_URL,
                "解析龙湖冠寓官网上海项目列表与项目详情的服务端渲染数据，按「项目 × 房型」入库；"
                        + "自带项目坐标与房型实拍图，详情跳原站项目页。",
                Map.of(
                        "limit", 500,
                        "requestDelayMs", 3_000,
                        "cleanupMissing", false),
                List.of("one_click_run", "scheduled_run", "stoppable", "self_operated", "review_flow"));
    }
}
