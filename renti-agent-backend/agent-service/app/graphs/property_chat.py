"""房源问答 LangGraph 编排（带持久记忆 + 地图/收藏工具）。

图结构：load_context → agent ⇄ tools（≤4 轮）→ finalize。
- 记忆：PostgresSaver checkpointer，thread_id 由 Java 传入（chat-session-{id}）；
  Postgres 不可用时降级 MemorySaver（进程内，重启失忆）。
- 历史：checkpoint 为空且 Java 送来 history 时用其 seed（兼容存量会话）；
  消息超过 MAX_KEEP_MESSAGES 时把旧消息摘要进 state.summary 并删除。
- 工具：相似房源 / 图谱关联 / 周边 POI / 通勤（支持“家/公司”等常用地点锚点，
  公交优先驾车兜底）/ 收藏列表 / 常用地点。
- 收藏对比：payload.favoriteListingIds（≤5）批量取详情注入上下文，存入 state
  供后续轮次复用。
"""

from __future__ import annotations

import asyncio
import json
import logging
import queue
import re
import threading
import time
from typing import Annotated, Any

from langchain_core.messages import (
    AIMessage,
    AIMessageChunk,
    BaseMessage,
    HumanMessage,
    RemoveMessage,
    SystemMessage,
    ToolMessage,
)
from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, START, StateGraph
from langgraph.graph.message import add_messages
from typing_extensions import TypedDict

from app import search, tools
from app.config import settings
from app.llm import chat_model_candidates, extract_json_object, get_chat_model, llm_configured, message_text

logger = logging.getLogger(__name__)

AGENT_NAME = "PropertyChatAgent"
AGENT_VERSION = "property-chat-v3-langgraph"
MAX_TOOL_ROUNDS = 4
MAX_KEEP_MESSAGES = 16
SUMMARIZE_THRESHOLD = 24


# ---------------------------------------------------------------------------
# 状态与 checkpointer
# ---------------------------------------------------------------------------


class ChatState(TypedDict, total=False):
    messages: Annotated[list[BaseMessage], add_messages]
    summary: str
    listing: dict[str, Any]
    listing_id: str
    city: str
    user_id: int
    favorites_context: list[dict[str, Any]]
    tool_rounds: int
    trace: list[dict[str, Any]]
    web_search_enabled: bool
    data_scope: str


_checkpointer_lock = threading.Lock()
_checkpointer: Any = None
_checkpointer_kind = ""


def _get_checkpointer() -> tuple[Any, str]:
    global _checkpointer, _checkpointer_kind
    if _checkpointer is not None:
        return _checkpointer, _checkpointer_kind
    with _checkpointer_lock:
        if _checkpointer is not None:
            return _checkpointer, _checkpointer_kind
        try:
            from psycopg import Connection
            from langgraph.checkpoint.postgres import PostgresSaver

            conn = Connection.connect(settings.postgres_dsn, autocommit=True, prepare_threshold=0)
            saver = PostgresSaver(conn)
            saver.setup()
            _checkpointer, _checkpointer_kind = saver, "postgres"
        except Exception as exc:
            raise RuntimeError(f"PostgresSaver 初始化失败，对话记忆不可用：{exc.__class__.__name__}: {str(exc)[:200]}") from exc
    return _checkpointer, _checkpointer_kind


# ---------------------------------------------------------------------------
# 工具定义（OpenAI function 规格；执行在自定义 tools 节点，闭包状态上下文）
# ---------------------------------------------------------------------------


def _tool_specs(web_search_enabled: bool = False) -> list[dict[str, Any]]:
    def spec(name: str, description: str, properties: dict[str, Any], required: list[str]) -> dict[str, Any]:
        return {
            "type": "function",
            "function": {
                "name": name,
                "description": description,
                "parameters": {"type": "object", "properties": properties, "required": required},
            },
        }

    specs = [
        spec(
            "search_similar_listings",
            "按自然语言描述在同城语义检索相似的已发布房源，回答“有没有更便宜/类似的选择”。",
            {"text": {"type": "string", "description": "检索描述，如小区名+户型+偏好"}},
            ["text"],
        ),
        spec(
            "related_listings",
            "查询当前房源在图谱中的关联房源（同小区、同商圈），用于周边/同小区对比。",
            {},
            [],
        ),
        spec(
            "around_poi",
            "查询当前房源周边的商业/生活配套 POI，如商场、超市、餐饮、医院、健身房、公园。",
            {
                "keywords": {"type": "string", "description": "POI 关键词，如“商场|超市”“三甲医院”"},
                "radius_m": {"type": "integer", "description": "查询半径（米），默认 1500，最大 5000"},
            },
            ["keywords"],
        ),
        spec(
            "commute",
            "查询从当前房源到某个目的地的通勤（公交/地铁优先，驾车兜底）。"
            "目的地可以是用户常用地点标签（如“家”“公司”，会自动取坐标），也可以是具体地址文本。"
            "用户问多个目的地时可多次调用。",
            {
                "destination": {"type": "string", "description": "目的地：常用地点标签或地址文本"},
                "mode": {"type": "string", "enum": ["transit", "driving", "both"], "description": "默认 transit"},
            },
            ["destination"],
        ),
        spec(
            "list_favorites",
            "读取用户收藏的房源列表（含快照），用于“和我收藏的房子对比”这类请求。",
            {},
            [],
        ),
        spec(
            "get_saved_places",
            "读取用户已保存的常用地点（家/公司等锚点）及坐标。",
            {},
            [],
        ),
    ]

    # 用户在聊天页打开「联网查询」后才挂上；关闭时 LLM 根本看不到这个工具，
    # 不会尝试调用，也就不会消耗搜索额度。
    if web_search_enabled:
        specs.append(
            spec(
                "web_search",
                "联网搜索外部公开信息，用于回答本平台数据覆盖不到的问题："
                "小区口碑与住户评价、片区租金行情与走势、周边规划与在建项目、开发商/公寓品牌风评、"
                "学区与政策等。"
                "【严禁】用它查本房源的价格/户型/面积/图片/通勤/周边 POI——这些必须用上面的内部工具，"
                "内部数据是一手的，搜索结果是二手的，不得用搜索结果覆盖内部数据。"
                "查询词必须自带上下文（城市+小区名+意图），例如「上海 中远两湾城 租房 口碑」，"
                "不要直接把用户原话当查询词。",
                {
                    "query": {
                        "type": "string",
                        "description": "搜索查询词，需含城市与小区/片区名，如「上海 张江 租金行情 2026」",
                    },
                },
                ["query"],
            )
        )
    return specs


def _execute_tool(name: str, args: dict[str, Any], state: ChatState) -> str:
    trace = state.get("trace") or []
    city = state.get("city") or "上海"
    listing = state.get("listing") or {}
    listing_id = state.get("listing_id") or ""
    user_id = int(state.get("user_id") or 0)
    data_scope = str(state.get("data_scope") or "all")

    def dump(value: Any) -> str:
        return json.dumps(value, ensure_ascii=False, default=str)[:6000]

    if name == "search_similar_listings":
        hits = tools.search_listings_vector(str(args.get("text") or ""), city, 5, trace, data_scope, user_id)
        return dump({"hits": hits[:5]})
    if name == "web_search":
        query = str(args.get("query") or "").strip()
        started = time.perf_counter()
        results = search.web_search(query)
        trace.append({"tool": "web_search", "status": "ok" if results else "empty", "summary": query[:60], "durationMs": round((time.perf_counter() - started) * 1000)})
        # 直接给格式化文本而非 JSON：带来源的可读文本更利于模型标注出处
        return search.format_for_llm(results)
    if name == "related_listings":
        related = tools.search_listings_graph([listing_id] if listing_id else [], city, trace, data_scope, user_id)
        return dump({"related": related[:5]})
    if name == "around_poi":
        lon, lat = _listing_coords(listing)
        if lon is None:
            return dump({"error": "房源缺少坐标，无法做周边查询。"})
        radius = int(args.get("radius_m") or 1500)
        data = tools.around_poi(
            trace, longitude=lon, latitude=lat, city=city,
            keywords=str(args.get("keywords") or ""), radius_m=radius, limit=12,
        )
        return dump(data or {"error": "周边查询失败或无结果。"})
    if name == "commute":
        lon, lat = _listing_coords(listing)
        if lon is None:
            return dump({"error": "房源缺少坐标，无法计算通勤。"})
        destination = str(args.get("destination") or "").strip()
        mode = str(args.get("mode") or "transit")
        place = _match_saved_place(destination, user_id, trace)
        if place is not None:
            data = tools.commute(
                trace, origin_longitude=lon, origin_latitude=lat,
                destination_text=str(place.get("label") or destination),
                destination_longitude=_float_or_none(place.get("longitude")),
                destination_latitude=_float_or_none(place.get("latitude")),
                city=city, mode=mode,
            )
            if data is not None:
                data["anchor"] = {"label": place.get("label"), "address": place.get("address")}
            return dump(data or {"error": "通勤查询失败。"})
        if not destination:
            return dump({"error": "缺少目的地。"})
        data = tools.commute(
            trace, origin_longitude=lon, origin_latitude=lat,
            destination_text=destination, city=city, mode=mode,
        )
        if data is None and place is None and destination in ("家", "公司", "学校"):
            return dump({"needUserInput": f"用户还没有保存“{destination}”的地址，请在回答里询问具体地址（保存后下次可直接使用）。"})
        return dump(data or {"error": "通勤查询失败。"})
    if name == "list_favorites":
        rows = tools.favorites(user_id, trace)
        return dump({"favorites": [_favorite_row(row) for row in rows[:10]]})
    if name == "get_saved_places":
        places = tools.saved_places(user_id, trace)
        if not places:
            return dump({"places": [], "hint": "用户还没有保存常用地点，可提示其在地图上点选或直接说出地址。"})
        return dump({"places": places})
    return dump({"error": f"unknown tool {name}"})


def _match_saved_place(destination: str, user_id: int, trace: list[dict[str, Any]]) -> dict[str, Any] | None:
    if not destination or user_id <= 0:
        return None
    for place in tools.saved_places(user_id, trace):
        label = str(place.get("label") or "")
        if label and (label == destination or label in destination or destination in label):
            return place
    return None


# ---------------------------------------------------------------------------
# 图节点
# ---------------------------------------------------------------------------


def _agent_node(state: ChatState) -> dict[str, Any]:
    updates: dict[str, Any] = {}
    messages = list(state.get("messages") or [])

    # 历史压缩：超阈值时把旧消息摘要进 summary 并删除
    if len(messages) > SUMMARIZE_THRESHOLD:
        old = messages[:-MAX_KEEP_MESSAGES]
        summary = _summarize(state.get("summary") or "", old)
        updates["summary"] = summary
        updates["messages"] = [RemoveMessage(id=m.id) for m in old if m.id]
        messages = messages[-MAX_KEEP_MESSAGES:]

    system = SystemMessage(content=_system_prompt(state))
    # 逐个池成员绑定工具后再串降级链：主端点失败自动切下一个（bind_tools 必须在 fallbacks 之前）
    # 工具清单随「联网查询」开关变化：关闭时 web_search 根本不出现在清单里
    specs = _tool_specs(bool(state.get("web_search_enabled")))
    bound = [item.bind_tools(specs) for item in chat_model_candidates(temperature=0.3)]
    model = bound[0].with_fallbacks(bound[1:]) if len(bound) > 1 else bound[0]
    # 流式生成（打字机效果）：优先用 stream，不支持则回退 invoke
    try:
        response = model.stream([system, *messages])
        chunks = list(response)
        if chunks:
            response = chunks[0]
            for chunk in chunks[1:]:
                response = response + chunk
        else:
            response = None
    except (AttributeError, NotImplementedError):
        response = None
    if response is None:
        response = model.invoke([system, *messages])

    rounds = int(state.get("tool_rounds") or 0)
    if getattr(response, "tool_calls", None):
        rounds += 1
        if rounds > MAX_TOOL_ROUNDS:
            # 超出轮次：丢弃工具调用，强制生成最终回答
            response = model.invoke(
                [system, *messages, AIMessage(content=""),
                 HumanMessage(content="不要再调用工具，请基于已有信息直接输出最终 JSON 回答。")]
            )
            response.tool_calls = []
    updates["tool_rounds"] = rounds
    existing = updates.get("messages") or []
    updates["messages"] = [*existing, response]
    return updates


def _tools_node(state: ChatState) -> dict[str, Any]:
    last = (state.get("messages") or [])[-1]
    results: list[BaseMessage] = []
    for call in list(getattr(last, "tool_calls", None) or []):
        name = str(call.get("name") or "")
        args = call.get("args") if isinstance(call.get("args"), dict) else {}
        try:
            content = _execute_tool(name, args, state)
        except Exception as exc:
            content = json.dumps({"error": f"{exc.__class__.__name__}: {str(exc)[:160]}"}, ensure_ascii=False)
        results.append(ToolMessage(content=content, tool_call_id=str(call.get("id") or name)))
    return {"messages": results}


def _route_after_agent(state: ChatState) -> str:
    last = (state.get("messages") or [])[-1]
    return "tools" if getattr(last, "tool_calls", None) else END


def _summarize(previous: str, old_messages: list[BaseMessage]) -> str:
    lines = []
    for message in old_messages:
        if isinstance(message, HumanMessage):
            lines.append(f"用户：{message_text(message)[:200]}")
        elif isinstance(message, AIMessage) and message_text(message).strip():
            lines.append(f"助手：{message_text(message)[:200]}")
    if not lines:
        return previous
    try:
        response = get_chat_model(temperature=0.1).invoke(
            [
                SystemMessage(content="把这段房源问答对话压缩成不超过 200 字的中文备忘，保留用户偏好、已确认事实和待办。"),
                HumanMessage(content=(previous + "\n" if previous else "") + "\n".join(lines)),
            ]
        )
        return message_text(response).strip()[:800] or previous
    except Exception as exc:
        raise RuntimeError(f"LLM 对话摘要生成失败：{exc.__class__.__name__}: {str(exc)[:200]}") from exc


def _system_prompt(state: ChatState) -> str:
    listing = state.get("listing") or {}
    context = json.dumps(
        {"listingId": state.get("listing_id") or "", "listing": _public_listing(listing)},
        ensure_ascii=False,
    )
    parts = [
        "你是 keyseek 平台的房源管家，专职服务这套房源的看房客人：帮助用户判断是否值得看房、要问房东什么、风险在哪里。",
        "管家的分寸感：对这套房子无所不知，但只根据房源上下文、对话历史、对话摘要和工具返回结果回答；"
        "禁止编造联系方式、可租状态、价格承诺或数据库外事实；字段缺失要说明待核验。"
        "用户闲聊拉家常可以简短回应，但两句话内拉回房源话题。",
        "用户问周边配套（商场/超市/医院等）用 around_poi；问通勤用 commute（目的地可以是“家”“公司”等常用地点标签，"
        "多个目的地就分别调用；若常用地点不存在，回答中询问具体地址并提示可在地图上保存锚点）；"
        "要对比收藏房源用 list_favorites 或已注入的收藏对比上下文。",
        "把回答拆成结构化的 sections（小标题 + 要点），不要把所有内容堆在一段。",
        "最终回答只输出 JSON 对象：{\"answer\": \"一句话总结（30字内纯文本）\", "
        "\"sections\": [{\"title\": \"小节标题（如 地段通勤/价格分析/周边配套/看房建议）\", "
        "\"items\": [\"要点1\", \"要点2\"]}], "
        "\"citations\": [{\"label\": \"依据名\", \"value\": \"依据内容\"}]}。"
        "要求：sections 每节 1-3 条要点，每条 20-40 字，纯文本不要 Markdown 符号。",
        "用户问周边配套（商场/超市/医院等）用 around_poi；问通勤用 commute（目的地可以是“家”“公司”等常用地点标签，"
        "多个目的地就分别调用；若常用地点不存在，回答中询问具体地址并提示可在地图上保存锚点）；"
        "要对比收藏房源用 list_favorites 或已注入的收藏对比上下文。",
        "把回答拆成结构化的 sections（小标题 + 要点），不要把所有内容堆在一段。",
        "最终回答只输出 JSON 对象：{\"answer\": \"一句话总结（30字内纯文本）\", "
        "\"sections\": [{\"title\": \"小节标题（如 地段通勤/价格分析/周边配套/看房建议）\", "
        "\"items\": [\"要点1\", \"要点2\"]}], "
        "\"citations\": [{\"label\": \"依据名\", \"value\": \"依据内容\"}]}。"
        "要求：sections 每节 1-3 条要点，每条 20-40 字，纯文本不要 Markdown 符号。",
        f"房源上下文:{context}",
    ]
    summary = state.get("summary") or ""
    if summary:
        parts.append(f"此前对话摘要:{summary}")
    favorites_context = state.get("favorites_context") or []
    if favorites_context:
        parts.append(
            "用户勾选的收藏房源（对比上下文）："
            + json.dumps(favorites_context, ensure_ascii=False, default=str)[:5000]
        )
    return "\n".join(parts)


def _public_listing(listing: dict[str, Any]) -> dict[str, Any]:
    keys = [
        "city", "district", "businessArea", "community", "title", "rentPrice", "layout",
        "areaSqm", "rentType", "nearestMetro", "metroDistanceM", "commuteMinutes",
        "longitude", "latitude", "tags", "riskTags", "source", "sourceUrl",
    ]
    return {key: listing.get(key) for key in keys if listing.get(key) not in (None, "", [])}


def _favorite_row(row: dict[str, Any]) -> dict[str, Any]:
    snapshot = row.get("listing") if isinstance(row.get("listing"), dict) else {}
    return {"listingId": row.get("listingId"), **{k: snapshot.get(k) for k in ("title", "price", "rentPrice", "location", "district") if snapshot.get(k)}}


# ---------------------------------------------------------------------------
# 图构建与入口
# ---------------------------------------------------------------------------


_graph_lock = threading.Lock()
_compiled_graph: Any = None


def _get_graph() -> Any:
    global _compiled_graph
    if _compiled_graph is None:
        with _graph_lock:
            if _compiled_graph is None:
                builder = StateGraph(ChatState)
                builder.add_node("agent", _agent_node)
                builder.add_node("tools", _tools_node)
                builder.add_edge(START, "agent")
                builder.add_conditional_edges("agent", _route_after_agent, {"tools": "tools", END: END})
                builder.add_edge("tools", "agent")
                checkpointer, _ = _get_checkpointer()
                _compiled_graph = builder.compile(checkpointer=checkpointer)
    return _compiled_graph


async def run_property_chat_stream(payload: dict[str, Any]):
    """流式问答生成器（SSE）。逐 chunk yield，包含思考过程和最终答案。"""
    from app.llm import set_llm_disabled, set_llm_override

    set_llm_override(payload.get("llm"))
    set_llm_disabled(bool(payload.get("llmDisabled")))
    listing = payload.get("listing") if isinstance(payload.get("listing"), dict) else {}
    listing_id = str(payload.get("listingId") or listing.get("listingId") or listing.get("id") or "")
    question = str(payload.get("message") or "").strip()
    user_id = int(payload.get("userId") or 0)
    thread_id = str(payload.get("threadId") or "") or f"user-{user_id}-listing-{listing_id}"
    history = payload.get("history") if isinstance(payload.get("history"), list) else []
    favorite_ids = [str(x) for x in payload.get("favoriteListingIds") or [] if str(x)][:5]
    trace: list[dict[str, Any]] = []
    _started = time.perf_counter()

    if not question:
        yield json.dumps({"type": "error", "code": "message_required", "summary": "请输入要询问的问题。"}, ensure_ascii=False) + "\n"
        return
    if not listing and listing_id:
        listing = tools.listing_detail(listing_id, trace, user_id) or {}
    if not llm_configured():
        trace.append({"tool": "property_chat_agent", "status": "not_configured", "summary": "LLM 未配置，无法生成回答。"})
        yield json.dumps({"type": "error", "code": "llm_not_configured",
                          "summary": "LLM 未配置。请先登录管理后台配置 LLM 接口提供商。"}, ensure_ascii=False) + "\n"
        return

    graph = _get_graph()
    _, checkpointer_kind = _get_checkpointer()
    config = {"configurable": {"thread_id": thread_id}}

    input_messages: list[BaseMessage] = []
    try:
        snapshot = graph.get_state(config)
        has_memory = bool((snapshot.values or {}).get("messages"))
    except Exception as exc:
        raise RuntimeError(f"读取对话记忆失败：{exc.__class__.__name__}: {str(exc)[:200]}") from exc
    if not has_memory:
        for item in history[-10:]:
            role = str((item or {}).get("role") or "")
            content = str((item or {}).get("content") or "").strip()
            if content:
                input_messages.append(HumanMessage(content=content) if role == "user" else AIMessage(content=content))
    input_messages.append(HumanMessage(content=question))

    state_input: dict[str, Any] = {
        "messages": input_messages,
        "listing": listing,
        "listing_id": listing_id,
        "city": str(listing.get("city") or "上海"),
        "user_id": user_id,
        "tool_rounds": 0,
        "trace": trace,
        "web_search_enabled": bool(payload.get("webSearchEnabled")),
        "data_scope": str(payload.get("dataScope") or "all"),
    }
    if favorite_ids:
        favorites_context = [
            _public_listing(row) | {"listingId": row.get("listingId") or row.get("id")}
            for row in tools.listing_details(favorite_ids, trace, user_id)
        ]
        state_input["favorites_context"] = favorites_context

    # 同步 checkpointer（PostgresSaver）不支持 graph.astream 的异步方法：
    # 在 worker 线程跑同步 graph.stream（token 级 messages 模式），经线程安全 queue 桥接回 async 生成器。
    bridge_queue: queue.Queue = queue.Queue()
    last_tool_names: set[str] = set()

    def _producer() -> None:
        # threading.Thread 不传播 asyncio 任务上下文里的 ContextVar（_llm_override/_llm_disabled），
        # 在子线程里重新应用，否则线程内会回落到环境变量 DeepSeek 配置导致 401
        set_llm_override(payload.get("llm"))
        set_llm_disabled(bool(payload.get("llmDisabled")))
        try:
            for event in graph.stream(state_input, config=config, stream_mode="messages"):
                bridge_queue.put(("event", event))
            bridge_queue.put(("done", None))
        except Exception as exc:  # noqa: BLE001
            bridge_queue.put(("error", exc))

    threading.Thread(target=_producer, daemon=True).start()

    try:
        while True:
            try:
                kind, obj = bridge_queue.get(timeout=0.2)
            except queue.Empty:
                await asyncio.sleep(0.05)
                continue
            if kind == "done":
                break
            if kind == "error":
                raise obj
            # messages 模式：事件为 (message_chunk, metadata) 元组
            if not (isinstance(obj, tuple) and len(obj) == 2):
                continue
            msg_chunk, metadata = obj
            if not isinstance(msg_chunk, AIMessageChunk):
                continue
            tool_calls = list(getattr(msg_chunk, "tool_calls", None) or [])
            tool_call_chunks = list(getattr(msg_chunk, "tool_call_chunks", None) or [])
            if tool_calls:
                names = {str(tc.get("name", "")) for tc in tool_calls if tc.get("name")}
                new_names = names - last_tool_names
                last_tool_names |= names
                if new_names:
                    yield json.dumps({"type": "thinking", "action": "调用工具：" + ", ".join(sorted(new_names))}, ensure_ascii=False) + "\n"
            elif tool_call_chunks and not msg_chunk.content:
                # 工具调用参数增量：无文本内容，跳过
                continue
            # content 可能是 str 或 List[dict]（DeepSeek 推理模型返回 thinking/text 内容块）：
            # 只用 message_text 提取 text 部分，避免把 thinking 原始 JSON 当回答吐出去
            text = message_text(msg_chunk)
            if text:
                delta = _clean_stream_delta(text)
                if delta:
                    yield json.dumps({"type": "content", "delta": delta}, ensure_ascii=False) + "\n"
    except Exception as exc:
        trace.append({"tool": "property_chat_agent", "status": "error",
                      "summary": f"LangGraph 问答失败：{exc.__class__.__name__}: {str(exc)[:120]}",
                      "durationMs": round((time.perf_counter() - _started) * 1000)})
        yield json.dumps({"type": "error", "code": "chat_agent_error",
                          "summary": f"问答处理失败：{str(exc)[:200]}"}, ensure_ascii=False) + "\n"
        return

    try:
        result = graph.get_state(config)
        final = (result.values or {}).get("messages") or []
    except Exception as exc:
        raise RuntimeError(f"读取问答结果失败：{exc.__class__.__name__}: {str(exc)[:200]}") from exc

    content = message_text(final[-1]).strip() if final else ""
    answer, citations = content, []
    parsed: dict[str, Any] = {}
    try:
        parsed = extract_json_object(content)
        answer = str(parsed.get("answer") or parsed.get("content") or content).strip()
        citations = _citation_rows(parsed.get("citations"))
    except Exception as exc:
        logger.warning("LLM 输出 JSON 解析失败，使用原始文本：%s", exc)
    answer = _strip_markdown(answer)
    if not answer:
        trace.append({"tool": "property_chat_agent", "status": "error", "summary": "LLM 回答为空。", "durationMs": round((time.perf_counter() - _started) * 1000)})
        yield json.dumps({"type": "error", "code": "empty_answer", "summary": "LLM 返回了空回答，请重试或配置有效的 LLM 接口。"}, ensure_ascii=False) + "\n"
        return
    if not citations:
        citations = _default_citations(listing)
    render = _normalize_chat_render(parsed, answer, citations)
    trace.insert(0, {
        "tool": "property_chat_agent",
        "status": "success",
        "summary": f"LangGraph 已生成回答（记忆：{checkpointer_kind}，thread={thread_id}）。",
        "durationMs": round((time.perf_counter() - _started) * 1000),
    })

    yield json.dumps({"type": "content", "delta": "", "done": True}, ensure_ascii=False) + "\n"
    yield json.dumps({
        "type": "final",
        "ok": True,
        "content": answer,
        "citations": citations,
        "render": render,
        "toolTrace": trace,
        "agent": {"name": AGENT_NAME, "version": AGENT_VERSION, "threadId": thread_id, "memory": checkpointer_kind}
    }, ensure_ascii=False) + "\n"


def run_property_chat(payload: dict[str, Any]) -> dict[str, Any]:
    from app.llm import set_llm_disabled, set_llm_override

    set_llm_override(payload.get("llm"))
    set_llm_disabled(bool(payload.get("llmDisabled")))
    listing = payload.get("listing") if isinstance(payload.get("listing"), dict) else {}
    listing_id = str(payload.get("listingId") or listing.get("listingId") or listing.get("id") or "")
    question = str(payload.get("message") or "").strip()
    user_id = int(payload.get("userId") or 0)
    thread_id = str(payload.get("threadId") or "") or f"user-{user_id}-listing-{listing_id}"
    history = payload.get("history") if isinstance(payload.get("history"), list) else []
    favorite_ids = [str(x) for x in payload.get("favoriteListingIds") or [] if str(x)][:5]
    trace: list[dict[str, Any]] = []
    _started = time.perf_counter()

    if not question:
        return {"ok": False, "code": "message_required", "summary": "请输入要询问的问题。"}
    if not listing and listing_id:
        listing = tools.listing_detail(listing_id, trace, user_id) or {}
    if not llm_configured():
        trace.append({"tool": "property_chat_agent", "status": "not_configured", "summary": "LLM 未配置，无法生成回答。"})
        return {"ok": False, "code": "llm_not_configured", "summary": "LLM 未配置。请先登录管理后台配置 LLM 接口提供商。"}

    graph = _get_graph()
    _, checkpointer_kind = _get_checkpointer()
    config = {"configurable": {"thread_id": thread_id}}

    input_messages: list[BaseMessage] = []
    try:
        snapshot = graph.get_state(config)
        has_memory = bool((snapshot.values or {}).get("messages"))
    except Exception as exc:
        raise RuntimeError(f"读取对话记忆失败：{exc.__class__.__name__}: {str(exc)[:200]}") from exc
    if not has_memory:
        for item in history[-10:]:
            role = str((item or {}).get("role") or "")
            content = str((item or {}).get("content") or "").strip()
            if content:
                input_messages.append(HumanMessage(content=content) if role == "user" else AIMessage(content=content))
    input_messages.append(HumanMessage(content=question))

    state_input: dict[str, Any] = {
        "messages": input_messages,
        "listing": listing,
        "listing_id": listing_id,
        "city": str(listing.get("city") or "上海"),
        "user_id": user_id,
        "tool_rounds": 0,
        "trace": trace,
        "web_search_enabled": bool(payload.get("webSearchEnabled")),
        "data_scope": str(payload.get("dataScope") or "all"),
    }
    if favorite_ids:
        favorites_context = [
            _public_listing(row) | {"listingId": row.get("listingId") or row.get("id")}
            for row in tools.listing_details(favorite_ids, trace, user_id)
        ]
        state_input["favorites_context"] = favorites_context

    try:
        result = graph.invoke(state_input, config=config)
    except Exception as exc:
        trace.append({"tool": "property_chat_agent", "status": "error",
                      "summary": f"LangGraph 问答失败：{exc.__class__.__name__}: {str(exc)[:120]}",
                      "durationMs": round((time.perf_counter() - _started) * 1000)})
        return {"ok": False, "code": "chat_agent_error", "summary": f"问答处理失败：{str(exc)[:200]}"}

    final = result.get("messages") or []
    content = message_text(final[-1]).strip() if final else ""
    answer, citations = content, []
    parsed: dict[str, Any] = {}
    try:
        parsed = extract_json_object(content)
        answer = str(parsed.get("answer") or parsed.get("content") or content).strip()
        citations = _citation_rows(parsed.get("citations"))
    except Exception as exc:
        logger.warning("LLM 输出 JSON 解析失败，使用原始文本：%s", exc)
    answer = _strip_markdown(answer)
    if not answer:
        trace.append({"tool": "property_chat_agent", "status": "error", "summary": "LLM 回答为空。", "durationMs": round((time.perf_counter() - _started) * 1000)})
        return {"ok": False, "code": "empty_answer", "summary": "LLM 返回了空回答，请重试或配置有效的 LLM 接口。"}
    if not citations:
        citations = _default_citations(listing)
    render = _normalize_chat_render(parsed, answer, citations)
    trace.insert(0, {
        "tool": "property_chat_agent",
        "status": "success",
        "summary": f"LangGraph 已生成回答（记忆：{checkpointer_kind}，thread={thread_id}）。",
        "durationMs": round((time.perf_counter() - _started) * 1000),
    })
    return {"ok": True, "content": answer, "citations": citations, "render": render, "toolTrace": trace,
            "agent": {"name": AGENT_NAME, "version": AGENT_VERSION, "threadId": thread_id, "memory": checkpointer_kind}}


# ---------------------------------------------------------------------------
# 输出规整
# ---------------------------------------------------------------------------


def _clean_stream_delta(text: str) -> str:
    """流式 content 增量：LLM 常输出 {"answer": ...} JSON，抽出 answer 字段并去 markdown。"""
    value = str(text or "").strip()
    try:
        parsed = extract_json_object(value)
        value = str(parsed.get("answer") or parsed.get("content") or value).strip()
    except Exception:
        pass  # 非 JSON 格式的流式文本，直接使用原始增量
    return _strip_markdown(value)


def _strip_markdown(text: str) -> str:
    value = str(text or "")
    value = re.sub(r"^#{1,6}\s*", "", value, flags=re.MULTILINE)
    value = re.sub(r"\*\*([^*]+)\*\*", lambda m: m.group(1), value)
    value = re.sub(r"(?<!\*)\*([^*\n]+)\*(?!\*)", lambda m: m.group(1), value)
    return value.replace("`", "").strip()


def _default_citations(listing: dict[str, Any]) -> list[dict[str, str]]:
    return [
        {"label": "租金", "value": str(listing.get("rentPrice") or "待补充")},
        {"label": "户型", "value": str(listing.get("layout") or "待补充")},
        {"label": "最近地铁", "value": str(listing.get("nearestMetro") or "待补充")},
        {"label": "数据来源", "value": str(listing.get("source") or listing.get("provider") or "待补充")},
    ]


def _citation_rows(value: Any) -> list[dict[str, str]]:
    rows = []
    if isinstance(value, list):
        for item in value:
            if not isinstance(item, dict):
                continue
            label = str(item.get("label") or "").strip()[:80]
            citation_value = str(item.get("value") or "").strip()[:260]
            if label and citation_value:
                rows.append({"label": label, "value": citation_value})
    return rows[:6]


def _normalize_chat_render(parsed: dict[str, Any], answer: str, citations: list[dict[str, str]]) -> dict[str, Any]:
    """把 LLM 回答归一化为结构化渲染对象 {summary, sections, citations}，前端按结构展示。

    - summary：一句话总结
    - sections：[{title, items}]；LLM 未给结构时按纯文本启发式拆分（「·」/「-」列点 → 一节"要点"）
    保证返回形状稳定，前端只需适配一种结构。
    """
    summary = _strip_markdown(str(parsed.get("answer") or "").strip()) or answer or ""
    sections: list[dict[str, Any]] = []

    raw_sections = parsed.get("sections")
    if isinstance(raw_sections, list):
        for sec in raw_sections:
            if not isinstance(sec, dict):
                continue
            title = _strip_markdown(str(sec.get("title") or "").strip())[:24]
            items = sec.get("items")
            item_list: list[str] = []
            if isinstance(items, list):
                for item in items:
                    text = _strip_markdown(str(item or "").strip())
                    if text:
                        item_list.append(text[:120])
            elif isinstance(items, str):
                for piece in re.split(r"[；;。\n]+", items):
                    text = _strip_markdown(piece.strip())
                    if text:
                        item_list.append(text[:120])
            if title and item_list:
                sections.append({"title": title, "items": item_list[:6]})

    if not sections:
        # 启发式兜底：按列点/换行拆成单一"要点"节
        parts = [p.strip() for p in re.split(r"[·•\-]|\n+", answer) if p.strip()]
        parts = [_strip_markdown(p) for p in parts if _strip_markdown(p)]
        if len(parts) > 1:
            sections.append({"title": "要点", "items": [p[:120] for p in parts[:8]]})
        elif parts:
            sections.append({"title": "要点", "items": [parts[0][:120]]})

    return {
        "summary": summary[:400],
        "sections": sections,
        "citations": citations,
    }


def _listing_coords(listing: dict[str, Any]) -> tuple[float | None, float | None]:
    lon = _float_or_none(listing.get("longitude"))
    lat = _float_or_none(listing.get("latitude"))
    if lon in (None, 0.0) or lat in (None, 0.0):
        return None, None
    return lon, lat


def _float_or_none(value: Any) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None
