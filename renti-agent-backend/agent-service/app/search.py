"""网页搜索工具（search_tool）。

给 LLM 用的「查外部信息」能力：房源本身的数据（价格/户型/通勤/周边 POI）走 tools.py 里
回调 Java 的内部工具；本模块只负责查我们库里没有的外部背景——小区口碑、片区行情、
周边规划、开发商/中介风评之类。

引擎并发查询而非顺序降级：搜索不像 LLM 那样「一个坏了换下一个」，而是各家覆盖面互补，
把结果一起交给 LLM 自己判断哪条有用。单家失败只丢它自己那份。

配置由 Java 随请求透传（见 main.py 入口），因此后台改配置立刻生效。
"""

from __future__ import annotations

import logging
from concurrent.futures import ThreadPoolExecutor
from contextvars import ContextVar
from datetime import datetime, timezone
from typing import Any

from curl_cffi import requests as cffi_requests

from app import redis_shard

logger = logging.getLogger(__name__)

DEFAULT_TIMEOUT_SECONDS = 15.0
DEFAULT_MAX_RESULTS = 5

# 请求级搜索配置（Java 透传）：{"engines":[{name,provider,apiKey,endpoint,enabled,monthlyQuota}], "timeoutSeconds":...}
_search_config: ContextVar[dict[str, Any] | None] = ContextVar("search_config", default=None)


def set_search_config(value: dict[str, Any] | None) -> None:
    """入口处调用。引擎列表为空视为未启用。"""
    if isinstance(value, dict) and value.get("engines"):
        _search_config.set(value)
    else:
        _search_config.set(None)


def enabled() -> bool:
    return _search_config.get() is not None


def _timeout() -> float:
    config = _search_config.get() or {}
    try:
        return float(config.get("timeoutSeconds") or DEFAULT_TIMEOUT_SECONDS)
    except (TypeError, ValueError):
        return DEFAULT_TIMEOUT_SECONDS


def _engines() -> list[dict[str, Any]]:
    config = _search_config.get() or {}
    return [e for e in (config.get("engines") or []) if e.get("enabled") is not False]


# 同一 provider+endpoint 多 key 的轮询指针；单进程 agent-service 用模块级即可
_poll_index: dict[tuple[str, str], int] = {}


def _polling_batch(engines: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """同一 (provider, endpoint) 的多行 key 轮询选一个；不同组都保留。

    这样多个 Tavily key（同一 URL）按滚动分摊额度，而 Tavily 与 LangSearch 等
    不同 provider 仍并发互补——各家都发、LLM 综合判断。
    """
    groups: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for engine in engines:
        key = (str(engine.get("provider") or ""), str(engine.get("endpoint") or ""))
        groups.setdefault(key, []).append(engine)

    picked: list[dict[str, Any]] = []
    for key, group in groups.items():
        if len(group) == 1:
            picked.append(group[0])
            continue
        index = _poll_index.get(key, 0) % len(group)
        _poll_index[key] = index + 1
        picked.append(group[index])
    return picked


def web_search(query: str, max_results: int = DEFAULT_MAX_RESULTS) -> list[dict[str, Any]]:
    """按 (provider,endpoint) 分组：组内轮询选一、组间并发，合并去重后返回。

    返回 [{engine, title, url, snippet}]；未配置或全部失败时返回空列表，
    调用方按「没查到」处理，不要因此报错。
    """
    engines = _polling_batch(_engines())
    if not engines or not (query or "").strip():
        return []

    batches: list[list[dict[str, Any]]] = []
    with ThreadPoolExecutor(max_workers=max(1, len(engines))) as pool:
        futures = [pool.submit(_query_engine, engine, query, max_results) for engine in engines]
        for future in futures:
            try:
                batches.append(future.result())
            except Exception as exc:  # 单家失败不影响其他家
                logger.warning("搜索引擎调用失败（忽略该家）：%s", exc)

    # 按 URL 去重，保留先返回的那条（引擎顺序即配置顺序）
    seen: set[str] = set()
    merged: list[dict[str, Any]] = []
    for batch in batches:
        for item in batch:
            url = str(item.get("url") or "").strip()
            if not url or url in seen:
                continue
            seen.add(url)
            merged.append(item)
    return merged


def _query_engine(engine: dict[str, Any], query: str, max_results: int) -> list[dict[str, Any]]:
    provider = str(engine.get("provider") or engine.get("name") or "").strip().lower()
    name = str(engine.get("name") or provider)
    try:
        if provider == "tavily":
            if not _consume_quota(engine):
                logger.info("Tavily 本月额度已用尽，跳过该引擎")
                return []
            return _tavily(engine, query, max_results, name)
        if provider == "langsearch":
            return _langsearch(engine, query, max_results, name)
        logger.warning("未知搜索引擎 provider=%s，已跳过", provider)
        return []
    except Exception as exc:
        logger.warning("搜索引擎 %s 查询失败：%s", name, exc)
        return []


def _langsearch(engine: dict[str, Any], query: str, max_results: int, name: str) -> list[dict[str, Any]]:
    endpoint = str(engine.get("endpoint") or "https://api.langsearch.com/v1/web-search")
    response = cffi_requests.post(
        endpoint,
        headers={
            "Authorization": f"Bearer {engine.get('apiKey') or ''}",
            "Content-Type": "application/json",
        },
        json={"query": query, "count": max_results, "summary": True},
        impersonate="chrome",
        timeout=_timeout(),
    )
    if response.status_code != 200:
        raise RuntimeError(f"HTTP {response.status_code}: {response.text[:200]}")
    payload = response.json() or {}
    pages = (((payload.get("data") or {}).get("webPages") or {}).get("value")) or []
    return [
        {
            "engine": name,
            "title": str(item.get("name") or ""),
            "url": str(item.get("url") or ""),
            "snippet": str(item.get("summary") or item.get("snippet") or "")[:500],
        }
        for item in pages[:max_results]
    ]


def _tavily(engine: dict[str, Any], query: str, max_results: int, name: str) -> list[dict[str, Any]]:
    endpoint = str(engine.get("endpoint") or "https://api.tavily.com/search")
    response = cffi_requests.post(
        endpoint,
        headers={"Content-Type": "application/json"},
        json={
            "api_key": engine.get("apiKey") or "",
            "query": query,
            "max_results": max_results,
            "search_depth": "basic",
        },
        impersonate="chrome",
        timeout=_timeout(),
    )
    if response.status_code != 200:
        raise RuntimeError(f"HTTP {response.status_code}: {response.text[:200]}")
    payload = response.json() or {}
    return [
        {
            "engine": name,
            "title": str(item.get("title") or ""),
            "url": str(item.get("url") or ""),
            "snippet": str(item.get("content") or "")[:500],
        }
        for item in (payload.get("results") or [])[:max_results]
    ]


def _consume_quota(engine: dict[str, Any]) -> bool:
    """按月计数 Tavily 调用（免费额度有限）。

    计数放 Redis：Redis 不可用时一律放行——宁可超一点额度，也不能因为缓存层故障
    把搜索功能整个关掉。未配置 monthlyQuota 时不限制。
    """
    try:
        quota = int(engine.get("monthlyQuota") or 0)
    except (TypeError, ValueError):
        quota = 0
    if quota <= 0 or not redis_shard.enabled():
        return True

    month = datetime.now(timezone.utc).strftime("%Y-%m")
    key = f"quota:tavily:{month}"
    used = redis_shard.get_json(key)
    used = used if isinstance(used, int) else 0
    if used >= quota:
        return False
    # 月计数保留 40 天，跨月自然失效
    redis_shard.put_json(key, used + 1, 60 * 60 * 24 * 40)
    return True


def format_for_llm(results: list[dict[str, Any]]) -> str:
    """把搜索结果压成给 LLM 读的文本，带来源便于它标注出处。"""
    if not results:
        return "（搜索没有返回结果，请基于已有信息回答，并说明这部分信息未能查证。）"
    lines = []
    for index, item in enumerate(results, start=1):
        lines.append(
            f"[{index}] {item.get('title')}\n"
            f"    来源：{item.get('url')}（{item.get('engine')}）\n"
            f"    摘要：{item.get('snippet')}"
        )
    return "\n".join(lines)
