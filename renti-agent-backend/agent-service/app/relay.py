"""curl_cffi 转发中继：Java 后端把 embedding/rerank 请求转发到本服务，
本模块用 curl_cffi 以 Chrome TLS 指纹直连上游网关（router.tumuer.me 等），
绕过 Cloudflare 对 JVM TLS 指纹（JA3）的拦截。上游响应原样透传。

契约：
  POST /internal/embedding  {"url": 上游嵌入URL, "apiKey": ..., "payload": {model,input,task}, "timeout": 秒}
  POST /internal/rerank     {"url": 上游重排URL, "apiKey": ..., "payload": {model,query,documents,top_n}, "timeout": 秒}
  POST /internal/redis      {"url": Upstash REST 端点, "apiKey": token, "command": ["GET","key"], "timeout": 秒}
成功返回上游 JSON；上游失败返回 HTTP 502 + {"detail": ...}。
"""

from __future__ import annotations

import logging
import os

from curl_cffi import requests as cffi_requests
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

logger = logging.getLogger("renti.agent")

router = APIRouter(prefix="/internal", tags=["internal-relay"])

DEFAULT_TIMEOUT_SECONDS = float(os.environ.get("RELAY_TIMEOUT_SECONDS") or "60")


class RelayRequest(BaseModel):
    url: str = Field(min_length=1)
    apiKey: str = Field(min_length=1)
    payload: dict
    timeout: float | None = None


class RedisRelayRequest(BaseModel):
    """Upstash REST 的命令体是 JSON 数组，与 embedding/rerank 的对象体不同，故单列一个契约。"""

    url: str = Field(min_length=1)
    apiKey: str = Field(min_length=1)
    command: list[str] = Field(min_length=1)
    timeout: float | None = None


@router.post("/embedding")
def relay_embedding(req: RelayRequest) -> dict:
    return _forward(req)


@router.post("/rerank")
def relay_rerank(req: RelayRequest) -> dict:
    return _forward(req)


@router.post("/redis")
def relay_redis(req: RedisRelayRequest) -> dict:
    """转发一条 Redis 命令到 Upstash REST。

    存在的理由与 embedding 中继相同：本机网络对 JVM 发起的 TLS 会间歇性掐断握手
    （Remote host terminated the handshake），curl_cffi 的 Chrome 指纹不受影响。
    """
    return _post_json(req.url, req.apiKey, req.command, req.timeout)


def _forward(req: RelayRequest) -> dict:
    return _post_json(req.url, req.apiKey, req.payload, req.timeout)


def _post_json(url: str, api_key: str, body, timeout: float | None) -> dict:
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    effective_timeout = timeout if timeout and timeout > 0 else DEFAULT_TIMEOUT_SECONDS
    try:
        resp = cffi_requests.post(
            url,
            headers=headers,
            json=body,
            impersonate="chrome",
            timeout=effective_timeout,
        )
    except Exception as exc:  # 网络/握手/TLS 失败
        logger.warning("relay connection failed to %s: %s", url, exc)
        raise HTTPException(status_code=502, detail=f"relay connection failed: {exc.__class__.__name__}: {str(exc)[:300]}")

    if resp.status_code != 200:
        logger.warning("relay upstream %s returned HTTP %s", url, resp.status_code)
        raise HTTPException(status_code=502, detail=f"upstream HTTP {resp.status_code}: {resp.text[:300]}")

    try:
        return resp.json()
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"upstream response not JSON: {str(exc)[:200]}")
