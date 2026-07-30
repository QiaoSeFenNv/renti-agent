package com.renti.agent.modules.ingestion.application;

import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Component;

/**
 * 自如「上海租房」插件（id=ziroom_shanghai, provider=ziroom）：调用 scripts/ziroom_ingest.cjs
 * 用 puppeteer-core 无头渲染 sh.ziroom.com 列表页。
 *
 * <p>自如为长租公寓自持自营，房源均真实在租、无中介钓鱼房。价格在列表页用雪碧图字体加密且每次请求
 * 轮换 PNG，脚本按「参考字形模板匹配」在抓取时动态解码；解码失败的房源 rent_price=0，因缺必填字段
 * 而滞留人工审核。中转定位下只取列表页图，不再进详情页补相册。</p>
 */
@Component
public class ZiroomShanghaiPlugin extends NodeScriptCrawlerPlugin {

    static final String SCRIPT_PATH = "scripts/ziroom_ingest.cjs";
    static final String BASE_URL = "https://sh.ziroom.com/z/";

    public ZiroomShanghaiPlugin(IngestionService ingestionService, NodeCrawlerRunner crawlerRunner,
                                ShanghaiGeocodeEnricher geocodeEnricher) {
        super(ingestionService, crawlerRunner, geocodeEnricher,
                "ziroom_shanghai", "自如上海租房", "ziroom", SCRIPT_PATH, BASE_URL,
                "用本机 Chrome 无头渲染 sh.ziroom.com 公开租房列表页，读取自如自营房源（真实性最高）；"
                        + "价格雪碧图抓取时字形模板匹配动态解码；不登录、不绕过验证码。",
                Map.of(
                        "pages", 60,
                        "limit", 5_000,
                        "requestDelayMs", 8_000,
                        "cleanupMissing", false),
                List.of("one_click_run", "scheduled_run", "stoppable", "self_operated", "review_flow", "pagination"));
    }
}
