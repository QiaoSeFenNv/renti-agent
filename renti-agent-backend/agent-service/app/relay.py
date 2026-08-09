"""curl_cffi 转发中继：Java 后端把 embedding/rerank 请求转发到本服务，
本模块用 curl_cffi 以 Chrome TLS 指纹直连上游网关（router.tumuer.me 等），
绕过 Cloudflare 对 JVM TLS 指纹（JA3）的拦截。上游响应原样透传。

契约：
  POST /internal/embedding  {"url": 上游嵌入URL, "apiKey": ..., "payload": {model,input,task}, "timeout": 秒}
  POST /internal/rerank     {"url": 上游重排URL, "apiKey": ..., "payload": {model,query,documents,top_n}, "timeout": 秒}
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


@router.post("/embedding")
def relay_embedding(req: RelayRequest) -> dict:
    return _forward(req)


@router.post("/rerank")
def relay_rerank(req: RelayRequest) -> dict:
    return _forward(req)


def _forward(req: RelayRequest) -> dict:
    headers = {
        "Authorization": f"Bearer {req.apiKey}",
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    timeout = req.timeout if req.timeout and req.timeout > 0 else DEFAULT_TIMEOUT_SECONDS
    try:
        resp = cffi_requests.post(
            req.url,
            headers=headers,
            json=req.payload,
            impersonate="chrome",
            timeout=timeout,
        )
    except Exception as exc:  # 网络/握手/TLS 失败
        logger.warning("relay connection failed to %s: %s", req.url, exc)
        raise HTTPException(status_code=502, detail=f"relay connection failed: {exc.__class__.__name__}: {str(exc)[:300]}")

    if resp.status_code != 200:
        logger.warning("relay upstream %s returned HTTP %s", req.url, resp.status_code)
        raise HTTPException(status_code=502, detail=f"upstream HTTP {resp.status_code}: {resp.text[:300]}")

    try:
        return resp.json()
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"upstream response not JSON: {str(exc)[:200]}")
