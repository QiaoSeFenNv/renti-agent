import { useState } from 'react'

import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx'
import Modal from '../../components/ui/Modal.jsx'
import { TextField } from '../../components/ui/Input.jsx'
import { EmptyState, LoadingBlock } from '../../components/ui/Feedback.jsx'
import { ErrorBar, SuccessBar } from '../../features/admin/components/Notice.jsx'
import SecretField from '../../features/admin/components/SecretField.jsx'
import StatCard from '../../features/admin/components/StatCard.jsx'
import { useAsyncData, useFlash } from '../../features/admin/hooks.js'
import { pick, read } from '../../features/admin/utils.js'
import { adminService } from '../../services/adminService.js'

/* ---------------- 状态卡 ---------------- */

function StatusSection() {
  const { loading, error, data, reload } = useAsyncData(() => adminService.getRedisStatus(), [])

  if (loading) return <LoadingBlock text="正在检查 Redis 集群状态…" className="py-8" />
  if (error) return <ErrorBar error={error} onRetry={reload} />

  const instances = read(data, 'instances') ?? []
  const okCount = instances.filter((row) => Boolean(read(row, 'ok'))).length
  const total = instances.length

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {total === 0 ? <Badge tone="warning">未配置实例</Badge>
         : okCount === total ? <Badge tone="success">全部健康（{okCount}/{total}）</Badge>
         : okCount > 0 ? <Badge tone="warning">部分异常（{okCount}/{total}）</Badge>
         : <Badge tone="danger">全部异常（0/{total}）</Badge>}
        {total > 0 && <span className="text-xs text-ink-400">一致性哈希分片，任一实例挂掉自动回落 DB / 上游</span>}
      </div>
      {total > 0 && (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <StatCard label="实例数" value={total} tone="brand" />
          <StatCard label="可用" value={okCount} tone={okCount === total ? 'success' : 'warning'} />
          <StatCard label="Key 前缀" value={read(data, 'keyPrefix') ?? '—'} />
          <StatCard label="超时" value={read(data, 'timeoutSeconds') ? `${read(data, 'timeoutSeconds')}s` : '—'} />
        </div>
      )}
      <p className="text-xs text-ink-400">{read(data, 'summary')}</p>
    </div>
  )
}

/* ---------------- 实例编辑弹窗 ---------------- */

function InstanceModal({ open, onClose, instance, onSaved, onFlash }) {
  const [form, setForm] = useState(() => ({
    name: read(instance, 'name') ?? '',
    url: read(instance, 'url') ?? '',
    enabled: read(instance, 'enabled') !== false,
  }))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const isEdit = Boolean(instance)

  const handleSave = async () => {
    const n = form.name.trim()
    if (!n) { setError(new Error('请填写实例名')); return }
    if (!form.url.trim()) { setError(new Error('请填写连接串')); return }
    setBusy(true); setError(null)
    try {
      const config = await adminService.getRedisConfig()
      const existing = (read(config, 'instances') ?? []).filter((r) => read(r, 'name') !== n)
      existing.push({ name: n, url: form.url, transport: 'auto', enabled: form.enabled })
      await adminService.updateRedisConfig({ instances: existing })
      onFlash(isEdit ? '实例已更新' : '实例已新增')
      onSaved(); onClose()
    } catch (err) {
      setError(err)
    } finally { setBusy(false) }
  }

  return (
    <Modal open={open} onClose={onClose} title={isEdit ? `编辑实例 · ${read(instance, 'name')}` : '新增 Redis 实例'} size="md"
      footer={<><Button variant="secondary" size="sm" onClick={onClose}>取消</Button><Button size="sm" loading={busy} onClick={handleSave}>保存</Button></>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField label="实例名" value={form.name} disabled={isEdit} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="shining-pup" />
        <span className="flex items-end pb-2 text-sm text-ink-600">
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} className="h-4 w-4 rounded accent-brand-500" />启用</label>
        </span>
        <div className="sm:col-span-2"><SecretField label="连接串" value={form.url} onChange={(v) => setForm({ ...form, url: v })} /></div>
        {error && <div className="sm:col-span-2"><ErrorBar error={error} /></div>}
      </div>
    </Modal>
  )
}

/* ---------------- 实例列表（增删改 + 测试） ---------------- */

function InstancePoolSection({ onFlash }) {
  const { loading, error, data, reload } = useAsyncData(() => adminService.getRedisConfig(), [])
  const [modal, setModal] = useState(null)
  const [deleting, setDeleting] = useState('')
  const [testing, setTesting] = useState('')
  const [testResult, setTestResult] = useState(null)
  const [batchTesting, setBatchTesting] = useState(false)
  const [batchResults, setBatchResults] = useState(null)

  const instances = read(data, 'instances') ?? []

  const handleDelete = async (name) => {
    if (!window.confirm(`确认删除实例 ${name}？`)) return
    setDeleting(name)
    try { await adminService.deleteRedisInstance(name); onFlash('实例已删除'); reload() }
    catch { onFlash('删除失败') }
    finally { setDeleting('') }
  }

  const handleSingleTest = async (name) => {
    setTesting(name); setTestResult(null)
    try { const r = await adminService.testRedisOne(name); setTestResult({ name, ...pick(r, 'result'), ok: read(r, 'ok') }) }
    catch { setTestResult({ name, ok: false, error: '测试请求失败' }) }
    finally { setTesting('') }
  }

  const handleBatchTest = async () => {
    setBatchTesting(true); setBatchResults(null)
    try { const r = await adminService.testRedisAll(); setBatchResults(pick(r, 'results') ?? []) }
    catch { onFlash('批量测试失败') }
    finally { setBatchTesting(false) }
  }

  return (
    <Card>
      <CardHeader title="Redis 实例" description={`一致性哈希分片集群（${instances.length} 个），增删约迁移 1/N key`}
        actions={<div className="flex gap-2"><Button size="sm" variant="secondary" loading={batchTesting} onClick={handleBatchTest}>测试全部</Button><Button size="sm" onClick={() => setModal({ instance: null })}>新增实例</Button></div>} />
      <CardBody className="space-y-3">
        {loading && <LoadingBlock text="正在加载实例…" className="py-8" />}
        {error && <ErrorBar error={error} onRetry={reload} />}
        {!loading && !error && instances.length === 0 && <EmptyState title="暂无实例" description="点击「新增实例」添加 Redis 节点" className="py-8" />}
        {!loading && instances.length > 0 && (
          <ul className="space-y-2">
            {instances.map((inst) => {
              const name = read(inst, 'name') ?? ''
              const displayUrl = (read(inst, 'url') ?? '').replace(/\/\/.*@/, '//***@')
              return (
                <li key={name} className="rounded-xl ring-1 ring-white/[0.06]">
                  <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
                    <Badge tone="brand">{name}</Badge>
                    <span className="min-w-0 flex-1 text-xs text-ink-500"><span className="block truncate font-mono">{displayUrl || '—'}</span></span>
                    <div className="flex shrink-0 gap-1">
                      <Button size="sm" variant="ghost" loading={testing === name} onClick={() => handleSingleTest(name)}>测试</Button>
                      <Button size="sm" variant="ghost" onClick={() => setModal({ instance: inst })}>编辑</Button>
                      <Button size="sm" variant="danger" loading={deleting === name} onClick={() => handleDelete(name)}>删除</Button>
                    </div>
                  </div>
                  {testResult && testResult.name === name && (
                    <div className="border-t border-white/[0.06] px-4 py-2 text-xs">
                      {testResult.ok
                        ? <span className="flex flex-wrap gap-x-3 gap-y-1"><Badge tone="success">连通</Badge><span className="text-ink-600">{read(testResult, 'host')}</span><span className="font-mono text-ink-400">{read(testResult, 'latencyMs')}ms · {read(testResult, 'keys')} keys · {read(testResult, 'memory')}</span></span>
                        : <span className="text-rose-500">{read(testResult, 'error') ?? '测试失败'}</span>}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        {batchResults && batchResults.length > 0 && (
          <div className="mt-3 space-y-1.5 rounded-xl bg-white/[0.02] p-3 ring-1 ring-white/[0.06]">
            <p className="mb-2 text-xs font-medium text-ink-600">批量测试结果</p>
            {batchResults.map((row, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 text-xs">
                <Badge tone={row.ok ? 'success' : 'danger'}>{row.ok ? '可用' : '失败'}</Badge>
                <span className="text-ink-700">{row.name}</span>
                <span className="font-mono text-ink-400">{row.host} · {row.latencyMs}ms</span>
                {row.ok && <span className="font-mono text-ink-400">{row.keys} keys · {row.memory}</span>}
                {!row.ok && <span className="text-rose-500">{row.error}</span>}
              </div>
            ))}
          </div>
        )}
        {modal && <InstanceModal key={read(modal.instance, 'name') ?? 'new'} open instance={modal.instance} onClose={() => setModal(null)} onSaved={reload} onFlash={onFlash} />}
      </CardBody>
    </Card>
  )
}

/* ---------------- 集群配置 ---------------- */

function ConfigSection({ onFlash }) {
  const { loading, error, data, reload } = useAsyncData(() => adminService.getRedisConfig(), [])
  const [draft, setDraft] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(null)

  if (!loading && !error && data && draft === null) {
    const f = read(data, 'features') ?? {}
    const t = read(data, 'ttl') ?? {}
    setDraft({
      keyPrefix: read(data, 'keyPrefix', 'renti:'),
      timeoutSeconds: read(data, 'timeoutSeconds', 3),
      upstreamCache: read(f, 'upstreamCache', true),
      llmCache: read(f, 'llmCache', true),
      rateLimit: read(f, 'rateLimit', true),
      sessionCache: read(f, 'sessionCache', false),
      mapSeconds: read(t, 'mapSeconds', 86400),
      embeddingSeconds: read(t, 'embeddingSeconds', 86400),
      llmSeconds: read(t, 'llmSeconds', 3600),
    })
  }

  const setField = (k, v) => setDraft((p) => ({ ...p, [k]: v }))

  const handleSave = async () => {
    setSaving(true); setSaveError(null)
    try {
      const config = await adminService.getRedisConfig()
      await adminService.updateRedisConfig({
        instances: read(config, 'instances') ?? [],
        keyPrefix: draft.keyPrefix,
        timeoutSeconds: Number(draft.timeoutSeconds) || 3,
        features: { upstreamCache: Boolean(draft.upstreamCache), llmCache: Boolean(draft.llmCache), rateLimit: Boolean(draft.rateLimit), sessionCache: Boolean(draft.sessionCache) },
        ttl: { mapSeconds: Number(draft.mapSeconds) || 86400, embeddingSeconds: Number(draft.embeddingSeconds) || 86400, llmSeconds: Number(draft.llmSeconds) || 3600 },
      })
      onFlash?.('Redis 配置已保存，即时生效')
      reload()
    } catch (err) { setSaveError(err) }
    finally { setSaving(false) }
  }

  if (loading) return <LoadingBlock text="正在加载 Redis 配置…" className="py-8" />
  if (error) return <ErrorBar error={error} onRetry={reload} />

  return (
    <Card>
      <CardHeader title="集群配置" description="全局参数与功能开关（实例列表单独管理）"
        actions={<Button size="sm" loading={saving} onClick={handleSave} disabled={!draft}>保存配置</Button>} />
      <CardBody className="space-y-4">
        {saveError && <ErrorBar error={saveError} />}
        {draft && (<>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField label="键前缀" value={draft.keyPrefix} onChange={(e) => setField('keyPrefix', e.target.value)} placeholder="renti:" />
            <TextField label="命令超时（秒）" type="number" min="0.5" max="30" step="0.5" value={draft.timeoutSeconds} onChange={(e) => setField('timeoutSeconds', e.target.value)} />
          </div>
          <div>
            <p className="mb-2 text-xs font-medium text-ink-600">启用的功能</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {[['upstreamCache', '上游结果缓存（地图 POI / 通勤 / 查询向量）'], ['llmCache', 'LLM 确定性回答缓存（不含聊天）'], ['rateLimit', '限流与任务锁'], ['sessionCache', '会话热层（读 Redis、miss 回落 PG）']].map(([k, l]) => (
                <label key={k} className="flex items-center gap-2 text-sm text-ink-700">
                  <input type="checkbox" checked={Boolean(draft[k])} onChange={(e) => setField(k, e.target.checked)} className="h-4 w-4 rounded accent-brand-500" />{l}
                </label>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <TextField label="地图缓存 TTL（秒）" type="number" value={draft.mapSeconds} onChange={(e) => setField('mapSeconds', e.target.value)} />
            <TextField label="向量缓存 TTL（秒）" type="number" value={draft.embeddingSeconds} onChange={(e) => setField('embeddingSeconds', e.target.value)} />
            <TextField label="LLM 缓存 TTL（秒）" type="number" value={draft.llmSeconds} onChange={(e) => setField('llmSeconds', e.target.value)} />
          </div>
        </>)}
        <p className="text-xs leading-5 text-ink-400">Redis 是可失去的热层：某个实例挂掉，落在上面的 key 自动按未命中处理，业务回落 PG / 直连上游，只损性能不损功能。功能开关即时生效，无需重启。</p>
      </CardBody>
    </Card>
  )
}

/**
 * Redis 集群页面：独立菜单 → 状态卡 + 实例管理 + 集群配置。
 * 与 AdminGraphStorePage（图谱 Neo4j）对齐结构。
 */
function AdminRedisClusterPage() {
  const [flash, showFlash] = useFlash()

  return (
    <div className="space-y-6 animate-fade-up">
      <div>
        <h1 className="font-display text-xl uppercase tracking-wide">Redis 集群</h1>
        <p className="mt-1 text-sm text-crest/70">舵轮：缓存分片的配置、状态与连通性诊断</p>
      </div>
      <SuccessBar message={flash} />
      <StatusSection />
      <InstancePoolSection onFlash={showFlash} />
      <ConfigSection onFlash={showFlash} />
    </div>
  )
}

export default AdminRedisClusterPage