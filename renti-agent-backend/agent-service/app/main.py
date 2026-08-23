"""Renti Agent 服务入口（FastAPI）。

契约 §A：GET /health、POST /agent/rental-search、POST /agent/property-insight、
POST /agent/property-chat。任何未预期失败统一返回
{"ok": false, "code": "agent_error", "summary": ...}（HTTP 200），由 Java 桥接降级。
"""

from __future__ import annotations

import logging
from typing import Any

from fastapi import FastAPI, Request
from fastapi.responses import StreamingResponse
import anyio

from app.graphs.import_enrich import enrich as enrich_import
from app.graphs.property_chat import run_property_chat, run_property_chat_stream
from app.graphs.property_insight import run_property_insight, run_property_insight_stream
from app.graphs.rental_search import run_rental_search, run_rental_search_stream
from app.redis_shard import set_redis_config
from app.relay import router as relay_router
from app.search import set_search_config

logger = logging.getLogger("renti.agent")
logging.basicConfig(level=logging.INFO)

app = FastAPI(title="Renti Agent Service", version="2.0.0")

# curl_cffi 转发中继：Java 后端经此以 Chrome TLS 指纹访问 Cloudflare 保护的网关
app.include_router(relay_router)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "graph": "rental-search-v2"}


@app.post("/agent/import-enrich")
async def import_enrich(request: Request) -> dict[str, Any]:
    payload = await _json_body(request)
    try:
        # 同步补全（geocode/POI/LLM）丢线程池，避免阻塞 event loop 导致工具超时
        return await anyio.to_thread.run_sync(enrich_import, payload)
    except Exception as exc:
        logger.exception("import-enrich failed")
        return _agent_error(exc)


@app.post("/agent/rental-search")
async def rental_search(request: Request) -> dict[str, Any]:
    payload = await _json_body(request)
    try:
        return await anyio.to_thread.run_sync(run_rental_search, payload)
    except Exception as exc:
        logger.exception("rental-search failed")
        return _agent_error(exc)


@app.get("/debug/httpx-probe")
def debug_httpx_probe():
    """【本地诊断用】在 worker 进程内连打内部工具端点，测 httpx 层真实延迟分布。"""
    import time
    from app.tools import _get_client
    from app.config import settings as _settings

    client = _get_client()
    cases = {
        "sql_full": {"city": "Shanghai", "centerLongitude": 121.78, "centerLatitude": 31.09,
                      "radiusMeters": 2000, "budgetMax": 6500, "limit": 40},
        "sql_min": {"city": "Shanghai", "limit": 40},
    }
    result: dict[str, Any] = {}
    for name, payload in cases.items():
        times_ms = []
        for _ in range(3):
            t0 = time.perf_counter()
            try:
                r = client.post("http://127.0.0.1:8080/internal/agent-tools/search-listings-sql",
                                json=payload, headers={"X-Internal-Token": "renti-internal-dev-token"},
                                timeout=_settings.tool_timeout_seconds)
                n = len(r.json().get("listings") or [])
            except Exception as exc:
                n = f"ERR {str(exc)[:60]}"
            times_ms.append(f"{(time.perf_counter() - t0) * 1000:.0f}ms/{n}")
        result[name] = times_ms
    result["spring_base_url"] = _settings.spring_base_url
    import os as _os
    result["env_proxies"] = {k: v for k, v in _os.environ.items() if "PROXY" in k.upper()}
    return result


@app.get("/debug/geocode")
def debug_geocode():
    """【本地诊断用，勿上生产】分离 parse_intent / geocode / tools.geocode 各段耗时。"""
    import time
    from langchain_core.messages import SystemMessage, HumanMessage
    from app.llm import set_llm_override, invoke_json

    result: dict[str, Any] = {}

    llm_cfg = {"provider": "anthropic", "apiKey": "sk-LUfLmO8kbjf3I5hEN0lWvL2aq4hsAqo3GGAKEEDpbdaLJ12Q",
               "baseUrl": "http://101.34.204.65:28890/v1", "model": "deepseek-v4-flash"}
    set_llm_override(llm_cfg)
    t0 = time.perf_counter()
    try:
        parsed = invoke_json(
            [SystemMessage(content="你是意图解析器，输出JSON。"),
             HumanMessage(content='{"defaultCity":"上海","text":"武定路"}')],
            temperature=0.0,
        )
        result["parse_intent"] = f"{time.perf_counter() - t0:.1f}s: {parsed.get('locationKeyword')}"
    except Exception as exc:
        result["parse_intent"] = f"{time.perf_counter() - t0:.1f}s: FAILED {type(exc).__name__}: {str(exc)[:120]}"

    t1 = time.perf_counter()
    try:
        import httpx
        c = httpx.Client(proxy=None, timeout=45.0, limits=httpx.Limits(max_keepalive_connections=10, max_connections=10))
        r = c.post("http://127.0.0.1:8080/internal/agent-tools/geocode",
                   json={"locationText": "武定路", "city": "上海"},
                   headers={"X-Internal-Token": "renti-internal-dev-token"}, timeout=45.0)
        body = r.json()
        result["geocode_direct"] = f"{time.perf_counter() - t1:.1f}s: ok={body.get('ok')}" if body.get("ok") else f"{time.perf_counter() - t1:.1f}s: FAILED {body}"
    except Exception as exc:
        result["geocode_direct"] = f"{time.perf_counter() - t1:.1f}s: TIMEOUT {type(exc).__name__}: {str(exc)[:120]}"

    t2 = time.perf_counter()
    try:
        from app import tools
        trace: list[dict[str, str]] = []
        geo = tools.geocode("武定路", "上海", trace)
        result["geocode_via_tools"] = f"{time.perf_counter() - t2:.1f}s: {geo if geo else trace}"
    except Exception as exc:
        result["geocode_via_tools"] = f"{time.perf_counter() - t2:.1f}s: TIMEOUT {type(exc).__name__}: {str(exc)[:120]}"

    return result


@app.post("/agent/rental-search-stream")
async def rental_search_stream(request: Request):
    """流式租房搜索：检索完成后先推 meta（推荐列表即刻可渲染），LLM 总结逐字推送。"""
    payload = await _json_body(request)

    async def event_generator():
        try:
            async for line in run_rental_search_stream(payload):
                yield f"data: {line}\n"
        except Exception as exc:
            logger.exception("rental-search-stream failed")
            import json
            yield f"data: {json.dumps({'type': 'error', 'summary': f'{exc.__class__.__name__}: {str(exc)[:200]}'}, ensure_ascii=False)}\n\n"

    return StreamingResponse(event_generator(), media_type="text/event-stream")


@app.post("/agent/property-insight")
async def property_insight(request: Request) -> dict[str, Any]:
    payload = await _json_body(request)
    try:
        return await anyio.to_thread.run_sync(run_property_insight, payload)
    except Exception as exc:
        logger.exception("property-insight failed")
        return _agent_error(exc)


@app.post("/agent/property-insight-stream")
async def property_insight_stream(request: Request):
    """流式房源洞察，返回 SSE 格式。"""
    payload = await _json_body(request)

    async def event_generator():
        try:
            async for line in run_property_insight_stream(payload):
                yield f"data: {line}\n"
        except Exception as exc:
            logger.exception("property-insight-stream failed")
            import json
            yield f"data: {json.dumps({'type': 'error', 'summary': f'{exc.__class__.__name__}: {str(exc)[:200]}'}, ensure_ascii=False)}\n\n"

    return StreamingResponse(event_generator(), media_type="text/event-stream")


@app.post("/agent/property-chat")
async def property_chat(request: Request) -> dict[str, Any]:
    payload = await _json_body(request)
    try:
        return await anyio.to_thread.run_sync(run_property_chat, payload)
    except Exception as exc:
        logger.exception("property-chat failed")
        return _agent_error(exc)


@app.post("/agent/property-chat-stream")
async def property_chat_stream(request: Request):
    """流式房源问答，返回 SSE 格式。"""
    payload = await _json_body(request)

    async def event_generator():
        try:
            async for line in run_property_chat_stream(payload):
                yield f"data: {line}\n"
        except Exception as exc:
            logger.exception("property-chat-stream failed")
            import json
            yield f"data: {json.dumps({'type': 'error', 'summary': str(exc)[:200]}, ensure_ascii=False)}\n\n"

    return StreamingResponse(event_generator(), media_type="text/event-stream")


async def _json_body(request: Request) -> dict[str, Any]:
    try:
        payload = await request.json()
    except Exception:
        return {}
    if not isinstance(payload, dict):
        return {}
    # Redis 分片与搜索引擎配置由 Java 随每个请求透传；在这个唯一入口设置，所有端点自动生效
    set_redis_config(payload.get("redis"))
    set_search_config(payload.get("search"))
    return payload


def _agent_error(exc: Exception) -> dict[str, Any]:
    return {
        "ok": False,
        "code": "agent_error",
        "summary": f"{exc.__class__.__name__}: {str(exc)[:200]}",
    }

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8001, workers=4)