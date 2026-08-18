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
from app.graphs.rental_search import run_rental_search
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
        return run_rental_search(payload)
    except Exception as exc:
        logger.exception("rental-search failed")
        return _agent_error(exc)


@app.post("/agent/property-insight")
async def property_insight(request: Request) -> dict[str, Any]:
    payload = await _json_body(request)
    try:
        return run_property_insight(payload)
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
        return run_property_chat(payload)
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