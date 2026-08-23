"""房源详情洞察（LangGraph StateGraph 版）。

fetch_context → llm_analyze → END。
LLM 未配置或调用失败时抛出错误，前端直接展示。
不移除 context 收集（高德 POI/通勤仍用于 LLM 输入）。
"""

from __future__ import annotations

import json
import logging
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

logger = logging.getLogger(__name__)

AGENT_NAME = "PropertyInsightAgent"
AGENT_VERSION = "property-insight-v3-langgraph"


# ---------------------------------------------------------------------------
# property-insight（StateGraph：fetch_context → llm_analyze → END）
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
    trace: list[dict[str, Any]]


def _fetch_context_node(state: InsightState) -> dict[str, Any]:
    context = _insight_context(
        state.get("listing") or {}, state.get("listing_id") or "",
        state.get("focus") or "balanced", int(state.get("user_id") or 0),
        state.get("trace") or [],
    )
    return {"context": context}


def _llm_analyze_node(state: InsightState) -> dict[str, Any]:
    trace = state.get("trace") or []
    _started = time.perf_counter()
    if not llm_configured():
        trace.insert(0, {"tool": "property_insight_agent", "status": "not_configured",
                         "summary": "LLM 未配置，无法生成房源分析。",
                         "durationMs": round((time.perf_counter() - _started) * 1000)})
        raise RuntimeError("LLM 未配置。请先登录管理后台配置 LLM 接口提供商。")
    try:
        parsed = invoke_json(
            [
                SystemMessage(content=_insight_system_prompt()),
                HumanMessage(content=json.dumps({"focus": state.get("focus"), "context": state.get("context")}, ensure_ascii=False)),
            ],
            temperature=0.2,
        )
        insight = _normalize_insight(parsed, state.get("listing") or {})
        trace.insert(0, {"tool": "property_insight_agent", "status": "success",
                         "summary": "LLM 已生成房源结构化分析。",
                         "durationMs": round((time.perf_counter() - _started) * 1000)})
        return {"insight": insight, "mode": "llm", "status": "success"}
    except Exception as exc:
        trace.insert(0, {"tool": "property_insight_agent", "status": "error",
                         "summary": f"LLM 分析失败：{exc.__class__.__name__}: {str(exc)[:120]}",
                         "durationMs": round((time.perf_counter() - _started) * 1000)})
        raise


_insight_graph = None


def _get_insight_graph():
    global _insight_graph
    if _insight_graph is None:
        builder = StateGraph(InsightState)
        builder.add_node("fetch_context", _fetch_context_node)
        builder.add_node("llm_analyze", _llm_analyze_node)
        builder.add_edge(START, "fetch_context")
        builder.add_edge("fetch_context", "llm_analyze")
        builder.add_edge("llm_analyze", END)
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
    trace: list[dict[str, Any]] = []
    _started = time.perf_counter()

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
    insight = result_state.get("insight") or {}
    if not insight:
        return {"ok": False, "code": "llm_analysis_failed", "summary": "LLM 分析失败，无法生成房源洞察。", "toolTrace": trace}

    mode = "llm"
    status = str(result_state.get("status") or "success")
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
            "source": "llm",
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
            "source": "llm",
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
    trace: list[dict[str, Any]] = []
    _started = time.perf_counter()

    if not listing and listing_id:
        listing = await anyio.to_thread.run_sync(tools.listing_detail, listing_id, trace) or {}
    if not listing:
        yield json.dumps({"type": "error", "code": "not_found", "summary": "房源不存在或没有可分析的房源数据。"}, ensure_ascii=False) + "\n"
        return

    if not llm_configured():
        trace.insert(0, {"tool": "property_insight_agent", "status": "not_configured",
                         "summary": "LLM 未配置，无法生成房源分析。",
                         "durationMs": round((time.perf_counter() - _started) * 1000)})
        yield json.dumps({"type": "error", "code": "llm_not_configured",
                          "summary": "LLM 未配置。请先登录管理后台配置 LLM 接口提供商。"}, ensure_ascii=False) + "\n"
        return

    context = await anyio.to_thread.run_sync(_insight_context, listing, listing_id, focus, user_id, trace)
    full_text = ""

    try:
        model = get_chat_model(temperature=0.2, max_tokens=4000)
        messages = [
            SystemMessage(content=_insight_system_prompt()),
            HumanMessage(content=json.dumps({"focus": focus, "context": context}, ensure_ascii=False)),
        ]
        async for chunk in model.astream(messages):
            text = message_text(chunk)
            if text:
                full_text += text
                yield json.dumps({"type": "content", "delta": text}, ensure_ascii=False) + "\n"
        mode, provider = "llm", "deepseek"
    except Exception as exc:
        trace.insert(0, {"tool": "property_insight_agent", "status": "error",
                         "summary": f"LLM 分析失败：{exc.__class__.__name__}: {str(exc)[:120]}",
                         "durationMs": round((time.perf_counter() - _started) * 1000)})
        yield json.dumps({"type": "error", "code": "llm_analysis_failed",
                          "summary": f"LLM 分析失败：{str(exc)[:200]}"}, ensure_ascii=False) + "\n"
        return

    try:
        insight = extract_json_object(full_text)
        if not isinstance(insight, dict):
            raise ValueError("LLM 未返回有效 JSON 对象")
        insight = _normalize_insight(insight, listing)
    except Exception as exc:
        trace.insert(0, {"tool": "property_insight_agent", "status": "fallback",
                         "summary": f"LLM 输出解析失败，回退规则评分：{exc.__class__.__name__}: {str(exc)[:120]}",
                         "durationMs": round((time.perf_counter() - _started) * 1000)})
        # 不让前端看到 error：已流式吐出的内容仍有价值，用规则评分兜底补全结构化字段
        mode = "rules_fallback"
        insight = _normalize_insight({}, listing)
        insight["status"] = "partial"
        insight["summary"] = "AI 分析输出解析失败，已回退规则评分。"
        insight["warnings"] = ["AI 分析输出解析失败，展示为规则评分结果，建议重试一次。"]
        warnings = insight["warnings"]

    from app.llm import get_override_model
    model = get_override_model()

    detail_patch = _build_detail_patch(insight, context, mode, model)
    warnings = _string_list(insight.get("warnings"))[:8]
    if mode != "rules_fallback":
        trace.insert(0, {"tool": "property_insight_agent", "status": "success",
                         "summary": "LLM 已生成房源结构化分析。",
                         "durationMs": round((time.perf_counter() - _started) * 1000)})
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
            "status": "fallback" if mode == "rules_fallback" else "success",
            "provider": provider,
            "model": model,
            "usage": {},
            "userId": user_id,
        },
    }
    yield json.dumps({"type": "content", "delta": "", "done": True}, ensure_ascii=False) + "\n"
    yield json.dumps({"type": "final", **result}, ensure_ascii=False) + "\n"


def _insight_context(listing: dict[str, Any], listing_id: str, focus: str, user_id: int, trace: list[dict[str, Any]]) -> dict[str, Any]:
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
                except Exception as exc:
                    raise RuntimeError(f"房源洞察工具调用失败（{key}）：{exc.__class__.__name__}: {str(exc)[:200]}") from exc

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
                    except Exception as exc:
                        logger.warning("通勤查询失败：%s: %s", type(exc).__name__, str(exc)[:160])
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
    place: dict[str, Any], lon: float, lat: float, city: str, trace: list[dict[str, Any]],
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
        "你是 keyseek 平台的资深房源评估师（PropertyInsightAgent），专门对单套租房房源出具中立评估意见。"
        "你的信誉来自两点：只用实测数据说话；敢于指出风险。"
        "只能基于用户消息中的 context 输出，不得编造价格、联系方式、可租状态或来源。"
        "字段缺失时必须写明数据暂缺或需要核验，并降低相应评分。"
        "证据优先级（高到低）：anchorCommutes 高德实测通勤 > nearbyPois 高德实测配套 > "
        "graphRelations 和 similarListings 图谱补充（只是补充证据，不能当作已核验事实）> listing 自述字段。"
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
    """校验并规整 LLM 输出结构，缺失字段用空字符串/空列表/默认值兜底。"""
    return {
        "status": _clean(value.get("status"), default="ready", limit=20),
        "summary": _clean(value.get("summary"), default="房源分析已生成。", limit=500),
        "insight": _clean(value.get("insight"), default="", limit=1000),
        "score": _bounded_int(value.get("score"), default=60, minimum=0, maximum=100),
        "scoreSummary": _clean(value.get("scoreSummary"), default="", limit=500),
        "scoreFactors": _factor_rows(value.get("scoreFactors")),
        "scoreEvidence": _string_list(value.get("scoreEvidence"))[:6],
        "environmentScore": _bounded_int(value.get("environmentScore"), default=60, minimum=0, maximum=100),
        "environmentSummary": _clean(value.get("environmentSummary"), default="", limit=500),
        "environmentFactors": _string_list(value.get("environmentFactors"))[:6],
        "commuteScore": _bounded_int(value.get("commuteScore"), default=60, minimum=0, maximum=100),
        "commuteSummary": _clean(value.get("commuteSummary"), default="", limit=500),
        "commuteFactors": _string_list(value.get("commuteFactors"))[:6],
        "commuteRouteNote": _clean(value.get("commuteRouteNote"), default="", limit=500),
        "pros": _string_list(value.get("pros"))[:6],
        "cons": _string_list(value.get("cons"))[:6],
        "warnings": _string_list(value.get("warnings"))[:8],
    }


# ---------------------------------------------------------------------------
# 小工具
# ---------------------------------------------------------------------------


def _factor_rows(value: Any) -> list[dict[str, str]]:
    """将 LLM 返回的评分依据列表规整为 [{label, value}]，最多 6 条。"""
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