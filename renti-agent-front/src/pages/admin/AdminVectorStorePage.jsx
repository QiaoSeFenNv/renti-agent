import { useState } from 'react'

import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx'
import { TextField } from '../../components/ui/Input.jsx'
import Modal from '../../components/ui/Modal.jsx'
import { EmptyState, LoadingBlock } from '../../components/ui/Feedback.jsx'
import CitySelect from '../../features/admin/components/CitySelect.jsx'
import { FilterInput, FilterSelect } from '../../features/admin/components/FilterBar.jsx'
import JsonBlock from '../../features/admin/components/JsonBlock.jsx'
import { ErrorBar, SuccessBar } from '../../features/admin/components/Notice.jsx'
import SecretField from '../../features/admin/components/SecretField.jsx'
import StatCard from '../../features/admin/components/StatCard.jsx'
import { useAsyncData, useFlash } from '../../features/admin/hooks.js'
import { pick, read } from '../../features/admin/utils.js'
import { adminService } from '../../services/adminService.js'

/* ---------------- 状态卡 ---------------- */

function StatusSection() {
  const { loading, error, data, reload } = useAsyncData(() => adminService.getQdrantStatus(), [])

  if (loading) return <LoadingBlock text="正在检查 Qdrant 状态…" className="py-8" />
  if (error) return <ErrorBar error={error} onRetry={reload} />

  const configured = read(data, 'configured') ?? read(data, 'qdrantConfigured')
  const collectionExists = read(data, 'collectionExists')
  const healthy = configured && collectionExists !== false

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {healthy ? <Badge tone="success">连接健康</Badge> : configured ? <Badge tone="warning">缺少 Collection</Badge> : <Badge tone="danger">未配置</Badge>}
        {read(data, 'effectiveEmbeddingProvider') && (
          <Badge tone="brand">嵌入：{read(data, 'effectiveEmbeddingProvider')}</Badge>
        )}
        {read(data, 'summary') && <span className="text-xs text-ink-400">{read(data, 'summary')}</span>}
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <StatCard label="Collection" value={read(data, 'collection') ?? '—'} />
        <StatCard label="向量点数" value={read(data, 'pointsCount')?.toLocaleString?.() ?? read(data, 'pointsCount') ?? '—'} tone="brand" />
        <StatCard label="已索引向量" value={read(data, 'indexedVectorsCount') ?? '—'} />
        <StatCard
          label="向量维度 / 距离"
          value={read(data, 'vectorSize') ? `${read(data, 'vectorSize')} · ${read(data, 'distance') ?? '—'}` : '—'}
        />
      </div>
    </div>
  )
}

/* ---------------- Qdrant 连接配置 ---------------- */

/** 用户导入房源独立库：状态只读 + 连接可编辑（userImport 段），与平台库物理隔离 */
function UserImportQdrantSection({ onFlash }) {
  const { loading, error, data, reload } = useAsyncData(() => adminService.getIntegrationsConfig(), [])
  const [draft, setDraft] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(null)

  const config = read(data, 'userImport') ?? {}
  const configured = Boolean(read(config, 'qdrantUrl')) && Boolean(read(config, 'neo4jUri'))
  const enabled = read(config, 'enabled') !== false

  if (!loading && !error && data && draft === null) {
    setDraft({
      qdrantUrl: read(config, 'qdrantUrl', ''),
      qdrantCollection: read(config, 'qdrantCollection', 'renti_user_imports'),
      qdrantApiKey: read(config, 'qdrantApiKey', ''),
      neo4jUri: read(config, 'neo4jUri', ''),
      neo4jUsername: read(config, 'neo4jUsername', 'neo4j'),
      neo4jPassword: read(config, 'neo4jPassword', ''),
      neo4jDatabase: read(config, 'neo4jDatabase', 'neo4j'),
      enabled: enabled,
    })
  }

  const setField = (key, value) => setDraft((prev) => ({ ...prev, [key]: value }))

  const handleSave = async () => {
    setSaving(true)
    setSaveError(null)
    try {
      await adminService.updateIntegrationsConfig({
        userImport: {
          ...draft,
          qdrantApiKey: draft.qdrantApiKey || undefined,
          neo4jPassword: draft.neo4jPassword || undefined,
        },
      })
      onFlash?.('用户导入库配置已保存')
      setDraft(null)
      reload()
    } catch (err) {
      setSaveError(err)
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <LoadingBlock text="正在加载用户导入库配置…" className="py-8" />
  if (error) return <ErrorBar error={error} onRetry={reload} />

  return (
    <div className="space-y-3">
      <Card>
        <CardHeader
          title="用户导入库"
          description="用户导入房源独立基础设施（Qdrant + Neo4j），与平台房源物理隔离；所有用户共用，库内按 ownerUserId 隔离"
          actions={<Button size="sm" loading={saving} onClick={handleSave} disabled={!draft}>保存配置</Button>}
        />
        <CardBody className="space-y-4">
          {saveError && <ErrorBar error={saveError} />}
          <div className="flex flex-wrap items-center gap-2">
            {enabled ? <Badge tone="success">已启用</Badge> : <Badge tone="danger">未启用</Badge>}
            {configured ? <Badge tone="success">连接已配置</Badge> : <Badge tone="warning">连接未配置</Badge>}
          </div>
          {draft && (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <TextField label="Qdrant URL" value={draft.qdrantUrl} onChange={(e) => setField('qdrantUrl', e.target.value)} placeholder="https://…" />
                <TextField label="Qdrant Collection" value={draft.qdrantCollection} onChange={(e) => setField('qdrantCollection', e.target.value)} />
                <SecretField label="Qdrant API Key" value={draft.qdrantApiKey} onChange={(v) => setField('qdrantApiKey', v)} />
                <TextField label="Neo4j URI" value={draft.neo4jUri} onChange={(e) => setField('neo4jUri', e.target.value)} placeholder="neo4j+s://…" />
                <TextField label="Neo4j 用户名" value={draft.neo4jUsername} onChange={(e) => setField('neo4jUsername', e.target.value)} />
                <SecretField label="Neo4j 密码" value={draft.neo4jPassword} onChange={(v) => setField('neo4jPassword', v)} />
                <TextField label="Neo4j 数据库" value={draft.neo4jDatabase} onChange={(e) => setField('neo4jDatabase', e.target.value)} />
              </div>
              <label className="flex items-center gap-2 text-sm text-ink-700">
                <input type="checkbox" checked={draft.enabled} onChange={(e) => setField('enabled', e.target.checked)} className="h-4 w-4 rounded accent-brand-500" />
                启用用户导入向量化/图谱
              </label>
            </>
          )}
        </CardBody>
      </Card>
    </div>
  )
}

function QdrantConfigSection({ onFlash }) {
  const { loading, error, data, reload } = useAsyncData(() => adminService.getRagConfig(), [])
  const [draft, setDraft] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(null)

  const config = data ?? {}

  if (!loading && !error && data && draft === null) {
    setDraft({
      qdrantUrl: read(config, 'qdrantUrl', ''),
      qdrantCollection: read(config, 'qdrantCollection', 'renti_listings_v2'),
      proxyUrl: read(config, 'proxyUrl', ''),
      qdrantApiKey: read(config, 'qdrantApiKey', ''),
      clearQdrantApiKey: false,
    })
  }

  const setField = (key, value) => setDraft((prev) => ({ ...prev, [key]: value }))

  const handleSave = async () => {
    setSaving(true)
    setSaveError(null)
    try {
      await adminService.updateRagConfig({
        qdrantUrl: draft.qdrantUrl,
        qdrantCollection: draft.qdrantCollection,
        proxyUrl: draft.proxyUrl,
        qdrantApiKey: draft.qdrantApiKey,
        clearQdrantApiKey: draft.clearQdrantApiKey,
      })
      onFlash('Qdrant 配置已保存')
      setField('qdrantApiKey', '')
      setField('clearQdrantApiKey', false)
      reload()
    } catch (err) {
      setSaveError(err)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <CardHeader
        title="向量库配置"
        description="Qdrant 连接配置（生产环境通常由 .env 的 QDRANT_URL 等提供，数据库值优先）"
        actions={<Button size="sm" loading={saving} onClick={handleSave} disabled={!draft}>保存配置</Button>}
      />
      <CardBody className="space-y-4">
        {loading && <LoadingBlock text="正在加载 Qdrant 配置…" className="py-8" />}
        {error && <ErrorBar error={error} onRetry={reload} />}
        {saveError && <ErrorBar error={saveError} />}
        {draft && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField label="Qdrant URL" value={draft.qdrantUrl} onChange={(e) => setField('qdrantUrl', e.target.value)} placeholder="https://…" />
            <TextField label="Collection" value={draft.qdrantCollection} onChange={(e) => setField('qdrantCollection', e.target.value)} />
            <SecretField
              label="Qdrant API Key"
              value={draft.qdrantApiKey}
              onChange={(v) => setField('qdrantApiKey', v)}
              configured={Boolean(read(config, 'qdrantConfigured'))}
              clearChecked={draft.clearQdrantApiKey}
              onClearChange={(v) => setField('clearQdrantApiKey', v)}
            />
            <TextField label="代理 URL（可选）" value={draft.proxyUrl} onChange={(e) => setField('proxyUrl', e.target.value)} />
          </div>
        )}
      </CardBody>
    </Card>
  )
}

/* ---------------- 语义搜索测试 ---------------- */

function SearchSection() {
  const [text, setText] = useState('两千五以内 一室户 靠近地铁')
  const [city, setCity] = useState('上海')
  const [limit, setLimit] = useState(8)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [result, setResult] = useState(null)

  const handleSearch = async () => {
    if (!text.trim()) return
    setBusy(true)
    setError(null)
    try {
      const response = await adminService.searchQdrant({ text: text.trim(), city: city.trim(), limit: Number(limit) || 8 })
      setResult(response)
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  const matches = pick(result, 'matches') ?? []
  const queries = pick(result, 'searchQueries') ?? []

  return (
    <Card>
      <CardHeader title="语义搜索测试" description="验证向量召回质量与查询扩展计划" />
      <CardBody className="space-y-3">
        {error && <ErrorBar error={error} />}
        <div className="flex flex-wrap items-end gap-3">
          <FilterInput label="查询文本" value={text} onChange={(e) => setText(e.target.value)} className="w-72" />
          <CitySelect value={city} onChange={setCity} className="w-28" />
          <FilterInput label="返回数" type="number" min="1" max="50" value={limit} onChange={(e) => setLimit(e.target.value)} className="w-24" />
          <Button size="sm" loading={busy} onClick={handleSearch}>
            搜索
          </Button>
        </div>

        {result && queries.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {queries.map((q, index) => (
              <Badge key={index} tone="info">
                {read(q, 'label') ?? read(q, 'strategy') ?? `Q${index + 1}`}
              </Badge>
            ))}
          </div>
        )}

        {result && matches.length === 0 && <EmptyState title="无命中结果" className="py-8" />}
        {matches.length > 0 && (
          <ul className="space-y-2">
            {matches.map((match, index) => (
              <li key={read(match, 'listingId') ?? index} className="rounded-xl bg-ink-50 px-4 py-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="tabular-nums text-sm font-semibold text-brand-300">
                    {typeof read(match, 'score') === 'number' ? read(match, 'score').toFixed(4) : read(match, 'score')}
                  </span>
                  <span className="font-medium text-ink-900">{read(match, 'title') ?? read(match, 'community') ?? '—'}</span>
                  <span className="text-xs text-ink-500">
                    {[read(match, 'district'), read(match, 'businessArea'), read(match, 'rentPrice') !== undefined ? `¥${read(match, 'rentPrice')}/月` : null, read(match, 'layout')]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </div>
                {(read(match, 'tags') ?? []).length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {(read(match, 'tags') ?? []).slice(0, 6).map((tag) => (
                      <Badge key={tag} tone="neutral">{tag}</Badge>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  )
}

/* ---------------- 房源选择新增弹窗 ---------------- */

function ListingPickerModal({ open, onClose, onAdded }) {
  const [query, setQuery] = useState('')
  const [appliedQuery, setAppliedQuery] = useState('')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState(() => new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const PAGE_SIZE = 10

  const { loading, data } = useAsyncData(
    () =>
      adminService.getListings({
        status: 'active',
        query: appliedQuery || undefined,
        page,
        limit: PAGE_SIZE,
      }),
    [appliedQuery, page],
  )
  const listings = pick(data, 'listings') ?? pick(data, 'items') ?? []
  const totalPages = Math.max(1, Number(pick(data, 'totalPages', 'total_pages')) || 1)

  const pageIds = listings.map((item) => String(read(item, 'listingId') ?? read(item, 'id') ?? ''))
  const pageAllChecked = pageIds.length > 0 && pageIds.every((id) => selected.has(id))

  const toggleSelect = (id) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const togglePageAll = () => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (pageAllChecked) {
        pageIds.forEach((id) => next.delete(id))
      } else {
        pageIds.forEach((id) => next.add(id))
      }
      return next
    })
  }

  const handleApplyQuery = () => {
    setAppliedQuery(query.trim())
    setPage(1)
  }

  const handleConfirm = async () => {
    if (selected.size === 0 || busy) return
    setBusy(true)
    setError(null)
    try {
      const result = await adminService.addQdrantPoints([...selected])
      onAdded(result)
      setSelected(new Set())
      onClose()
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="新增向量点 · 选择房源" size="lg"
      footer={
        <>
          <span className="mr-auto text-xs text-ink-400">已选 {selected.size} 条</span>
          <Button variant="secondary" size="sm" onClick={onClose}>取消</Button>
          <Button size="sm" loading={busy} disabled={selected.size === 0} onClick={handleConfirm}>新增到向量库</Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex gap-2">
          <FilterInput label="" placeholder="搜索标题 / 小区 / 区域" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && handleApplyQuery()} className="flex-1" />
          <Button size="sm" variant="secondary" onClick={handleApplyQuery}>搜索</Button>
        </div>
        {error && <ErrorBar error={error} />}
        {loading && <LoadingBlock text="正在加载房源…" className="py-8" />}
        {!loading && listings.length === 0 && <EmptyState title="没有匹配的已发布房源" className="py-8" />}
        {!loading && listings.length > 0 && (
          <>
            <div className="flex items-center justify-between border-b border-ink-100 pb-2">
              <label className="flex items-center gap-2 text-sm text-ink-700">
                <input type="checkbox" className="h-4 w-4 rounded accent-brand-500" checked={pageAllChecked} onChange={togglePageAll} />
                本页全选（{listings.length} 条）
              </label>
              <span className="text-xs text-ink-400">第 {page} / {totalPages} 页</span>
            </div>
            <ul className="max-h-80 divide-y divide-ink-100 overflow-y-auto scrollbar-thin">
              {listings.map((item) => {
                const id = String(read(item, 'listingId') ?? read(item, 'id') ?? '')
                const inner = read(item, 'listing') || {}
                const checked = selected.has(id)
                return (
                  <li key={id || item} className="py-2">
                    <label className="flex cursor-pointer items-center gap-3 px-1 py-1.5">
                      <input type="checkbox" className="h-4 w-4 shrink-0 rounded accent-brand-500" checked={checked} onChange={() => toggleSelect(id)} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-ink-900">
                          {read(inner, 'title') ?? read(item, 'title') ?? read(inner, 'community') ?? '—'}
                        </span>
                        <span className="block truncate text-xs text-ink-400">
                          {[
                            read(inner, 'city') ?? read(item, 'city'),
                            read(inner, 'district'),
                            read(inner, 'community'),
                            read(inner, 'rentPrice') !== undefined ? `¥${read(inner, 'rentPrice')}/月` : null,
                          ].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                      <span className="shrink-0 text-[11px] text-ink-300">{id}</span>
                    </label>
                  </li>
                )
              })}
            </ul>
            <div className="flex items-center justify-center gap-2">
              <Button size="sm" variant="secondary" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>上一页</Button>
              <Button size="sm" variant="secondary" disabled={page >= totalPages || loading} onClick={() => setPage((p) => p + 1)}>下一页</Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}

/* ---------------- 向量点浏览 ---------------- */

function PointsSection({ onFlash }) {
  const [city, setCity] = useState('上海')
  const [status, setStatus] = useState('active')
  const [query, setQuery] = useState('')
  const [appliedQuery, setAppliedQuery] = useState('')
  const [limit, setLimit] = useState(10)
  const [offset, setOffset] = useState(null)
  const [offsetStack, setOffsetStack] = useState([])
  const [detailMap, setDetailMap] = useState({})
  const [detailLoading, setDetailLoading] = useState('')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [deletingId, setDeletingId] = useState('')

  const { loading, error, data, reload } = useAsyncData(
    () =>
      adminService.getQdrantPoints({
        city: city || undefined,
        status: status === 'all' ? undefined : status,
        query: appliedQuery || undefined,
        limit,
        offset: offset ?? undefined,
      }),
    [city, status, appliedQuery, limit, offset],
  )

  const points = pick(data, 'points') ?? []
  const nextPageOffset = pick(data, 'nextPageOffset', 'next_page_offset')

  const resetPaging = () => {
    setOffset(null)
    setOffsetStack([])
  }

  const handleDetail = async (point) => {
    const id = read(point, 'pointId')
    if (!id) return
    if (detailMap[id]) {
      setDetailMap((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
      return
    }
    setDetailLoading(id)
    try {
      const result = await adminService.getQdrantPoint(id)
      setDetailMap((prev) => ({ ...prev, [id]: pick(result, 'point') ?? result }))
    } catch {
      setDetailMap((prev) => ({ ...prev, [id]: { error: '加载失败' } }))
    } finally {
      setDetailLoading('')
    }
  }

  const handleDelete = async (point) => {
    const id = read(point, 'pointId')
    if (!id) return
    if (!window.confirm(`确认删除向量点？\n${read(point, 'title') ?? read(point, 'community') ?? id}`)) return
    setDeletingId(id)
    try {
      await adminService.deleteQdrantPoint(id)
      onFlash('向量点已删除')
      reload()
    } catch {
      onFlash('删除失败')
    } finally {
      setDeletingId('')
    }
  }

  const handleAdded = (result) => {
    onFlash(read(result, 'summary') ?? '已写入向量库')
    reload()
  }

  return (
    <Card>
      <CardHeader
        title="Qdrant 数据浏览"
        description="查看、新增与删除向量点"
        actions={<Button size="sm" onClick={() => setPickerOpen(true)}>新增向量点</Button>}
      />
      <CardBody className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <FilterInput
            label="关键字"
            placeholder="标题 / 小区 / 区域…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                setOffsetStack([])
                setOffset(null)
                setAppliedQuery(query.trim())
              }
            }}
            className="w-52"
          />
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setOffsetStack([])
              setOffset(null)
              setAppliedQuery(query.trim())
            }}
          >
            搜索
          </Button>
          {appliedQuery && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setQuery('')
                setAppliedQuery('')
                setOffsetStack([])
                setOffset(null)
              }}
            >
              清除
            </Button>
          )}
          <CitySelect
            value={city}
            onChange={(next) => {
              setCity(next)
              resetPaging()
            }}
            className="w-28"
          />
          <FilterSelect
            label="状态"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value)
              resetPaging()
            }}
            className="w-32"
          >
            <option value="active">在架</option>
            <option value="unavailable">已下架</option>
            <option value="all">全部</option>
          </FilterSelect>
          <FilterSelect
            label="每页"
            value={limit}
            onChange={(e) => {
              setLimit(Number(e.target.value))
              resetPaging()
            }}
            className="w-24"
          >
            <option value={5}>5</option>
            <option value={10}>10</option>
            <option value={20}>20</option>
          </FilterSelect>
        </div>

        {error && <ErrorBar error={error} onRetry={reload} />}
        {loading && <LoadingBlock text="正在加载向量点…" className="py-8" />}
        {!loading && !error && points.length === 0 && <EmptyState title="暂无向量点" className="py-8" />}

        {!loading && points.length > 0 && (
          <ul className="space-y-2">
            {points.map((point, index) => {
              const id = read(point, 'pointId') ?? index
              const detail = detailMap[id]
              return (
                <li key={id} className="rounded-xl ring-1 ring-white/[0.06]">
                  <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
                    <span className="font-medium text-ink-900">{read(point, 'title') ?? read(point, 'community') ?? '—'}</span>
                    <span className="text-xs text-ink-500">
                      {[read(point, 'district'), read(point, 'businessArea'), read(point, 'rentPrice') !== undefined ? `¥${read(point, 'rentPrice')}/月` : null, read(point, 'layout')]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    <Badge tone={read(point, 'status') === 'active' ? 'success' : 'neutral'}>{read(point, 'status') ?? '—'}</Badge>
                    <span className="ml-auto truncate text-xs text-ink-300">{read(point, 'listingId')}</span>
                    <div className="flex shrink-0 gap-1">
                      <Button size="sm" variant="ghost" loading={detailLoading === id} onClick={() => handleDetail(point)}>
                        {detailMap[id] ? '收起' : '详情'}
                      </Button>
                      <Button size="sm" variant="danger" loading={deletingId === id} onClick={() => handleDelete(point)}>
                        删除
                      </Button>
                    </div>
                  </div>
                  {detail && (
                    <div className="border-t border-white/[0.06] p-3">
                      <JsonBlock value={detail} maxHeight="max-h-72" />
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}

        <div className="flex items-center justify-between text-xs text-ink-400">
          <span>第 {offsetStack.length + 1} 页</span>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={offsetStack.length === 0 || loading}
              onClick={() => {
                const stack = [...offsetStack]
                const prev = stack.pop()
                setOffsetStack(stack)
                setOffset(prev ?? null)
              }}
            >
              上一页
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={nextPageOffset === undefined || nextPageOffset === null || loading}
              onClick={() => {
                setOffsetStack((stack) => [...stack, offset])
                setOffset(nextPageOffset)
              }}
            >
              下一页
            </Button>
          </div>
        </div>
      </CardBody>

      <ListingPickerModal open={pickerOpen} onClose={() => setPickerOpen(false)} onAdded={handleAdded} />
    </Card>
  )
}

/**
 * 向量库 Qdrant：连接状态、连接配置、语义搜索与向量点浏览（新增/删除）。
 */
function AdminVectorStorePage() {
  const [flash, showFlash] = useFlash()

  return (
    <div className="space-y-6 animate-fade-up">
      <div>
        <h1 className="text-xl font-semibold text-ink-900">向量库 Qdrant</h1>
        <p className="mt-1 text-sm text-ink-400">连接状态、配置与向量数据管理</p>
      </div>

      <SuccessBar message={flash} />

      <StatusSection />
      <QdrantConfigSection onFlash={showFlash} />
      <UserImportQdrantSection onFlash={showFlash} />
      <SearchSection />
      <PointsSection onFlash={showFlash} />
    </div>
  )
}

export default AdminVectorStorePage
