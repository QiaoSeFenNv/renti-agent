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

# 模块级 Session：复用 TLS 连接，省掉每次请求的握手（impersonate 在 Session 上声明一次即可）
_session = None


def _get_session():
    global _session
    if _session is None:
        _session = cffi_requests.Session(impersonate="chrome")
    return _session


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


class Neo4jRelayRequest(BaseModel):
    """Neo4j HTTP Query API 中继：Cypher 经 curl_cffi 转发（Basic 认证）。"""

    url: str = Field(min_length=1)
    username: str = Field(default="neo4j")
    password: str = Field(min_length=1)
    statement: str = Field(min_length=1)
    parameters: dict = Field(default_factory=dict)
    timeout: float | None = None


@router.post("/neo4j")
def relay_neo4j(req: Neo4jRelayRequest) -> dict:
    """转发一条 Cypher 到 Neo4j Query API（/db/{db}/query/v2）。

    存在的理由与 embedding 中继相同：JVM 直连 Aura 会被 TLS 握手掐断，
    curl_cffi 的 Chrome 指纹不受影响。
    """
    import base64

    token = base64.b64encode(f"{req.username}:{req.password}".encode()).decode()
    payload = {"statement": req.statement, "parameters": req.parameters}
    headers = {
        "Authorization": f"Basic {token}",
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    effective_timeout = req.timeout if req.timeout and req.timeout > 0 else DEFAULT_TIMEOUT_SECONDS
    try:
        resp = _get_session().post(
            req.url,
            headers=headers,
            json=payload,
            timeout=effective_timeout,
        )
    except Exception as exc:
        logger.warning("relay neo4j connection failed to %s: %s", req.url, exc)
        global _session
        _session = None
        raise HTTPException(status_code=502, detail=f"relay connection failed: {exc.__class__.__name__}: {str(exc)[:300]}")

    if resp.status_code >= 400:
        logger.warning("relay neo4j upstream %s returned HTTP %s", req.url, resp.status_code)
        raise HTTPException(status_code=502, detail=f"upstream HTTP {resp.status_code}: {resp.text[:300]}")

    return {"results": resp.json()}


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
        resp = _get_session().post(
            url,
            headers=headers,
            json=body,
            timeout=effective_timeout,
        )
    except Exception as exc:  # 网络/握手/TLS 失败
        logger.warning("relay connection failed to %s: %s", url, exc)
        # 连接级失败可能意味着 Session 状态损坏，弃用重建
        global _session
        _session = None
        raise HTTPException(status_code=502, detail=f"relay connection failed: {exc.__class__.__name__}: {str(exc)[:300]}")

    if resp.status_code != 200:
        logger.warning("relay upstream %s returned HTTP %s", url, resp.status_code)
        raise HTTPException(status_code=502, detail=f"upstream HTTP {resp.status_code}: {resp.text[:300]}")

    try:
        return resp.json()
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"upstream response not JSON: {str(exc)[:200]}")
