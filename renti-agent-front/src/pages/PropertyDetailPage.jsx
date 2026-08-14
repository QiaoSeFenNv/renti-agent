import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { motion } from 'framer-motion'
import { useThemePreference } from '../hooks/useTheme.js'

import { BrandMark, ThemeToggleButton } from '../components/site/SiteHeader.jsx'
import Badge from '../components/ui/Badge.jsx'
import Button from '../components/ui/Button.jsx'
import { EmptyState, LoadingBlock } from '../components/ui/Feedback.jsx'
import ChatDrawer from '../features/property/ChatDrawer.jsx'
import CommuteMapCard from '../features/property/CommuteMapCard.jsx'
import EvaluationCards from '../features/property/EvaluationCards.jsx'
import Gallery from '../features/property/Gallery.jsx'
import ScoreRing from '../features/property/ScoreRing.jsx'
import { formatDate, mergeDetailPatch, normalizeDetail } from '../features/property/detailUtils.js'
import { readField, verificationBadge } from '../features/workspace/utils.js'
import { agentService, listingService } from '../services/searchService.js'
import { userService } from '../services/userService.js'

/** 打字机效果：给定文本按字符逐步 reveal，实现 "流式输出" 观感 */
function useTypewriter(text, enabled = true, speed = 18) {  const [shown, setShown] = useState('')
  const indexRef = useRef(0)

  useEffect(() => {
    if (!enabled) {
      setShown(text || '')
      return
    }
    indexRef.current = 0
    setShown('')
    const timer = setInterval(() => {
      indexRef.current += 2
      setShown((text || '').slice(0, indexRef.current))
      if (indexRef.current >= (text || '').length) clearInterval(timer)
    }, speed)
    return () => clearInterval(timer)
  }, [text, enabled, speed])

  return shown
}

/** AI 查找资料加载动画：放大镜在文档上左右扫描 + 扫描线扫过 */
function SearchLoader({ className = 'h-16 w-20' }) {
  return (
    <svg viewBox="0 0 120 90" className={className} role="img" aria-label="正在查找资料" aria-hidden="true">
      <g className="sl-doc">
        <rect x="20" y="8" width="80" height="62" rx="9" fill="rgb(var(--color-surface-raised))" stroke="rgb(var(--color-ink-300))" strokeOpacity="0.45" />
        <rect x="30" y="22" width="60" height="4" rx="2" fill="rgb(var(--color-ink-300))" />
        <rect x="30" y="33" width="48" height="4" rx="2" fill="rgb(var(--color-ink-300))" />
        <rect x="30" y="44" width="54" height="4" rx="2" fill="rgb(var(--color-ink-300))" />
        <rect x="30" y="55" width="38" height="4" rx="2" fill="rgb(var(--color-ink-300))" />
      </g>
      <line className="sl-scan" x1="26" y1="22" x2="94" y2="22" stroke="rgb(var(--color-brand-400))" strokeWidth="2" strokeLinecap="round" />
      <g className="sl-glass">
        <circle cx="0" cy="0" r="9" fill="none" stroke="rgb(var(--color-brand-500))" strokeWidth="3.5" />
        <line x1="7" y1="7" x2="13" y2="13" stroke="rgb(var(--color-brand-500))" strokeWidth="3.5" strokeLinecap="round" />
      </g>
    </svg>
  )
}

/** 去掉流式 JSON 结构噪声（键名/引号/花括号），只保留中文正文，模拟打字机观感 */
function stripJsonNoise(text) {
  return String(text || '')
    .replace(/"([a-zA-Z_]+)"\s*:/g, '')
    .replace(/[{}\[\]":,]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** commute 条目 icon 字段（描述性文本）→ 简单 SVG 映射 */
function CommuteIcon({ name }) {
  const value = String(name || '').toLowerCase()
  const common = 'h-4 w-4 text-ink-400'
  if (/subway|metro|train|地铁/.test(value)) {
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className={common} aria-hidden="true">
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M8.25 18.75 6 21m12-2.25L15.75 21M6.75 4.5h10.5a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H6.75a1.5 1.5 0 0 1-1.5-1.5V6a1.5 1.5 0 0 1 1.5-1.5Zm-1.5 6h13.5M9 13.875h.008v.008H9v-.008Zm6 0h.008v.008H15v-.008Z"
        />
      </svg>
    )
  }
  if (/car|drive|driving|驾车|打车/.test(value)) {
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className={common} aria-hidden="true">
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M8.25 18.75a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m3 0h6m-9 0H3.375a1.125 1.125 0 0 1-1.125-1.125V14.25m17.25 4.5a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m3 0h1.125c.621 0 1.129-.504 1.09-1.124a17.902 17.902 0 0 0-3.213-9.193 2.056 2.056 0 0 0-1.58-.86H14.25M16.5 18.75h-2.25m0-11.177v-.958c0-.568-.422-1.048-.987-1.106a48.554 48.554 0 0 0-10.026 0 1.106 1.106 0 0 0-.987 1.106v7.635m12-6.677v6.677m0 4.5v-4.5m0 0h-12"
        />
      </svg>
    )
  }
  if (/walk|步行/.test(value)) {
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className={common} aria-hidden="true">
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M13.5 5.25a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0ZM9.75 9l-2.25 9m3.75-9.75 1.5 3 2.25.75M9 21l2.25-4.5L13.5 18l1.5 3.75"
        />
      </svg>
    )
  }
  return <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-400" aria-hidden="true" />
}

/**
 * 房源详情页：图集 + 信息卡 + 评估卡 + AI 深度分析 + 通勤小地图 + 数据来源 + 房源问答。
 */
function PropertyDetailPage() {
  const { listingId } = useParams()
  const [detailState, setDetailState] = useState({ status: 'loading', error: '', listing: null, detail: null })
  const [analysis, setAnalysis] = useState({ status: 'idle', error: '', payload: null })
  const [insight, setInsight] = useState({ status: 'idle', error: '', payload: null })
  const [streamInsightText, setStreamInsightText] = useState('')
  const [settings, setSettings] = useState(null)
  const [favorite, setFavorite] = useState(false)
  const [favoriteBusy, setFavoriteBusy] = useState(false)
  const [favoriteError, setFavoriteError] = useState('')
  const [chatOpen, setChatOpen] = useState(false)
  const seqRef = useRef(0)

  const location = useLocation()
  const lastCity = typeof window !== 'undefined' ? localStorage.getItem('renti.lastCity') || '' : ''
  const workspaceMode = typeof window !== 'undefined' ? localStorage.getItem('renti.workspaceMode') || 'system_search' : 'system_search'
  // 从哪里点进来返回哪里：收藏/历史进入 → 我的工作台；地图进入 → 城市工作台
  const fromUserWorkspace = location.state?.from === 'user-workspace'
  const backTo = fromUserWorkspace
    ? '/workspace'
    : lastCity
      ? `/city/${encodeURIComponent(lastCity)}?mode=${workspaceMode}`
      : '/cities'

  /* ---------------- 详情加载 ---------------- */

  const loadDetail = useCallback(async () => {
    const seq = ++seqRef.current
    setDetailState({ status: 'loading', error: '', listing: null, detail: null })
    setAnalysis({ status: 'idle', error: '', payload: null })
    try {
      // 统一详情端点：imp- 前缀由后端 ListingResolver 路由到用户导入库
      const data = await listingService.getDetail(listingId)
      if (seq !== seqRef.current) return
      if (data?.ok === false || (!data?.detail && !data?.listing)) {
        throw new Error(data?.summary || '房源详情不存在或已下架')
      }
      setDetailState({ status: 'ready', error: '', listing: data.listing || null, detail: data.detail || null })
    } catch (err) {
      if (seq !== seqRef.current) return
      setDetailState({ status: 'error', error: err?.message || '房源详情加载失败', listing: null, detail: null })
    }
  }, [listingId, lastCity])

  useEffect(() => {
    loadDetail()
  }, [loadDetail])

  useEffect(() => {
    let disposed = false
    userService
      .getSettings()
      .then((data) => {
        if (!disposed) setSettings(data?.settings || data || null)
      })
      .catch(() => {})
    userService
      .getFavorites()
      .then((data) => {
        if (disposed) return
        const rows = Array.isArray(data?.favorites) ? data.favorites : []
        setFavorite(
          rows.some(
            (row) => String(readField(row, 'listingId', 'listing_id') ?? row?.listing?.id ?? '') === String(listingId),
          ),
        )
      })
      .catch(() => {})
    return () => {
      disposed = true
    }
  }, [listingId])

  const baseDetail = useMemo(
    () => normalizeDetail(detailState.detail, detailState.listing, listingId),
    [detailState.detail, detailState.listing, listingId],
  )
  const detail = useMemo(
    () =>
      mergeDetailPatch(
        mergeDetailPatch(baseDetail, analysis.payload?.detailPatch),
        insight.payload?.detailPatch,
      ),
    [baseDetail, analysis.payload, insight.payload],
  )
  const analysisMeta =
    insight.payload?.detailPatch?.analysisMeta ||
    analysis.payload?.detailPatch?.analysisMeta ||
    analysis.payload?.analysis ||
    null
  const analysisWarnings = Array.isArray(analysisMeta?.warnings) ? analysisMeta.warnings.filter(Boolean) : []
  const evaluating = analysis.status === 'loading' || insight.status === 'loading'

  // AI 评估打字机效果：insight 就绪时逐步 reveal 分析文本
  const insightText = detail.insight || ''
  const typedInsight = useTypewriter(insightText, insight.status === 'ready', 16)

  /* ---------------- AI 分析：进页自动运行（两条链路并行，后端均有缓存） ---------------- */

  const runAnalysis = useCallback(async () => {
    const seq = seqRef.current
    setAnalysis({ status: 'loading', error: '', payload: null })
    try {
      const payload = await listingService.runDetailAnalysis(listingId, {})
      if (seq !== seqRef.current) return
      if (payload?.ok === false) throw new Error(payload?.summary || '通勤周边分析失败')
      setAnalysis({ status: 'ready', error: '', payload })
    } catch (err) {
      if (seq !== seqRef.current) return
      setAnalysis({ status: 'error', error: err?.message || '通勤周边分析失败', payload: null })
    }
  }, [listingId])

  const runInsight = useCallback(
    async (refresh = false) => {
      const seq = seqRef.current
      setInsight({ status: 'loading', error: '', payload: null })
      setStreamInsightText('')
      try {
        const focus = readField(settings || {}, 'analysisFocus', 'analysis_focus') || 'balanced'
        // 流式请求：AI 分析过程中逐字输出；后端 Resolver 按 listingId 前缀路由（imp- → 用户导入库）
        const response = await fetch('/api/agent/property-insight-stream', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ listingId, focus, refresh }),
        })
        if (!response.ok) throw new Error('AI 评估流式请求失败')

        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        let accumulated = ''
        let finalPayload = null

        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          const lines = buffer.split('\n\n')
          buffer = lines.pop() || ''
          for (const line of lines) {
            const trimmed = line.trim()
            if (!trimmed || !trimmed.startsWith('data:')) continue
            const jsonStr = trimmed.slice(5).trim()
            if (!jsonStr) continue
            try {
              const event = JSON.parse(jsonStr)
              if (event.type === 'content' && event.delta) {
                accumulated += event.delta
                setStreamInsightText(stripJsonNoise(accumulated))
              } else if (event.type === 'final') {
                finalPayload = event
              } else if (event.type === 'error') {
                throw new Error(event.summary || 'AI 评估失败')
              }
            } catch (parseErr) {
              console.warn('AI 评估 SSE 解析失败:', jsonStr, parseErr)
            }
          }
        }

        if (seq !== seqRef.current) return
        if (!finalPayload || finalPayload?.ok === false) throw new Error(finalPayload?.summary || 'AI 评估返回失败')
        setInsight({ status: 'ready', error: '', payload: finalPayload })
        setStreamInsightText('')
      } catch (err) {
        if (seq !== seqRef.current) return
        setInsight({ status: 'error', error: err?.message || 'AI 评估请求失败', payload: null })
        setStreamInsightText('')
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [listingId],
  )

  useEffect(() => {
    if (detailState.status === 'ready') {
      // 高德通勤/周边分析不调 LLM、有缓存，自动跑；LLM 评估由用户点击触发（消耗 AI 额度）
      runAnalysis()
    }
  }, [detailState.status, runAnalysis])

  /* ---------------- 收藏 ---------------- */

  const toggleFavorite = async () => {
    if (favoriteBusy) return
    setFavoriteBusy(true)
    setFavoriteError('')
    try {
      if (favorite) {
        await userService.removeFavorite(listingId)
        setFavorite(false)
      } else {
        await userService.saveFavorite({
          listingId,
          listing: {
            id: listingId,
            title: detail.title,
            price: detail.price,
            location: detail.address,
            image: detail.image || '',
          },
        })
        setFavorite(true)
      }
    } catch (err) {
      setFavoriteError(err?.message || '收藏操作失败')
    } finally {
      setFavoriteBusy(false)
    }
  }

  /* ---------------- 渲染 ---------------- */

  if (detailState.status === 'loading') {
    return (
      <div className="min-h-screen bg-ink-50">
        <PageHeader backTo={backTo} lastCity={lastCity} />
        <LoadingBlock text="正在读取房源详情…" className="py-32" />
      </div>
    )
  }

  if (detailState.status === 'error') {
    return (
      <div className="min-h-screen bg-ink-50">
        <PageHeader backTo={backTo} lastCity={lastCity} />
        <EmptyState
          icon="🏚️"
          title="房源详情加载失败"
          description={detailState.error}
          action={
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={loadDetail}>
                重试
              </Button>
              <Button size="sm" onClick={() => window.history.back()}>
                返回上一页
              </Button>
            </div>
          }
          className="py-32"
        />
      </div>
    )
  }

  const specs = [
    { label: '户型', value: detail.layout },
    { label: '面积', value: detail.size },
    { label: '楼层', value: detail.floor },
  ].filter((spec) => spec.value)

  return (
    <div className="min-h-screen bg-ink-50 pb-24">
      <PageHeader backTo={backTo} lastCity={lastCity} />

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {/* 图集 + 信息卡 */}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0 animate-fade-up">
            <Gallery title={detail.title} images={detail.images} />
          </div>

          <aside className="animate-fade-up">
            <section className="rounded-2xl bg-surface p-5 shadow-card ring-1 ring-white/[0.06] lg:sticky lg:top-20">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h1 className="text-lg font-semibold leading-7 text-ink-900">{detail.title}</h1>
                  {detail.address && <p className="mt-1 text-xs leading-5 text-ink-400">{detail.address}</p>}
                  {(() => {
                    const vb = verificationBadge(detail.verified)
                    return vb ? (
                      <div className="mt-2">
                        <Badge tone={vb.tone}>
                          <span title={vb.title}>{vb.icon} {vb.label}</span>
                        </Badge>
                      </div>
                    ) : null
                  })()}
                </div>
                <button
                  type="button"
                  onClick={toggleFavorite}
                  disabled={favoriteBusy}
                  aria-label={favorite ? '取消收藏' : '收藏房源'}
                  aria-pressed={favorite}
                  className={[
                    'shrink-0 rounded-full p-2 ring-1 transition disabled:opacity-50',
                    favorite
                      ? 'bg-rose-50 text-rose-500 ring-rose-100'
                      : 'text-ink-400 ring-ink-200 hover:bg-rose-50 hover:text-rose-400',
                  ].join(' ')}
                >
                  <motion.span
                    key={favorite ? 'filled' : 'outline'}
                    initial={{ scale: favorite ? 0.5 : 1 }}
                    animate={{ scale: 1 }}
                    transition={{ type: 'spring', stiffness: 500, damping: 18 }}
                    className="flex"
                    aria-hidden="true"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      fill={favorite ? 'currentColor' : 'none'}
                      stroke="currentColor"
                      strokeWidth="1.5"
                      className="h-5 w-5"
                      aria-hidden="true"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12Z"
                      />
                    </svg>
                  </motion.span>
                </button>
              </div>
              {favoriteError && <p className="mt-2 text-xs text-rose-600">{favoriteError}</p>}

              <div className="mt-4 flex items-end justify-between gap-3">
                <div>
                  <p className="text-3xl font-semibold tracking-tight text-ink-900">{detail.price}</p>
                  {detail.availability && <p className="mt-1 text-xs text-ink-500">{detail.availability}</p>}
                </div>
                <ScoreRing score={detail.score} size={84} />
              </div>

              <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-ink-100 pt-4">
                {specs.map((spec) => (
                  <div key={spec.label} className="rounded-xl bg-ink-50 px-3 py-2">
                    <dt className="text-[10px] font-medium uppercase tracking-wide text-ink-400">{spec.label}</dt>
                    <dd className="mt-0.5 truncate text-sm font-medium text-ink-800">{spec.value}</dd>
                  </div>
                ))}
              </dl>

              {detail.sourceLabel && (
                <p className="mt-4 flex flex-wrap items-center gap-x-1.5 gap-y-1 border-t border-ink-100 pt-3 text-xs text-ink-400">
                  <span>来源：{detail.sourceLabel}</span>
                  {detail.collectedAt && <span>· {formatDate(detail.collectedAt)} 采集</span>}
                  {detail.sourceUrl && (
                    <>
                      <span>·</span>
                      <a
                        href={detail.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-brand-300 transition hover:text-brand-200"
                      >
                        查看原始链接 ↗
                      </a>
                    </>
                  )}
                </p>
              )}
              <p className="mt-3 text-[11px] leading-4 text-ink-300">
                房源信息仅做基础展示；由于安全策略，更多细节请移步对应来源平台查看。
              </p>
            </section>
          </aside>
        </div>

        {/* AI 评估：三卡 + 洞察 + 优劣（进页自动生成，后端缓存） */}
        <section className="mt-6 rounded-2xl bg-surface p-5 shadow-card ring-1 ring-white/[0.06]" aria-label="AI 评估">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-ink-900">AI 评估</h2>
              <p className="mt-0.5 text-xs text-ink-400">点击运行后生成评分与优劣分析，结果缓存 24 小时；消耗 AI 额度（自备 LLM 不消耗）。</p>
            </div>
            <div className="flex items-center gap-2">
              {(insight.payload?.cacheHit || analysis.payload?.cacheHit) && <Badge tone="neutral">缓存结果</Badge>}
              <Button
                size="sm"
                onClick={() => runInsight(insight.status === 'ready')}
                loading={insight.status === 'loading'}
                disabled={insight.status === 'loading'}
              >
                {insight.status === 'ready' ? '重新分析' : '运行 AI 评估'}
              </Button>
            </div>
          </div>

          {insight.status === 'idle' && (
            <p className="mt-4 rounded-xl bg-ink-50 px-3 py-2.5 text-xs leading-5 text-ink-500">
              还没有生成 AI 评估。点击「运行 AI 评估」，AI 会结合价格、周边配套与通勤数据给出评分、优势与注意事项。
            </p>
          )}

          {evaluating && (
            <div className="mt-4 flex items-center gap-4" aria-live="polite">
              <SearchLoader className="h-16 w-20 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-medium text-ink-600">正在查找资料并生成评估…</p>
                <p className="mt-1 text-[11px] text-ink-400">首次约 10 秒，之后走缓存</p>
              </div>
            </div>
          )}

          {insight.status === 'error' && (
            <div className="mt-4 rounded-xl bg-rose-50 p-3 text-xs leading-5 text-rose-700 ring-1 ring-rose-100">
              <p>{insight.error}</p>
              <Button variant="secondary" size="sm" className="mt-2" onClick={() => runInsight()}>
                重试
              </Button>
            </div>
          )}

          {(detail.valueIndex || detail.environmentEvaluation || detail.commuteEvaluation) && (
            <div className="mt-4">
              <EvaluationCards
                valueIndex={detail.valueIndex}
                environmentEvaluation={detail.environmentEvaluation}
                commuteEvaluation={detail.commuteEvaluation}
              />
            </div>
          )}

          {analysisWarnings.length > 0 && (
            <ul className="mt-3 space-y-1 rounded-xl bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-800 ring-1 ring-amber-100">
              {analysisWarnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}

          {insight.status === 'loading' && (
            <div className="mt-4 space-y-2">
              {streamInsightText && (
                <div className="rounded-xl bg-ink-50 px-4 py-3">
                  <p className="whitespace-pre-wrap text-sm leading-6 text-ink-600">
                    {streamInsightText}
                    <span className="inline-block h-4 w-0.5 animate-pulse bg-brand-400 align-text-bottom" />
                  </p>
                </div>
              )}
            </div>
          )}

          {detail.insight && insight.status === 'ready' && (
            <p className="mt-4 whitespace-pre-wrap text-sm leading-7 text-ink-700">
              {typedInsight}
              {typedInsight.length < detail.insight.length && <span className="inline-block h-4 w-0.5 animate-pulse bg-brand-400 align-text-bottom" />}
            </p>
          )}

          {(detail.pros.length > 0 || detail.cons.length > 0) && (
            <div className="mt-4 grid gap-4 border-t border-ink-100 pt-4 sm:grid-cols-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-emerald-600">优势</h3>
                <ul className="mt-2 space-y-1.5">
                  {detail.pros.map((item) => (
                    <li key={item} className="flex items-start gap-2 text-sm leading-6 text-ink-700">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wide text-rose-500">注意事项</h3>
                <ul className="mt-2 space-y-1.5">
                  {detail.cons.map((item) => (
                    <li key={item} className="flex items-start gap-2 text-sm leading-6 text-ink-700">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-rose-400" aria-hidden="true" />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {analysisMeta && (insight.status === 'ready' || analysis.status === 'ready') && (
            <details className="mt-4 border-t border-ink-100 pt-3">
              <summary className="cursor-pointer text-xs text-ink-400">分析元信息</summary>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {analysisMeta.model && <Badge tone="brand">{analysisMeta.model}</Badge>}
                {(analysisMeta.agentMode || analysisMeta.mode) && (
                  <Badge tone="info">{analysisMeta.agentMode || analysisMeta.mode}</Badge>
                )}
                {analysisMeta.status && (
                  <Badge tone={analysisMeta.status === 'ready' ? 'success' : 'warning'}>{analysisMeta.status}</Badge>
                )}
                {analysisMeta.computedAt && (
                  <span className="text-xs text-ink-400">计算于 {formatDate(analysisMeta.computedAt)}</span>
                )}
              </div>
            </details>
          )}
        </section>

        {/* 通勤地图 + 锚点通勤 + 周边 POI：只有真实数据才展示 */}
        {(() => {
          const hasMap = Boolean(detail.commuteMap)
          const commuteRows = detail.commute.filter((item) => item?.value && !/待补|待核/.test(String(item.value)))
          const hasAnchors = detail.anchorCommutes.length > 0
          const hasPois = detail.nearbyPois.length > 0
          if (!hasMap && !hasAnchors && !hasPois && commuteRows.length === 0) return null
          return (
            <section className="mt-6 rounded-2xl bg-surface p-5 shadow-card ring-1 ring-white/[0.06]" aria-label="通勤与周边">
              <h2 className="text-sm font-semibold text-ink-900">通勤与周边</h2>
              <div className="mt-3 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
                {hasMap && (
                  <div className="min-w-0">
                    <CommuteMapCard commuteMap={detail.commuteMap} />
                  </div>
                )}
                {(hasAnchors || commuteRows.length > 0) && (
                  <div className="space-y-2">
                    {detail.anchorCommutes.map((item, index) => {
                      const transit = item.transit || {}
                      const driving = item.driving || {}
                      const minutes = Number.isFinite(Number(transit.durationSeconds))
                        ? Math.round(Number(transit.durationSeconds) / 60)
                        : Number.isFinite(Number(driving.durationSeconds))
                          ? Math.round(Number(driving.durationSeconds) / 60)
                          : null
                      if (minutes == null) return null
                      const mode = Number.isFinite(Number(transit.durationSeconds)) ? '公交' : '驾车'
                      const lines = Array.isArray(transit.lines) ? transit.lines.filter(Boolean) : []
                      return (
                        <div key={`${item.anchor}-${index}`} className="rounded-xl bg-brand-600/10 px-3 py-2.5 ring-1 ring-brand-400/20">
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex min-w-0 items-center gap-1.5 text-sm text-ink-800">
                              <span aria-hidden="true">{/家/.test(String(item.anchor)) ? '🏠' : '🏢'}</span>
                              <span className="truncate">到{item.anchor}</span>
                            </span>
                            <span className="shrink-0 text-sm font-medium text-brand-300">{`${mode}约 ${minutes} 分钟`}</span>
                          </div>
                          {lines.length > 0 && (
                            <p className="mt-1 truncate text-xs text-ink-400">{lines.slice(0, 3).join(' → ')}</p>
                          )}
                        </div>
                      )
                    })}
                    {commuteRows.map((item, index) => (
                      <div
                        key={`${item.label}-${index}`}
                        className="flex items-center justify-between gap-2 rounded-xl bg-ink-50 px-3 py-2.5"
                      >
                        <span className="flex min-w-0 items-center gap-2 text-sm text-ink-700">
                          <CommuteIcon name={item.icon} />
                          <span className="truncate">{item.label}</span>
                        </span>
                        <span
                          className={[
                            'shrink-0 text-sm font-medium',
                            item.tone === 'primary' ? 'text-brand-300' : 'text-ink-500',
                          ].join(' ')}
                        >
                          {item.value}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {hasPois && (
                <div className="mt-4 border-t border-ink-100 pt-3">
                  <h3 className="text-xs font-medium text-ink-400">周边配套（高德实测）</h3>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {detail.nearbyPois.slice(0, 10).map((poi, index) => (
                      <span
                        key={`${poi.name}-${index}`}
                        className="inline-flex items-center gap-1 rounded-full bg-ink-50 px-2.5 py-1 text-xs text-ink-600 ring-1 ring-white/10"
                      >
                        {poi.name}
                        {Number.isFinite(Number(poi.distanceM)) && (
                          <span className="text-ink-400">{Number(poi.distanceM) >= 1000 ? `${(Number(poi.distanceM) / 1000).toFixed(1)}km` : `${poi.distanceM}m`}</span>
                        )}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )
        })()}
      </main>

      {/* 房源问答浮动按钮 + 对话框 */}
      <button
        type="button"
        onClick={() => setChatOpen(true)}
        aria-label="打开房源问答"
        className="shine fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 overflow-hidden rounded-full bg-brand-gradient px-6 py-3.5 text-sm font-medium text-white shadow-glow-lg transition duration-200 hover:-translate-y-1 hover:brightness-110"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="h-4 w-4" aria-hidden="true">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M8.625 12a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H8.25m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H12m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0h-.375M21 12c0 4.556-4.03 8.25-9 8.25a9.764 9.764 0 0 1-2.555-.337A5.972 5.972 0 0 1 5.41 20.97a5.969 5.969 0 0 1-.474-.065 4.48 4.48 0 0 0 .978-2.025c.09-.457-.133-.901-.467-1.226C3.93 16.178 3 14.189 3 12c0-4.556 4.03-8.25 9-8.25s9 3.694 9 8.25Z"
          />
        </svg>
        <span>AI 房源问答</span>
      </button>

      <ChatDrawer
        listingId={String(listingId || '')}
        open={chatOpen}
        onClose={() => setChatOpen(false)}
        contextTitle={detail.title}
        contextMeta={detail.price}
        listingSnapshot={detailState.listing || null}
      />
    </div>
  )
}

/** 顶部面包屑：返回工作台 + 品牌 + 主题切换 */
function PageHeader({ backTo, lastCity }) {
  const { isDark, toggleTheme } = useThemePreference()
  return (
    <header
      className={[
        'sticky top-0 z-30 backdrop-blur-xl',
        isDark
          ? 'border-b border-white/[0.06] bg-surface-deep/70'
          : 'border-b border-ink-200/80 bg-ink-100 shadow-card',
      ].join(' ')}
    >
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
        <nav className="flex min-w-0 items-center gap-2 text-sm" aria-label="面包屑">
          <Link
            to={backTo}
            className="flex items-center gap-1.5 rounded-full px-2.5 py-1.5 font-medium text-ink-600 transition hover:bg-ink-100 hover:text-ink-900"
          >
            <svg viewBox="0 0 20 20" fill="currentColor" className="h-4 w-4" aria-hidden="true">
              <path
                fillRule="evenodd"
                d="M17 10a.75.75 0 0 1-.75.75H5.612l4.158 3.96a.75.75 0 1 1-1.04 1.08l-5.5-5.25a.75.75 0 0 1 0-1.08l5.5-5.25a.75.75 0 1 1 1.04 1.08L5.612 9.25H16.25A.75.75 0 0 1 17 10Z"
                clipRule="evenodd"
              />
            </svg>
            {backTo.startsWith('/workspace') ? '返回我的工作台' : `返回${lastCity ? `${lastCity}工作台` : '城市选择'}`}
          </Link>
          <span className="text-ink-300" aria-hidden="true">
            /
          </span>
          <span className="truncate text-ink-400">房源详情</span>
        </nav>
        <div className="flex shrink-0 items-center gap-2">
          <ThemeToggleButton isDark={isDark} onToggle={toggleTheme} />
          <Link to="/" className="flex shrink-0 items-center gap-2" aria-label="Renti Agent 首页">
            <BrandMark className="h-7 w-7" />
            <span className="hidden text-sm font-semibold text-ink-900 sm:block">Renti Agent</span>
          </Link>
        </div>
      </div>
    </header>
  )
}

export default PropertyDetailPage
