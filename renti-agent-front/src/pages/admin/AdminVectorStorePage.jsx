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

function StatusSection({ store }) {
  const { loading, error, data, reload } = useAsyncData(() => adminService.getQdrantStatus(store), [store])

  if (loading) return <LoadingBlock text="正在检查 Qdrant 状态…" className="py-8" />
  if (error) return <ErrorBar error={error} onRetry={reload} />

  const configured = read(data, 'configured') ?? read(data, 'qdrantConfigured')
  const collectionExists = read(data, 'collectionExists')
  const healthy = configured && collectionExists !== false

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {healthy ? <Badge tone="success">连接健康</Badge> : configured ? <Badge tone="warning">缺少 Collection</Badge> : <Badge tone="danger">未配置</Badge>}
        {read(data, 'collection') && <Badge tone="info">Collection: {read(data, 'collection')}</Badge>}
        {read(data, 'effectiveEmbeddingProvider') && (
          <Badge tone="brand">嵌入：{read(data, 'effectiveEmbeddingProvider')}</Badge>
        )}
        {read(data, 'summary') && <span className="text-xs text-ink-400">{read(data, 'summary')}</span>}
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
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

/** 用户导入房源独立向量库：状态只读 + Qdrant 连接可编辑（userImport 段）；Neo4j 部分在「图谱 Neo4j」页配置 */
function UserImportQdrantSection({ onFlash }) {
  const { loading, error, data, reload } = useAsyncData(() => adminService.getIntegrationsConfig(), [])
  const [draft, setDraft] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(null)

  const config = read(data, 'userImport') ?? {}
  const configured = Boolean(read(config, 'qdrantUrl'))
  const enabled = read(config, 'enabled') !== false

  if (!loading && !error && data && draft === null) {
    setDraft({
      qdrantUrl: read(config, 'qdrantUrl', ''),
      qdrantCollection: read(config, 'qdrantCollection', 'renti_user_imports'),
      qdrantApiKey: read(config, 'qdrantApiKey', ''),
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
          ...config,
          qdrantUrl: draft.qdrantUrl,
          qdrantCollection: draft.qdrantCollection,
          qdrantApiKey: draft.qdrantApiKey || undefined,
          enabled: draft.enabled,
        },
      })
      onFlash?.('用户导入库 · 向量配置已保存')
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
          title="用户导入库 · 向量"
          description="用户导入房源的独立 Qdrant 向量库（与平台房源物理隔离）；Neo4j 图谱部分在「图谱 Neo4j」页配置"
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
              </div>
              <label className="flex items-center gap-2 text-sm text-ink-700">
                <input type="checkbox" checked={draft.enabled} onChange={(e) => setField('enabled', e.target.checked)} className="h-4 w-4 rounded accent-brand-500" />
                启用用户导入向量化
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

function SearchSection({ store }) {
  const [text, setText] = useState('两千五以内 一室户 靠近地铁')
  const [city, setCity] = useState('上海')
  const [limit, setLimit] = useState(8)
  const [ownerUserId, setOwnerUserId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [result, setResult] = useState(null)

  const isUserImport = store === 'userImport'

  const handleSearch = async () => {
    if (!text.trim()) return
    setBusy(true)
    setError(null)
    try {
      const payload = { text: text.trim(), city: city.trim(), limit: Number(limit) || 8 }
      if (isUserImport) {
        const uid = Number(ownerUserId)
        if (!uid) {
          setError(new Error('请填写 ownerUserId（要检索哪个用户的导入房源）'))
          setBusy(false)
          return
        }
        payload.ownerUserId = uid
      }
      const response = await adminService.searchQdrant(store, payload)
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
          {isUserImport && (
            <FilterInput label="ownerUserId" type="number" value={ownerUserId} onChange={(e) => setOwnerUserId(e.target.value)} className="w-32" />
          )}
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

/* ---------------- 房源选择新增弹窗（仅平台库） ---------------- */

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

function PointsSection({ store, onFlash }) {
  const isUserImport = store === 'userImport'
  const [city, setCity] = useState('上海')
  const [status, setStatus] = useState('active')
  const [query, setQuery] = useState('')
  const [appliedQuery, setAppliedQuery] = useState('')
  const [limit, setLimit] = useState(10)
  const [offset, setOffset] = useState(null)
  const [offsetStack, setOffsetStack] = useState([])
  const [jumpPage, setJumpPage] = useState('')
  const [detailMap, setDetailMap] = useState({})
  const [detailLoading, setDetailLoading] = useState('')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [deletingId, setDeletingId] = useState('')

  const { loading, error, data, reload } = useAsyncData(
    () =>
      adminService.getQdrantPoints(store, {
        city: isUserImport ? undefined : (city || undefined),
        status: isUserImport ? undefined : (status === 'all' ? undefined : status),
        query: isUserImport ? undefined : (appliedQuery || undefined),
        limit,
        offset: offset ?? undefined,
      }),
    [store, city, status, appliedQuery, limit, offset],
  )

  const points = pick(data, 'points') ?? []
  const nextPageOffset = pick(data, 'nextPageOffset', 'next_page_offset')
  const total = pick(data, 'total')
  const totalPages = pick(data, 'totalPages', 'total_pages')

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
      const result = await adminService.getQdrantPoint(store, id)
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
      await adminService.deleteQdrantPoint(store, id)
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
        description={isUserImport ? '用户导入向量库中的向量点' : '查看、新增与删除向量点'}
        actions={!isUserImport ? <Button size="sm" onClick={() => setPickerOpen(true)}>新增向量点</Button> : null}
      />
      <CardBody className="space-y-3">
        {!isUserImport && (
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
        )}
        {isUserImport && (
          <div className="flex flex-wrap items-end gap-3">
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
        )}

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
                      {[
                        isUserImport && read(point, 'ownerUserId') !== undefined ? `用户 ${read(point, 'ownerUserId')}` : null,
                        read(point, 'district'),
                        read(point, 'businessArea'),
                        read(point, 'rentPrice') !== undefined ? `¥${read(point, 'rentPrice')}/月` : null,
                        read(point, 'layout'),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    {read(point, 'status') && (
                      <Badge tone={read(point, 'status') === 'active' ? 'success' : 'neutral'}>{read(point, 'status')}</Badge>
                    )}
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

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-400">
          <span>
            {typeof total === 'number' ? `共 ${total} 条 · ` : ''}
            第 {offsetStack.length + 1}
            {typeof totalPages === 'number' && totalPages > 0 ? `/${totalPages}` : ''} 页
          </span>
          <div className="flex flex-wrap items-center gap-2">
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
            {typeof totalPages === 'number' && totalPages > 1 && (
              <span className="flex items-center gap-1">
                <input
                  type="number"
                  min={1}
                  max={totalPages}
                  value={jumpPage}
                  onChange={(e) => setJumpPage(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      const target = Math.min(Math.max(1, Number(jumpPage) || 1), totalPages)
                      setOffsetStack([])
                      setOffset((target - 1) * limit)
                      setJumpPage('')
                    }
                  }}
                  placeholder="页码"
                  aria-label="跳转到指定页"
                  className="h-8 w-16 border-2 border-abyss bg-hull px-2 text-center text-xs text-ink-900 outline-none focus:border-track"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={jumpPage === ''}
                  onClick={() => {
                    const target = Math.min(Math.max(1, Number(jumpPage) || 1), totalPages)
                    setOffsetStack([])
                    setOffset((target - 1) * limit)
                    setJumpPage('')
                  }}
                >
                  跳转
                </Button>
              </span>
            )}
          </div>
        </div>
      </CardBody>

      {!isUserImport && <ListingPickerModal open={pickerOpen} onClose={() => setPickerOpen(false)} onAdded={handleAdded} />}
    </Card>
  )
}

/**
 * 向量库 Qdrant：平台向量库 / 用户导入向量库 两个独立库，用横向 Tab 切换。
 * 两库共用同一套后端接口（/api/admin/vector-stores/{store}/…），前端按 store 复用同一组 Section。
 */
function AdminVectorStorePage() {
  const [tab, setTab] = useState('platform')
  const [flash, showFlash] = useFlash()

  const store = tab === 'userImport' ? 'userImport' : 'platform'

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-xl uppercase tracking-wide">向量库 Qdrant</h1>
        <p className="mt-1 text-sm text-crest/70">声呐：连接状态、配置与向量数据管理</p>
      </div>

      <SuccessBar message={flash} />

      <div className="flex flex-wrap gap-2">
        {[
          ['platform', '平台向量库'],
          ['userImport', '用户导入向量库'],
        ].map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={[
              'cel-ink px-4 py-1.5 font-mono text-xs uppercase tracking-wide transition',
              tab === key ? 'bg-mid text-foam' : 'bg-abyss text-foam hover:bg-mid',
            ].join(' ')}
          >
            {label}
          </button>
        ))}
      </div>

      <StatusSection store={store} />
      {store === 'userImport' ? (
        <UserImportQdrantSection onFlash={showFlash} />
      ) : (
        <QdrantConfigSection onFlash={showFlash} />
      )}
      <SearchSection store={store} />
      <PointsSection store={store} onFlash={showFlash} />
    </div>
  )
}

export default AdminVectorStorePage
