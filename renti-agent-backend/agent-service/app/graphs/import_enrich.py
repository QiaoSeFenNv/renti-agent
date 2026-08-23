"""导入房源 AI 补全：用户填基础字段后，LLM 调用地图/POI 工具把缺失信息补齐，返回给前端审核。

流程：用户填标题/小区/租金等 → 本模块调用 geocode（天地图/高德）补坐标与行政区 →
     有坐标后 around_poi 补周边配套 → LLM 把原始字段 + 工具结果整理成「补全卡片」返回。
     前端展示后由用户核对，确认才真正入库。
"""

from __future__ import annotations

import json
import logging
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage

from app import tools
from app.llm import extract_json_object, get_chat_model, llm_configured, message_text, set_llm_disabled, set_llm_override

logger = logging.getLogger(__name__)

POI_KEYWORDS = "地铁站|商场|超市|医院|公园|学校"
POI_LIMIT = 8


def enrich(payload: dict[str, Any]) -> dict[str, Any]:
    """补全导入房源字段。返回 {ok, enriched, trace, summary}；补全失败仍回原始字段。"""
    # LLM override 由 Java 随请求透传（平台配置池或个人 LLM）；不设置则回落环境变量
    set_llm_override(payload.get("llm"))
    set_llm_disabled(bool(payload.get("llmDisabled")))
    trace: list[dict[str, str]] = []
    raw = payload if isinstance(payload, dict) else {}
    city = str(raw.get("city") or "上海").strip()
    community = str(raw.get("community") or "").strip()
    district = str(raw.get("district") or "").strip()
    title = str(raw.get("title") or "").strip()

    # 1) 定位：拼全地址提高 geocode 命中率（城市+行政区+小区，最后标题兜底）
    location_text = " ".join(filter(None, [city, district, community, title])).strip()
    if not location_text:
        return {"ok": False, "enriched": raw, "trace": trace, "summary": "缺少可定位的信息，请至少填写小区或地址。"}
    geo = tools.geocode(location_text, city, trace)

    # 2) 周边配套（需要坐标）
    pois: list[dict[str, Any]] = []
    if geo and geo.get("longitude") is not None and geo.get("latitude") is not None:
        poi_data = tools.around_poi(
            trace,
            longitude=float(geo["longitude"]),
            latitude=float(geo["latitude"]),
            city=city,
            keywords=POI_KEYWORDS,
            radius_m=1500,
            limit=POI_LIMIT,
        )
        if poi_data and isinstance(poi_data.get("pois"), list):
            pois = [p for p in poi_data["pois"] if isinstance(p, dict)][:POI_LIMIT]

    enriched: dict[str, Any] = dict(raw)
    if geo:
        if geo.get("longitude") is not None:
            enriched["longitude"] = geo.get("longitude")
        if geo.get("latitude") is not None:
            enriched["latitude"] = geo.get("latitude")
        if not community and geo.get("label"):
            enriched["community"] = geo["label"]
        if not district and geo.get("district"):
            enriched["district"] = geo["district"]
        if not district and geo.get("adcode"):
            enriched["adcode"] = geo["adcode"]
    if pois:
        enriched["nearbyPois"] = pois

    # 3) LLM 整理补全说明（有 LLM 才走；无 LLM 直接返回工具结果）
    summary = "已补全坐标与周边配套。"
    if llm_configured():
        try:
            model = get_chat_model(temperature=0.1, json_mode=True)
            system = SystemMessage(
                content=(
                    "你是 keyseek 平台的房源档案管理员。用户交来一份残缺的房源档案，系统工具已经补全了坐标与周边配套，"
                    "你的职责是把这次补全整理成一份核对报告。"
                    "档案员的操守：用户没提供的信息一个字都不许替用户编；坐标与 POI 是工具实测可以信任，其余来源一律列入 warnings。"
                    "报告格式（严格 JSON）：{\"summary\":\"用一句话概括补全了什么\","
                    "\"confidence\":0-1,\"warnings\":[\"需要用户人工核对的疑点，如无则空数组\"]}。"
                    "只输出 JSON。"
                )
            )
            user = HumanMessage(content=json.dumps(
                {"用户填写": {k: v for k, v in raw.items() if v}, "工具补全": enriched}, ensure_ascii=False))
            response = model.invoke([system, user])
            parsed = extract_json_object(message_text(response))
            if isinstance(parsed, dict) and parsed.get("summary"):
                summary = str(parsed["summary"])
                enriched["_warnings"] = [str(w) for w in (parsed.get("warnings") or [])][:3]
        except Exception as exc:
            logger.warning("导入补全 LLM 整理失败：%s", exc)
            raise RuntimeError(f"LLM 导入补全整理失败：{exc.__class__.__name__}: {str(exc)[:200]}") from exc

    body: dict[str, Any] = {"ok": True, "enriched": enriched, "trace": trace, "summary": summary}
    return body
