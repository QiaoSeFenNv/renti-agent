import { useState } from 'react'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx'
import { SelectField, TextField } from '../../components/ui/Input.jsx'
import SecretField from '../../features/admin/components/SecretField.jsx'
import { ErrorBar, SuccessBar } from '../../features/admin/components/Notice.jsx'
import { useAsyncData, useFlash } from '../../features/admin/hooks.js'
import { pick, read } from '../../features/admin/utils.js'
import apiClient from '../../services/apiClient.js'
import { adminService } from '../../services/adminService.js'

/**
 * 接口提供商：统一入口，五类外部接口按标签分组（LLM / 嵌入 / 重排 / 地图 / 搜索）。
 * 每类都是一条有序降级链，本页提供完整编辑器，保存后即时生效。
 */

/* ── 通用有序渠道编辑器（text / select / secret / number 字段） ── */
function PoolEditor({ rows, onChange, fields, empty }) {
  const move = (index, delta) => {
    const target = index + delta
    if (target < 0 || target >= rows.length) return
    const next = [...rows]
    ;[next[index], next[target]] = [next[target], next[index]]
    onChange(next)
  }
  const update = (index, key, value) => onChange(rows.map((r, i) => (i === index ? { ...r, [key]: value } : r)))
  const remove = (index) => onChange(rows.filter((_, i) => i !== index))

  return (
    <div className="space-y-3">
      {rows.length === 0 && <p className="py-2 text-xs text-ink-400">未配置渠道（空 = 该能力禁用）</p>}
      {rows.map((row, index) => (
        <div key={index} className="cel-ink bg-crest/5 p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <span className="font-mono text-sm font-medium text-ink-800">
              {row.name || row.model || row.url || `渠道 ${index + 1}`}
            </span>
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" disabled={index === 0} onClick={() => move(index, -1)}>上移</Button>
              <Button size="sm" variant="ghost" disabled={index === rows.length - 1} onClick={() => move(index, 1)}>下移</Button>
              <Button size="sm" variant="ghost" onClick={() => remove(index)}>删除</Button>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {fields.map((field) =>
              field.type === 'secret' ? (
                <SecretField key={field.key} label={field.label} value={row[field.key] || ''} onChange={(v) => update(index, field.key, v)} />
              ) : field.type === 'select' ? (
                <SelectField key={field.key} label={field.label} value={row[field.key] || field.default || ''} onChange={(e) => update(index, field.key, e.target.value)}>
                  {field.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </SelectField>
              ) : (
                <TextField key={field.key} label={field.label} type={field.type === 'number' ? 'number' : 'text'} value={row[field.key] ?? ''} onChange={(e) => update(index, field.key, e.target.value)} />
              ),
            )}
          </div>
        </div>
      ))}
      <Button size="sm" variant="secondary" onClick={() => onChange([...rows, { ...empty }])}>+ 添加渠道</Button>
    </div>
  )
}

const LLM_FIELDS = [
  { key: 'name', label: '名称', type: 'text' },
  { key: 'provider', label: '协议', type: 'select', default: 'openai', options: [
    { value: 'openai', label: 'openai（OpenAI 兼容）' },
    { value: 'anthropic', label: 'anthropic' },
    { value: 'gemini', label: 'gemini（Google Gemini）' },
    { value: 'azure', label: 'azure（Azure OpenAI）' },
    { value: 'ollama', label: 'ollama（本地，无需 Key）' },
  ] },
  { key: 'baseUrl', label: 'Base URL', type: 'text' },
  { key: 'chatModel', label: '模型名', type: 'text' },
  { key: 'apiKey', label: 'API Key', type: 'secret' },
  { key: 'timeoutSeconds', label: '超时（秒）', type: 'number' },
]
const EMBEDDING_FIELDS = [
  { key: 'kind', label: '类型', type: 'select', default: 'openai', options: [{ value: 'jina', label: 'jina' }, { value: 'openai', label: 'openai 兼容' }] },
  { key: 'url', label: 'URL', type: 'text' },
  { key: 'model', label: '模型', type: 'text' },
  { key: 'apiKey', label: 'API Key', type: 'secret' },
]
const RERANK_FIELDS = [
  { key: 'url', label: 'URL', type: 'text' },
  { key: 'model', label: '模型', type: 'text' },
  { key: 'apiKey', label: 'API Key', type: 'secret' },
]
const SEARCH_FIELDS = [
  { key: 'name', label: '名称', type: 'text' },
  { key: 'provider', label: 'Provider', type: 'select', default: 'langsearch', options: [{ value: 'langsearch', label: 'langsearch（免费）' }, { value: 'tavily', label: 'tavily（有额度）' }] },
  { key: 'apiKey', label: 'API Key', type: 'secret' },
  { key: 'endpoint', label: '端点', type: 'text' },
  { key: 'monthlyQuota', label: '月配额', type: 'number' },
]

const TABS = [
  { key: 'llm', label: 'LLM', desc: '大模型配置池（有序降级，前一个失败自动切下一个）' },
  { key: 'embedding', label: '嵌入', desc: '向量化渠道（链式降级）' },
  { key: 'rerank', label: '重排', desc: '重排序渠道' },
  { key: 'map', label: '地图', desc: '地理编码 / POI / 通勤（按序调用，前一家失败自动降级）' },
  { key: 'search', label: '搜索', desc: '联网查询引擎（同 URL 多 key 轮询分摊额度）' },
]

function AdminProvidersPage() {
  const [tab, setTab] = useState('llm')
  const [flash, showFlash] = useFlash()
  const [saveError, setSaveError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState('')   // 'llm' | 'embedding' | 'rerank' | 'map' | 'search'
  const [testResult, setTestResult] = useState(null)
  const [testErr, setTestErr] = useState(null)

  const { data: integrations, reload: reloadIntegrations } = useAsyncData(() => adminService.getIntegrationsConfig(), [])
  const { data: rag, reload: reloadRag } = useAsyncData(() => adminService.getRagConfig(), [])
  const { data: mapData, reload: reloadMap } = useAsyncData(() => apiClient.get('/api/admin/map-providers'), [])

  // 本地草稿
  const [llmDraft, setLlmDraft] = useState(null)
  const [embDraft, setEmbDraft] = useState(null)
  const [rerankDraft, setRerankDraft] = useState(null)
  const [searchDraft, setSearchDraft] = useState(null)
  const [mapDraft, setMapDraft] = useState(null)
  const [mapKeys, setMapKeys] = useState({})

  const llmProviders = llmDraft ?? (Array.isArray(read(integrations?.llm, 'providers')) ? integrations.llm.providers : [])
  const embeddingProviders = embDraft ?? (Array.isArray(read(rag, 'embeddingProviders')) ? rag.embeddingProviders : [])
  const rerankProviders = rerankDraft ?? (Array.isArray(read(rag, 'rerankProviders')) ? rag.rerankProviders : [])
  const searchEngines = searchDraft ?? (Array.isArray(read(integrations?.search, 'engines')) ? integrations.search.engines : [])
  const mapProviders = mapDraft ?? (Array.isArray(mapData?.providers) ? mapData.providers : [])

  const saveLlm = async () => {
    setSaving(true); setSaveError(null)
    try {
      await adminService.updateIntegrationsConfig({ llm: { providers: llmProviders.map((r) => ({ ...r, timeoutSeconds: Number(r.timeoutSeconds) || 30 })) } })
      showFlash('LLM 配置池已保存'); setLlmDraft(null); reloadIntegrations()
    } catch (e) { setSaveError(e) } finally { setSaving(false) }
  }
  const saveSearch = async () => {
    setSaving(true); setSaveError(null)
    try {
      await adminService.updateIntegrationsConfig({ search: { engines: searchEngines.map((r) => ({ ...r, monthlyQuota: Number(r.monthlyQuota) || 0 })) } })
      showFlash('搜索引擎已保存'); setSearchDraft(null); reloadIntegrations()
    } catch (e) { setSaveError(e) } finally { setSaving(false) }
  }
  const saveEmbedding = async () => {
    setSaving(true); setSaveError(null)
    try {
      await adminService.updateRagConfig({ embeddingProviders })
      showFlash('嵌入渠道已保存'); setEmbDraft(null); reloadRag()
    } catch (e) { setSaveError(e) } finally { setSaving(false) }
  }
  const saveRerank = async () => {
    setSaving(true); setSaveError(null)
    try {
      await adminService.updateRagConfig({ rerankProviders })
      showFlash('重排渠道已保存'); setRerankDraft(null); reloadRag()
    } catch (e) { setSaveError(e) } finally { setSaving(false) }
  }
  const saveMap = async () => {
    setSaving(true); setSaveError(null)
    try {
      await apiClient.put('/api/admin/map-providers', {
        order: mapProviders.map((r) => r.name),
        enabled: Object.fromEntries(mapProviders.map((r) => [r.name, Boolean(r.enabled)])),
        keys: Object.fromEntries(Object.entries(mapKeys).map(([k, v]) => [k, String(v || '').trim()]).filter(([, v]) => v !== '')),
      })
      showFlash('地图提供商已保存并即时生效'); setMapDraft(null); setMapKeys({}); reloadMap()
    } catch (e) { setSaveError(e) } finally { setSaving(false) }
  }

  const saveHandlers = { llm: saveLlm, embedding: saveEmbedding, rerank: saveRerank, map: saveMap, search: saveSearch }
  const active = TABS.find((c) => c.key === tab)

  // 各能力测试方法
  const testHandlers = {
    llm: adminService.testLlmPool,
    embedding: adminService.testEmbedding,
    rerank: adminService.testRerank,
    search: adminService.testSearch,
    map: adminService.testMap,
  }
  const handleTest = async () => {
    setTesting(tab)
    setTestResult(null)
    setTestErr(null)
    try {
      const res = await testHandlers[tab]()
      setTestResult(res)
    } catch (e) {
      setTestErr(e)
    } finally {
      setTesting('')
    }
  }
  // 测试结果行渲染（LLM/嵌入/重排/搜索都返回 {results:[...]}）
  const testLines = pick(testResult, 'results') ?? []

  const toggleMap = (name) => setMapDraft(mapProviders.map((r) => (r.name === name ? { ...r, enabled: !r.enabled } : r)))
  const moveMap = (index, delta) => {
    const target = index + delta
    if (target < 0 || target >= mapProviders.length) return
    const next = mapProviders.slice()
    ;[next[index], next[target]] = [next[target], next[index]]
    setMapDraft(next)
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-xl uppercase tracking-wide">接口提供商</h1>
        <p className="mt-1 text-sm text-crest/70">五类外部接口统一纳管，每条都是一条有序降级链</p>
      </div>

      <div className="flex flex-wrap gap-2">
        {TABS.map((cap) => (
          <button
            key={cap.key}
            type="button"
            onClick={() => setTab(cap.key)}
            className={[
              'cel-ink px-3 py-1.5 font-mono text-xs uppercase tracking-wide transition',
              tab === cap.key ? 'bg-mid text-foam' : 'bg-abyss text-foam hover:bg-mid',
            ].join(' ')}
          >
            {cap.label}
          </button>
        ))}
      </div>

      <SuccessBar message={flash} />
      {saveError && <ErrorBar error={saveError} />}

      <Card>
        <CardHeader
          title={active.label}
          description={active.desc}
          actions={
            <div className="flex gap-2">
              <Button size="sm" loading={saving} onClick={saveHandlers[tab]}>保存配置</Button>
              <Button size="sm" variant="secondary" loading={testing === tab} onClick={handleTest}>测试连通</Button>
            </div>
          }
        />
        <CardBody>
          {tab === 'llm' && <PoolEditor rows={llmProviders} onChange={setLlmDraft} fields={LLM_FIELDS} empty={{ name: '', provider: 'openai', baseUrl: '', chatModel: '', apiKey: '', enabled: true, timeoutSeconds: 30 }} />}
          {tab === 'embedding' && <PoolEditor rows={embeddingProviders} onChange={setEmbDraft} fields={EMBEDDING_FIELDS} empty={{ kind: 'openai', url: '', apiKey: '', model: '' }} />}
          {tab === 'rerank' && <PoolEditor rows={rerankProviders} onChange={setRerankDraft} fields={RERANK_FIELDS} empty={{ url: '', apiKey: '', model: '' }} />}
          {tab === 'search' && <PoolEditor rows={searchEngines} onChange={setSearchDraft} fields={SEARCH_FIELDS} empty={{ name: '', provider: 'langsearch', apiKey: '', endpoint: '', enabled: true, monthlyQuota: 0 }} />}
          {tab === 'map' && (
            <div className="space-y-3">
              {mapProviders.length === 0 && <p className="py-2 text-xs text-ink-400">暂无提供商</p>}
              {mapProviders.map((row, index) => (
                <div key={row.name} className="cel-ink bg-crest/5 p-4">
                  <div className="mb-2 flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-2 text-sm font-medium text-ink-800">
                      <input type="checkbox" checked={Boolean(row.enabled)} onChange={() => toggleMap(row.name)} className="accent-track" />
                      <span className="font-mono">#{index + 1}</span> {row.label}
                    </label>
                    <span className="ml-auto flex gap-1">
                      <Button size="sm" variant="ghost" disabled={index === 0} onClick={() => moveMap(index, -1)}>上移</Button>
                      <Button size="sm" variant="ghost" disabled={index === mapProviders.length - 1} onClick={() => moveMap(index, 1)}>下移</Button>
                    </span>
                  </div>
                  <SecretField
                    label={`服务端 Key${row.keyMasked ? `（当前 ${row.keyMasked}）` : '（当前未配置）'}`}
                    value={mapKeys[row.name] ?? ''}
                    onChange={(v) => setMapKeys((prev) => ({ ...prev, [row.name]: v }))}
                    placeholder="留空则不修改；填 - 表示清空并回落 .env"
                  />
                </div>
              ))}
            </div>
          )}

          {/* 测试结果区 */}
          {testErr && <ErrorBar error={testErr} className="mt-4" />}
          {testResult && (
            <div className="mt-4 space-y-1.5 rounded-xl bg-white/[0.02] p-3 ring-1 ring-white/[0.06]">
              <p className="mb-2 text-xs font-medium text-ink-600">{read(testResult, 'summary')}</p>
              {testLines.length === 0 && <p className="text-xs text-ink-400">未配置渠道。</p>}
              {testLines.map((row, index) => (
                <div key={index} className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge tone={row.ok ? 'success' : 'danger'}>{row.ok ? '可用' : '失败'}</Badge>
                  <span className="text-ink-700">{row.name ?? row.model ?? row.url ?? '渠道'}</span>
                  {(row.dimensions != null) && <span className="font-mono text-ink-400">dim={row.dimensions}</span>}
                  {(row.scores != null) && <span className="font-mono text-ink-400">{row.scores} score</span>}
                  {(row.source != null) && <span className="font-mono text-ink-400">{row.source}</span>}
                  <span className="font-mono text-ink-400">{row.latencyMs}ms</span>
                  {row.chatModel && <span className="font-mono text-ink-400">{row.chatModel}</span>}
                  {!row.ok && <span className="text-rose-500">{row.error ?? row.message ?? ''}</span>}
                </div>
              ))}
            </div>
          )}
        </CardBody>
      </Card>
    </div>
  )
}

export default AdminProvidersPage
