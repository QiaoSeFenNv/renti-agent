"""租房搜索多步编排（LangGraph StateGraph，重构版核心）。

节点流：
    parse_intent → resolve_center →(条件)→ retrieve → fuse → enrich_graph
        → rank → summarize → END
    resolve_center 失败（有地点关键词但 geocode 未命中）→ needs_clarification → END
    retrieve 两路全部失败 → retrieval_failed（ok:false）

响应结构对齐契约 §A（旧 run_rental_search_agent_payload 的 camelCase 形态）。
"""

from __future__ import annotations

import anyio
import json
import math
import time

from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from typing import Any, TypedDict

from langchain_core.messages import HumanMessage, SystemMessage
from langgraph.graph import END, START, StateGraph

from app import tools
from app.config import settings
from app.llm import invoke_json, llm_configured, message_text, get_chat_model

AGENT_NAME = "rental-search-graph"
AGENT_VERSION = "2.0"
DEFAULT_CITY = "上海"
DEFAULT_RADIUS_METERS = 2000
SORT_CHOICES = {"score_desc", "price_asc", "price_desc", "area_asc", "area_desc"}


class RentalSearchState(TypedDict, total=False):
    # 请求输入
    userId: int
    query: str
    city: str
    source: str
    requestCenter: dict[str, Any] | None
    radiusMeters: int
    settings: dict[str, Any]
    anchors: list[dict[str, Any]]
    referencePoints: list[dict[str, Any]]
    # 中间产物
    intent: dict[str, Any]
    mode: str  # 当前始终 "llm"
    center: dict[str, Any] | None
    candidates: list[dict[str, Any]]
    recommendations: list[dict[str, Any]]
    toolTrace: list[dict[str, Any]]
    warnings: list[str]
    summary: str
    route: str  # ok | needs_clarification | retrieval_failed


# ---------------------------------------------------------------------------
# 节点实现
# ---------------------------------------------------------------------------


def _parse_intent_node(state: RentalSearchState) -> dict[str, Any]:
    trace = list(state.get("toolTrace") or [])
    warnings = list(state.get("warnings") or [])
    query = str(state.get("query") or "")
    city = str(state.get("city") or DEFAULT_CITY)

    intent: dict[str, Any] | None = None
    mode = "llm"
    anchors = list(state.get("anchors") or [])
    if not llm_configured():
        trace.append({"tool": "parse_intent", "status": "not_configured", "summary": "LLM 未配置，无法解析搜索意图。"})
        raise RuntimeError("LLM 未配置。请先登录管理后台配置 LLM 接口提供商。")
    if not query:
        intent = _normalize_intent({}, "", city)
        trace.append({"tool": "parse_intent", "status": "ok", "summary": "无查询文本，使用默认参数。"})
        return {"intent": intent, "mode": mode, "toolTrace": trace, "warnings": warnings}

    _start = time.perf_counter()
    try:
        parsed = invoke_json(
            [SystemMessage(content=_intent_system_prompt()), HumanMessage(content=_intent_user_prompt(query, city, anchors))],
            temperature=0.0,
        )
        intent = _normalize_intent(parsed, query, city)
        trace.append({"tool": "parse_intent", "status": "ok", "summary": f"LLM 已解析结构化需求：地点={intent['locationKeyword'] or '未识别'}，预算={intent['budgetMax']}。", "durationMs": round((time.perf_counter() - _start) * 1000)})
    except Exception as exc:
        warnings.append("LLM 意图解析失败。")
        trace.append({"tool": "parse_intent", "status": "error", "summary": f"LLM 解析失败：{exc.__class__.__name__}: {str(exc)[:120]}", "durationMs": round((time.perf_counter() - _start) * 1000)})
        raise

    return {"intent": intent, "mode": mode, "toolTrace": trace, "warnings": warnings}


def _resolve_center_node(state: RentalSearchState) -> dict[str, Any]:
    _start = time.perf_counter()
    trace = list(state.get("toolTrace") or [])
    warnings = list(state.get("warnings") or [])
    intent = dict(state.get("intent") or {})
    city = str(intent.get("city") or state.get("city") or DEFAULT_CITY)

    request_center = state.get("requestCenter") if isinstance(state.get("requestCenter"), dict) else None
    if request_center and request_center.get("longitude") is not None and request_center.get("latitude") is not None:
        center = {
            "longitude": float(request_center["longitude"]),
            "latitude": float(request_center["latitude"]),
            "label": str(request_center.get("label") or intent.get("locationKeyword") or "指定位置"),
            "city": city,
            "coordinateSystem": "GCJ02",
            "source": "request",
        }
        trace.append({"tool": "resolve_center", "status": "ok", "summary": f"使用请求携带的中心点：{center['label']}。", "durationMs": round((time.perf_counter() - _start) * 1000)})
        return {"center": center, "route": "ok", "toolTrace": trace, "warnings": warnings}

    keyword = str(intent.get("locationKeyword") or "")
    # 地点关键词命中用户锚点（家/公司等）时直接用锚点坐标，免 geocode
    if keyword:
        for anchor in state.get("anchors") or []:
            label = str(anchor.get("label") or "")
            if label and (label == keyword or label in keyword or keyword in label):
                try:
                    center = {
                        "longitude": float(anchor.get("longitude")),
                        "latitude": float(anchor.get("latitude")),
                        "label": label,
                        "city": city,
                        "coordinateSystem": "GCJ02",
                        "source": "user_anchor",
                    }
                except (TypeError, ValueError):
                    break
                trace.append({"tool": "resolve_center", "status": "ok", "summary": f"命中用户常用地点“{label}”，直接使用其坐标。", "durationMs": round((time.perf_counter() - _start) * 1000)})
                return {"center": center, "route": "ok", "toolTrace": trace, "warnings": warnings}
    if keyword:
        geo = tools.geocode(keyword, city, trace)
        if geo is None:
            warnings.append(f"未能定位“{keyword}”，请补充更具体的小区、地标或商圈名称。")
            return {"center": None, "route": "needs_clarification", "toolTrace": trace, "warnings": warnings}
        center = {
            "longitude": float(geo.get("longitude") or 0),
            "latitude": float(geo.get("latitude") or 0),
            "label": str(geo.get("label") or keyword),
            "city": city,
            "coordinateSystem": "GCJ02",
            "source": str(geo.get("source") or "amap_geocode"),
        }
        return {"center": center, "route": "ok", "toolTrace": trace, "warnings": warnings}

    # 无中心点也无地点关键词：按城市全域检索
    warnings.append(f"未识别到具体地点，已按 {city} 全城条件检索。")
    trace.append({"tool": "resolve_center", "status": "ok", "summary": f"无地点关键词，按 {city} 全城检索。", "durationMs": round((time.perf_counter() - _start) * 1000)})
    return {"center": None, "route": "ok", "toolTrace": trace, "warnings": warnings}


def _retrieve_node(state: RentalSearchState) -> dict[str, Any]:
    _start = time.perf_counter()
    trace = list(state.get("toolTrace") or [])
    warnings = list(state.get("warnings") or [])
    intent = dict(state.get("intent") or {})
    center = state.get("center")
    city = str(intent.get("city") or state.get("city") or DEFAULT_CITY)
    raw_radius = state.get("radiusMeters")
    radius = DEFAULT_RADIUS_METERS if raw_radius is None else int(raw_radius)

    sql_params: dict[str, Any] = {
        "city": city,
        "centerLongitude": center.get("longitude") if center else None,
        "centerLatitude": center.get("latitude") if center else None,
        "radiusMeters": radius if center and radius > 0 else None,
        "budgetMax": intent.get("budgetMax"),
        "layout": intent.get("layout"),
        "rentType": intent.get("rentType"),
        "limit": 40,
    }

    vector_text = str(state.get("query") or "") or " ".join(
        str(part) for part in [intent.get("locationKeyword"), intent.get("layout"), *list(intent.get("preferences") or [])] if part
    )

    # 并行执行 SQL 与向量检索（两者完全独立）
    sql_rows, vector_hits = [], []
    with ThreadPoolExecutor(max_workers=2) as pool:
        sql_future = pool.submit(tools.search_listings_sql, sql_params, trace)
        vector_future = pool.submit(tools.search_listings_vector, vector_text, city, 20, trace) if vector_text else None
        sql_rows = sql_future.result()
        if vector_future:
            vector_hits = vector_future.result()

    candidates = _fuse_candidates(sql_rows, vector_hits)
    if not candidates:
        sql_failed = any(item["tool"] == "search_listings_sql" and item["status"] == "error" for item in trace)
        vector_failed = any(item["tool"] == "search_listings_vector" and item["status"] == "error" for item in trace)
        if sql_failed and (vector_failed or not vector_hits):
            warnings.append("检索工具不可用，无法完成本次房源查询。")
            return {"candidates": [], "route": "retrieval_failed", "toolTrace": trace, "warnings": warnings}
    return {"candidates": candidates, "route": "ok", "toolTrace": trace, "warnings": warnings}


def _fuse_candidates(sql_rows: list[dict[str, Any]], vector_hits: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """RRF 融合：SQL 命中为主（保留距离字段），向量命中补充语义分。"""
    fused: dict[str, dict[str, Any]] = {}
    k = 60.0
    for rank, row in enumerate(sql_rows):
        listing_id = str(row.get("listingId") or row.get("id") or "")
        if not listing_id:
            continue
        fused[listing_id] = {
            "listing": dict(row),
            "sqlRank": rank,
            "fusedScore": 1.0 / (k + rank),
            "vectorScore": 0.0,
            "fromSql": True,
        }
    for rank, hit in enumerate(vector_hits):
        listing_id = str(hit.get("listingId") or "")
        if not listing_id:
            continue
        score = float(hit.get("score") or 0.0)
        if listing_id in fused:
            fused[listing_id]["fusedScore"] += 0.6 / (k + rank)
            fused[listing_id]["vectorScore"] = score
        else:
            payload = hit.get("payload") if isinstance(hit.get("payload"), dict) else dict(hit)
            listing = dict(payload)
            listing.setdefault("listingId", listing_id)
            fused[listing_id] = {
                "listing": listing,
                "sqlRank": None,
                "fusedScore": 0.6 / (k + rank),
                "vectorScore": score,
                "fromSql": False,
            }
    return sorted(fused.values(), key=lambda item: item["fusedScore"], reverse=True)


def _enrich_graph_node(state: RentalSearchState) -> dict[str, Any]:
    _start = time.perf_counter()
    trace = list(state.get("toolTrace") or [])
    candidates = list(state.get("candidates") or [])
    city = str((state.get("intent") or {}).get("city") or state.get("city") or DEFAULT_CITY)
    if not candidates:
        return {"candidates": candidates, "toolTrace": trace}

    top_ids = [str(item["listing"].get("listingId") or item["listing"].get("id") or "") for item in candidates[:15]]
    related = tools.search_listings_graph([lid for lid in top_ids if lid], city, trace)
    relations_by_id = {
        str(row.get("listingId") or ""): row.get("relations") if isinstance(row.get("relations"), list) else []
        for row in related
    }
    for item in candidates:
        listing_id = str(item["listing"].get("listingId") or item["listing"].get("id") or "")
        item["graphRelations"] = relations_by_id.get(listing_id) or []
    return {"candidates": candidates, "toolTrace": trace}


def _rank_node(state: RentalSearchState) -> dict[str, Any]:
    _start = time.perf_counter()
    trace = list(state.get("toolTrace") or [])
    intent = dict(state.get("intent") or {})
    center = state.get("center")
    raw_radius = state.get("radiusMeters")
    radius = DEFAULT_RADIUS_METERS if raw_radius is None else int(raw_radius)
    user_settings = state.get("settings") if isinstance(state.get("settings"), dict) else {}
    limit = _bounded_int(user_settings.get("listingPageSize"), default=10, minimum=1, maximum=50)

    recommendations = [
        _score_candidate(item, intent, center, radius) for item in list(state.get("candidates") or [])
    ]
    if center is not None and radius > 0:
        recommendations = [row for row in recommendations if row.get("withinRadius") is True]
    sort = str(intent.get("sort") or user_settings.get("defaultSort") or "score_desc")
    recommendations = _sorted_recommendations(recommendations, sort)[:limit]
    _attach_reference_distances(recommendations, state)
    trace.append({"tool": "rank", "status": "ok", "summary": f"启发式评分完成，产出 {len(recommendations)} 条推荐（sort={sort}）。", "durationMs": round((time.perf_counter() - _start) * 1000)})
    return {"recommendations": recommendations, "toolTrace": trace}


def _reference_points(state: RentalSearchState) -> list[dict[str, Any]]:
    """临时参考点（请求携带）+ 常用地点锚点（家/公司），统一为 {label, longitude, latitude}。"""
    points: list[dict[str, Any]] = []
    for source in (state.get("referencePoints") or [], state.get("anchors") or []):
        for item in source:
            if not isinstance(item, dict):
                continue
            try:
                lon, lat = float(item.get("longitude")), float(item.get("latitude"))
            except (TypeError, ValueError):
                continue
            label = str(item.get("label") or "参考点")
            if any(p["label"] == label for p in points):
                continue
            points.append({"label": label, "longitude": lon, "latitude": lat})
    return points[:8]


def _attach_reference_distances(recommendations: list[dict[str, Any]], state: RentalSearchState) -> None:
    """每套推荐 → 各参考点的直线距离，写入 referenceDistances 供前端展示与 LLM 分析。"""
    points = _reference_points(state)
    if not points:
        return
    for row in recommendations:
        try:
            lon, lat = float(row.get("longitude")), float(row.get("latitude"))
        except (TypeError, ValueError):
            continue
        distances = []
        for point in points:
            meters = _haversine_meters(lon, lat, point["longitude"], point["latitude"])
            distances.append({"label": point["label"], "distanceM": int(round(meters))})
        row["referenceDistances"] = distances


def _haversine_meters(lon_a: float, lat_a: float, lon_b: float, lat_b: float) -> float:
    radius = 6371000.0
    phi_a, phi_b = math.radians(lat_a), math.radians(lat_b)
    d_phi = math.radians(lat_b - lat_a)
    d_lambda = math.radians(lon_b - lon_a)
    h = math.sin(d_phi / 2) ** 2 + math.cos(phi_a) * math.cos(phi_b) * math.sin(d_lambda / 2) ** 2
    return radius * 2 * math.atan2(math.sqrt(h), math.sqrt(1 - h))


def _score_candidate(
    item: dict[str, Any],
    intent: dict[str, Any],
    center: dict[str, Any] | None,
    radius: int,
) -> dict[str, Any]:
    listing = dict(item.get("listing") or {})
    reasons: list[str] = []
    risk_notes: list[str] = []
    score = 55.0

    price = _optional_int(listing.get("rentPrice"))
    budget = _optional_int(intent.get("budgetMax"))
    if price and budget:
        if price <= budget:
            score += 10 + min(6.0, (budget - price) / max(budget, 1) * 20)
            reasons.append(f"租金 {price} 元/月，在预算 {budget} 元内")
        else:
            over = (price - budget) / max(budget, 1)
            score -= min(20.0, over * 50)
            risk_notes.append(f"租金 {price} 元/月，超出预算 {budget} 元")
    elif price:
        reasons.append(f"租金 {price} 元/月")

    distance_m = _optional_int(listing.get("distanceM"))
    if distance_m is None and center is not None:
        # 向量召回的候选没有 SQL 计算的距离字段，用坐标现算，否则会被半径过滤误杀
        lng, lat = _optional_float(listing.get("longitude")), _optional_float(listing.get("latitude"))
        if lng is not None and lat is not None:
            distance_m = int(_distance_meters(
                float(center.get("longitude") or 0), float(center.get("latitude") or 0), lng, lat))
    city_wide = radius <= 0
    within_radius = True if city_wide else (distance_m is not None and distance_m <= radius)
    if center is not None and distance_m is not None:
        if city_wide:
            reasons.append(f"距目标点约 {distance_m} 米")
        elif within_radius:
            score += 8 * (1 - distance_m / max(radius, 1))
            reasons.append(f"距目标点约 {distance_m} 米")
        else:
            score -= 6
            risk_notes.append(f"距目标点约 {distance_m} 米，超出检索半径")

    metro_distance = _optional_int(listing.get("metroDistanceM"))
    if metro_distance is not None and metro_distance > 0 and metro_distance <= 800:
        score += 6
        reasons.append(f"距地铁 {listing.get('nearestMetro') or ''} 约 {metro_distance} 米".strip())

    commute_limit = _optional_int(intent.get("commuteLimitMinutes"))
    commute_minutes = _optional_int(listing.get("commuteMinutes"))
    if commute_limit and commute_minutes:
        if commute_minutes <= commute_limit:
            score += 6
            reasons.append(f"通勤约 {commute_minutes} 分钟，满足 {commute_limit} 分钟要求")
        else:
            risk_notes.append(f"通勤约 {commute_minutes} 分钟，超出 {commute_limit} 分钟要求")

    layout = str(intent.get("layout") or "")
    if layout and layout in str(listing.get("layout") or ""):
        score += 5
        reasons.append(f"户型匹配 {listing.get('layout')}")
    rent_type = str(intent.get("rentType") or "")
    if rent_type and rent_type == str(listing.get("rentType") or ""):
        score += 4
        reasons.append(f"租赁方式匹配（{rent_type}）")

    tags = [str(tag) for tag in (listing.get("tags") or []) if tag]
    matched_tags = [pref for pref in (intent.get("preferences") or []) if any(str(pref) in tag or tag in str(pref) for tag in tags)]
    if matched_tags:
        score += min(6.0, len(matched_tags) * 2)
        reasons.append("偏好匹配：" + "、".join(str(tag) for tag in matched_tags[:3]))

    vector_score = float(item.get("vectorScore") or 0.0)
    if vector_score > 0:
        score += min(8.0, vector_score * 8)
        if vector_score >= 0.5:
            reasons.append("语义相关度高")

    if item.get("graphRelations"):
        score += 2
        reasons.append("图谱关联：同小区/相似房源可参考")

    risk_tags = [str(tag) for tag in (listing.get("riskTags") or []) if tag]
    if risk_tags:
        score -= min(9.0, len(risk_tags) * 3)
        risk_notes.extend(risk_tags[:3])

    score = max(0.0, min(100.0, score))
    return {
        **listing,
        "score": round(score, 1),
        "reasons": reasons[:6],
        "riskNotes": risk_notes[:5],
        "distanceM": distance_m,
        "withinRadius": within_radius,
        "match": "·".join(reasons[:2]) if reasons else "综合匹配",
    }


def _sorted_recommendations(rows: list[dict[str, Any]], sort: str) -> list[dict[str, Any]]:
    if sort == "price_asc":
        return sorted(rows, key=lambda row: _optional_int(row.get("rentPrice")) or 10**9)
    if sort == "price_desc":
        return sorted(rows, key=lambda row: _optional_int(row.get("rentPrice")) or -1, reverse=True)
    if sort == "area_asc":
        return sorted(rows, key=lambda row: _optional_int(row.get("areaSqm")) or 10**9)
    if sort == "area_desc":
        return sorted(rows, key=lambda row: _optional_int(row.get("areaSqm")) or -1, reverse=True)
    return sorted(rows, key=lambda row: float(row.get("score") or 0), reverse=True)


def _summarize_node(state: RentalSearchState) -> dict[str, Any]:
    _start = time.perf_counter()
    trace = list(state.get("toolTrace") or [])
    intent = dict(state.get("intent") or {})
    recommendations = list(state.get("recommendations") or [])
    center = state.get("center")

    summary = _template_summary(intent, recommendations, center)
    if llm_configured() and recommendations:
        try:
            model = get_chat_model(temperature=0.4, max_tokens=2500)
            response = model.invoke(_summary_messages(state))
            text = message_text(response).strip()
            if text:
                summary = text[:300]
                trace.append({"tool": "summarize", "status": "ok", "summary": "LLM 已生成自然语言总结。", "durationMs": round((time.perf_counter() - _start) * 1000)})
        except Exception as exc:
            raise RuntimeError(f"LLM 总结失败：{exc.__class__.__name__}: {str(exc)[:200]}") from exc
    return {"summary": summary, "toolTrace": trace}


def _summary_messages(state: dict[str, Any]) -> list[Any]:
    """总结 prompt（同步 _summarize_node 与流式版共用，保证两条路径输出风格一致）。"""
    intent = dict(state.get("intent") or {})
    recommendations = list(state.get("recommendations") or [])
    top = [
        {
            "title": row.get("title"),
            "community": row.get("community"),
            "rentPrice": row.get("rentPrice"),
            "layout": row.get("layout"),
            "distanceM": row.get("distanceM"),
            "referenceDistances": row.get("referenceDistances"),
            "reasons": row.get("reasons"),
        }
        for row in recommendations[:5]
    ]
    reference_points = [p["label"] for p in _reference_points(state)]
    return [
        SystemMessage(
            content="你是 keyseek 平台的首席租房顾问，从业十年、经手上万套房源。"
            "你刚带着租客看完本轮筛选出的候选清单，现在用一段话给出你的口头结论。"
            "说话方式：直接给结论，像微信里回复朋友一样自然，不要客套开场白；"
            "必须点名最值得看哪一套及原因，这是租客最想要的答案；"
            "如果推荐带 referenceDistances（到用户标记的参考点的距离，单位米），"
            "要点评哪套对各参考点综合位置最均衡。"
            "全程不超过 150 字；数据只能来自给定材料，一个数字都不许编。只输出总结文本。"
        ),
        HumanMessage(content=str({"intent": intent, "referencePoints": reference_points, "recommendations": top})),
    ]


def _template_summary(intent: dict[str, Any], recommendations: list[dict[str, Any]], center: dict[str, Any] | None) -> str:
    city = str(intent.get("city") or DEFAULT_CITY)
    location = str((center or {}).get("label") or intent.get("locationKeyword") or "")
    parts = [f"已在 {city}" + (f"“{location}”附近" if location else "全城")]
    if intent.get("budgetMax"):
        parts.append(f"按预算 {intent['budgetMax']} 元以内")
    if intent.get("layout"):
        parts.append(f"户型 {intent['layout']}")
    if not recommendations:
        return "，".join(parts) + " 检索，未找到匹配房源，建议放宽预算或扩大范围。"
    return "，".join(parts) + f" 检索，共推荐 {len(recommendations)} 套房源，已按匹配度排序。"


def _needs_clarification_node(state: RentalSearchState) -> dict[str, Any]:
    intent = dict(state.get("intent") or {})
    missing = list(intent.get("missingFields") or [])
    if "locationKeyword" not in missing:
        missing.append("locationKeyword")
    intent["missingFields"] = missing
    keyword = str(intent.get("locationKeyword") or "")
    summary = (
        f"未能定位“{keyword}”，请补充更具体的小区、地标或商圈名称。"
        if keyword
        else "请补充目标地点（小区、地标或商圈），以便按位置推荐房源。"
    )
    return {"intent": intent, "summary": summary, "recommendations": []}


# ---------------------------------------------------------------------------
# 意图解析辅助
# ---------------------------------------------------------------------------


def _intent_system_prompt() -> str:
    return (
        "你是 keyseek 平台的「需求解析引擎」，唯一的职责是把租客的自然语言描述翻译成结构化租房需求 JSON。"
        "你是翻译官不是顾问：不调用工具，不解释过程，不给建议，只输出一个 JSON 对象。\n"
        "工作准则：只提取用户明确表达或可合理推断的信息，绝不虚构小区名、地名或数字；"
        "口语中的模糊表述按平台默认规则归一；地点只保留关键词本身（如\"浦东\"\"张江\"\"武定路\"），不要附加区划解释。\n"
        "字段规范：city 用中文城市名，用户未提城市时用传入的默认城市。"
        "locationKeyword 只保留小区、学校、商圈、地标、行政区等地点关键词，没有则为空字符串。"
        "budgetMax 是每月最高租金整数，没有为 null。areaMin/areaMax 是面积平方米整数，没有为 null。"
        "layout 规范为 1室1厅、2室1厅 等，没有为 null。rentType 可选 整租、合租，没有为 null。"
        "commuteLimitMinutes 是通勤上限分钟整数，没有为 null。"
        "sort 可选 score_desc、price_asc、price_desc、area_asc、area_desc，默认 score_desc。"
        "preferences 是偏好字符串数组（如 近地铁、安静、采光好、电梯）；avoidances 是要避开的条件数组。"
        "confidence 是 0 到 1 的数字：条件齐全 0.8 以上，大量缺失 0.3 以下。"
        "missingFields 是缺失的重要字段名数组（如缺少地点时包含 locationKeyword）。"
    )


def _intent_user_prompt(query: str, city: str, anchors: list[dict[str, Any]] | None = None) -> str:
    import json

    payload: dict[str, Any] = {"defaultCity": city, "text": query}
    if anchors:
        # 用户在地图上标记的常用地点：让“公司附近”“离家近”解析成对应的地点关键词
        payload["userAnchors"] = [
            {"label": a.get("label"), "address": a.get("address")} for a in anchors[:6]
        ]
    return json.dumps(payload, ensure_ascii=False)


def _normalize_intent(value: dict[str, Any], query: str, city: str) -> dict[str, Any]:
    sort = str(value.get("sort") or "").strip().lower()
    preferences = _string_list(value.get("preferences"))
    missing = _string_list(value.get("missingFields"))
    keyword = str(value.get("locationKeyword") or "").strip()[:80]
    if not keyword and "locationKeyword" not in missing:
        missing.append("locationKeyword")
    return {
        "city": str(value.get("city") or city or DEFAULT_CITY).strip()[:40] or DEFAULT_CITY,
        "locationKeyword": keyword,
        "budgetMax": _optional_int(value.get("budgetMax")),
        "areaMin": _optional_int(value.get("areaMin")),
        "areaMax": _optional_int(value.get("areaMax")),
        "layout": (str(value.get("layout")).strip()[:40] if value.get("layout") else None),
        "rentType": (str(value.get("rentType")).strip()[:20] if value.get("rentType") else None),
        "commuteLimitMinutes": _optional_int(value.get("commuteLimitMinutes")),
        "sort": sort if sort in SORT_CHOICES else "score_desc",
        "preferences": preferences[:8],
        "avoidances": _string_list(value.get("avoidances"))[:8],
        "confidence": max(0.0, min(1.0, _optional_float(value.get("confidence")) or 0.6)),
        "missingFields": missing[:8],
        "rawText": query,
    }


# ---------------------------------------------------------------------------
# 图构建与入口
# ---------------------------------------------------------------------------


def _route_after_center(state: RentalSearchState) -> str:
    return "needs_clarification" if state.get("route") == "needs_clarification" else "retrieve"


def _route_after_retrieve(state: RentalSearchState) -> str:
    return "retrieval_failed" if state.get("route") == "retrieval_failed" else "fuse_done"


@lru_cache(maxsize=1)
def compiled_graph():
    builder = StateGraph(RentalSearchState)
    builder.add_node("parse_intent", _parse_intent_node)
    builder.add_node("resolve_center", _resolve_center_node)
    builder.add_node("retrieve", _retrieve_node)
    builder.add_node("enrich_graph", _enrich_graph_node)
    builder.add_node("rank", _rank_node)
    builder.add_node("summarize", _summarize_node)
    builder.add_node("needs_clarification", _needs_clarification_node)

    builder.add_edge(START, "parse_intent")
    builder.add_edge("parse_intent", "resolve_center")
    builder.add_conditional_edges(
        "resolve_center",
        _route_after_center,
        {"needs_clarification": "needs_clarification", "retrieve": "retrieve"},
    )
    builder.add_conditional_edges(
        "retrieve",
        _route_after_retrieve,
        {"retrieval_failed": END, "fuse_done": "enrich_graph"},
    )
    builder.add_edge("enrich_graph", "rank")
    builder.add_edge("rank", "summarize")
    builder.add_edge("summarize", END)
    builder.add_edge("needs_clarification", END)
    return builder.compile()


def run_rental_search(payload: dict[str, Any]) -> dict[str, Any]:
    """执行图并组装契约 §A 响应。"""
    from app.llm import set_llm_disabled, set_llm_override

    set_llm_override(payload.get("llm"))
    set_llm_disabled(bool(payload.get("llmDisabled")))
    _started = time.perf_counter()
    initial = _build_initial_state(payload)
    final = compiled_graph().invoke(initial)
    return _assemble_response(final, initial, _started)


def _build_initial_state(payload: dict[str, Any]) -> dict[str, Any]:
    """payload → 图初始 state（同步版与流式版共用）。"""
    center = payload.get("center") if isinstance(payload.get("center"), dict) else None
    requested_radius = _optional_int(payload.get("radiusMeters"))
    # radiusMeters<=0 为显式“全城不限半径”；未传时按默认半径
    city_wide = requested_radius is not None and requested_radius <= 0
    initial: RentalSearchState = {
        "userId": int(payload.get("userId") or 0),
        "query": str(payload.get("query") or ""),
        "city": str(payload.get("city") or DEFAULT_CITY),
        "source": str(payload.get("source") or "text"),
        "requestCenter": center,
        "radiusMeters": 0 if city_wide else _bounded_int(payload.get("radiusMeters"), default=DEFAULT_RADIUS_METERS, minimum=200, maximum=20000),
        "settings": payload.get("settings") if isinstance(payload.get("settings"), dict) else {},
        "toolTrace": [],
        "warnings": [],
    }
    user_id = int(payload.get("userId") or 0)
    if user_id > 0:
        try:
            initial["anchors"] = tools.saved_places(user_id, initial["toolTrace"])
        except Exception as exc:
            raise RuntimeError(f"获取用户常用地点失败：{exc.__class__.__name__}: {str(exc)[:200]}") from exc
    if isinstance(payload.get("referencePoints"), list):
        initial["referencePoints"] = [p for p in payload["referencePoints"] if isinstance(p, dict)][:6]
    return initial


def _run_graph_until_rank(initial: dict[str, Any]) -> dict[str, Any]:
    """按图边序手动执行 parse_intent→…→rank（不含 summarize），供流式版先上推荐列表、再流式总结。

    节点函数均为 (state)->delta，与 compiled_graph 的执行语义一致（LangGraph 即按边序调用并合并 delta）。
    """
    state = dict(initial)
    state.update(_parse_intent_node(state) or {})
    state.update(_resolve_center_node(state) or {})
    if _route_after_center(state) == "needs_clarification":
        state.update(_needs_clarification_node(state) or {})
        return state
    state.update(_retrieve_node(state) or {})
    if _route_after_retrieve(state) == "retrieval_failed":
        return state
    state.update(_enrich_graph_node(state) or {})
    state.update(_rank_node(state) or {})
    return state


async def run_rental_search_stream(payload: dict[str, Any]):
    """流式租房搜索（SSE）：检索与排序完成后先推 meta 事件（前端即刻渲染推荐卡片），
    总结由 LLM 逐字推送 content 事件、final 收尾——用户感知从「白等全部完成」变为「先见列表再见总结」。

    事件协议：{"type":"meta","payload":<契约§A响应体,summary为模板>} →
              {"type":"content","delta":...}* → {"type":"final","summary":...} / {"type":"warning"| "error"} → {"type":"done"}
    """
    from app.llm import set_llm_disabled, set_llm_override

    set_llm_override(payload.get("llm"))
    set_llm_disabled(bool(payload.get("llmDisabled")))
    started = time.perf_counter()

    def _stage():
        initial = _build_initial_state(payload)
        return initial, _run_graph_until_rank(initial)

    try:
        initial, final = await anyio.to_thread.run_sync(_stage)
    except Exception as exc:
        yield json.dumps({"type": "error", "summary": f"{exc.__class__.__name__}: {str(exc)[:200]}"}, ensure_ascii=False) + "\n"
        return

    route = str(final.get("route") or "ok")
    recommendations = list(final.get("recommendations") or [])
    intent = dict(final.get("intent") or {})

    # meta：先给完整响应体，summary 用模板兜底（LLM 成功后由 content/final 覆盖）
    if route != "retrieval_failed":
        final.setdefault("summary", "")
        final["summary"] = _template_summary(intent, recommendations, final.get("center"))
    payload_body = _assemble_response(final, initial, started)
    yield json.dumps({"type": "meta", "payload": payload_body}, ensure_ascii=False) + "\n"

    if route in ("needs_clarification", "retrieval_failed") or not recommendations or not llm_configured():
        # 模板总结已是最终形态，无需 LLM
        yield json.dumps({"type": "final", "summary": payload_body.get("summary", "")}, ensure_ascii=False) + "\n"
        yield json.dumps({"type": "done"}) + "\n"
        return

    full_text = ""
    try:
        model = get_chat_model(temperature=0.4, max_tokens=2500)
        async for chunk in model.astream(_summary_messages(final)):
            text = message_text(chunk)
            if text:
                full_text += text
                yield json.dumps({"type": "content", "delta": text}, ensure_ascii=False) + "\n"
        if full_text.strip():
            yield json.dumps({"type": "final", "summary": full_text.strip()[:300]}, ensure_ascii=False) + "\n"
        else:
            yield json.dumps({"type": "final", "summary": payload_body.get("summary", "")}, ensure_ascii=False) + "\n"
    except Exception as exc:
        # 总结失败不推翻已上屏的推荐列表：警告 + 回退模板总结
        trace = list(final.get("toolTrace") or [])
        trace.append({"tool": "summarize", "status": "fallback", "summary": f"LLM 总结失败，已回退模板：{str(exc)[:120]}"})
        payload_body["toolTrace"] = trace
        yield json.dumps({"type": "warning", "summary": f"LLM 总结失败，展示模板总结：{str(exc)[:120]}"}, ensure_ascii=False) + "\n"
        yield json.dumps({"type": "final", "summary": payload_body.get("summary", "")}, ensure_ascii=False) + "\n"
    yield json.dumps({"type": "done"}) + "\n"


def _assemble_response(final: dict[str, Any], initial: dict[str, Any], started: float) -> dict[str, Any]:
    """图终态 → 契约 §A 响应体（同步版与流式版共用）。"""
    route = str(final.get("route") or "ok")
    intent = dict(final.get("intent") or {})
    recommendations = list(final.get("recommendations") or [])
    trace = list(final.get("toolTrace") or [])
    warnings = list(final.get("warnings") or [])
    mode = str(final.get("mode") or "llm")

    if route == "retrieval_failed":
        trace.insert(0, {"tool": "python_agent", "status": "error", "summary": "检索工具不可用，本次链路中止。", "durationMs": round((time.perf_counter() - started) * 1000)})
        return {
            "ok": False,
            "code": "retrieval_failed",
            "summary": "房源检索工具不可用，无法完成本次查询。",
            "toolTrace": trace,
            "warnings": warnings,
            "agent": _agent_block(mode, initial["userId"], intent),
        }

    resolved_center = final.get("center") if isinstance(final.get("center"), dict) else None
    trace.insert(0, {"tool": "python_agent", "status": "ok", "summary": f"Python 侧 {AGENT_NAME} 完整链路执行完成。", "durationMs": round((time.perf_counter() - started) * 1000)})
    return {
        "ok": True,
        "intent": "needs_clarification" if route == "needs_clarification" else "rent_search_nearby",
        "queryText": initial["query"],
        "parsed": {
            "city": intent.get("city") or initial["city"],
            "locationText": intent.get("locationKeyword") or "",
            "radiusMeters": initial["radiusMeters"],
            "sort": intent.get("sort") or "score_desc",
            "constraints": {
                "budgetMax": intent.get("budgetMax"),
                "areaMin": intent.get("areaMin"),
                "areaMax": intent.get("areaMax"),
                "layout": intent.get("layout"),
                "rentType": intent.get("rentType"),
                "commuteLimitMinutes": intent.get("commuteLimitMinutes"),
                "preferences": intent.get("preferences") or [],
                "avoidances": intent.get("avoidances") or [],
                "agentConfidence": intent.get("confidence"),
            },
        },
        "center": resolved_center,
        "radiusMeters": initial["radiusMeters"],
        "recommendations": recommendations,
        "markers": [
            {
                "id": str(row.get("listingId") or row.get("id") or ""),
                "title": str(row.get("title") or row.get("community") or ""),
                "longitude": row.get("longitude"),
                "latitude": row.get("latitude"),
                "rentPrice": row.get("rentPrice"),
                "distanceM": row.get("distanceM"),
                "withinRadius": row.get("withinRadius"),
            }
            for row in recommendations
            if row.get("longitude") is not None and row.get("latitude") is not None
        ],
        "toolTrace": trace,
        "summary": str(final.get("summary") or ""),
        "warnings": warnings,
        "empty": len(recommendations) == 0,
        "agent": _agent_block(mode, initial["userId"], intent),
    }


def _agent_block(mode: str, user_id: int, intent: dict[str, Any]) -> dict[str, Any]:
    return {
        "name": AGENT_NAME,
        "version": AGENT_VERSION,
        "mode": mode,
        "userId": user_id,
        "intent": intent,
    }


# ---------------------------------------------------------------------------
# 小工具
# ---------------------------------------------------------------------------


def _optional_int(value: Any) -> int | None:
    if value in (None, ""):
        return None
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return None


def _optional_float(value: Any) -> float | None:
    if value in (None, ""):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _distance_meters(lng1: float, lat1: float, lng2: float, lat2: float) -> float:
    """Haversine 距离（米），与 Java 端 SearchSupport.distanceMeters 对齐。"""
    radius = 6371000.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    d_phi = phi2 - phi1
    d_lambda = math.radians(lng2 - lng1)
    a = math.sin(d_phi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2) ** 2
    return 2 * radius * math.asin(math.sqrt(a))


def _optional_float(value: Any) -> float | None:
    if value in (None, ""):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _bounded_int(value: Any, default: int, minimum: int, maximum: int) -> int:
    parsed = _optional_int(value)
    if parsed is None:
        parsed = default
    return max(minimum, min(maximum, parsed))


def _string_list(value: Any) -> list[str]:
    if isinstance(value, list):
        return [str(item).strip()[:40] for item in value if str(item).strip()]
    if isinstance(value, str):
        return [item.strip()[:40] for item in value.replace("，", ",").replace("、", ",").split(",") if item.strip()]
    return []
