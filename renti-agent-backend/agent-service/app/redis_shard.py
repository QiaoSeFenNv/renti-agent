"""Redis 分片客户端（与 Java 侧 RedisShardRouter 同构）。

**哈希算法必须与 Java 侧逐字节一致**：md5 前 4 字节（大端）作为环上位置，
每实例 100 个虚拟节点（虚拟节点名 ``name#i``），key 用同样方式定位后顺时针取第一个节点。
不能改用 Python 内置 ``hash()``——它按进程随机化，且与 Java 的 hashCode 不同，
两边会读写到不同实例，缓存永远互相看不见。

通道固定用 Upstash HTTPS REST：6379 出站在不少网络里被封，443 一律放行。
配置由 Java 随请求透传（见 app/main.py 的入口），因此改配置天然即时生效。

Redis 是可失去的热层：任何异常都吞掉并按未命中处理，绝不让缓存故障影响问答。
"""

from __future__ import annotations

import bisect
import hashlib
import json
import logging
from contextvars import ContextVar
from typing import Any
from urllib.parse import urlparse

from curl_cffi import requests as cffi_requests

logger = logging.getLogger(__name__)

VNODES = 100
_TIMEOUT_SECONDS = 5.0

# 请求级 Redis 配置（Java 透传）：{"instances":[{"name","url"}], "keyPrefix":..., "ttl":{...}}
_redis_config: ContextVar[dict[str, Any] | None] = ContextVar("redis_config", default=None)


def set_redis_config(value: dict[str, Any] | None) -> None:
    """入口处调用。实例列表为空视为未启用。"""
    if isinstance(value, dict) and value.get("instances"):
        _redis_config.set(value)
    else:
        _redis_config.set(None)


def enabled() -> bool:
    return _redis_config.get() is not None


def _hash(value: str) -> int:
    """md5 前 4 字节大端 —— 与 Java 侧 RedisShardRouter.hash 完全一致。"""
    digest_bytes = hashlib.md5(value.encode("utf-8")).digest()
    return (digest_bytes[0] << 24) | (digest_bytes[1] << 16) | (digest_bytes[2] << 8) | digest_bytes[3]


def _ring(instances: list[dict[str, Any]]) -> tuple[list[int], list[str]]:
    """构建哈希环：返回（升序位置列表, 对应实例名列表）。"""
    points: list[tuple[int, str]] = []
    for instance in instances:
        name = str(instance.get("name") or "")
        for index in range(VNODES):
            points.append((_hash(f"{name}#{index}"), name))
    points.sort(key=lambda item: item[0])
    return [p[0] for p in points], [p[1] for p in points]


def _locate(key: str, instances: list[dict[str, Any]]) -> dict[str, Any] | None:
    """定位 key 所属实例：环上顺时针第一个虚拟节点。"""
    positions, names = _ring(instances)
    if not positions:
        return None
    index = bisect.bisect_left(positions, _hash(key))
    if index == len(positions):
        index = 0
    target = names[index]
    for instance in instances:
        if str(instance.get("name") or "") == target:
            return instance
    return None


def _endpoint(instance: dict[str, Any]) -> tuple[str, str]:
    """连接串 → (REST 端点, token)。Upstash 的 REST token 与 Redis 密码是同一个。"""
    parsed = urlparse(str(instance.get("url") or ""))
    host = parsed.hostname or ""
    token = parsed.password or ""
    return (f"https://{host}" if host else ""), token


def _command(key: str, *args: str) -> Any:
    """在 key 所属实例上执行一条命令；未启用/任何异常都返回 None（按未命中处理）。"""
    config = _redis_config.get()
    if config is None:
        return None
    instance = _locate(key, config.get("instances") or [])
    if instance is None:
        return None
    base_url, token = _endpoint(instance)
    if not base_url or not token:
        return None
    try:
        # 用 curl_cffi（Chrome TLS 指纹）而非 httpx：部分网络会掐断常规客户端与 Upstash 的握手，
        # 与 relay.py 里 embedding 中继的处理同源。
        response = cffi_requests.post(
            base_url,
            json=list(args),
            headers={"Authorization": f"Bearer {token}"},
            impersonate="chrome",
            timeout=_TIMEOUT_SECONDS,
        )
        if response.status_code != 200:
            raise RuntimeError(f"HTTP {response.status_code}")
        payload = response.json()
        if payload.get("error"):
            raise RuntimeError(payload["error"])
        return payload.get("result")
    except Exception as exc:  # 缓存故障不影响业务
        logger.warning("Redis 实例 %s 操作失败（按未命中处理）：%s", instance.get("name"), exc)
        return None


def _full_key(key: str) -> str:
    config = _redis_config.get() or {}
    return f"{config.get('keyPrefix') or 'renti:'}{key}"


def get_json(key: str) -> Any:
    """读缓存并反序列化；未命中或异常返回 None。"""
    full_key = _full_key(key)
    raw = _command(full_key, "GET", full_key)
    if not raw:
        return None
    try:
        return json.loads(raw)
    except (TypeError, ValueError):
        return None


def put_json(key: str, value: Any, ttl_seconds: int) -> None:
    """写缓存（带 TTL 秒）；失败静默忽略。"""
    if value is None or ttl_seconds <= 0:
        return
    try:
        payload = json.dumps(value, ensure_ascii=False)
    except (TypeError, ValueError):
        return
    full_key = _full_key(key)
    _command(full_key, "SET", full_key, payload, "EX", str(ttl_seconds))


def tool_ttl_seconds() -> int:
    """工具结果缓存时长：复用配置里的地图 TTL（工具调用绝大多数是地图能力）。"""
    config = _redis_config.get() or {}
    ttl = config.get("ttl") or {}
    try:
        return int(ttl.get("mapSeconds") or 86400)
    except (TypeError, ValueError):
        return 86400


def digest(value: str) -> str:
    """任意长文本 → 定长键片段（与 Java 侧 RedisCacheService.digest 一致：sha256 前 16 位十六进制）。"""
    return hashlib.sha256((value or "").encode("utf-8")).hexdigest()[:16]
