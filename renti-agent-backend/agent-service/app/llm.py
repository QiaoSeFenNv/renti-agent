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

# 请求级 LLM 覆盖（用户自备 apiKey/baseUrl/model）；入口函数设置，节点内透明生效
_llm_override: ContextVar[dict[str, str] | None] = ContextVar("llm_override", default=None)
# 请求级硬禁用（平台额度耗尽）：优先级最高，llm_configured() 直接返回 False
_llm_disabled: ContextVar[bool] = ContextVar("llm_disabled", default=False)


def set_llm_disabled(value: bool) -> None:
    _llm_disabled.set(bool(value))


def set_llm_override(value: dict[str, Any] | None) -> None:
    """入口处调用：value 形如 {"provider":"openai|anthropic","apiKey":...,"baseUrl":...,"model":...}，apiKey 为空视为未配置。"""
    if isinstance(value, dict) and str(value.get("apiKey") or "").strip():
        _llm_override.set({
            "provider": str(value.get("provider") or "openai").strip().lower(),
            "apiKey": str(value.get("apiKey") or "").strip(),
            "baseUrl": str(value.get("baseUrl") or "").strip(),
            "model": str(value.get("model") or "").strip(),
        })
    else:
        _llm_override.set(None)


def llm_configured() -> bool:
    if _llm_override.get() is not None:
        return True
    if _llm_disabled.get():
        return False
    return bool(settings.deepseek_api_key and settings.deepseek_chat_model)


def get_chat_model(temperature: float = 0.2, json_mode: bool = False):
    override = _llm_override.get()
    if override is None and _llm_disabled.get():
        raise RuntimeError("平台 LLM 额度已用完，本次请求禁用平台模型。")
    if override is None and not (settings.deepseek_api_key and settings.deepseek_chat_model):
        raise RuntimeError("DeepSeek API 未配置。")
    kwargs: dict[str, Any] = {}
    if json_mode:
        kwargs["response_format"] = {"type": "json_object"}
    if override is not None:
        # Anthropic 协议：ChatAnthropic（json_mode 由提示词约束，extract_json_object 容错解析）
        if override.get("provider") == "anthropic":
            from langchain_anthropic import ChatAnthropic

            return ChatAnthropic(
                api_key=override["apiKey"],
                base_url=override.get("baseUrl") or None,
                model=override.get("model") or "claude-sonnet-4-5",
                temperature=temperature,
                timeout=settings.llm_timeout_seconds,
                max_retries=1,
                max_tokens=4096,
            )
        return ChatOpenAI(
            base_url=override.get("baseUrl") or settings.deepseek_base_url,
            api_key=override["apiKey"],
            model=override.get("model") or settings.deepseek_chat_model,
            temperature=temperature,
            timeout=settings.llm_timeout_seconds,
            max_retries=1,
            model_kwargs=kwargs,
        )
    return ChatOpenAI(
        base_url=settings.deepseek_base_url,
        api_key=settings.deepseek_api_key,
        model=settings.deepseek_chat_model,
        temperature=temperature,
        timeout=settings.llm_timeout_seconds,
        max_retries=1,
        model_kwargs=kwargs,
    )


def invoke_json(messages: list[Any], temperature: float = 0.2) -> dict[str, Any]:
    """调用 LLM 并强制解析为 JSON 对象，失败抛异常由上层降级。"""
    model = get_chat_model(temperature=temperature, json_mode=True)
    response = model.invoke(messages)
    return extract_json_object(message_text(response))


def message_text(message: BaseMessage) -> str:
    content = message.content
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(
            part.get("text", "") if isinstance(part, dict) else str(part) for part in content
        )
    return str(content or "")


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
    value = json.loads(text)
    if not isinstance(value, dict):
        raise ValueError("model JSON is not an object")
    return value
