import { useState } from 'react'

import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx'
import Modal from '../../components/ui/Modal.jsx'
import { SelectField, TextField } from '../../components/ui/Input.jsx'
import { EmptyState, LoadingBlock } from '../../components/ui/Feedback.jsx'
import { FilterInput, FilterSelect } from '../../features/admin/components/FilterBar.jsx'
import CitySelect from '../../features/admin/components/CitySelect.jsx'
import JsonBlock from '../../features/admin/components/JsonBlock.jsx'
import { ErrorBar, SuccessBar } from '../../features/admin/components/Notice.jsx'
import SecretField from '../../features/admin/components/SecretField.jsx'
import StatCard from '../../features/admin/components/StatCard.jsx'
import { useAsyncData, useFlash } from '../../features/admin/hooks.js'
import { pick, read, toJson } from '../../features/admin/utils.js'
import { adminService } from '../../services/adminService.js'

/* ---------------- 状态卡 ---------------- */

function StatusSection() {
  const [city, setCity] = useState('')
  const { loading, error, data, reload } = useAsyncData(() => adminService.getNeo4jStatus(city || undefined), [city])

  if (loading) return <LoadingBlock text="正在检查 Neo4j 状态…" className="py-8" />
  if (error) return <ErrorBar error={error} onRetry={reload} />

  const configured = read(data, 'configured')
  const labels = read(data, 'labels') ?? []
  const relTypes = read(data, 'relationshipTypes') ?? []
  const cities = read(data, 'cities') ?? []

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <CitySelect value={city} onChange={setCity} allowEmpty label="实例城市" className="w-36" />
        {configured ? (
          read(data, 'ok') !== false ? <Badge tone="success">连接健康</Badge> : <Badge tone="danger">连接异常</Badge>
        ) : (
          <Badge tone="danger">未配置</Badge>
        )}
        {read(data, 'city') && <Badge tone="brand">城市: {read(data, 'city')}</Badge>}
        {read(data, 'transport') && <Badge tone="neutral">transport: {read(data, 'transport')}</Badge>}
        {read(data, 'summary') && <span className="text-xs text-ink-400">{read(data, 'summary')}</span>}
      </div>
      {cities.length > 0 && !city && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-500">
          <span>已配置实例：</span>
          {cities.map((item) => (
            <Badge key={item.city} tone={item.configured ? 'success' : 'neutral'}>
              {item.city}{item.configured ? '' : '（未配置）'}
            </Badge>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <StatCard label="Database" value={read(data, 'database') ?? '—'} />
        <StatCard label="节点数" value={read(data, 'nodeCount')?.toLocaleString?.() ?? read(data, 'nodeCount') ?? '—'} tone="brand" />
        <StatCard label="关系数" value={read(data, 'relationshipCount')?.toLocaleString?.() ?? read(data, 'relationshipCount') ?? '—'} />
        <StatCard label="API Key" value={read(data, 'apiKeyConfigured') ? '已配置' : '未配置'} tone={read(data, 'apiKeyConfigured') ? 'success' : 'warning'} />
      </div>
      {(labels.length > 0 || relTypes.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {labels.map((label) => (
            <Badge key={`label-${label}`} tone="info">:{label}</Badge>
          ))}
          {relTypes.map((type) => (
            <Badge key={`rel-${type}`} tone="neutral">[{type}]</Badge>
          ))}
        </div>
      )}
    </div>
  )
}

/* ---------------- 实例编辑弹窗（新增 / 编辑单库） ---------------- */

function InstanceModal({ open, onClose, city = '', instance = null, onSaved, onFlash }) {
  const [form, setForm] = useState(() => ({
    city,
    url: instance?.url || '',
    username: instance?.username || 'neo4j',
    database: instance?.database || 'neo4j',
    proxyUrl: instance?.proxyUrl || '',
    transport: instance?.transport || 'auto',
    insecureSkipVerify: Boolean(instance?.insecureSkipVerify),
    apiKey: instance?.apiKey || '',
    clearApiKey: false,
  }))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const isEdit = Boolean(instance)

  const setField = (key, value) => setForm((prev) => ({ ...prev, [key]: value }))

  const handleSave = async () => {
    const targetCity = form.city.trim()
    if (!targetCity) {
      setError(new Error('请填写实例城市'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await adminService.updateNeo4jInstance(targetCity, {
        url: form.url,
        username: form.username,
        database: form.database,
        proxyUrl: form.proxyUrl,
        transport: form.transport,
        insecureSkipVerify: form.insecureSkipVerify,
        apiKey: form.apiKey,
        clearApiKey: form.clearApiKey,
      })
      onFlash(read(result, 'summary') ?? '实例已保存')
      onSaved()
      onClose()
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={isEdit ? `编辑实例 · ${city}` : '新增 Neo4j 实例'} size="md"
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose}>取消</Button>
          <Button size="sm" loading={busy} onClick={handleSave}>保存</Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField label="实例城市" value={form.city} disabled={isEdit} onChange={(e) => setField('city', e.target.value)} placeholder="如：上海" />
        <SelectField label="Transport" value={form.transport} onChange={(e) => setField('transport', e.target.value)}>
          <option value="auto">auto（自动）</option>
          <option value="bolt">bolt</option>
          <option value="http">http</option>
        </SelectField>
        <div className="sm:col-span-2">
          <TextField label="Neo4j URI" value={form.url} onChange={(e) => setField('url', e.target.value)} placeholder="neo4j+s://xxx.databases.neo4j.io" />
        </div>
        <TextField label="用户名" value={form.username} onChange={(e) => setField('username', e.target.value)} />
        <TextField label="Database" value={form.database} onChange={(e) => setField('database', e.target.value)} />
        <div className="sm:col-span-2">
          <SecretField
            label="密码 / API Key"
            value={form.apiKey}
            onChange={(v) => setField('apiKey', v)}
            configured={Boolean(instance?.apiKeyConfigured)}
            clearChecked={form.clearApiKey}
            onClearChange={(v) => setField('clearApiKey', v)}
          />
        </div>
        <TextField label="代理 URL（可选）" value={form.proxyUrl} onChange={(e) => setField('proxyUrl', e.target.value)} />
        <label className="flex items-center gap-2 text-sm text-ink-700">
          <input type="checkbox" className="h-4 w-4 rounded accent-brand-500" checked={form.insecureSkipVerify} onChange={(e) => setField('insecureSkipVerify', e.target.checked)} />
          跳过 TLS 证书校验
        </label>
      </div>
      {error && <div className="mt-3"><ErrorBar error={error} /></div>}
    </Modal>
  )
}

/* ---------------- 实例列表（6 库 CRUD） ---------------- */

function InstancesSection({ onFlash }) {
  const { loading, error, data, reload } = useAsyncData(() => adminService.getNeo4jConfig(), [])
  const [modal, setModal] = useState(null)
  const [deleting, setDeleting] = useState('')

  const config = data ?? {}
  const instances = read(config, 'instances') ?? {}
  const entries = Object.entries(instances)

  const handleDelete = async (city) => {
    if (!window.confirm(`确认删除实例 ${city}？`)) return
    setDeleting(city)
    try {
      await adminService.deleteNeo4jInstance(city)
      onFlash('实例已删除')
      reload()
    } catch {
      onFlash('删除失败')
    } finally {
      setDeleting('')
    }
  }

  return (
    <Card>
      <CardHeader
        title="Neo4j 实例"
        description={`按城市的图数据库实例（${entries.length} 个），连接信息与增删改查`}
        actions={<Button size="sm" onClick={() => setModal({ city: '', instance: null })}>新增实例</Button>}
      />
      <CardBody className="space-y-3">
        {loading && <LoadingBlock text="正在加载实例…" className="py-8" />}
        {error && <ErrorBar error={error} onRetry={reload} />}
        {!loading && !error && entries.length === 0 && <EmptyState title="暂无实例" description="点击「新增实例」添加城市图库" className="py-8" />}

        {!loading && entries.length > 0 && (
          <ul className="space-y-2">
            {entries.map(([city, inst]) => (
              <li key={city} className="rounded-xl ring-1 ring-white/[0.06]">
                <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
                  <Badge tone="brand">{city}</Badge>
                  <span className="min-w-0 flex-1 text-xs text-ink-500">
                    <span className="block truncate">{read(inst, 'url') || '—'}</span>
                    <span className="mt-0.5 block text-ink-400">
                      {[read(inst, 'username'), read(inst, 'database'), read(inst, 'transport')].filter(Boolean).join(' · ') || '—'}
                    </span>
                  </span>
                  <Badge tone={read(inst, 'apiKeyConfigured') ? 'success' : 'warning'}>
                    {read(inst, 'apiKeyConfigured') ? 'Key 已配置' : 'Key 未配置'}
                  </Badge>
                  <div className="flex shrink-0 gap-1">
                    <Button size="sm" variant="ghost" onClick={() => setModal({ city, instance: inst })}>编辑</Button>
                    <Button size="sm" variant="danger" loading={deleting === city} onClick={() => handleDelete(city)}>删除</Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}

        {modal && (
          <InstanceModal
            key={modal.city || 'new'}
            open
            city={modal.city}
            instance={modal.instance}
            onClose={() => setModal(null)}
            onSaved={reload}
            onFlash={onFlash}
          />
        )}
      </CardBody>
    </Card>
  )
}

/* ---------------- 房源选择弹窗（导入指定房源） ---------------- */

function ListingPicker({ open, onClose, onImport }) {
  const [query, setQuery] = useState('')
  const [applied, setApplied] = useState('')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState(() => new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const PAGE_SIZE = 10

  const { loading, data } = useAsyncData(
    () => adminService.getListings({ status: 'active', query: applied || undefined, page, limit: PAGE_SIZE }),
    [applied, page],
  )
  const listings = pick(data, 'listings') ?? pick(data, 'items') ?? []
  const totalPages = Math.max(1, Number(pick(data, 'totalPages', 'total_pages')) || 1)
  const pageIds = listings.map((item) => String(read(item, 'listingId') ?? read(item, 'id') ?? ''))
  const pageAll = pageIds.length > 0 && pageIds.every((id) => selected.has(id))

  const toggle = (id) => setSelected((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const toggleAll = () => setSelected((prev) => {
    const next = new Set(prev)
    if (pageAll) pageIds.forEach((id) => next.delete(id))
    else pageIds.forEach((id) => next.add(id))
    return next
  })

  const handleImport = async () => {
    if (selected.size === 0 || busy) return
    setBusy(true)
    setError(null)
    try {
      await onImport([...selected])
      setSelected(new Set())
      onClose()
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="选择房源导入图谱" size="lg"
      footer={
        <>
          <span className="mr-auto text-xs text-ink-400">已选 {selected.size} 条</span>
          <Button variant="secondary" size="sm" onClick={onClose}>取消</Button>
          <Button size="sm" loading={busy} disabled={selected.size === 0} onClick={handleImport}>导入所选房源</Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex gap-2">
          <FilterInput label="" placeholder="搜索标题 / 小区 / 区域" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { setApplied(query.trim()); setPage(1) } }} className="flex-1" />
          <Button size="sm" variant="secondary" onClick={() => { setApplied(query.trim()); setPage(1) }}>搜索</Button>
        </div>
        {error && <ErrorBar error={error} />}
        {loading && <LoadingBlock text="正在加载房源…" className="py-8" />}
        {!loading && listings.length === 0 && <EmptyState title="没有匹配的已发布房源" className="py-8" />}
        {!loading && listings.length > 0 && (
          <>
            <div className="flex items-center justify-between border-b border-ink-100 pb-2">
              <label className="flex items-center gap-2 text-sm text-ink-700">
                <input type="checkbox" className="h-4 w-4 rounded accent-brand-500" checked={pageAll} onChange={toggleAll} />
                本页全选（{listings.length} 条）
              </label>
              <span className="text-xs text-ink-400">第 {page} / {totalPages} 页</span>
            </div>
            <ul className="max-h-80 divide-y divide-ink-100 overflow-y-auto scrollbar-thin">
              {listings.map((item) => {
                const id = String(read(item, 'listingId') ?? read(item, 'id') ?? '')
                const inner = read(item, 'listing') || {}
                return (
                  <li key={id || item} className="py-2">
                    <label className="flex cursor-pointer items-center gap-3 px-1 py-1.5">
                      <input type="checkbox" className="h-4 w-4 shrink-0 rounded accent-brand-500" checked={selected.has(id)} onChange={() => toggle(id)} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-ink-900">{read(inner, 'title') ?? read(item, 'title') ?? '—'}</span>
                        <span className="block truncate text-xs text-ink-400">
                          {[read(inner, 'city') ?? read(item, 'city'), read(inner, 'community'), read(inner, 'rentPrice') !== undefined ? `¥${read(inner, 'rentPrice')}/月` : null].filter(Boolean).join(' · ')}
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

/* ---------------- 导入房源（选实例 + 选房源） ---------------- */

function SyncSection({ onFlash }) {
  const { data: config } = useAsyncData(() => adminService.getNeo4jConfig(), [])
  const instances = read(config, 'instances') ?? {}
  const instanceCities = Object.keys(instances)
  const [city, setCity] = useState('上海')
  const [limit, setLimit] = useState(200)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [result, setResult] = useState(null)
  const [pickerOpen, setPickerOpen] = useState(false)

  const doSync = async (listingIds) => {
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      const response = await adminService.syncListingsToNeo4j({ city: city.trim(), listingIds })
      setResult(response)
      onFlash('图谱导入已完成')
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader title="导入房源到图谱" description="选择目标实例，可导入全部或选择指定房源" />
      <CardBody className="space-y-3">
        {error && <ErrorBar error={error} />}
        <div className="flex flex-wrap items-end gap-3">
          <SelectField label="目标实例" value={city} onChange={(e) => setCity(e.target.value)} className="w-36">
            {instanceCities.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </SelectField>
          <Button size="sm" loading={busy} onClick={() => setPickerOpen(true)}>选择房源导入</Button>
          <FilterInput label="数量上限" type="number" min="1" max="1000" value={limit} onChange={(e) => setLimit(e.target.value)} className="w-32" />
          <Button size="sm" variant="secondary" loading={busy} onClick={() => doSync(undefined)}>
            导入全部（前 {limit} 条）
          </Button>
        </div>
        {instances[city] && (
          <p className="text-[11px] leading-4 text-ink-400">
            将写入实例「{city}」→ {read(instances[city], 'url') || '未配置 URI'}（database: {read(instances[city], 'database') || '—'}）
          </p>
        )}
        {instanceCities.length === 0 && (
          <p className="text-xs text-amber-600">暂无已配置的 Neo4j 实例，请先在上方「Neo4j 实例」中新增。</p>
        )}
        {result && (
          <div className="space-y-2">
            <p className="text-sm text-emerald-700">
              {read(result, 'summary') ?? `已同步 ${read(result, 'synced') ?? 0} 条房源`}
            </p>
            <JsonBlock value={result} maxHeight="max-h-48" />
          </div>
        )}

        <ListingPicker open={pickerOpen} onClose={() => setPickerOpen(false)} onImport={doSync} />
      </CardBody>
    </Card>
  )
}

/* ---------------- Cypher 控制台 ---------------- */

const DEFAULT_CYPHER = 'MATCH (l:Listing)-[:IN_CITY]->(c:City) RETURN l.title AS title, c.name AS city LIMIT 20'

function CypherSection() {
  const { data: config } = useAsyncData(() => adminService.getNeo4jConfig(), [])
  const instances = read(config, 'instances') ?? {}
  const instanceCities = Object.keys(instances)
  const [query, setQuery] = useState(DEFAULT_CYPHER)
  const [city, setCity] = useState('上海')
  const [limit, setLimit] = useState(20)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [result, setResult] = useState(null)

  const handleRun = async () => {
    if (!query.trim()) return
    setBusy(true)
    setError(null)
    try {
      const response = await adminService.queryNeo4j({ query: query.trim(), city: city || undefined, limit: Number(limit) || 20 })
      if (response?.ok === false) {
        setError(new Error(response?.summary || '查询失败'))
        setResult(null)
      } else {
        setResult(response)
      }
    } catch (err) {
      setError(err)
      setResult(null)
    } finally {
      setBusy(false)
    }
  }

  const rows = pick(result, 'rows') ?? []
  // 若所有行都是相同 key 的扁平对象，则渲染为表格，否则渲染 JSON
  const columns = rows.length > 0 ? Object.keys(rows[0] ?? {}) : []
  const uniform =
    rows.length > 0 &&
    rows.every(
      (row) =>
        row &&
        typeof row === 'object' &&
        !Array.isArray(row) &&
        Object.keys(row).length === columns.length &&
        columns.every((key) => key in row),
    )

  return (
    <Card>
      <CardHeader title="Cypher 控制台" description="只读查询（仅支持 MATCH/RETURN 类语句）" />
      <CardBody className="space-y-3">
        <textarea
          className="h-28 w-full rounded-xl border-0 bg-black/50 px-3.5 py-3 font-mono text-xs leading-5 text-ink-800 ring-1 ring-inset ring-white/10 scrollbar-thin focus:ring-2 focus:ring-brand-500/80"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="Cypher 查询"
          spellCheck="false"
        />
        <div className="flex flex-wrap items-end gap-3">
          <SelectField label="实例" value={city} onChange={(e) => setCity(e.target.value)} className="w-32">
            {instanceCities.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </SelectField>
          <FilterInput label="行数上限" type="number" min="1" max="200" value={limit} onChange={(e) => setLimit(e.target.value)} className="w-28" />
          <Button size="sm" loading={busy} onClick={handleRun}>
            执行查询
          </Button>
          {result && <span className="text-xs text-ink-400">{rows.length} 行</span>}
        </div>

        {error && <ErrorBar error={error} />}
        {result && rows.length === 0 && <EmptyState title="查询无结果" className="py-8" />}

        {rows.length > 0 && uniform ? (
          <div className="overflow-x-auto rounded-xl ring-1 ring-white/[0.06] scrollbar-thin">
            <table className="min-w-full divide-y divide-white/[0.06] text-sm">
              <thead>
                <tr>
                  {columns.map((column) => (
                    <th key={column} className="whitespace-nowrap px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-ink-400">
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {rows.map((row, index) => (
                  <tr key={index} className="hover:bg-white/[0.04]">
                    {columns.map((column) => {
                      const value = row[column]
                      return (
                        <td key={column} className="max-w-xs truncate px-4 py-2.5 text-ink-700" title={typeof value === 'object' ? toJson(value) : String(value ?? '')}>
                          {value === null || value === undefined
                            ? '—'
                            : typeof value === 'object'
                              ? toJson(value)
                              : String(value)}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          rows.length > 0 && <JsonBlock value={rows} />
        )}
      </CardBody>
    </Card>
  )
}

/* ---------------- 节点编辑弹窗（新增 / 编辑） ---------------- */

function NodeEditModal({ open, onClose, city, node = null, onSaved, onFlash }) {
  const [label, setLabel] = useState(node?.labels?.[0] || 'Listing')
  const [propsText, setPropsText] = useState(() => toJson(node?.props || {}))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const isEdit = Boolean(node)

  const handleSave = async () => {
    let props = {}
    try {
      props = JSON.parse(propsText)
    } catch {
      setError(new Error('属性必须是合法 JSON'))
      return
    }
    setBusy(true)
    setError(null)
    try {
      if (isEdit) {
        await adminService.updateNeo4jNode(read(node, 'nodeId'), { city, props })
      } else {
        await adminService.createNeo4jNode({ city, label: label.trim(), props })
      }
      onFlash(isEdit ? '节点已更新' : '节点已创建')
      onSaved()
      onClose()
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={isEdit ? `编辑节点 #${read(node, 'nodeId')}` : '新增图节点'} size="md"
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose}>取消</Button>
          <Button size="sm" loading={busy} onClick={handleSave}>保存</Button>
        </>
      }
    >
      <div className="space-y-3">
        {!isEdit && (
          <TextField label="节点标签（Label）" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="如：Listing / City" />
        )}
        {isEdit && (
          <p className="text-xs text-ink-400">
            节点 #{read(node, 'nodeId')} · 标签：{(read(node, 'labels') ?? []).join(', ') || '—'}
          </p>
        )}
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-ink-500">属性（JSON）</span>
          <textarea
            className="h-48 w-full rounded-xl border-0 bg-black/50 px-3.5 py-3 font-mono text-xs leading-5 text-ink-800 ring-1 ring-inset ring-white/10 scrollbar-thin focus:ring-2 focus:ring-brand-500/80"
            value={propsText}
            onChange={(e) => setPropsText(e.target.value)}
            spellCheck="false"
          />
        </label>
        {error && <ErrorBar error={error} />}
      </div>
    </Modal>
  )
}

/* ---------------- 图数据浏览（节点 CRUD） ---------------- */

function GraphDataSection({ onFlash }) {
  const { data: config } = useAsyncData(() => adminService.getNeo4jConfig(), [])
  const instances = read(config, 'instances') ?? {}
  const instanceCities = Object.keys(instances)
  const [city, setCity] = useState(instanceCities[0] || '上海')
  const [label, setLabel] = useState('')
  const [query, setQuery] = useState('')
  const [appliedQuery, setAppliedQuery] = useState('')
  const [limit, setLimit] = useState(10)
  const [skip, setSkip] = useState(0)
  const [detailMap, setDetailMap] = useState({})
  const [detailLoading, setDetailLoading] = useState('')
  const [modal, setModal] = useState(null)
  const [deleting, setDeleting] = useState('')

  const { loading, error, data, reload } = useAsyncData(
    () =>
      adminService.getNeo4jNodes({
        city,
        label: label || undefined,
        query: appliedQuery || undefined,
        limit,
        skip,
      }),
    [city, label, appliedQuery, limit, skip],
  )

  const nodes = pick(data, 'nodes') ?? []
  const total = Number(pick(data, 'total')) || 0
  const totalPages = Math.max(1, Math.ceil(total / limit))

  const resetPage = () => setSkip(0)

  const handleDetail = async (node) => {
    const id = read(node, 'nodeId')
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
      const result = await adminService.getNeo4jNode(id, city)
      setDetailMap((prev) => ({ ...prev, [id]: pick(result, 'node') ?? result }))
    } catch {
      setDetailMap((prev) => ({ ...prev, [id]: { error: '加载失败' } }))
    } finally {
      setDetailLoading('')
    }
  }

  const handleDelete = async (node) => {
    const id = read(node, 'nodeId')
    if (!window.confirm(`确认删除节点 #${id}？\n${read(node, 'title')}`)) return
    setDeleting(id)
    try {
      await adminService.deleteNeo4jNode(id, city)
      onFlash('节点已删除')
      reload()
    } catch {
      onFlash('删除失败')
    } finally {
      setDeleting('')
    }
  }

  return (
    <Card>
      <CardHeader
        title="图数据浏览"
        description={`按实例浏览 / 增删改查图节点（当前实例：${city || '—'}）`}
        actions={<Button size="sm" onClick={() => setModal({ node: null })}>新增节点</Button>}
      />
      <CardBody className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <SelectField label="实例" value={city} onChange={(e) => { setCity(e.target.value); resetPage() }} className="w-28">
            {instanceCities.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </SelectField>
          <FilterInput label="标签" placeholder="如：Listing" value={label} onChange={(e) => { setLabel(e.target.value); resetPage() }} className="w-28" />
          <FilterInput
            label="关键字"
            placeholder="属性值包含…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { resetPage(); setAppliedQuery(query.trim()) } }}
            className="w-44"
          />
          <Button size="sm" variant="secondary" onClick={() => { resetPage(); setAppliedQuery(query.trim()) }}>搜索</Button>
          {appliedQuery && (
            <Button size="sm" variant="ghost" onClick={() => { setQuery(''); setAppliedQuery(''); resetPage() }}>清除</Button>
          )}
          <FilterSelect label="每页" value={limit} onChange={(e) => { setLimit(Number(e.target.value)); resetPage() }} className="w-24">
            <option value={5}>5</option>
            <option value={10}>10</option>
            <option value={20}>20</option>
          </FilterSelect>
        </div>

        {error && <ErrorBar error={error} onRetry={reload} />}
        {loading && <LoadingBlock text="正在加载节点…" className="py-8" />}
        {!loading && !error && nodes.length === 0 && <EmptyState title="暂无节点" className="py-8" />}

        {!loading && nodes.length > 0 && (
          <ul className="space-y-2">
            {nodes.map((node) => {
              const id = read(node, 'nodeId')
              const detail = detailMap[id]
              return (
                <li key={id} className="rounded-xl ring-1 ring-white/[0.06]">
                  <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
                    <span className="font-medium text-ink-900">{read(node, 'title')}</span>
                    <Badge tone="info">#{id}</Badge>
                    {(read(node, 'labels') ?? []).slice(0, 3).map((lab) => (
                      <Badge key={lab} tone="brand">:{lab}</Badge>
                    ))}
                    <div className="ml-auto flex shrink-0 gap-1">
                      <Button size="sm" variant="ghost" loading={detailLoading === id} onClick={() => handleDetail(node)}>
                        {detailMap[id] ? '收起' : '详情'}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setModal({ node })}>编辑</Button>
                      <Button size="sm" variant="danger" loading={deleting === id} onClick={() => handleDelete(node)}>删除</Button>
                    </div>
                  </div>
                  {detail && (
                    <div className="border-t border-white/[0.06] p-3">
                      <JsonBlock value={detail} maxHeight="max-h-64" />
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}

        <div className="flex items-center justify-between text-xs text-ink-400">
          <span>共 {total} 个节点 · 第 {Math.floor(skip / limit) + 1} / {totalPages} 页</span>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" disabled={skip <= 0 || loading} onClick={() => setSkip((s) => Math.max(0, s - limit))}>上一页</Button>
            <Button size="sm" variant="secondary" disabled={skip + limit >= total || loading} onClick={() => setSkip((s) => s + limit)}>下一页</Button>
          </div>
        </div>

        {modal && (
          <NodeEditModal
            key={`${city}-${read(modal.node, 'nodeId') || 'new'}`}
            open
            city={city}
            node={modal.node}
            onClose={() => setModal(null)}
            onSaved={reload}
            onFlash={onFlash}
          />
        )}
      </CardBody>
    </Card>
  )
}

/** 用户导入房源独立图谱：Neo4j 连接可编辑（userImport 段）；Qdrant 部分在「向量库 Qdrant」页配置 */
function UserImportNeo4jSection({ onFlash }) {
  const { loading, error, data, reload } = useAsyncData(() => adminService.getIntegrationsConfig(), [])
  const [draft, setDraft] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(null)

  const config = read(data, 'userImport') ?? {}
  const configured = Boolean(read(config, 'neo4jUri'))
  const enabled = read(config, 'enabled') !== false

  if (!loading && !error && data && draft === null) {
    setDraft({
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
          ...config,
          neo4jUri: draft.neo4jUri,
          neo4jUsername: draft.neo4jUsername,
          neo4jPassword: draft.neo4jPassword || undefined,
          neo4jDatabase: draft.neo4jDatabase,
          enabled: draft.enabled,
        },
      })
      onFlash?.('用户导入库 · 图谱配置已保存')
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
    <Card>
      <CardHeader
        title="用户导入库 · 图谱"
        description="用户导入房源的独立 Neo4j 图谱（与平台房源物理隔离）；Qdrant 向量部分在「向量库 Qdrant」页配置"
        actions={<Button size="sm" loading={saving} onClick={handleSave} disabled={!draft}>保存配置</Button>}
      />
      <CardBody className="space-y-4">
        {saveError && <ErrorBar error={saveError} />}
        <div className="flex flex-wrap items-center gap-2">
          {enabled ? <Badge tone="success">已启用</Badge> : <Badge tone="danger">未启用</Badge>}
          {configured ? <Badge tone="success">连接已配置</Badge> : <Badge tone="warning">连接未配置</Badge>}
        </div>
        {draft && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField label="Neo4j URI" value={draft.neo4jUri} onChange={(e) => setField('neo4jUri', e.target.value)} placeholder="neo4j+s://…" />
            <TextField label="Neo4j 用户名" value={draft.neo4jUsername} onChange={(e) => setField('neo4jUsername', e.target.value)} />
            <SecretField label="Neo4j 密码" value={draft.neo4jPassword} onChange={(v) => setField('neo4jPassword', v)} />
            <TextField label="Neo4j 数据库" value={draft.neo4jDatabase} onChange={(e) => setField('neo4jDatabase', e.target.value)} />
          </div>
        )}
      </CardBody>
    </Card>
  )
}

/**
 * 图谱 Neo4j：状态、实例、数据浏览、同步与 Cypher 控制台。
 */
function AdminGraphStorePage() {
  const [flash, showFlash] = useFlash()

  return (
    <div className="space-y-6 animate-fade-up">
      <div>
        <h1 className="font-display text-xl uppercase tracking-wide">图谱 Neo4j</h1>
        <p className="mt-1 text-sm text-crest/70">海图：图数据库状态、连接配置与只读查询</p>
      </div>

      <SuccessBar message={flash} />

      <StatusSection />
      <InstancesSection onFlash={showFlash} />
      <UserImportNeo4jSection onFlash={showFlash} />
      <GraphDataSection onFlash={showFlash} />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <SyncSection onFlash={showFlash} />
        <CypherSection />
      </div>
    </div>
  )
}

export default AdminGraphStorePage
