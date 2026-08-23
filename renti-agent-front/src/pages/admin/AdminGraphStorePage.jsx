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
import { useAsyncData, useFlash } from '../../features/admin/hooks.js'
import { pick, read, toJson } from '../../features/admin/utils.js'
import { adminService } from '../../services/adminService.js'

/* ---- 实例行内状态（每个实例独立请求自己的 status） ---- */
function InstanceStatusBadge({ store, city }) {
  const { loading, error, data } = useAsyncData(
    () => adminService.getGraphStatus(store, city || undefined), [store, city])
  if (loading) return <span className="text-xs text-ink-400">检查中…</span>
  if (error) return <Badge tone="neutral">连接失败</Badge>
  const configured = read(data, 'configured')
  if (!configured) return <Badge tone="neutral">未配置</Badge>
  const ok = read(data, 'ok') !== false
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {ok ? <Badge tone="success">健康</Badge> : <Badge tone="danger">异常</Badge>}
      {read(data, 'database') && <span className="text-xs text-ink-400">{read(data, 'database')}</span>}
      <span className="text-xs text-ink-400">节点 {read(data, 'nodeCount')?.toLocaleString?.() ?? read(data, 'nodeCount') ?? '—'}</span>
      <span className="text-xs text-ink-400">关系 {read(data, 'relationshipCount')?.toLocaleString?.() ?? read(data, 'relationshipCount') ?? '—'}</span>
    </div>
  )
}

/* ---- InstanceModal (platform only) ---- */
function InstanceModal({ open, onClose, city = '', instance = null, onSaved, onFlash }) {
  const [form, setForm] = useState(() => ({
    city, url: read(instance, 'url') ?? '', username: read(instance, 'username') ?? 'neo4j',
    database: read(instance, 'database') ?? 'neo4j', proxyUrl: read(instance, 'proxyUrl') ?? '',
    transport: read(instance, 'transport') ?? 'auto', insecureSkipVerify: Boolean(read(instance, 'insecureSkipVerify')),
    apiKey: read(instance, 'apiKey') ?? '', clearApiKey: false,
  }))
  const [busy, setBusy] = useState(false); const [error, setError] = useState(null)
  const isEdit = Boolean(instance)
  const setF = (k, v) => setForm((p) => ({ ...p, [k]: v }))
  const save = async () => {
    if (!form.city.trim()) { setError(new Error('请填写实例城市')); return }
    setBusy(true); setError(null)
    try {
      await adminService.updateGraphInstance('platform', form.city.trim(), {
        url: form.url, username: form.username, database: form.database, proxyUrl: form.proxyUrl,
        transport: form.transport, insecureSkipVerify: form.insecureSkipVerify, apiKey: form.apiKey, clearApiKey: form.clearApiKey })
      onFlash('实例已保存'); onSaved(); onClose()
    } catch (err) { setError(err) } finally { setBusy(false) }
  }
  return (
    <Modal open={open} onClose={onClose} title={isEdit ? `编辑实例 · ${city}` : '新增 Neo4j 实例'} size="md"
      footer={<><Button variant="secondary" size="sm" onClick={onClose}>取消</Button><Button size="sm" loading={busy} onClick={save}>保存</Button></>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField label="实例城市" value={form.city} disabled={isEdit} onChange={(e) => setF('city', e.target.value)} placeholder="如：上海" />
        <SelectField label="Transport" value={form.transport} onChange={(e) => setF('transport', e.target.value)}><option value="auto">auto</option><option value="bolt">bolt</option><option value="http">http</option></SelectField>
        <div className="sm:col-span-2"><TextField label="Neo4j URI" value={form.url} onChange={(e) => setF('url', e.target.value)} placeholder="neo4j+s://…" /></div>
        <TextField label="用户名" value={form.username} onChange={(e) => setF('username', e.target.value)} />
        <TextField label="Database" value={form.database} onChange={(e) => setF('database', e.target.value)} />
        <div className="sm:col-span-2"><SecretField label="密码 / API Key" value={form.apiKey} onChange={(v) => setF('apiKey', v)} configured={Boolean(read(instance, 'apiKeyConfigured'))} clearChecked={form.clearApiKey} onClearChange={(v) => setF('clearApiKey', v)} /></div>
        <TextField label="代理 URL（可选）" value={form.proxyUrl} onChange={(e) => setF('proxyUrl', e.target.value)} />
        <label className="flex items-center gap-2 text-sm text-ink-700"><input type="checkbox" className="h-4 w-4 rounded accent-brand-500" checked={form.insecureSkipVerify} onChange={(e) => setF('insecureSkipVerify', e.target.checked)} />跳过 TLS 证书校验</label>
        {error && <div className="sm:col-span-2"><ErrorBar error={error} /></div>}
      </div>
    </Modal>
  )
}

/* ---- ConfigSection（含行内状态） ---- */
function ConfigSection({ store, onFlash }) {
  const isPlatform = store !== 'userImport'
  const { loading, error, data, reload, setData } = useAsyncData(() => adminService.getGraphConfig(store), [store])
  const [modal, setModal] = useState(null); const [deleting, setDeleting] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(null)

  // 用户导入库：表单直接读写 data 副本，不缓存 draft，避免旧值残留
  const setF = (k, v) => setData((prev) => {
    if (!prev) return prev
    const updated = { ...prev, [k]: v }
    return updated
  })
  const save = async () => {
    if (!data) return
    setSaving(true); setSaveError(null)
    try {
      const payload = { neo4jUri: read(data, 'neo4jUri', ''), neo4jUsername: read(data, 'neo4jUsername', 'neo4j'), neo4jPassword: read(data, 'neo4jPassword', ''), neo4jDatabase: read(data, 'neo4jDatabase', 'neo4j'), enabled: read(data, 'enabled') !== false }
      await adminService.updateGraphConfig(store, payload)
      onFlash?.('配置已保存')
      reload()
    } catch (err) { setSaveError(err) }
    finally { setSaving(false) }
  }
  const del = async (c) => { if (!window.confirm(`确认删除实例 ${c}？`)) return; setDeleting(c); try { await adminService.deleteGraphInstance(store, c); onFlash('实例已删除'); reload() } catch { onFlash('删除失败') } finally { setDeleting('') } }

  if (!isPlatform) {
    if (loading) return <LoadingBlock text="正在加载配置…" className="py-8" />
    if (error) return <ErrorBar error={error} onRetry={reload} />
    if (!data) return <LoadingBlock text="正在加载配置…" className="py-8" />
    return (
      <Card>
        <CardHeader title="用户导入库 · 图谱连接" description="独立 Neo4j 图谱（与平台物理隔离）" actions={<Button size="sm" loading={saving} onClick={save}>保存配置</Button>} />
        <CardBody className="space-y-4">
          {saveError && <ErrorBar error={saveError} />}
          <div className="flex flex-wrap items-center gap-2">
            {read(data, 'enabled') !== false ? <Badge tone="success">已启用</Badge> : <Badge tone="danger">未启用</Badge>}
            <InstanceStatusBadge store={store} />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField label="Neo4j URI" value={read(data, 'neo4jUri', '')} onChange={(e) => setF('neo4jUri', e.target.value)} placeholder="neo4j+s://…" />
            <TextField label="用户名" value={read(data, 'neo4jUsername', 'neo4j')} onChange={(e) => setF('neo4jUsername', e.target.value)} />
            <SecretField label="密码" value={read(data, 'neo4jPassword', '')} onChange={(v) => setF('neo4jPassword', v)} configured={Boolean(read(data, 'apiKeyConfigured'))} />
            <TextField label="Database" value={read(data, 'neo4jDatabase', 'neo4j')} onChange={(e) => setF('neo4jDatabase', e.target.value)} />
            <label className="flex items-center gap-2 text-sm text-ink-700"><input type="checkbox" checked={read(data, 'enabled') !== false} onChange={(e) => setF('enabled', e.target.checked)} className="h-4 w-4 rounded accent-brand-500" />启用</label>
          </div>
        </CardBody>
      </Card>
    )
  }

  const instances = read(data, 'instances') ?? {}
  const entries = Object.entries(instances)
  return (
    <Card>
      <CardHeader title="平台实例" description={`按城市的图数据库实例（${entries.length} 个）`} actions={<Button size="sm" onClick={() => setModal({ city: '', instance: null })}>新增实例</Button>} />
      <CardBody className="space-y-3">
        {loading && <LoadingBlock text="正在加载实例…" className="py-8" />}
        {error && <ErrorBar error={error} onRetry={reload} />}
        {!loading && !error && entries.length === 0 && <EmptyState title="暂无实例" description="点击「新增实例」添加" className="py-8" />}
        {!loading && entries.length > 0 && (<ul className="space-y-2">
          {entries.map(([c, inst]) => (<li key={c} className="rounded-xl ring-1 ring-white/[0.06]">
            <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
              <Badge tone="brand">{c}</Badge>
              <InstanceStatusBadge store={store} city={c} />
              <span className="min-w-0 flex-1 text-xs text-ink-500"><span className="block truncate">{read(inst, 'url') || '—'}</span><span className="mt-0.5 block text-ink-400">{[read(inst, 'username'), read(inst, 'database'), read(inst, 'transport')].filter(Boolean).join(' · ') || '—'}</span></span>
              <Badge tone={read(inst, 'apiKeyConfigured') ? 'success' : 'warning'}>{read(inst, 'apiKeyConfigured') ? 'Key 已配置' : 'Key 未配置'}</Badge>
              <div className="flex shrink-0 gap-1"><Button size="sm" variant="ghost" onClick={() => setModal({ city: c, instance: inst })}>编辑</Button><Button size="sm" variant="danger" loading={deleting === c} onClick={() => del(c)}>删除</Button></div>
            </div>
          </li>))}
        </ul>)}
        {modal && <InstanceModal key={modal.city || 'new'} open city={modal.city} instance={modal.instance} onClose={() => setModal(null)} onSaved={reload} onFlash={onFlash} />}
      </CardBody>
    </Card>
  )
}

/* ---- NodeEditModal ---- */
function NodeEditModal({ open, onClose, store, city, node = null, onSaved, onFlash }) {
  const [label, setLabel] = useState(read(node, 'labels')?.[0] ?? 'Listing')
  const [propsText, setPropsText] = useState(() => toJson(read(node, 'props') ?? {}))
  const [busy, setBusy] = useState(false); const [error, setError] = useState(null)
  const isEdit = Boolean(node)
  const save = async () => {
    let props = {}
    try { props = JSON.parse(propsText) } catch { setError(new Error('属性必须是合法 JSON')); return }
    setBusy(true); setError(null)
    try {
      if (isEdit) await adminService.updateGraphNode(store, read(node, 'nodeId'), { city, props })
      else await adminService.createGraphNode(store, { city, label: label.trim(), props })
      onFlash(isEdit ? '节点已更新' : '节点已创建'); onSaved(); onClose()
    } catch (err) { setError(err) } finally { setBusy(false) }
  }
  return (
    <Modal open={open} onClose={onClose} title={isEdit ? `编辑节点 #${read(node, 'nodeId')}` : '新增图节点'} size="md"
      footer={<><Button variant="secondary" size="sm" onClick={onClose}>取消</Button><Button size="sm" loading={busy} onClick={save}>保存</Button></>}>
      <div className="space-y-3">
        {!isEdit && <TextField label="节点标签（Label）" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="如：Listing / City" />}
        <label className="block"><span className="mb-1 block text-xs font-medium text-ink-500">属性（JSON）</span><textarea className="field-surface cel-field h-48 w-full rounded-xl px-3.5 py-3 font-mono text-xs leading-5 scrollbar-thin focus:shadow-fresnel" value={propsText} onChange={(e) => setPropsText(e.target.value)} spellCheck="false" /></label>
        {error && <ErrorBar error={error} />}
      </div>
    </Modal>
  )
}

/* ---- NodesSection ---- */
function NodesSection({ store, onFlash }) {
  const isPlatform = store !== 'userImport'
  const { data: config } = useAsyncData(() => adminService.getGraphConfig(store), [store])
  const instances = isPlatform ? (read(config, 'instances') ?? {}) : {}
  const cities = isPlatform ? Object.keys(instances) : []
  const [city, setCity] = useState(cities[0] || '上海')
  const [label, setLabel] = useState(''); const [query, setQuery] = useState(''); const [appliedQuery, setAppliedQuery] = useState('')
  const [limit, setLimit] = useState(10); const [skip, setSkip] = useState(0)
  const [detailMap, setDetailMap] = useState({}); const [detailLoading, setDetailLoading] = useState('')
  const [modal, setModal] = useState(null); const [deleting, setDeleting] = useState('')

  const params = { city: isPlatform ? city : undefined, label: label || undefined, query: appliedQuery || undefined, limit, skip }
  const { loading, error, data, reload } = useAsyncData(() => adminService.getGraphNodes(store, params), [store, city, label, appliedQuery, limit, skip])
  const nodes = read(data, 'nodes') ?? []; const total = Number(read(data, 'total')) || 0
  const totalPages = Math.max(1, Math.ceil(total / limit))

  const detail = async (node) => {
    const id = read(node, 'nodeId')
    if (detailMap[id]) { setDetailMap((p) => { const n = { ...p }; delete n[id]; return n }); return }
    setDetailLoading(id)
    try { const r = await adminService.getGraphNode(store, id, isPlatform ? city : undefined); setDetailMap((p) => ({ ...p, [id]: pick(r, 'node') ?? r })) }
    catch { setDetailMap((p) => ({ ...p, [id]: { error: '加载失败' } })) }
    finally { setDetailLoading('') }
  }
  const del = async (node) => {
    const id = read(node, 'nodeId')
    if (!window.confirm(`确认删除节点 #${id}？`)) return
    setDeleting(id); try { await adminService.deleteGraphNode(store, id, isPlatform ? city : undefined); onFlash('节点已删除'); reload() } catch { onFlash('删除失败') } finally { setDeleting('') }
  }

  return (
    <Card>
      <CardHeader title="图数据浏览" description={isPlatform ? `按实例浏览（当前：${city || '—'}）` : '用户导入图谱节点'} actions={<Button size="sm" onClick={() => setModal({ node: null })}>新增节点</Button>} />
      <CardBody className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          {isPlatform && <SelectField label="实例" value={city} onChange={(e) => { setCity(e.target.value); setSkip(0) }} className="w-28">{cities.map((n) => <option key={n} value={n}>{n}</option>)}</SelectField>}
          <FilterInput label="标签" placeholder="如：Listing" value={label} onChange={(e) => { setLabel(e.target.value); setSkip(0) }} className="w-28" />
          <FilterInput label="关键字" placeholder="属性值包含…" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { setSkip(0); setAppliedQuery(query.trim()) } }} className="w-44" />
          <Button size="sm" variant="secondary" onClick={() => { setSkip(0); setAppliedQuery(query.trim()) }}>搜索</Button>
          {appliedQuery && <Button size="sm" variant="ghost" onClick={() => { setQuery(''); setAppliedQuery(''); setSkip(0) }}>清除</Button>}
          <FilterSelect label="每页" value={limit} onChange={(e) => { setLimit(Number(e.target.value)); setSkip(0) }} className="w-24"><option value={5}>5</option><option value={10}>10</option><option value={20}>20</option></FilterSelect>
        </div>
        {error && <ErrorBar error={error} onRetry={reload} />}
        {loading && <LoadingBlock text="正在加载节点…" className="py-8" />}
        {!loading && !error && nodes.length === 0 && <EmptyState title="暂无节点" className="py-8" />}
        {!loading && nodes.length > 0 && (<ul className="space-y-2">
          {nodes.map((node) => {
            const id = read(node, 'nodeId'); const d = detailMap[id]
            return (<li key={id} className="rounded-xl ring-1 ring-white/[0.06]">
              <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
                <span className="font-medium text-ink-900">{read(node, 'title') || `#${id}`}</span>
                <Badge tone="info">#{id}</Badge>
                {(read(node, 'labels') ?? []).slice(0, 3).map((l) => <Badge key={l} tone="brand">:{l}</Badge>)}
                {!isPlatform && read(node, 'ownerUserId') !== undefined && <span className="text-xs text-ink-400">用户 {read(node, 'ownerUserId')}</span>}
                <div className="ml-auto flex shrink-0 gap-1">
                  <Button size="sm" variant="ghost" loading={detailLoading === id} onClick={() => detail(node)}>{detailMap[id] ? '收起' : '详情'}</Button>
                  <Button size="sm" variant="ghost" onClick={() => setModal({ node })}>编辑</Button>
                  <Button size="sm" variant="danger" loading={deleting === id} onClick={() => del(node)}>删除</Button>
                </div>
              </div>
              {d && <div className="border-t border-white/[0.06] p-3"><JsonBlock value={d} maxHeight="max-h-64" /></div>}
            </li>)
          })}
        </ul>)}
        <div className="flex items-center justify-between text-xs text-ink-400">
          <span>共 {total} 个节点 · 第 {Math.floor(skip / limit) + 1} / {totalPages} 页</span>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" disabled={skip <= 0 || loading} onClick={() => setSkip((s) => Math.max(0, s - limit))}>上一页</Button>
            <Button size="sm" variant="secondary" disabled={skip + limit >= total || loading} onClick={() => setSkip((s) => s + limit)}>下一页</Button>
          </div>
        </div>
        {modal && <NodeEditModal key={`${store}-${read(modal.node, 'nodeId') ?? 'new'}`} open store={store} city={city} node={modal.node} onClose={() => setModal(null)} onSaved={reload} onFlash={onFlash} />}
      </CardBody>
    </Card>
  )
}

/* ---- CypherSection ---- */
function CypherSection({ store }) {
  const isPlatform = store !== 'userImport'
  const { data: config } = useAsyncData(() => adminService.getGraphConfig(store), [store])
  const instances = isPlatform ? (read(config, 'instances') ?? {}) : {}
  const cities = isPlatform ? Object.keys(instances) : []
  const [query, setQuery] = useState('MATCH (l:Listing) RETURN l.title AS title, id(l) AS nodeId LIMIT 20')
  const [city, setCity] = useState(cities[0] || '上海'); const [limit, setLimit] = useState(20)
  const [busy, setBusy] = useState(false); const [error, setError] = useState(null); const [result, setResult] = useState(null)

  const run = async () => {
    if (!query.trim()) return
    setBusy(true); setError(null)
    try { const r = await adminService.queryGraph(store, { query: query.trim(), city: isPlatform ? (city || undefined) : undefined, limit: Number(limit) || 20 }); if (r?.ok === false) { setError(new Error(r?.summary || '查询失败')); setResult(null) } else setResult(r) }
    catch (err) { setError(err); setResult(null) }
    finally { setBusy(false) }
  }
  const rows = pick(result, 'rows') ?? []; const cols = rows.length > 0 ? Object.keys(rows[0] ?? {}) : []
  const uniform = rows.length > 0 && rows.every((r) => r && typeof r === 'object' && !Array.isArray(r) && Object.keys(r).length === cols.length)

  return (
    <Card>
      <CardHeader title="Cypher 控制台" description="只读查询" />
      <CardBody className="space-y-3">
        <textarea className="field-surface cel-field h-28 w-full rounded-xl px-3.5 py-3 font-mono text-xs leading-5 scrollbar-thin focus:shadow-fresnel" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Cypher" spellCheck="false" />
        <div className="flex flex-wrap items-end gap-3">
          {isPlatform && <SelectField label="实例" value={city} onChange={(e) => setCity(e.target.value)} className="w-32">{cities.map((n) => <option key={n} value={n}>{n}</option>)}</SelectField>}
          <FilterInput label="行数上限" type="number" min="1" max="200" value={limit} onChange={(e) => setLimit(e.target.value)} className="w-28" />
          <Button size="sm" loading={busy} onClick={run}>执行查询</Button>
          {result && <span className="text-xs text-ink-400">{rows.length} 行</span>}
        </div>
        {error && <ErrorBar error={error} />}
        {rows.length > 0 && uniform ? (
          <div className="overflow-x-auto rounded-xl ring-1 ring-white/[0.06] scrollbar-thin"><table className="min-w-full divide-y divide-white/[0.06] text-sm"><thead><tr>{cols.map((c) => <th key={c} className="whitespace-nowrap px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-ink-400">{c}</th>)}</tr></thead><tbody className="divide-y divide-white/[0.06]">{rows.map((r, i) => (<tr key={i} className="hover:bg-white/[0.04]">{cols.map((c) => { const v = r[c]; return <td key={c} className="max-w-xs truncate px-4 py-2.5 text-ink-700" title={typeof v === 'object' ? toJson(v) : String(v ?? '')}>{v === null || v === undefined ? '—' : typeof v === 'object' ? toJson(v) : String(v)}</td> })}</tr>))}</tbody></table></div>
        ) : (rows.length > 0 && <JsonBlock value={rows} />)}
      </CardBody>
    </Card>
  )
}

/* ---- SyncSection (platform only) ---- */
function SyncSection({ store, onFlash }) {
  const { data: config } = useAsyncData(() => adminService.getGraphConfig(store), [store])
  const instances = read(config, 'instances') ?? {}
  const cities = Object.keys(instances)
  const [city, setCity] = useState('上海'); const [limit, setLimit] = useState(200); const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null); const [result, setResult] = useState(null); const [pickerOpen, setPickerOpen] = useState(false)
  const doSync = async (ids) => { setBusy(true); setError(null); setResult(null); try { const r = await adminService.syncGraphListings(store, { city: city.trim(), listingIds: ids }); setResult(r); onFlash('已完成') } catch (err) { setError(err) } finally { setBusy(false) } }
  return (
    <Card>
      <CardHeader title="导入房源到图谱" description="选择目标实例，导入指定房源" />
      <CardBody className="space-y-3">
        {error && <ErrorBar error={error} />}
        <div className="flex flex-wrap items-end gap-3">
          <SelectField label="目标实例" value={city} onChange={(e) => setCity(e.target.value)} className="w-36">{cities.map((n) => <option key={n} value={n}>{n}</option>)}</SelectField>
          <Button size="sm" loading={busy} onClick={() => setPickerOpen(true)}>选择房源导入</Button>
          <FilterInput label="数量上限" type="number" min="1" max="1000" value={limit} onChange={(e) => setLimit(e.target.value)} className="w-32" />
          <Button size="sm" variant="secondary" loading={busy} onClick={() => doSync(undefined)}>导入全部（前 {limit} 条）</Button>
        </div>
        {instances[city] && <p className="text-[11px] leading-4 text-ink-400">写入实例「{city}」→ {read(instances[city], 'url') || '未配置 URI'}</p>}
        {result && <JsonBlock value={result} maxHeight="max-h-48" />}
        {pickerOpen && <ListingPicker open onClose={() => setPickerOpen(false)} onImport={doSync} />}
      </CardBody>
    </Card>
  )
}

/* ---- KeepAliveSection (platform only)：Neo4j Aura 保活 + 容量水位 ---- */
function KeepAliveSection({ onFlash }) {
  const { loading, error, data, reload } = useAsyncData(() => adminService.getNeo4jKeepAlive(), [])
  const [rounds, setRounds] = useState(1)
  const [busy, setBusy] = useState(false)
  const results = read(data, 'results') ?? []
  const fmt = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString())
  const ranAt = read(data, 'ranAt')
  const run = async () => {
    setBusy(true)
    try { await adminService.runNeo4jKeepAlive(Number(rounds) || 1); onFlash('保活完成'); reload() }
    catch (err) { onFlash('保活失败：' + (err?.message || '未知错误')) }
    finally { setBusy(false) }
  }
  return (
    <Card>
      <CardHeader title="Neo4j 保活" description="Aura Free 闲置 72h 自动暂停；每日 23:03 自动探活并记录节点/关系水位（关系上限 400k）"
        actions={<>
          <FilterSelect label="" value={rounds} onChange={(e) => setRounds(Number(e.target.value))} className="w-28">
            <option value={1}>写读删 ×1</option>
            <option value={3}>写读删 ×3</option>
            <option value={5}>写读删 ×5</option>
          </FilterSelect>
          <Button size="sm" loading={busy} onClick={run}>立即保活</Button>
        </>} />
      <CardBody className="space-y-3">
        {error && <ErrorBar error={error} onRetry={reload} />}
        {loading && <LoadingBlock text="正在加载保活状态…" className="py-6" />}
        {!loading && !error && results.length === 0 && (
          <EmptyState title="尚未运行" description={read(data, 'summary') || '等待每日定时任务或手动触发'} className="py-6" />
        )}
        {results.length > 0 && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-400">
              {read(data, 'allOk') ? <Badge tone="success">全部正常</Badge> : <Badge tone="danger">存在异常</Badge>}
              <span>最近运行 {ranAt ? new Date(ranAt).toLocaleString('zh-CN', { hour12: false }) : '—'}</span>
              <span>总耗时 {fmt(read(data, 'durationMs'))} ms</span>
            </div>
            <div className="overflow-x-auto rounded-xl ring-1 ring-white/[0.06] scrollbar-thin">
              <table className="min-w-full divide-y divide-white/[0.06] text-sm">
                <thead>
                  <tr>{['城市', '状态', '节点', '关系', '写读删', '耗时', '错误'].map((h) => (
                    <th key={h} className="whitespace-nowrap px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-ink-400">{h}</th>
                  ))}</tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {results.map((r) => {
                    const rels = Number(read(r, 'relationships'))
                    const nearLimit = Number.isFinite(rels) && rels > 360000
                    return (
                      <tr key={read(r, 'city')} className="hover:bg-white/[0.04]">
                        <td className="px-4 py-2.5 font-medium text-ink-900">{read(r, 'city')}</td>
                        <td className="px-4 py-2.5">{read(r, 'ok') ? <Badge tone="success">正常</Badge> : <Badge tone="danger">异常</Badge>}</td>
                        <td className="px-4 py-2.5 text-ink-700">{fmt(read(r, 'nodes'))}</td>
                        <td className="px-4 py-2.5 text-ink-700">{fmt(read(r, 'relationships'))}{nearLimit && <span className="ml-1 text-[11px] text-ink-400" title="接近 400k 关系上限">⚠ 近上限</span>}</td>
                        <td className="px-4 py-2.5 text-ink-500">×{read(r, 'writeRounds')}</td>
                        <td className="px-4 py-2.5 text-ink-500">{fmt(read(r, 'latencyMs'))} ms</td>
                        <td className="max-w-xs truncate px-4 py-2.5 text-xs text-ink-500" title={read(r, 'error') || ''}>{read(r, 'error') || '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </CardBody>
    </Card>
  )
}

function ListingPicker({ open, onClose, onImport }) {
  const [query, setQuery] = useState(''); const [applied, setApplied] = useState('')
  const [page, setPage] = useState(1); const [selected, setSelected] = useState(() => new Set())
  const [busy, setBusy] = useState(false); const [error, setError] = useState(null)
  const { loading, data } = useAsyncData(() => adminService.getListings({ status: 'active', query: applied || undefined, page, limit: 10 }), [applied, page])
  const listings = pick(data, 'listings') ?? pick(data, 'items') ?? []
  const tp = Math.max(1, Number(pick(data, 'totalPages', 'total_pages')) || 1)
  const pageIds = listings.map((it) => String(read(it, 'listingId') ?? read(it, 'id') ?? ''))
  const pa = pageIds.length > 0 && pageIds.every((id) => selected.has(id))
  const toggle = (id) => setSelected((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const toggleAll = () => setSelected((p) => { const n = new Set(p); if (pa) pageIds.forEach((id) => n.delete(id)); else pageIds.forEach((id) => n.add(id)); return n })
  const import_ = async () => { if (selected.size === 0 || busy) return; setBusy(true); setError(null); try { await onImport([...selected]); setSelected(new Set()); onClose() } catch (err) { setError(err) } finally { setBusy(false) } }
  return (
    <Modal open={open} onClose={onClose} title="选择房源导入" size="lg"
      footer={<><span className="mr-auto text-xs text-ink-400">已选 {selected.size} 条</span><Button variant="secondary" size="sm" onClick={onClose}>取消</Button><Button size="sm" loading={busy} disabled={selected.size === 0} onClick={import_}>导入</Button></>}>
      <div className="space-y-3">
        <div className="flex gap-2"><FilterInput label="" placeholder="搜索标题 / 小区" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { setApplied(query.trim()); setPage(1) } }} className="flex-1" /><Button size="sm" variant="secondary" onClick={() => { setApplied(query.trim()); setPage(1) }}>搜索</Button></div>
        {error && <ErrorBar error={error} />}{loading && <LoadingBlock text="正在加载…" className="py-8" />}
        {!loading && listings.length > 0 && (<>
          <div className="flex items-center justify-between border-b border-ink-100 pb-2"><label className="flex items-center gap-2 text-sm text-ink-700"><input type="checkbox" className="h-4 w-4 rounded accent-brand-500" checked={pa} onChange={toggleAll} />本页全选（{listings.length} 条）</label><span className="text-xs text-ink-400">第 {page} / {tp} 页</span></div>
          <ul className="max-h-80 divide-y divide-ink-100 overflow-y-auto scrollbar-thin">{listings.map((item) => { const id = String(read(item, 'listingId') ?? read(item, 'id') ?? ''); const inner = read(item, 'listing') || {}; return (<li key={id} className="py-2"><label className="flex cursor-pointer items-center gap-3 px-1 py-1.5"><input type="checkbox" className="h-4 w-4 shrink-0 rounded accent-brand-500" checked={selected.has(id)} onChange={() => toggle(id)} /><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-ink-900">{read(inner, 'title') ?? read(item, 'title') ?? '—'}</span><span className="block truncate text-xs text-ink-400">{[read(inner, 'city') ?? read(item, 'city'), read(inner, 'community')].filter(Boolean).join(' · ')}</span></span><span className="shrink-0 text-[11px] text-ink-300">{id}</span></label></li>) })}</ul>
          <div className="flex items-center justify-center gap-2"><Button size="sm" variant="secondary" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>上一页</Button><Button size="sm" variant="secondary" disabled={page >= tp || loading} onClick={() => setPage((p) => p + 1)}>下一页</Button></div>
        </>)}
      </div>
    </Modal>
  )
}

/** 图谱 Neo4j：平台 / 用户导入 双 Tab，共用 Section 组件 */
function AdminGraphStorePage() {
  const [tab, setTab] = useState('platform')
  const [flash, showFlash] = useFlash()
  const store = tab === 'userImport' ? 'userImport' : 'platform'
  const isPlatform = store !== 'userImport'

  return (
    <div className="space-y-6 animate-fade-up">
      <div><h1 className="font-display text-xl uppercase tracking-wide">图谱 Neo4j</h1><p className="mt-1 text-sm text-crest/70">图数据库状态、连接配置与只读查询</p></div>
      <SuccessBar message={flash} />
      <div className="flex flex-wrap gap-2">
        {[['platform', '平台图谱'], ['userImport', '用户导入图谱']].map(([k, l]) => (
          <button key={k} type="button" onClick={() => setTab(k)} className={['cel-ink px-4 py-1.5 font-mono text-xs uppercase tracking-wide transition', tab === k ? 'bg-mid text-foam' : 'bg-abyss text-foam hover:bg-mid'].join(' ')}>{l}</button>
        ))}
      </div>
      <ConfigSection store={store} onFlash={showFlash} />
      <NodesSection store={store} onFlash={showFlash} />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        {isPlatform && <SyncSection store={store} onFlash={showFlash} />}
        <CypherSection store={store} />
      </div>
      {isPlatform && <KeepAliveSection onFlash={showFlash} />}
    </div>
  )
}

export default AdminGraphStorePage
