"""DeepSeek LLM 访问层（LangChain ChatOpenAI 封装）。

未配置 API Key 或调用失败时由上层降级，本模块只负责：
- 提供带超时的 ChatOpenAI 实例；
- 提供容错的 JSON 输出解析（模型偶尔输出 ```json 围栏或前后缀文本）。
"""

from __future__ import annotations

import json
import re
from contextvars import ContextVar
from typing import Any

from langchain_core.messages import BaseMessage
from langchain_openai import ChatOpenAI

from app.config import settings
from app import redis_shard

# 请求级 LLM 覆盖（用户自备 apiKey/baseUrl/model）；入口函数设置，节点内透明生效
_llm_override: ContextVar[dict[str, str] | None] = ContextVar("llm_override", default=None)
# 请求级硬禁用（平台额度耗尽）：优先级最高，llm_configured() 直接返回 False
_llm_disabled: ContextVar[bool] = ContextVar("llm_disabled", default=False)

# 只有足够确定性的调用才缓存；与 Java 侧 DeepSeekClient 的阈值保持一致
_CACHEABLE_TEMPERATURE = 0.7
_LLM_CACHE_TTL_SECONDS = 3600


def set_llm_disabled(value: bool) -> None:
    _llm_disabled.set(bool(value))


def set_llm_override(value: dict[str, Any] | None) -> None:
    """入口处调用：value 形如 {"provider":"openai|anthropic","apiKey":...,"baseUrl":...,"model":...}，apiKey 为空视为未配置。

    可带 "fallbacks": [同结构, ...]——Java 侧 LLM 配置池的备用端点，主端点调用失败时按序回退。
    """
    if isinstance(value, dict) and str(value.get("apiKey") or "").strip():
        override = _clean_endpoint(value)
        override["fallbacks"] = [
            _clean_endpoint(item)
            for item in (value.get("fallbacks") or [])
            if isinstance(item, dict) and str(item.get("apiKey") or "").strip()
        ]
        _llm_override.set(override)
    else:
        _llm_override.set(None)


def _clean_endpoint(value: dict[str, Any]) -> dict[str, Any]:
    return {
        "provider": str(value.get("provider") or "openai").strip().lower(),
        "apiKey": str(value.get("apiKey") or "").strip(),
        "baseUrl": str(value.get("baseUrl") or "").strip(),
        "model": str(value.get("model") or "").strip(),
    }


def llm_configured() -> bool:
    """LLM 是否可用：请求级 override 已设置即为可用，不再依赖环境变量。"""
    if _llm_override.get() is not None:
        return True
    if _llm_disabled.get():
        return False
    return False


def get_override_model() -> str:
    """返回当前请求 override 中的模型名，用于日志/元数据标注。"""
    override = _llm_override.get()
    if override:
        return override.get("model") or "unknown"
    return "unknown"


def _strip_messages_suffix(base_url: str) -> str:
    """剥离 baseUrl 尾部 /v1、/v1/messages 等路径，供 ChatAnthropic 追加 /v1/messages 时得到正确 URL。

    例：`http://host:28890/v1` → `http://host:28890`（否则 ChatAnthropic 拼出 /v1/v1/messages 404）。
    """
    url = (base_url or "").strip().rstrip("/")
    for suffix in ("/v1/messages", "/v1/chat/completions", "/messages", "/v1"):
        if url.endswith(suffix):
            url = url[: -len(suffix)].rstrip("/")
            break
    return url


def _build_model(endpoint: dict[str, Any], temperature: float, kwargs: dict[str, Any],
                 max_tokens: int | None = None):
    """按单个端点构造 LangChain 模型。provider 决定协议：anthropic → Messages API，其余 → OpenAI 兼容。

    ChatAnthropic 会自动追加 /v1/messages 到 baseUrl 尾部。若配置的 baseUrl 已自带 /v1
    （如 new-api 的统一入口 http://host:28890/v1），会拼出 /v1/v1/messages 404。
    因此 anthropic 分支统一剥离尾部 /v1，让 ChatAnthropic 追加后得到正确的 /v1/messages。

    max_tokens 必须显式收紧：免费网关背后的 v4-flash 输出长度极不稳定（同一 prompt
    实测 480~2068 token，有效载荷仅 ~150），不限长则延迟不可控。
    """
    cap = max_tokens or 1024
    if endpoint.get("provider") == "anthropic":
        from langchain_anthropic import ChatAnthropic

        return ChatAnthropic(
            api_key=endpoint["apiKey"],
            base_url=_strip_messages_suffix(str(endpoint.get("baseUrl") or "")) or None,
            model=endpoint.get("model") or "claude-sonnet-4-5",
            temperature=temperature,
            timeout=settings.llm_timeout_seconds,
            max_retries=1,
            max_tokens=cap,
        )
    # ChatOpenAI 不需要 strip：它会自动追加 /chat/completions，而 new-api 的 OpenAI 入口本身就是 /v1/chat/completions。
    merged = dict(kwargs)
    merged.setdefault("max_tokens", cap)
    return ChatOpenAI(
        base_url=endpoint.get("baseUrl") or "https://api.deepseek.com",
        api_key=endpoint["apiKey"],
        model=endpoint.get("model") or "deepseek-chat",
        temperature=temperature,
        timeout=settings.llm_timeout_seconds,
        max_retries=1,
        model_kwargs=merged,
    )


def chat_model_candidates(temperature: float = 0.2, json_mode: bool = False,
                          max_tokens: int | None = None) -> list[Any]:
    """按 LLM 配置池顺序返回候选模型（首个为主端点）。调用方可自行 bind_tools 后再串 fallbacks。

    json_mode（结构化输出）默认上限 500 足够；自由文本场景由调用方按需指定。
    """
    override = _llm_override.get()
    if override is None and _llm_disabled.get():
        raise RuntimeError("平台 LLM 额度已用完，本次请求禁用平台模型。")
    if override is None:
        raise RuntimeError("LLM 未配置。请先登录管理后台配置 LLM 接口提供商。")
    endpoints = [override, *override.get("fallbacks", [])]
    kwargs = {"response_format": {"type": "json_object"}} if json_mode else {}
    # 免费网关的 v4-flash 是推理型输出：思维链计入生成量（实测单次 480~2068 token），
    # 上限必须覆盖「思维链+正文」否则正文被掐成空串导致解析失败。2500 = 最坏情况全量 + 余量。
    cap = max_tokens or (2500 if json_mode else None)
    return [_build_model(endpoint, temperature, kwargs, cap) for endpoint in endpoints]


def get_chat_model(temperature: float = 0.2, json_mode: bool = False, max_tokens: int | None = None):
    """主端点模型；配置池有备用端点时串上 with_fallbacks，invoke/stream 失败自动切换。"""
    candidates = chat_model_candidates(temperature=temperature, json_mode=json_mode, max_tokens=max_tokens)
    primary, rest = candidates[0], candidates[1:]
    return primary.with_fallbacks(rest) if rest else primary


def _gateway_of(base_url: str) -> str:
    """baseUrl 主机段作为缓存键的网关指纹：同名模型在不同网关行为差异巨大
    （实测同一 prompt 一个回一词、一个回数百字），跨网关命中会把 A 家答案喂给 B 家用户。"""
    import re
    m = re.match(r"^[a-z]+://([^/?#]+)", (base_url or "").strip(), re.IGNORECASE)
    return m.group(1).lower() if m else (base_url or "").strip()


def invoke_json(messages: list[Any], temperature: float = 0.2) -> dict[str, Any]:
    """调用 LLM 并强制解析为 JSON 对象，失败抛异常由上层降级。

    温度足够低时走 Redis 缓存：这类调用（查询解析、洞察生成）本就期望同输入同输出，
    重复问题直接命中，省掉一次 LLM 往返。高温调用不缓存——那种场景要的就是每次不一样。
    Java 侧 DeepSeekClient 用同样的键规则（模型+网关+指纹），两边可以互相命中。
    """
    cache_key = None
    if temperature <= _CACHEABLE_TEMPERATURE and redis_shard.enabled():
        override = _llm_override.get() or {}
        model = override.get("model") or "deepseek-chat"
        gateway = _gateway_of(str(override.get("baseUrl") or ""))
        cache_key = f"llm:{model}:{gateway}:{redis_shard.digest(_fingerprint(messages, temperature))}"
        cached = redis_shard.get_json(cache_key)
        if isinstance(cached, dict):
            return cached

    model = get_chat_model(temperature=temperature, json_mode=True)
    response = model.invoke(messages)
    parsed = extract_json_object(message_text(response))
    if cache_key is not None:
        redis_shard.put_json(cache_key, parsed, _LLM_CACHE_TTL_SECONDS)
    return parsed


def _fingerprint(messages: list[Any], temperature: float) -> str:
    """消息序列 + 温度的稳定指纹，作为缓存键素材。"""
    parts = [str(temperature)]
    for message in messages:
        role = getattr(message, "type", None) or message.__class__.__name__
        content = message_text(message) if hasattr(message, "content") else str(message)
        parts.append(f"{role}:{content}")
    return "\n".join(parts)


def message_text(message: BaseMessage) -> str:
    content = message.content
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(
            part.get("text", "") if isinstance(part, dict) else str(part) for part in content
        )
    return str(content or "")


def _repair_json_text(text: str) -> str:
    """容忍 LLM 输出的小语法瑕疵：尾随逗号（{"a":1,} 这类是模型最常见错误，
    报错形态正是 "Expecting property name enclosed in double quotes"）。"""
    # 去掉 } 或 ] 前的逗号（含中间空白与换行）
    text = re.sub(r",\s*([}\]])", r"\1", text)
    return text


def extract_json_object(content: str) -> dict[str, Any]:
    text = (content or "").strip()
    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, flags=re.DOTALL)
    if fenced:
        text = fenced.group(1)
    elif not text.startswith("{"):
        start = text.find("{")
        end = text.rfind("}")
        if start < 0 or end <= start:
            raise ValueError("model did not return a JSON object")
        text = text[start : end + 1]
    try:
        value = json.loads(text)
    except json.JSONDecodeError:
        # 推理型模型偶尔输出尾随逗号等小瑕疵；先做轻量修复再试一次，
        # 仍失败才抛错（保留原始报错语义给上层降级）
        value = json.loads(_repair_json_text(text))
    if not isinstance(value, dict):
        raise ValueError("model JSON is not an object")
    return value
