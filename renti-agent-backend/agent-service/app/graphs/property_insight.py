"""房源详情洞察（LangGraph StateGraph 版）。

fetch_context → llm_analyze →（失败条件边）→ rule_fallback。
context 除 graph/vector 补充外，接入高德真实数据：周边商业 POI（around-poi）
与到用户常用地点（家/公司）的公交通勤（commute），让环境/通勤评分有真实依据。
"""

from __future__ import annotations

import json
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import UTC, datetime
from typing import Any

import anyio
from langchain_core.messages import HumanMessage, SystemMessage
from langgraph.graph import END, START, StateGraph
from typing_extensions import TypedDict

from app import tools
from app.llm import extract_json_object, get_chat_model, invoke_json, llm_configured, message_text

AGENT_NAME = "PropertyInsightAgent"
AGENT_VERSION = "property-insight-v3-langgraph"


# ---------------------------------------------------------------------------
# property-insight（StateGraph：fetch_context → llm_analyze → [rule_fallback]）
# ---------------------------------------------------------------------------


class InsightState(TypedDict, total=False):
    listing: dict[str, Any]
    listing_id: str
    focus: str
    user_id: int
    context: dict[str, Any]
    insight: dict[str, Any] | None
    mode: str
    status: str
    trace: list[dict[str, str]]


def _fetch_context_node(state: InsightState) -> dict[str, Any]:
    context = _insight_context(
        state.get("listing") or {}, state.get("listing_id") or "",
        state.get("focus") or "balanced", int(state.get("user_id") or 0),
        state.get("trace") or [],
    )
    return {"context": context}


def _llm_analyze_node(state: InsightState) -> dict[str, Any]:
    trace = state.get("trace") or []
    if not llm_configured():
        trace.insert(0, {"tool": "property_insight_agent", "status": "not_configured", "summary": "DeepSeek 未配置，使用规则计算。"})
        return {"insight": None, "mode": "rules", "status": "fallback"}
    try:
        parsed = invoke_json(
            [
                SystemMessage(content=_insight_system_prompt()),
                HumanMessage(content=json.dumps({"focus": state.get("focus"), "context": state.get("context")}, ensure_ascii=False)),
            ],
            temperature=0.2,
        )
        insight = _normalize_insight(parsed, state.get("listing") or {})
        trace.insert(0, {"tool": "property_insight_agent", "status": "success", "summary": "LLM 已生成房源结构化分析。"})
        return {"insight": insight, "mode": "llm", "status": "success"}
    except Exception as exc:
        trace.insert(0, {"tool": "property_insight_agent", "status": "fallback",
                         "summary": f"LLM 分析失败，使用规则计算：{exc.__class__.__name__}: {str(exc)[:120]}"})
        return {"insight": None, "mode": "rules", "status": "fallback"}


def _rule_fallback_node(state: InsightState) -> dict[str, Any]:
    return {"insight": _rule_insight(state.get("listing") or {})}


def _route_after_analyze(state: InsightState) -> str:
    return END if state.get("insight") else "rule_fallback"


_insight_graph = None


def _get_insight_graph():
    global _insight_graph
    if _insight_graph is None:
        builder = StateGraph(InsightState)
        builder.add_node("fetch_context", _fetch_context_node)
        builder.add_node("llm_analyze", _llm_analyze_node)
        builder.add_node("rule_fallback", _rule_fallback_node)
        builder.add_edge(START, "fetch_context")
        builder.add_edge("fetch_context", "llm_analyze")
        builder.add_conditional_edges("llm_analyze", _route_after_analyze, {"rule_fallback": "rule_fallback", END: END})
        builder.add_edge("rule_fallback", END)
        _insight_graph = builder.compile()
    return _insight_graph


def run_property_insight(payload: dict[str, Any]) -> dict[str, Any]:
    from app.llm import set_llm_disabled, set_llm_override

    set_llm_override(payload.get("llm"))
    set_llm_disabled(bool(payload.get("llmDisabled")))
    started = time.perf_counter()
    listing = payload.get("listing") if isinstance(payload.get("listing"), dict) else {}
    listing_id = str(payload.get("listingId") or listing.get("listingId") or listing.get("id") or "")
    focus = str(payload.get("focus") or "balanced")
    user_id = int(payload.get("userId") or 0)
    trace: list[dict[str, str]] = []

    if not listing and listing_id:
        listing = tools.listing_detail(listing_id, trace) or {}
    if not listing:
        return {"ok": False, "code": "not_found", "summary": "房源不存在或没有可分析的房源数据。", "toolTrace": trace}

    result_state = _get_insight_graph().invoke({
        "listing": listing,
        "listing_id": listing_id,
        "focus": focus,
        "user_id": user_id,
        "trace": trace,
    })
    insight = result_state.get("insight") or _rule_insight(listing)
    mode = str(result_state.get("mode") or "rules")
    status = str(result_state.get("status") or "fallback")
    model, provider = "", "local"
    if mode == "llm":
        from app.llm import get_override_model
        model, provider = get_override_model(), "deepseek"

    computed_at = datetime.now(UTC).isoformat()
    warnings = _string_list(insight.get("warnings"))[:8]
    detail_patch = {
        "insight": insight.get("insight") or insight.get("summary") or "",
        "pros": _string_list(insight.get("pros"))[:6],
        "cons": _string_list(insight.get("cons"))[:6],
        "nearbyPois": (result_state.get("context") or {}).get("nearbyPois") or [],
        "anchorCommutes": (result_state.get("context") or {}).get("anchorCommutes") or [],
        "score": _bounded_int(insight.get("score"), default=60, minimum=0, maximum=100),
        "valueIndex": {
            "score": _bounded_int(insight.get("score"), default=60, minimum=0, maximum=100),
            "summary": _clean(insight.get("scoreSummary"), default="已结合房租、居住环境、户型面积和配套完成评分。", limit=500),
            "factors": _factor_rows(insight.get("scoreFactors")),
            "evidence": _string_list(insight.get("scoreEvidence"))[:6],
        },
        "environmentEvaluation": {
            "score": _bounded_int(insight.get("environmentScore"), default=60, minimum=0, maximum=100),
            "summary": _clean(insight.get("environmentSummary"), default="已按周边生活环境和房源基础信息进行判断。", limit=500),
            "factors": _string_list(insight.get("environmentFactors"))[:6],
        },
        "commuteEvaluation": {
            "score": _bounded_int(insight.get("commuteScore"), default=60, minimum=0, maximum=100),
            "summary": _clean(insight.get("commuteSummary"), default="已结合地铁距离和通勤字段进行通勤判断。", limit=500),
            "factors": _string_list(insight.get("commuteFactors"))[:6],
            "routeNote": _clean(insight.get("commuteRouteNote"), default="地图展示为直线距离；路线距离和时长以后端地图路线服务为准。", limit=500),
        },
        "analysisMeta": {
            "status": _clean(insight.get("status"), default="ready", limit=20),
            "source": "llm" if mode == "llm" else "local_fallback",
            "computedAt": computed_at,
            "warnings": warnings,
            "model": model,
            "agentMode": mode,
        },
    }
    return {
        "ok": True,
        "listingId": listing_id,
        "cacheHit": False,
        "summary": insight.get("summary") or "房源分析已生成。",
        "analysis": {
            "status": detail_patch["analysisMeta"]["status"],
            "source": detail_patch["analysisMeta"]["source"],
            "computedAt": computed_at,
            "warnings": warnings,
            "insight": insight,
        },
        "detailPatch": detail_patch,
        "toolTrace": trace,
        "agent": {
            "name": AGENT_NAME,
            "version": AGENT_VERSION,
            "mode": mode,
            "status": status,
            "provider": provider,
            "model": model,
            "usage": {},
            "durationMs": round((time.perf_counter() - started) * 1000),
            "userId": user_id,
        },
    }


def _build_detail_patch(
    insight: dict[str, Any],
    context: dict[str, Any] | None,
    mode: str,
    model: str,
) -> dict[str, Any]:
    """构造前端 detailPatch（同步与流式共用）。"""
    computed_at = datetime.now(UTC).isoformat()
    warnings = _string_list(insight.get("warnings"))[:8]
    return {
        "insight": insight.get("insight") or insight.get("summary") or "",
        "pros": _string_list(insight.get("pros"))[:6],
        "cons": _string_list(insight.get("cons"))[:6],
        "nearbyPois": (context or {}).get("nearbyPois") or [],
        "anchorCommutes": (context or {}).get("anchorCommutes") or [],
        "score": _bounded_int(insight.get("score"), default=60, minimum=0, maximum=100),
        "valueIndex": {
            "score": _bounded_int(insight.get("score"), default=60, minimum=0, maximum=100),
            "summary": _clean(insight.get("scoreSummary"), default="已结合房租、居住环境、户型面积和配套完成评分。", limit=500),
            "factors": _factor_rows(insight.get("scoreFactors")),
            "evidence": _string_list(insight.get("scoreEvidence"))[:6],
        },
        "environmentEvaluation": {
            "score": _bounded_int(insight.get("environmentScore"), default=60, minimum=0, maximum=100),
            "summary": _clean(insight.get("environmentSummary"), default="已按周边生活环境和房源基础信息进行判断。", limit=500),
            "factors": _string_list(insight.get("environmentFactors"))[:6],
        },
        "commuteEvaluation": {
            "score": _bounded_int(insight.get("commuteScore"), default=60, minimum=0, maximum=100),
            "summary": _clean(insight.get("commuteSummary"), default="已结合地铁距离和通勤字段进行通勤判断。", limit=500),
            "factors": _string_list(insight.get("commuteFactors"))[:6],
            "routeNote": _clean(insight.get("commuteRouteNote"), default="地图展示为直线距离；路线距离和时长以后端地图路线服务为准。", limit=500),
        },
        "analysisMeta": {
            "status": _clean(insight.get("status"), default="ready", limit=20),
            "source": "llm" if mode == "llm" else "local_fallback",
            "computedAt": computed_at,
            "warnings": warnings,
            "model": model,
            "agentMode": mode,
        },
    }


async def run_property_insight_stream(payload: dict[str, Any]):
    """流式房源洞察（SSE）：LLM 生成过程中逐字输出 content，最终输出 final 完整结果。"""
    from app.llm import set_llm_disabled, set_llm_override

    set_llm_override(payload.get("llm"))
    set_llm_disabled(bool(payload.get("llmDisabled")))
    listing = payload.get("listing") if isinstance(payload.get("listing"), dict) else {}
    listing_id = str(payload.get("listingId") or listing.get("listingId") or listing.get("id") or "")
    focus = str(payload.get("focus") or "balanced")
    user_id = int(payload.get("userId") or 0)
    trace: list[dict[str, str]] = []

    if not listing and listing_id:
        listing = await anyio.to_thread.run_sync(tools.listing_detail, listing_id, trace) or {}
    if not listing:
        yield json.dumps({"type": "error", "code": "not_found", "summary": "房源不存在或没有可分析的房源数据。"}, ensure_ascii=False) + "\n"
        return

    context = await anyio.to_thread.run_sync(_insight_context, listing, listing_id, focus, user_id, trace)
    mode, status, model, provider = "rules", "fallback", "", "local"
    full_text = ""

    if llm_configured():
        try:
            model = get_chat_model(temperature=0.2)
            messages = [
                SystemMessage(content=_insight_system_prompt()),
                HumanMessage(content=json.dumps({"focus": focus, "context": context}, ensure_ascii=False)),
            ]
            async for chunk in model.astream(messages):
                text = message_text(chunk)
                if text:
                    full_text += text
                    yield json.dumps({"type": "content", "delta": text}, ensure_ascii=False) + "\n"
            mode, status, provider = "llm", "success", "deepseek"
        except Exception as exc:
            trace.insert(0, {"tool": "property_insight_agent", "status": "fallback",
                             "summary": f"LLM 分析失败，使用规则计算：{exc.__class__.__name__}: {str(exc)[:120]}"})
            yield json.dumps({"type": "thinking", "action": "LLM 分析失败，改用规则评分"}, ensure_ascii=False) + "\n"
    else:
        trace.insert(0, {"tool": "property_insight_agent", "status": "not_configured", "summary": "DeepSeek 未配置，使用规则计算。"})

    if mode == "llm":
        try:
            insight = _normalize_insight(extract_json_object(full_text), listing)
        except Exception:
            insight = _rule_insight(listing)
            mode, status = "rules", "fallback"
    else:
        insight = _rule_insight(listing)
    if mode == "llm":
        from app.llm import get_override_model
        model = get_override_model()

    detail_patch = _build_detail_patch(insight, context, mode, model)
    warnings = _string_list(insight.get("warnings"))[:8]
    result = {
        "ok": True,
        "listingId": listing_id,
        "cacheHit": False,
        "summary": insight.get("summary") or "房源分析已生成。",
        "analysis": {
            "status": detail_patch["analysisMeta"]["status"],
            "source": detail_patch["analysisMeta"]["source"],
            "computedAt": detail_patch["analysisMeta"]["computedAt"],
            "warnings": warnings,
            "insight": insight,
        },
        "detailPatch": detail_patch,
        "toolTrace": trace,
        "agent": {
            "name": AGENT_NAME,
            "version": AGENT_VERSION,
            "mode": mode,
            "status": status,
            "provider": provider,
            "model": model,
            "usage": {},
            "userId": user_id,
        },
    }
    yield json.dumps({"type": "content", "delta": "", "done": True}, ensure_ascii=False) + "\n"
    yield json.dumps({"type": "final", **result}, ensure_ascii=False) + "\n"


def _insight_context(listing: dict[str, Any], listing_id: str, focus: str, user_id: int, trace: list[dict[str, str]]) -> dict[str, Any]:
    city = str(listing.get("city") or "上海")
    context: dict[str, Any] = {
        "listingId": listing_id,
        "listing": _public_listing(listing),
        "focus": focus,
    }
    lon, lat = _listing_coords(listing)
    if lon is not None:
        similar_text = " ".join(str(part) for part in [listing.get("community"), listing.get("layout"), listing.get("businessArea")] if part)

        # Stage 1: 并行执行所有独立工具调用（around_poi / saved_places / graph / vector）
        around_result = None
        places: list[dict[str, Any]] = []
        related: list[dict[str, Any]] = []
        vector_hits: list[dict[str, Any]] = []
        with ThreadPoolExecutor(max_workers=4) as pool:
            fs: dict[str, Any] = {}
            fs["around"] = pool.submit(
                tools.around_poi, trace, longitude=lon, latitude=lat, city=city,
                keywords="商场|超市|餐饮|医院|公园", radius_m=1500, limit=12,
            )
            if user_id > 0:
                fs["places"] = pool.submit(tools.saved_places, user_id, trace)
            if listing_id:
                fs["graph"] = pool.submit(tools.search_listings_graph, [listing_id], city, trace)
            if similar_text:
                fs["vector"] = pool.submit(tools.search_listings_vector, similar_text, city, 5, trace)
            for key, future in fs.items():
                try:
                    result = future.result()
                    if key == "around":
                        around_result = result
                    elif key == "places":
                        places = result or []
                    elif key == "graph":
                        related = result or []
                    elif key == "vector":
                        vector_hits = result or []
                except Exception:
                    pass  # 每个工具函数内部已处理异常并写 trace

        # 处理 around_poi 结果
        if around_result and isinstance(around_result.get("pois"), list):
            context["nearbyPois"] = [
                {
                    "name": poi.get("name"),
                    "type": poi.get("type"),
                    "distanceM": poi.get("distanceM"),
                    "longitude": poi.get("longitude"),
                    "latitude": poi.get("latitude"),
                }
                for poi in around_result["pois"][:12]
                if isinstance(poi, dict)
            ]

        # Stage 2: 并行执行多个通勤查询（每个常用地点独立）
        if user_id > 0 and places:
            commutes: list[dict[str, Any]] = []
            with ThreadPoolExecutor(max_workers=min(len(places), 3)) as pool:
                commute_futures = [
                    pool.submit(_run_commute, place, lon, lat, city, trace)
                    for place in places[:3]
                ]
                for f in as_completed(commute_futures):
                    try:
                        data = f.result()
                        if data:
                            commutes.append(data)
                    except Exception:
                        pass
            if commutes:
                context["anchorCommutes"] = commutes

        # 处理 graph 结果
        if listing_id and related and isinstance(related[0].get("relations"), list):
            context["graphRelations"] = related[0]["relations"][:8]

        # 处理 vector 结果
        if similar_text and vector_hits:
            context["similarListings"] = [
                {
                    "listingId": hit.get("listingId"),
                    "score": hit.get("score"),
                    "title": (hit.get("payload") or {}).get("title") if isinstance(hit.get("payload"), dict) else hit.get("title"),
                    "rentPrice": (hit.get("payload") or {}).get("rentPrice") if isinstance(hit.get("payload"), dict) else hit.get("rentPrice"),
                }
                for hit in vector_hits
                if str(hit.get("listingId") or "") != listing_id
            ][:4]
    return context


def _run_commute(
    place: dict[str, Any], lon: float, lat: float, city: str, trace: list[dict[str, str]],
) -> dict[str, Any] | None:
    """线程级辅助：单个通勤查询，供 ThreadPoolExecutor 调用。"""
    data = tools.commute(
        trace, origin_longitude=lon, origin_latitude=lat,
        destination_text=str(place.get("label") or ""),
        destination_longitude=_float_or_none(place.get("longitude")),
        destination_latitude=_float_or_none(place.get("latitude")),
        city=city, mode="transit",
    )
    if data:
        return {
            "anchor": place.get("label"),
            "address": place.get("address"),
            "transit": data.get("transit"),
            "driving": data.get("driving"),
        }
    return None


def _public_listing(listing: dict[str, Any]) -> dict[str, Any]:
    return {
        "city": listing.get("city") or "",
        "district": listing.get("district") or "",
        "businessArea": listing.get("businessArea") or "",
        "community": listing.get("community") or "",
        "title": listing.get("title") or "",
        "rentPrice": listing.get("rentPrice"),
        "layout": listing.get("layout") or "",
        "areaSqm": listing.get("areaSqm"),
        "rentType": listing.get("rentType") or "",
        "nearestMetro": listing.get("nearestMetro") or "",
        "metroDistanceM": listing.get("metroDistanceM"),
        "commuteMinutes": listing.get("commuteMinutes"),
        "tags": _string_list(listing.get("tags"))[:10],
        "riskTags": _string_list(listing.get("riskTags"))[:6],
        "source": listing.get("source") or "",
        "sourceUrl": listing.get("sourceUrl") or "",
    }


def _insight_system_prompt() -> str:
    return (
        "你是 PropertyInsightAgent，负责单套租房房源详情分析。"
        "只能基于用户消息中的 context 输出，不得编造价格、联系方式、可租状态或来源。"
        "字段缺失时必须写明数据暂缺或需要核验，并降低相应评分。"
        "graphRelations 和 similarListings 只是补充证据，不能当作已核验事实。"
        "nearbyPois 是高德实测的周边配套（含距离，米），environmentScore/environmentFactors 应优先引用它们。"
        "anchorCommutes 是房源到用户常用地点（家/公司等）的高德实测通勤（transit 公交/driving 驾车，"
        "durationSeconds 秒、distanceM 米），commuteScore/commuteSummary 应优先引用它们并换算成分钟。"
        "请只输出 JSON 对象，字段包含：status, summary, insight, score, scoreSummary, scoreFactors, scoreEvidence, "
        "environmentScore, environmentSummary, environmentFactors, commuteScore, commuteSummary, commuteFactors, "
        "commuteRouteNote, pros, cons, warnings。"
        "score/environmentScore/commuteScore 都是 0-100 整数，评分要客观。"
        "scoreFactors 是对象数组，每项包含 label 和 value。"
        "pros/cons/scoreEvidence/environmentFactors/commuteFactors/warnings 都是中文字符串数组。"
        "status 可选 ready 或 partial。"
    )


def _normalize_insight(value: dict[str, Any], listing: dict[str, Any]) -> dict[str, Any]:
    fallback = _rule_insight(listing)
    return {
        "status": _clean(value.get("status"), default=fallback["status"], limit=20),
        "summary": _clean(value.get("summary"), default=fallback["summary"], limit=500),
        "insight": _clean(value.get("insight"), default=fallback["insight"], limit=1000),
        "score": _bounded_int(value.get("score"), default=int(fallback["score"]), minimum=0, maximum=100),
        "scoreSummary": _clean(value.get("scoreSummary"), default=fallback["scoreSummary"], limit=500),
        "scoreFactors": _factor_rows(value.get("scoreFactors")) or fallback["scoreFactors"],
        "scoreEvidence": _string_list(value.get("scoreEvidence"))[:6] or fallback["scoreEvidence"],
        "environmentScore": _bounded_int(value.get("environmentScore"), default=int(fallback["environmentScore"]), minimum=0, maximum=100),
        "environmentSummary": _clean(value.get("environmentSummary"), default=fallback["environmentSummary"], limit=500),
        "environmentFactors": _string_list(value.get("environmentFactors"))[:6] or fallback["environmentFactors"],
        "commuteScore": _bounded_int(value.get("commuteScore"), default=int(fallback["commuteScore"]), minimum=0, maximum=100),
        "commuteSummary": _clean(value.get("commuteSummary"), default=fallback["commuteSummary"], limit=500),
        "commuteFactors": _string_list(value.get("commuteFactors"))[:6] or fallback["commuteFactors"],
        "commuteRouteNote": _clean(value.get("commuteRouteNote"), default=fallback["commuteRouteNote"], limit=500),
        "pros": _string_list(value.get("pros"))[:6] or fallback["pros"],
        "cons": _string_list(value.get("cons"))[:6] or fallback["cons"],
        "warnings": _string_list(value.get("warnings"))[:8],
    }


def _rule_insight(listing: dict[str, Any]) -> dict[str, Any]:
    """LLM 不可用时的规则评分（公式对齐旧 property_insight_agent 规则模式）。"""
    title = str(listing.get("title") or listing.get("community") or "当前房源")
    environment_score = _environment_score(listing)
    commute_score = _commute_score(listing)
    value_score = _value_score(listing, environment_score, commute_score)
    metro = str(listing.get("nearestMetro") or "附近地铁待核验")
    metro_distance = _optional_int(listing.get("metroDistanceM"))

    pros = [f"{title} 已接入房源详情分析。"]
    if listing.get("layout"):
        pros.append(f"户型 {listing.get('layout')}，面积约 {listing.get('areaSqm') or '待补'}㎡。")
    if metro_distance:
        pros.append(f"最近轨交 {metro}，约 {metro_distance} 米。")
    if listing.get("tags"):
        pros.append("标签：" + "、".join(_string_list(listing.get("tags"))[:3]) + "。")

    cons = _string_list(listing.get("riskTags"))[:4]
    if not listing.get("sourceUrl"):
        cons.append("缺少来源链接，签约前需要人工核验。")
    if not cons:
        cons.append("价格、图片、可租状态仍需以来源平台为准。")

    commute_minutes = _optional_int(listing.get("commuteMinutes"))
    return {
        "status": "partial",
        "summary": f"{title} 的分析已按规则生成，建议重点核验来源、通勤和合同细节。",
        "insight": " ".join(pros[:4]),
        "score": value_score,
        "scoreSummary": f"综合评分 {value_score} 分：居住环境 {environment_score} 分，通勤效率 {commute_score} 分；租金和面积按采集字段客观折算。",
        "scoreFactors": [
            {"label": "居住环境", "value": f"{environment_score} 分，参考配套标签、地铁距离和基础字段。"},
            {"label": "通勤效率", "value": f"{commute_score} 分，参考地铁距离和通勤分钟数。"},
            {"label": "租金面积", "value": f"{listing.get('rentPrice') or '租金待补'} 元/月 / {listing.get('areaSqm') or '面积待补'}㎡。"},
            {"label": "户型", "value": str(listing.get("layout") or "户型待补")},
        ],
        "scoreEvidence": [],
        "environmentScore": environment_score,
        "environmentSummary": f"环境评分 {environment_score} 分。标签 {len(_string_list(listing.get('tags')))} 个，最近轨交参考为 {metro}。",
        "environmentFactors": [
            f"房源标签：{('、'.join(_string_list(listing.get('tags'))[:4])) or '待补'}。",
            f"面积/户型：{listing.get('areaSqm') or '待补'}㎡ / {listing.get('layout') or '待补'}。",
        ],
        "commuteScore": commute_score,
        "commuteSummary": (
            f"通勤评分 {commute_score} 分。距地铁约 {metro_distance} 米" + (f"，通勤约 {commute_minutes} 分钟。" if commute_minutes else "。")
            if metro_distance
            else f"通勤评分 {commute_score} 分。地铁距离数据待补全。"
        ),
        "commuteFactors": [
            f"最近地铁：{metro}，约 {metro_distance or '待补'} 米。",
            f"通勤分钟数：{commute_minutes or '待补'}。",
        ],
        "commuteRouteNote": "地图展示为直线距离；路线距离和时长以后端地图路线服务为准。",
        "pros": pros[:5],
        "cons": cons[:5],
        "warnings": [],
    }


def _environment_score(listing: dict[str, Any]) -> int:
    score = 54
    tags = _string_list(listing.get("tags"))
    if tags:
        score += min(18, len(tags) * 3)
    metro_distance = _optional_int(listing.get("metroDistanceM"))
    if metro_distance and metro_distance <= 1000:
        score += 10
    area = _optional_int(listing.get("areaSqm"))
    if area and area >= 35:
        score += 4
    if listing.get("layout"):
        score += 4
    risk_tags = _string_list(listing.get("riskTags"))
    if risk_tags:
        score -= min(12, len(risk_tags) * 4)
    return max(20, min(95, score))


def _commute_score(listing: dict[str, Any]) -> int:
    score = 62
    duration = _optional_int(listing.get("commuteMinutes"))
    metro_distance = _optional_int(listing.get("metroDistanceM"))
    if duration:
        if duration <= 25:
            score += 20
        elif duration <= 45:
            score += 8
        elif duration >= 75:
            score -= 18
        else:
            score -= 6
    if metro_distance:
        if metro_distance <= 800:
            score += 10
        elif metro_distance >= 1800:
            score -= 8
    return max(20, min(96, score))


def _value_score(listing: dict[str, Any], environment_score: int, commute_score: int) -> int:
    base = round(environment_score * 0.42 + commute_score * 0.34 + 55 * 0.24)
    price = _optional_int(listing.get("rentPrice"))
    area = _optional_int(listing.get("areaSqm"))
    if price and area:
        unit_price = price / max(area, 1)
        if unit_price <= 120:
            base += 10
        elif unit_price <= 180:
            base += 4
        elif unit_price >= 260:
            base -= 12
    elif price:
        if price <= 4500:
            base += 5
        elif price >= 9000:
            base -= 8
    if listing.get("layout"):
        base += 3
    return max(20, min(96, base))


def _factor_rows(value: Any) -> list[dict[str, str]]:
    rows: list[dict[str, str]] = []
    if isinstance(value, list):
        for item in value:
            if isinstance(item, dict):
                label = _clean(item.get("label") or item.get("name"), limit=80)
                text = _clean(item.get("value") or item.get("summary"), limit=180)
                if label and text:
                    rows.append({"label": label, "value": text})
            else:
                text = _clean(item, limit=180)
                if text:
                    rows.append({"label": "评分依据", "value": text})
    return rows[:6]


# ---------------------------------------------------------------------------
# 小工具
# ---------------------------------------------------------------------------


def _clean(value: Any, default: str = "", limit: int = 200) -> str:
    cleaned = " ".join(str(value or "").strip().split()) or default
    return cleaned[:limit]


def _string_list(value: Any) -> list[str]:
    import re

    if isinstance(value, list):
        return [_clean(item, limit=160) for item in value if _clean(item, limit=160)]
    if isinstance(value, str):
        return [_clean(item, limit=160) for item in re.split(r"[,，、;；\n]+", value) if item.strip()]
    return []


def _optional_int(value: Any) -> int | None:
    if value in (None, ""):
        return None
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return None


def _bounded_int(value: Any, default: int, minimum: int, maximum: int) -> int:
    parsed = _optional_int(value)
    if parsed is None:
        parsed = default
    return max(minimum, min(maximum, parsed))


def _listing_coords(listing: dict[str, Any]) -> tuple[float | None, float | None]:
    lon = _float_or_none(listing.get("longitude"))
    lat = _float_or_none(listing.get("latitude"))
    if lon in (None, 0.0) or lat in (None, 0.0):
        return None, None
    return lon, lat


def _float_or_none(value: Any) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None
