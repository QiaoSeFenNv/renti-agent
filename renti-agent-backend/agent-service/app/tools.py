"""Spring Boot internal 工具端点封装（契约 §B）。

每个工具调用都会向调用方传入的 toolTrace 列表追加一条
{"tool": ..., "status": "ok"|"error", "summary": ...}。
工具失败不抛异常（除非显式要求），返回 None / 空列表由图节点决定降级路径。
"""

from __future__ import annotations

import threading
import time
from typing import Any

import httpx

from app.config import settings


class ToolError(Exception):
    """Spring 工具端点调用失败。"""


# 模块级共享 httpx 客户端（httpx.Client 线程安全）：keep-alive 连接全进程复用。
# 曾用 thread_local——检索节点每次开新线程池→新线程→新建 TCP 连接，而在 Windows 上
# 每条新建回环连接都可能触发安全软件拦截检查（实测单次 0.4~5.5s 且方差极大），
# 导致 SQL/向量工具在图内稳定比直调慢一个数量级。改全局单例后连接只建一次。
_client: httpx.Client | None = None


def _get_client() -> httpx.Client:
    global _client
    if _client is None:
        _client = httpx.Client(
            proxy=None,
            timeout=settings.tool_timeout_seconds,
            limits=httpx.Limits(max_keepalive_connections=10, max_connections=10),
        )
    return _client


def _post(path: str, payload: dict[str, Any]) -> dict[str, Any]:
    url = settings.spring_base_url.rstrip("/") + path
    headers = {"X-Internal-Token": settings.internal_token}
    _t0 = time.perf_counter()
    try:
        # 工具端点是本机 Spring 服务：显式不走代理，避免父进程 HTTP_PROXY 劫持本地请求
        client = _get_client()
        response = client.post(url, json=payload, headers=headers)
        response.raise_for_status()
        data = response.json()
    except Exception as exc:
        import sys as _sys
        print(f"[tools] {path} FAILED {(time.perf_counter()-_t0)*1000:.0f}ms: {str(exc)[:120]}", file=_sys.stderr, flush=True)
        raise ToolError(f"{exc.__class__.__name__}: {str(exc)[:160]}") from exc
    if not isinstance(data, dict):
        raise ToolError("工具端点返回了非对象 JSON。")
    import sys as _sys
    print(f"[tools] {path} {(time.perf_counter()-_t0)*1000:.0f}ms", file=_sys.stderr, flush=True)
    return data


def _trace(trace: list[dict[str, Any]], tool: str, status: str, summary: str, duration_ms: int | None = None) -> None:
    entry: dict[str, Any] = {"tool": tool, "status": status, "summary": str(summary or "")[:240]}
    if duration_ms is not None:
        entry["durationMs"] = duration_ms
    trace.append(entry)


def parse_requirement(text: str, city: str, trace: list[dict[str, Any]]) -> dict[str, Any] | None:
    _start = time.perf_counter()
    try:
        data = _post("/internal/agent-tools/parse-requirement", {"text": text, "city": city})
        _trace(trace, "parse_requirement", "ok", f"规则解析完成：budgetMax={data.get('budgetMax')}, layout={data.get('layout')}", round((time.perf_counter() - _start) * 1000))
        return data
    except ToolError as exc:
        _trace(trace, "parse_requirement", "error", f"规则解析失败：{exc}", round((time.perf_counter() - _start) * 1000))
        return None


def geocode(location_text: str, city: str, trace: list[dict[str, Any]]) -> dict[str, Any] | None:
    _start = time.perf_counter()
    try:
        data = _post("/internal/agent-tools/geocode", {"locationText": location_text, "city": city})
    except ToolError as exc:
        _trace(trace, "geocode", "error", f"地理编码失败：{exc}", round((time.perf_counter() - _start) * 1000))
        return None
    if not data.get("ok"):
        _trace(trace, "geocode", "error", f"地理编码未命中：{data.get('code') or 'geocode_failed'}", round((time.perf_counter() - _start) * 1000))
        return None
    _trace(trace, "geocode", "ok", f"已解析“{location_text}”→({data.get('longitude')},{data.get('latitude')})", round((time.perf_counter() - _start) * 1000))
    return data


def search_listings_sql(params: dict[str, Any], trace: list[dict[str, Any]]) -> list[dict[str, Any]]:
    _start = time.perf_counter()
    try:
        data = _post("/internal/agent-tools/search-listings-sql", params)
        listings = data.get("listings") if isinstance(data.get("listings"), list) else []
        _trace(trace, "search_listings_sql", "ok", f"SQL 检索命中 {len(listings)} 条（total={data.get('total')}）。", round((time.perf_counter() - _start) * 1000))
        return [row for row in listings if isinstance(row, dict)]
    except ToolError as exc:
        _trace(trace, "search_listings_sql", "error", f"SQL 检索失败：{exc}", round((time.perf_counter() - _start) * 1000))
        return []


def search_listings_vector(
    text: str,
    city: str,
    limit: int,
    trace: list[dict[str, Any]],
    data_scope: str = "all",
    user_id: int = 0,
) -> list[dict[str, Any]]:
    _start = time.perf_counter()
    try:
        data = _post("/internal/agent-tools/search-listings-vector", {
            "text": text, "city": city, "limit": limit,
            "dataScope": data_scope, "userId": user_id,
        })
        hits = data.get("hits") if isinstance(data.get("hits"), list) else []
        _trace(trace, "search_listings_vector", "ok", f"向量检索命中 {len(hits)} 条（范围：{data_scope}）。", round((time.perf_counter() - _start) * 1000))
        return [row for row in hits if isinstance(row, dict)]
    except ToolError as exc:
        _trace(trace, "search_listings_vector", "error", f"向量检索失败：{exc}", round((time.perf_counter() - _start) * 1000))
        return []


def search_listings_graph(
    listing_ids: list[str],
    city: str,
    trace: list[dict[str, Any]],
    data_scope: str = "all",
    user_id: int = 0,
) -> list[dict[str, Any]]:
    _start = time.perf_counter()
    try:
        data = _post("/internal/agent-tools/search-listings-graph", {
            "listingIds": listing_ids, "city": city,
            "dataScope": data_scope, "userId": user_id,
        })
        related = data.get("related") if isinstance(data.get("related"), list) else []
        _trace(trace, "search_listings_graph", "ok", f"图谱补充 {len(related)} 条关系上下文。", round((time.perf_counter() - _start) * 1000))
        return [row for row in related if isinstance(row, dict)]
    except ToolError as exc:
        _trace(trace, "search_listings_graph", "error", f"图谱查询失败（已跳过）：{exc}", round((time.perf_counter() - _start) * 1000))
        return []


def listing_detail(listing_id: str, trace: list[dict[str, Any]], user_id: int = 0) -> dict[str, Any] | None:
    _start = time.perf_counter()
    try:
        data = _post("/internal/agent-tools/listing-detail", {"listingId": listing_id, "userId": user_id})
    except ToolError as exc:
        _trace(trace, "listing_detail", "error", f"房源详情读取失败：{exc}", round((time.perf_counter() - _start) * 1000))
        return None
    if not data.get("ok"):
        _trace(trace, "listing_detail", "error", f"房源不存在：{listing_id}", round((time.perf_counter() - _start) * 1000))
        return None
    _trace(trace, "listing_detail", "ok", f"已读取房源详情：{listing_id}", round((time.perf_counter() - _start) * 1000))
    return data.get("listing") if isinstance(data.get("listing"), dict) else None


def listing_details(listing_ids: list[str], trace: list[dict[str, Any]], user_id: int = 0) -> list[dict[str, Any]]:
    """批量读取房源详情（≤10 套，用于收藏对比）。"""
    _start = time.perf_counter()
    try:
        data = _post("/internal/agent-tools/listing-details", {"listingIds": listing_ids, "userId": user_id})
        listings = data.get("listings") if isinstance(data.get("listings"), list) else []
        _trace(trace, "listing_details", "ok", f"批量读取 {len(listings)} 套房源详情。", round((time.perf_counter() - _start) * 1000))
        return [row for row in listings if isinstance(row, dict)]
    except ToolError as exc:
        _trace(trace, "listing_details", "error", f"批量房源详情读取失败：{exc}", round((time.perf_counter() - _start) * 1000))
        return []


def around_poi(
    trace: list[dict[str, Any]],
    *,
    longitude: float | None = None,
    latitude: float | None = None,
    location_text: str = "",
    city: str = "",
    keywords: str = "",
    radius_m: int = 1500,
    limit: int = 10,
) -> dict[str, Any] | None:
    """周边 POI（商业/配套/医疗等）查询，坐标或地点文本二选一。"""
    payload: dict[str, Any] = {"city": city, "keywords": keywords, "radiusM": radius_m, "limit": limit}
    if longitude is not None and latitude is not None:
        payload.update({"longitude": longitude, "latitude": latitude})
    else:
        payload["locationText"] = location_text
    _start = time.perf_counter()
    try:
        data = _post("/internal/agent-tools/around-poi", payload)
    except ToolError as exc:
        _trace(trace, "around_poi", "error", f"周边查询失败：{exc}", round((time.perf_counter() - _start) * 1000))
        return None
    if not data.get("ok"):
        _trace(trace, "around_poi", "error", f"周边查询未命中：{data.get('summary') or data.get('code')}", round((time.perf_counter() - _start) * 1000))
        return None
    pois = data.get("pois") if isinstance(data.get("pois"), list) else []
    _trace(trace, "around_poi", "ok", f"周边查询命中 {len(pois)} 个 POI（关键词：{keywords or '默认'}）。", round((time.perf_counter() - _start) * 1000))
    return data


def commute(
    trace: list[dict[str, Any]],
    *,
    origin_longitude: float,
    origin_latitude: float,
    destination_text: str = "",
    destination_longitude: float | None = None,
    destination_latitude: float | None = None,
    city: str = "",
    mode: str = "transit",
) -> dict[str, Any] | None:
    """通勤查询：房源坐标 → 目的地（文本或坐标），公交优先、驾车兜底。"""
    payload: dict[str, Any] = {
        "originLongitude": origin_longitude,
        "originLatitude": origin_latitude,
        "city": city,
        "mode": mode,
    }
    if destination_longitude is not None and destination_latitude is not None:
        payload.update({"destinationLongitude": destination_longitude, "destinationLatitude": destination_latitude})
    payload["destinationText"] = destination_text
    _start = time.perf_counter()
    try:
        data = _post("/internal/agent-tools/commute", payload)
    except ToolError as exc:
        _trace(trace, "commute", "error", f"通勤查询失败：{exc}", round((time.perf_counter() - _start) * 1000))
        return None
    if not data.get("ok"):
        _trace(trace, "commute", "error", f"通勤查询未命中：{data.get('summary') or data.get('code')}", round((time.perf_counter() - _start) * 1000))
        return None
    dest = data.get("destination") if isinstance(data.get("destination"), dict) else {}
    _trace(trace, "commute", "ok", f"通勤查询完成：→ {dest.get('label') or destination_text}", round((time.perf_counter() - _start) * 1000))
    return data


def saved_places(user_id: int, trace: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """用户常用地点（家/公司等锚点）。"""
    _start = time.perf_counter()
    try:
        data = _post("/internal/agent-tools/saved-places", {"userId": user_id})
        places = data.get("places") if isinstance(data.get("places"), list) else []
        _trace(trace, "saved_places", "ok", f"读取常用地点 {len(places)} 个。", round((time.perf_counter() - _start) * 1000))
        return [row for row in places if isinstance(row, dict)]
    except ToolError as exc:
        _trace(trace, "saved_places", "error", f"常用地点读取失败：{exc}", round((time.perf_counter() - _start) * 1000))
        return []


def favorites(user_id: int, trace: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """用户收藏房源列表（含收藏时快照）。"""
    _start = time.perf_counter()
    try:
        data = _post("/internal/agent-tools/favorites", {"userId": user_id})
        rows = data.get("favorites") if isinstance(data.get("favorites"), list) else []
        _trace(trace, "favorites", "ok", f"读取收藏 {len(rows)} 条。", round((time.perf_counter() - _start) * 1000))
        return [row for row in rows if isinstance(row, dict)]
    except ToolError as exc:
        _trace(trace, "favorites", "error", f"收藏读取失败：{exc}", round((time.perf_counter() - _start) * 1000))
        return []
