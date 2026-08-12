import { useCallback, useEffect, useRef, useState } from 'react'

import Button from '../../components/ui/Button.jsx'
import { EmptyState, LoadingBlock } from '../../components/ui/Feedback.jsx'
import Modal from '../../components/ui/Modal.jsx'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { agentService } from '../../services/searchService.js'
import { userService } from '../../services/userService.js'
import { readField } from '../workspace/utils.js'

const QUICK_QUESTIONS = ['通勤距离和交通情况如何？', '这个价格是否合理？', '数据来源可信吗？']

function formatTime(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

/** 去掉流式 JSON 结构噪声（键名/引号/花括号），只保留中文正文，模拟打字机观感 */
function stripJsonNoise(text) {
  return String(text || '')
    .replace(/"([a-zA-Z_]+)"\s*:/g, '')
    .replace(/[{}\[\]":,]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 从文本中截取第一个完整的 JSON 对象并解析；失败返回 null */
function extractJsonFromText(text) {
  const s = String(text || '')
  const start = s.indexOf('{')
  const end = s.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  const candidate = s.slice(start, end + 1)
  try {
    return JSON.parse(candidate)
  } catch {
    // 尝试从末尾逐个去掉不完整字符，容忍截断的 JSON
    for (let trim = 1; trim < 30; trim += 1) {
      const cut = candidate.slice(0, candidate.length - trim)
      try {
        return JSON.parse(cut)
      } catch {
        /* 继续缩短 */
      }
    }
  }
  return null
}

/** 宽松解析畸形 JSON：LLM 偶发把多个 section 挤进一个对象（重复 title/items），JSON.parse 会失败，用正则逐对提取 */
function parseJsonLoose(content) {
  const s = String(content || '')
  const result = {}

  const ans = s.match(/"answer"\s*:\s*"((?:[^"\\]|\\.)*)"/)
  if (ans) {
    result.answer = ans[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\')
  }

  const sections = []
  const titleRe = /"title"\s*:\s*"((?:[^"\\]|\\.)*)"/g
  let m
  while ((m = titleRe.exec(s)) !== null) {
    const title = m[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\')
    const rest = s.slice(titleRe.lastIndex)
    const itemsMatch = rest.match(/"items"\s*:\s*\[([\s\S]*?)\](?=,?\s*"(?:title|citations)"|\s*\]|\s*\})/)
    const items = []
    if (itemsMatch) {
      const itemRe = /"((?:[^"\\]|\\.)*)"/g
      let im
      while ((im = itemRe.exec(itemsMatch[1])) !== null) {
        const text = im[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim()
        if (text) items.push(text.slice(0, 160))
      }
    }
    if (title && items.length > 0) {
      sections.push({ title: title.slice(0, 24), items: items.slice(0, 6) })
    }
  }
  if (sections.length > 0) result.sections = sections

  return Object.keys(result).length > 0 ? result : null
}

/**
 * 解析聊天消息的可渲染结构：{summary, sections, citations}。
 * 1. 优先从 content 动态截取 JSON（LLM 完整输出最可信，含干净 sections/answer）；
 * 2. 其次用后端下发的 render；
 * 3. 都无法解析返回 null（调用方回退纯文本）。
 */
function resolveChatRender(message) {
  const content = String(message.content || '')

  // 1) 动态截取 content 里的 JSON（content 形如 {"answer":..., "sections":[...]}）
  const contentLooksJson = content.trim().startsWith('{') || content.includes('"answer"')
  if (contentLooksJson) {
    // 严格解析优先；LLM 输出畸形（重复 title/items）时用正则宽松解析兜底
    const parsed = extractJsonFromText(content) || parseJsonLoose(content)
    if (parsed && typeof parsed === 'object') {
      let summary = parsed.answer || parsed.content || parsed.summary || ''
      // answer 本身可能是嵌套的 JSON 字符串（LLM 双重输出），二次解析
      if (typeof summary === 'string' && summary.trim().startsWith('{')) {
        const inner = extractJsonFromText(summary) || parseJsonLoose(summary)
        if (inner && typeof inner === 'object') {
          summary = inner.answer || inner.content || inner.summary || summary
        }
      }
      const sections = Array.isArray(parsed.sections)
        ? parsed.sections.filter((s) => s && s.title && Array.isArray(s.items) && s.items.length > 0)
        : []
      if (sections.length > 0 || (typeof summary === 'string' && summary.trim())) {
        return {
          summary: stripJsonNoise(String(summary)),
          sections,
          citations: Array.isArray(parsed.citations) ? parsed.citations : [],
        }
      }
    }
  }

  // 2) 后端 render 兜底（sections 有实质内容时）
  const br = message.render
  if (br && Array.isArray(br.sections)) {
    const clean = br.sections.filter(
      (s) => s && s.title && Array.isArray(s.items) && s.items.length > 0 && !/[\{\}\[\]"]/.test(s.title),
    )
    if (clean.length > 0) return { summary: br.summary || '', sections: clean, citations: br.citations || [] }
  }

  return null
}

/** AI 思考中指示器：三个跳动点 + 文案（流式生成时的过渡态） */
function ThinkingIndicator({ text = 'AI 正在思考…' }) {
  const [dots, setDots] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setDots((prev) => (prev + 1) % 4), 400)
    return () => clearInterval(timer)
  }, [])
  return (
    <div className="flex items-center gap-2 text-xs text-ink-400">
      <span className="flex gap-1">
        {[0, 1, 2].map((index) => (
          <span
            key={index}
            className="inline-block h-1.5 w-1.5 animate-bounce rounded-full bg-brand-400"
            style={{ animationDelay: `${index * 150}ms` }}
          />
        ))}
      </span>
      <span>{text}{'.'.repeat(dots)}</span>
    </div>
  )
}

/** 单条消息气泡：user 右蓝 / assistant 左白，citations 与 toolTrace 折叠展示 */
function ChatMessage({ message }) {
  const isUser = message.role === 'user'
  const citations = Array.isArray(message.citations) ? message.citations : []
  const toolTrace = Array.isArray(message.toolTrace) ? message.toolTrace : []
  const [traceOpen, setTraceOpen] = useState(false)
  const structured = !isUser ? resolveChatRender(message) : null

  return (
    <div className={['flex', isUser ? 'justify-end' : 'justify-start'].join(' ')}>
      <div
        className={[
          'max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm leading-6 shadow-sm',
          isUser ? 'bg-brand-gradient text-white shadow-glow' : 'bg-surface-raised text-ink-800 ring-1 ring-ink-200/60',
        ].join(' ')}
      >
        {structured && structured.sections.length > 0 ? (
          <div className="space-y-2">
            {structured.summary && <p className="whitespace-pre-wrap break-words">{structured.summary}</p>}
            {structured.sections.map((section, index) => (
              <div key={index}>
                {section.title && (
                  <p className="text-xs font-semibold text-brand-300">{section.title}</p>
                )}
                {Array.isArray(section.items) && section.items.length > 0 && (
                  <ul className="mt-1 space-y-1">
                    {section.items.map((item, itemIndex) => (
                      <li key={itemIndex} className="flex items-start gap-1.5 text-sm leading-6">
                        <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-400" aria-hidden="true" />
                        <span className="whitespace-pre-wrap break-words">{item}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        ) : structured && structured.summary ? (
          <p className="whitespace-pre-wrap break-words">{structured.summary}</p>
        ) : (
          <p className="whitespace-pre-wrap break-words">{message.content}</p>
        )}
        {citations.length > 0 && (
          <details className="mt-1.5">
            <summary
              className={['cursor-pointer text-xs', isUser ? 'text-brand-100' : 'text-ink-400'].join(' ')}
            >
              引用依据（{citations.length}）
            </summary>
            <ul className={['mt-1 space-y-0.5 text-xs', isUser ? 'text-brand-50' : 'text-ink-500'].join(' ')}>
              {citations.map((citation, index) => (
                <li key={`${citation.label}-${index}`}>
                  {citation.label}：{citation.value}
                </li>
              ))}
            </ul>
          </details>
        )}
        {toolTrace.length > 0 && (
          <div className="mt-1">
            <button
              type="button"
              onClick={() => setTraceOpen((open) => !open)}
              className="flex cursor-pointer items-center gap-1 text-xs text-ink-400 transition hover:text-ink-600"
            >
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-400" />
              AI 思考过程（{toolTrace.length} 步）
              <svg
                viewBox="0 0 20 20"
                fill="currentColor"
                className={`h-3 w-3 transition ${traceOpen ? 'rotate-180' : ''}`}
                aria-hidden="true"
              >
                <path
                  fillRule="evenodd"
                  d="M5.22 8.22a.75.75 0 011.06 0L10 11.94l3.72-3.72a.75.75 0 111.06 1.06l-4.25 4.25a.75.75 0 01-1.06 0L5.22 9.28a.75.75 0 010-1.06z"
                  clipRule="evenodd"
                />
              </svg>
            </button>
            {traceOpen && (
              <ul className="mt-1.5 space-y-1 border-l-2 border-emerald-400/30 pl-3">
                {toolTrace.map((trace, index) => (
                  <li key={index} className="text-[11px] leading-4 text-ink-500">
                    <span className="font-medium">{trace.tool}</span>
                    <span className="mx-1 text-ink-300">·</span>
                    <span className={trace.status === 'ok' ? 'text-emerald-500' : 'text-amber-500'}>
                      {trace.status}
                    </span>
                    {trace.summary && <span className="ml-1 text-ink-400">{trace.summary}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {message.createdAt && (
          <p className={['mt-1 text-[10px]', isUser ? 'text-brand-200' : 'text-ink-300'].join(' ')}>
            {formatTime(message.createdAt)}
          </p>
        )}
      </div>
    </div>
  )
}

/**
 * 房源问答抽屉：恢复最近会话、发送消息、清空会话（二次确认）。
 */
function ChatDrawer({ listingId, open, onClose, contextTitle, contextMeta, listingSnapshot = null }) {
  const reduce = useReducedMotion()
  const [loadState, setLoadState] = useState({ status: 'idle', error: '' })
  const [sessions, setSessions] = useState([])
  const [activeId, setActiveId] = useState('')
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState('')
  const [pendingUserMessage, setPendingUserMessage] = useState('')
  const [streamingContent, setStreamingContent] = useState('')
  const [thinkingAction, setThinkingAction] = useState('')
  const [confirmClear, setConfirmClear] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [favoritePickerOpen, setFavoritePickerOpen] = useState(false)
  const [webSearchEnabled, setWebSearchEnabled] = useState(false)
  const [dataScope, setDataScope] = useState('all')
  const [favorites, setFavorites] = useState([])
  const [favoritesLoading, setFavoritesLoading] = useState(false)
  const [selectedFavoriteIds, setSelectedFavoriteIds] = useState([])
  const loadedRef = useRef(false)
  const messagesRef = useRef(null)
  const inputRef = useRef(null)

  const active = sessions.find((session) => session.id === activeId) || null
  const messages = Array.isArray(active?.messages) ? active.messages : []

  useEffect(() => {
    loadedRef.current = false
    setSessions([])
    setActiveId('')
    setInput('')
    setSendError('')
    setPendingUserMessage('')
    setLoadState({ status: 'idle', error: '' })
  }, [listingId])

  const loadSessions = useCallback(async () => {
    setLoadState({ status: 'loading', error: '' })
    try {
      const data = await agentService.listChatSessions(listingId)
      const rows = (Array.isArray(data?.sessions) ? data.sessions : [])
        .filter((session) => session?.id)
        .sort((left, right) => Date.parse(right.updatedAt || 0) - Date.parse(left.updatedAt || 0))
      setSessions(rows)
      setActiveId(rows[0]?.id || '')
      setLoadState({ status: 'ready', error: '' })
    } catch (err) {
      setLoadState({ status: 'error', error: err?.message || '会话历史加载失败' })
    }
  }, [listingId])

  useEffect(() => {
    if (open && !loadedRef.current) {
      loadedRef.current = true
      loadSessions()
    }
  }, [open, loadSessions])

  useEffect(() => {
    const element = messagesRef.current
    if (element) element.scrollTop = element.scrollHeight
  }, [messages.length, pendingUserMessage, sending, streamingContent, thinkingAction, open])

  const upsertSession = (session) => {
    if (!session?.id) return
    setSessions((prev) => [session, ...prev.filter((item) => item.id !== session.id)])
    setActiveId(session.id)
  }

  const startSession = async () => {
    setSendError('')
    setLoadState((prev) => ({ ...prev, status: 'loading' }))
    try {
      const data = await agentService.createChatSession(
        listingSnapshot && Object.keys(listingSnapshot).length > 0
          ? { listingId, property: listingSnapshot }
          : { listingId },
      )
      if (data?.ok === false || !data?.session) throw new Error(data?.summary || '创建会话失败')
      upsertSession(data.session)
      setLoadState({ status: 'ready', error: '' })
      inputRef.current?.focus()
    } catch (err) {
      setLoadState({ status: 'ready', error: '' })
      setSendError(err?.message || '创建会话失败，请稍后重试')
    }
  }

  const sendMessage = async (overrideMessage) => {
    const message = (overrideMessage ?? input).trim()
    if (!message || sending) return

    let sessionId = activeId
    setSending(true)
    setSendError('')
    setInput('')
    setPendingUserMessage(message)
    setStreamingContent('')
    setThinkingAction('')

    try {
      if (!sessionId) {
        const created = await agentService.createChatSession(
          listingSnapshot && Object.keys(listingSnapshot).length > 0
            ? { listingId, property: listingSnapshot }
            : { listingId },
        )
        if (created?.ok === false || !created?.session) throw new Error(created?.summary || '创建会话失败')
        upsertSession(created.session)
        sessionId = created.session.id
      }

      // 流式请求（HttpOnly Cookie 鉴权）
      const response = await fetch(`/api/agent/property-chat/sessions/${sessionId}/messages-stream`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message,
          webSearchEnabled,
          dataScope,
          ...(selectedFavoriteIds.length > 0 ? { favoriteListingIds: selectedFavoriteIds } : {}),
        }),
      })

      if (!response.ok) throw new Error('流式请求失败')

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let accumulatedContent = ''
      let finalData = null

      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n\n')
        buffer = lines.pop() || ''

        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed) continue
          // 兼容 Spring SseEmitter 的 "data:..."（无空格）与标准 "data: ..."
          const dataPrefix = trimmed.startsWith('data:') ? 'data:'.length : -1
          const jsonStr = (dataPrefix >= 0 ? trimmed.slice(dataPrefix).trim() : trimmed)
          if (!jsonStr || jsonStr === 'DONE') continue

          try {
            const event = JSON.parse(jsonStr)
            if (event.type === 'thinking') {
              setThinkingAction(event.action || '')
            } else if (event.type === 'content') {
              if (event.delta) {
                accumulatedContent += event.delta
                setStreamingContent(stripJsonNoise(accumulatedContent))
              }
              if (event.done) {
                setThinkingAction('')
              }
            } else if (event.type === 'final') {
              finalData = event
            } else if (event.type === 'error') {
              throw new Error(event.summary || '处理失败')
            }
          } catch (parseErr) {
            console.warn('Failed to parse SSE event:', jsonStr, parseErr)
          }
        }
      }

      // 流式完成，更新会话
      if (finalData) {
        const now = new Date().toISOString()
        const assistantMsg = {
          id: `local-assistant-${Date.now()}`,
          role: 'assistant',
          content: finalData.content || accumulatedContent,
          citations: finalData.citations || [],
          toolTrace: finalData.toolTrace || [],
          render: finalData.render || null,
          createdAt: now,
        }
        setSessions((prev) =>
          prev.map((session) =>
            session.id === sessionId
              ? {
                  ...session,
                  updatedAt: now,
                  messages: [
                    ...(session.messages || []),
                    { id: `local-user-${Date.now()}`, role: 'user', content: message, createdAt: now },
                    assistantMsg,
                  ],
                }
              : session,
          ),
        )
      }

      setPendingUserMessage('')
      setStreamingContent('')
      setThinkingAction('')
    } catch (err) {
      setSendError(err?.message || '发送失败，请稍后重试')
      setPendingUserMessage('')
      setStreamingContent('')
      setThinkingAction('')
    } finally {
      setSending(false)
    }
  }

  const handleClear = async () => {
    setClearing(true)
    setSendError('')
    try {
      await agentService.clearChatSessions(listingId)
      setSessions([])
      setActiveId('')
      setConfirmClear(false)
    } catch (err) {
      setSendError(err?.message || '清空会话失败')
      setConfirmClear(false)
    } finally {
      setClearing(false)
    }
  }

  const openFavoritePicker = async () => {
    setFavoritePickerOpen(true)
    if (favorites.length > 0 || favoritesLoading) return
    setFavoritesLoading(true)
    try {
      const data = await userService.getFavorites()
      setFavorites(
        (Array.isArray(data?.favorites) ? data.favorites : [])
          .filter((item) => item?.listingId && item.listingId !== listingId),
      )
    } catch {
      setFavorites([])
    } finally {
      setFavoritesLoading(false)
    }
  }

  const toggleFavoriteSelection = (id) => {
    setSelectedFavoriteIds((prev) => {
      if (prev.includes(id)) return prev.filter((item) => item !== id)
      if (prev.length >= 5) return prev
      return [...prev, id]
    })
  }

  const handleKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      sendMessage()
    }
  }

  return (
    <AnimatePresence>
        {open && (
          <motion.div
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-label="房源问答"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduce ? 0.15 : 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            <motion.div
              className="absolute inset-0 bg-black/60 backdrop-blur-sm"
              onClick={onClose}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            />
            <motion.section
              className="relative flex h-[min(84vh,760px)] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-ink-50 shadow-float ring-1 ring-white/10"
              initial={{ opacity: 0, scale: reduce ? 1 : 0.94, y: reduce ? 0 : 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: reduce ? 1 : 0.96, y: reduce ? 0 : 6 }}
              transition={{ duration: reduce ? 0.15 : 0.45, ease: [0.22, 1, 0.36, 1] }}
            >
        {/* 头部 */}
        <header className="flex items-center justify-between gap-3 border-b border-white/[0.06] bg-surface-raised px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-gradient text-white shadow-glow" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-4 w-4">
                <path strokeLinecap="round" strokeLinejoin="round" d="M8.625 12a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H8.25m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H12m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0h-.375M21 12c0 4.556-4.03 8.25-9 8.25a9.764 9.764 0 0 1-2.555-.337A5.972 5.972 0 0 1 5.41 20.97a5.969 5.969 0 0 1-.474-.065 4.48 4.48 0 0 0 .978-2.025c.09-.457-.133-.901-.467-1.226C3.93 16.178 3 14.189 3 12c0-4.556 4.03-8.25 9-8.25s9 3.694 9 8.25Z" />
              </svg>
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-ink-900">房源问答</h2>
              <p className="mt-0.5 truncate text-xs text-ink-400">
                {contextTitle}
                {contextMeta ? ` · ${contextMeta}` : ''}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {sessions.length > 0 && (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="rounded-full px-2.5 py-1.5 text-xs font-medium text-rose-600 transition hover:bg-rose-50"
              >
                清空会话
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭问答"
              className="rounded-full p-1.5 text-ink-400 transition hover:bg-ink-100 hover:text-ink-700"
            >
              <svg viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4" aria-hidden="true">
                <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22z" />
              </svg>
            </button>
          </div>
        </header>

        {/* 消息区 */}
        <div ref={messagesRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-4 scrollbar-thin">
          {loadState.status === 'loading' && <LoadingBlock text="正在恢复会话…" className="py-10" />}

          {loadState.status === 'error' && (
            <div className="rounded-xl bg-rose-50 p-3 text-xs leading-5 text-rose-700 ring-1 ring-rose-100">
              <p>{loadState.error}</p>
              <Button variant="secondary" size="sm" className="mt-2" onClick={loadSessions}>
                重试
              </Button>
            </div>
          )}

          {loadState.status === 'ready' && !active && (
            <EmptyState
              icon="💬"
              title="开始向 AI 提问"
              description="AI 会结合这套房源的价格、通勤、评估和数据来源回答问题。"
              action={
                <Button size="sm" onClick={startSession}>
                  开始提问
                </Button>
              }
              className="py-10"
            />
          )}

          {active && messages.length === 0 && !pendingUserMessage && (
            <div className="space-y-2" aria-label="常用问题">
              <p className="text-xs text-ink-400">可以先从这些问题开始：</p>
              {QUICK_QUESTIONS.map((question) => (
                <button
                  key={question}
                  type="button"
                  onClick={() => {
                    // 点击即发送（同时回填输入框，便于用户改写后再发）
                    setInput(question)
                    sendMessage(question)
                  }}
                  className="flex w-full items-center gap-2 rounded-xl bg-white/60 px-3 py-2.5 text-left text-xs text-ink-700 ring-1 ring-ink-200 transition duration-200 hover:-translate-y-0.5 hover:bg-white hover:text-ink-900 hover:ring-brand-400/60"
                >
                  <span className="shrink-0 text-brand-400" aria-hidden="true">✦</span>
                  <span className="min-w-0 flex-1 truncate">{question}</span>
                </button>
              ))}
            </div>
          )}

          {messages.map((message) => (
            <ChatMessage key={message.id} message={message} />
          ))}

          {pendingUserMessage && (
            <ChatMessage
              message={{ id: 'pending', role: 'user', content: pendingUserMessage, createdAt: new Date().toISOString() }}
            />
          )}

          {sending && (
            <div className="flex justify-start" aria-label="AI 正在回答">
              <div className="max-w-[85%] space-y-2">
                {thinkingAction && (
                  <div className="rounded-2xl bg-brand-600/10 px-4 py-2 ring-1 ring-brand-400/20">
                    <div className="flex items-center gap-2 text-xs text-brand-300">
                      <div className="flex gap-0.5">
                        <span className="inline-block h-1 w-1 animate-bounce rounded-full bg-brand-400" style={{ animationDelay: '0ms' }} />
                        <span className="inline-block h-1 w-1 animate-bounce rounded-full bg-brand-400" style={{ animationDelay: '150ms' }} />
                        <span className="inline-block h-1 w-1 animate-bounce rounded-full bg-brand-400" style={{ animationDelay: '300ms' }} />
                      </div>
                      <span>{thinkingAction}</span>
                    </div>
                  </div>
                )}
                {streamingContent && (
                  <div className="rounded-2xl bg-white/[0.06] px-4 py-3 ring-1 ring-white/10">
                    <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-100">{streamingContent}</p>
                  </div>
                )}
                {!streamingContent && !thinkingAction && (
                  <div className="rounded-2xl bg-white/[0.06] px-4 py-3 ring-1 ring-white/10">
                    <ThinkingIndicator />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 输入区 */}
        <div className="border-t border-white/[0.06] bg-surface-raised px-4 py-3">
          {sendError && <p className="mb-2 text-xs text-rose-600">{sendError}</p>}
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={openFavoritePicker}
              className="rounded-full bg-white/[0.05] px-2.5 py-1 text-xs text-ink-500 ring-1 ring-white/10 transition hover:text-ink-900 hover:ring-brand-400/40"
            >
              ⭐ 载入收藏{selectedFavoriteIds.length > 0 ? `（${selectedFavoriteIds.length}）` : ''}
            </button>
            {selectedFavoriteIds.map((id) => {
              const row = favorites.find((item) => item.listingId === id)
              const title = readField(row?.listing || {}, 'title', 'community') || id
              return (
                <span
                  key={id}
                  className="inline-flex max-w-[10rem] items-center gap-1 truncate rounded-full bg-brand-600/15 px-2 py-1 text-[11px] text-brand-200 ring-1 ring-brand-400/30"
                >
                  <span className="truncate">{title}</span>
                  <button type="button" aria-label="移除" onClick={() => toggleFavoriteSelection(id)}>
                    ×
                  </button>
                </span>
              )
            })}
            {selectedFavoriteIds.length > 0 && (
              <span className="text-[10px] text-ink-300">发送时 AI 将对比这些收藏房源</span>
            )}
          </div>
          <div className="flex items-end gap-2">
            <label htmlFor="property-chat-input" className="sr-only">
              输入问题
            </label>
            <textarea
              id="property-chat-input"
              ref={inputRef}
              rows={2}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="询问通勤、价格、风险或数据来源…"
              className="flex-1 resize-none rounded-xl border-0 bg-black/30 px-3 py-2 text-sm leading-6 text-ink-900 ring-1 ring-inset ring-white/10 transition placeholder:text-ink-300 focus:bg-black/45 focus:ring-2 focus:ring-brand-500/80"
            />
            <Button size="sm" onClick={sendMessage} loading={sending} disabled={!input.trim() || sending} aria-label="发送">
              发送
            </Button>
          </div>
          <label className="mt-2 flex w-fit cursor-pointer items-center gap-2 text-xs text-ink-400">
            <input
              type="checkbox"
              checked={webSearchEnabled}
              onChange={(event) => setWebSearchEnabled(event.target.checked)}
              className="h-3.5 w-3.5 rounded accent-brand-500"
            />
            联网查询（查询小区口碑、片区行情等外部信息；本房源价格/通勤仍用内部数据）
          </label>
          <div className="mt-2 flex items-center gap-1.5 text-xs">
            <span className="text-ink-500">检索范围</span>
            <button
              type="button"
              onClick={() => setDataScope('all')}
              className={[
                'rounded-full px-2.5 py-1 font-medium transition',
                dataScope === 'all'
                  ? 'bg-brand-600 text-white shadow-sm ring-1 ring-brand-700/40'
                  : 'bg-white/70 text-ink-700 ring-1 ring-ink-200 hover:bg-white hover:text-ink-900',
              ].join(' ')}
            >
              导入 + 平台
            </button>
            <button
              type="button"
              onClick={() => setDataScope('mine')}
              className={[
                'rounded-full px-2.5 py-1 font-medium transition',
                dataScope === 'mine'
                  ? 'bg-brand-600 text-white shadow-sm ring-1 ring-brand-700/40'
                  : 'bg-white/70 text-ink-700 ring-1 ring-ink-200 hover:bg-white hover:text-ink-900',
              ].join(' ')}
            >
              仅我的导入
            </button>
          </div>
        </div>
      </motion.section>

      {/* 收藏选择 */}
      <Modal
        open={favoritePickerOpen}
        onClose={() => setFavoritePickerOpen(false)}
        title="载入收藏房源（最多 5 套）"
        size="sm"
        footer={
          <Button size="sm" onClick={() => setFavoritePickerOpen(false)}>
            完成
          </Button>
        }
      >
        {favoritesLoading && <LoadingBlock text="正在加载收藏…" className="py-6" />}
        {!favoritesLoading && favorites.length === 0 && (
          <p className="py-4 text-sm text-ink-500">还没有可对比的收藏房源。先在房源列表或详情页点收藏吧。</p>
        )}
        {!favoritesLoading && favorites.length > 0 && (
          <ul className="max-h-72 space-y-1.5 overflow-y-auto scrollbar-thin">
            {favorites.map((item) => {
              const checked = selectedFavoriteIds.includes(item.listingId)
              const snapshot = item.listing || {}
              return (
                <li key={item.listingId}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-xl bg-white/[0.04] px-3 py-2 ring-1 ring-white/10 transition hover:ring-brand-400/40">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!checked && selectedFavoriteIds.length >= 5}
                      onChange={() => toggleFavoriteSelection(item.listingId)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-ink-800">
                        {readField(snapshot, 'title', 'community') || item.listingId}
                      </span>
                      <span className="block truncate text-xs text-ink-400">
                        {[readField(snapshot, 'price', 'rentPrice'), readField(snapshot, 'location', 'district')]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                  </label>
                </li>
              )
            })}
          </ul>
        )}
      </Modal>

      {/* 清空确认 */}
      <Modal
        open={confirmClear}
        onClose={() => setConfirmClear(false)}
        title="清空问答会话"
        size="sm"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setConfirmClear(false)}>
              取消
            </Button>
            <Button variant="danger" size="sm" loading={clearing} onClick={handleClear}>
              确认清空
            </Button>
          </>
        }
      >
        <p className="text-sm leading-6 text-ink-600">将删除这套房源下的全部问答会话，删除后不可恢复。确定继续吗？</p>
      </Modal>
      </motion.div>
      )}
    </AnimatePresence>
  )
}

export default ChatDrawer
