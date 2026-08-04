package com.renti.agent.modules.ingestion.application;

import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Component;

/**
 * 贝壳找房「福州租房」插件（id=beike_fuzhou, provider=beike）。
 *
 * <p>复用 scripts/beike_api_ingest.cjs：贝壳 App 列表接口按 city_id 分城市（福州 adcode=350100），
 * 分桶维度换成福州 12 区县拼音；详情跳转子域 fz.zu.ke.com。</p>
 */
@Component
public class BeikeFuzhouPlugin extends NodeScriptCrawlerPlugin {

    static final String FUZHOU_DISTRICTS =
            "gulou,taijiang,cangshan,jinan,mawei,changle,minhou,fuqing,lianjiang,minqing,luoyuan,yongtai";

    public BeikeFuzhouPlugin(IngestionService ingestionService, NodeCrawlerRunner crawlerRunner,
                             ShanghaiGeocodeEnricher geocodeEnricher) {
        super(ingestionService, crawlerRunner, geocodeEnricher,
                "beike_fuzhou", "贝壳找房福州租房", "beike", "福州",
                BeikeShanghaiPlugin.SCRIPT_PATH, "https://fz.zu.ke.com/zufang/",
                "直调贝壳 C 端公开列表接口分桶采集福州全城房源（不登录、不绕验证码），"
                        + "取名称/租金/位置/房源图作为中转简介，详情跳原站。",
                Map.of(
                        "limit", 20_000,
                        "brand", "beike",
                        "cityId", "350100",
                        "citySlug", "fz",
                        "districts", FUZHOU_DISTRICTS,
                        "requestDelayMs", 800,
                        "cleanupMissing", false),
                List.of("one_click_run", "scheduled_run", "stoppable", "open_api", "review_flow", "pagination"));
    }
}
