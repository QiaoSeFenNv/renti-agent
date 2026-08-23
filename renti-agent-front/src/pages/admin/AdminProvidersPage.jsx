import { useState, useEffect } from 'react'
import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx'
import { SelectField, TextField } from '../../components/ui/Input.jsx'
import SecretField from '../../features/admin/components/SecretField.jsx'
import { ErrorBar, SuccessBar } from '../../features/admin/components/Notice.jsx'
import { LoadingBlock } from '../../components/ui/Feedback.jsx'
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
                <SecretField key={field.key} label={field.label} value={row[field.key] || ''} onChange={(v) => update(index, field.key, v)} configured={Boolean(row[field.key])} />
              ) : field.type === 'select' ? (
                <SelectField key={field.key} label={field.label} value={row[field.key] ?? field.default ?? ''} onChange={(e) => update(index, field.key, e.target.value)}>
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
    { value: 'openai', label: 'OpenAI Chat Completions' },
    { value: 'openai-responses', label: 'OpenAI Responses API' },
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

/** 常见厂家预设（与个人 LLM 页 / 后端 UserSettingsService.LLM_VENDORS 对齐） */
const LLM_VENDORS = [
  { value: 'deepseek', label: 'DeepSeek', provider: 'openai', baseUrl: 'https://api.deepseek.com', models: ['deepseek-chat', 'deepseek-reasoner'] },
  { value: 'qwen', label: '通义千问', provider: 'openai', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode', models: ['qwen-plus', 'qwen-turbo', 'qwen-max'] },
  { value: 'zhipu', label: '智谱清言', provider: 'openai', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', models: ['glm-4-plus', 'glm-4-flash', 'glm-4-air'] },
  { value: 'kimi', label: 'Kimi 月之暗面', provider: 'openai', baseUrl: 'https://api.moonshot.cn', models: ['moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k'] },
  { value: 'doubao', label: '豆包火山方舟', provider: 'openai', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', models: ['doubao-pro-32k', 'doubao-lite-32k'] },
  { value: 'siliconflow', label: '硅基流动', provider: 'openai', baseUrl: 'https://api.siliconflow.cn/v1', models: ['Qwen/Qwen2.5-7B-Instruct', 'deepseek-ai/DeepSeek-V3'] },
  { value: 'openai', label: 'OpenAI', provider: 'openai', baseUrl: 'https://api.openai.com/v1', models: ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1'] },
  { value: 'anthropic', label: 'Anthropic Claude', provider: 'anthropic', baseUrl: 'https://api.anthropic.com', models: ['claude-sonnet-4-5', 'claude-opus-4-1', 'claude-haiku-4-5'] },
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
const VISION_FIELDS = [
  { key: 'name', label: '名称', type: 'text' },
  { key: 'baseUrl', label: 'Base URL（OpenAI 兼容）', type: 'text' },
  { key: 'model', label: '模型名', type: 'text' },
  { key: 'apiKey', label: 'API Key', type: 'secret' },
  { key: 'timeoutSeconds', label: '超时（秒）', type: 'number' },
]
const TURNSTILE_FIELDS = [
  { key: 'name', label: '名称', type: 'text' },
  { key: 'siteKey', label: 'Site Key（公开密钥，前端嵌入用）', type: 'text' },
  { key: 'secretKey', label: 'Secret Key（私有密钥，后端校验用）', type: 'secret' },
]

const TABS = [
  { key: 'llm', label: 'LLM', desc: '大模型配置池（有序降级，前一个失败自动切下一个）' },
  { key: 'embedding', label: '嵌入', desc: '向量化渠道（链式降级）' },
  { key: 'rerank', label: '重排', desc: '重排序渠道' },
  { key: 'map', label: '地图', desc: '地理编码 / POI / 通勤（按序调用，前一家失败自动降级）' },
  { key: 'search', label: '搜索', desc: '联网查询引擎（同 URL 多 key 轮询分摊额度）' },
  { key: 'vision', label: '识图', desc: '房源截图识别号池（有序降级，额度用尽自动切下一个号；base64 直传不落盘）' },
  { key: 'turnstile', label: '人机校验', desc: 'hCaptcha/Turnstile 号池，第一个启用的生效；号池空 = 关闭人机校验' },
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
  // LLM 模式：常见厂家（点商家胶囊追加降级链）/ 自定义（PoolEditor 全字段手填）
  const [llmMode, setLlmMode] = useState('vendor')
  const [embDraft, setEmbDraft] = useState(null)
  const [modelTagDraft, setModelTagDraft] = useState(null)
  const [rerankDraft, setRerankDraft] = useState(null)
  const [searchDraft, setSearchDraft] = useState(null)
  const [mapDraft, setMapDraft] = useState(null)
  const [visionDraft, setVisionDraft] = useState(null)
  const [turnstileDraft, setTurnstileDraft] = useState(null)
  const [mapKeys, setMapKeys] = useState({})

  const llmProviders = llmDraft ?? (Array.isArray(read(integrations?.llm, 'providers')) ? integrations.llm.providers : [])
  const embeddingProviders = embDraft ?? (Array.isArray(read(rag, 'embeddingProviders')) ? rag.embeddingProviders : [])
  const embeddingModelTag = modelTagDraft ?? String(read(rag, 'embeddingModelTag') ?? '')
  const rerankProviders = rerankDraft ?? (Array.isArray(read(rag, 'rerankProviders')) ? rag.rerankProviders : [])
  const searchEngines = searchDraft ?? (Array.isArray(read(integrations?.search, 'engines')) ? integrations.search.engines : [])
  const visionProviders = visionDraft ?? (Array.isArray(read(integrations?.vision, 'providers')) ? integrations.vision.providers : [])
  const turnstileProviders = turnstileDraft ?? (Array.isArray(read(integrations?.turnstile, 'providers')) ? integrations.turnstile.providers : [])
  const mapProviders = mapDraft ?? (Array.isArray(mapData?.providers) ? mapData.providers : [])

  // 地图数据加载后，用实际 key 原文预填 mapKeys 草稿（仅首次）——号池形态预填为数组
  useEffect(() => {
    if (mapData?.providers && Object.keys(mapKeys).length === 0) {
      const initial = {}
      mapData.providers.forEach((row) => {
        if (Array.isArray(row.keysList) && row.keysList.length > 0) initial[row.name] = row.keysList
        else if (row.key) initial[row.name] = [row.key]
      })
      if (Object.keys(initial).length > 0) setMapKeys(initial)
    }
  }, [mapData])

  /** 常见厂家模式：点商家胶囊把该厂家作为一条渠道追加进降级链（带出协议/BaseURL/模型，只待填 Key） */
  const addVendorChannel = (vendor) => {
    const next = [...llmProviders, {
      name: vendor.label,
      vendor: vendor.value,
      provider: vendor.provider,
      baseUrl: vendor.baseUrl,
      chatModel: vendor.models?.[0] ?? '',
      apiKey: '',
      enabled: true,
      timeoutSeconds: 30,
    }]
    setLlmDraft(next)
  }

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
  const saveVision = async () => {
    setSaving(true); setSaveError(null)
    try {
      await adminService.updateIntegrationsConfig({ vision: { providers: visionProviders.map((r) => ({ ...r, enabled: r.enabled !== false, timeoutSeconds: Number(r.timeoutSeconds) || 30 })) } })
      showFlash('识图号池已保存，即时生效'); setVisionDraft(null); reloadIntegrations()
    } catch (e) { setSaveError(e) } finally { setSaving(false) }
  }
  const saveTurnstile = async () => {
    setSaving(true); setSaveError(null)
    try {
      await adminService.updateIntegrationsConfig({ turnstile: { providers: turnstileProviders.map((r) => ({ ...r, enabled: r.enabled !== false })) } })
      showFlash('人机校验号池已保存，即时生效'); setTurnstileDraft(null); reloadIntegrations()
    } catch (e) { setSaveError(e) } finally { setSaving(false) }
  }
  const saveEmbedding = async () => {
    setSaving(true); setSaveError(null)
    try {
      await adminService.updateRagConfig({ embeddingProviders, embeddingModelTag: embeddingModelTag })
      showFlash('嵌入渠道已保存'); setEmbDraft(null); setModelTagDraft(null); reloadRag()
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
        keys: Object.fromEntries(Object.entries(mapKeys)
          .map(([k, v]) => [k, Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : String(v || '').trim()])
          .filter(([, v]) => (Array.isArray(v) ? v.length > 0 : v !== ''))),
      })
      showFlash('地图提供商已保存并即时生效'); setMapDraft(null); setMapKeys({}); reloadMap()
    } catch (e) { setSaveError(e) } finally { setSaving(false) }
  }

  const saveHandlers = { llm: saveLlm, embedding: saveEmbedding, rerank: saveRerank, map: saveMap, search: saveSearch, vision: saveVision, turnstile: saveTurnstile }
  const active = TABS.find((c) => c.key === tab)

  // 各能力测试方法
  const testHandlers = {
    llm: adminService.testLlmPool,
    embedding: adminService.testEmbedding,
    rerank: adminService.testRerank,
    search: adminService.testSearch,
    map: adminService.testMap,
    vision: adminService.testVision,
  }
  // 测试命中检索链路阶段：llm→意图理解/摘要，rerank→排序，map→定位，
  // embedding→召回（向量化是召回链路的一部分）。
  // 未测试的阶段保持 idle（白色），搜索结果不计入阶段状态。
  const STAGE_KEYS = {
    llm: ['intent', 'summary'],
    embedding: ['recall'],
    rerank: ['rank'],
    map: ['locate'],
  }
  const handleTest = async () => {
    if (!testHandlers[tab]) return
    setTesting(tab)
    setTestResult(null)
    setTestErr(null)
    try {
      const res = await testHandlers[tab]()
      setTestResult(res)
      // 把本次测试结果对应到检索链路阶段并持久化（不做自动探活，避免浪费额度）
      const keys = STAGE_KEYS[tab] ?? []
      const rows = pick(res, 'results') ?? []
      if (keys.length > 0 && rows.length > 0) {
        const okCount = rows.filter((r) => r.ok).length
        const stageUpdates = Object.fromEntries(keys.map((key) => [
          key, okCount === rows.length ? 'ok' : okCount > 0 ? 'warn' : 'error',
        ]))
        adminService.updatePipelineStatus(stageUpdates).catch(() => {})
      }
    } catch (e) {
      setTestErr(e)
      // 整个测试请求失败：对应阶段标记为异常
      const keys = STAGE_KEYS[tab] ?? []
      if (keys.length > 0) {
        adminService.updatePipelineStatus(Object.fromEntries(keys.map((key) => [key, 'error']))).catch(() => {})
      }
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
          {tab === 'llm' && (
            <div className="space-y-4">
              {/* 模式 toggle：常见厂家 / 自定义 */}
              <div className="inline-flex gap-1 rounded-lg bg-surface p-1" role="group" aria-label="LLM 渠道来源">
                {[
                  { value: 'vendor', label: '常见厂家' },
                  { value: 'custom', label: '自定义' },
                ].map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setLlmMode(option.value)}
                    aria-pressed={llmMode === option.value}
                    className={[
                      'cel-chip rounded-md px-3 py-1 text-xs font-medium transition',
                      llmMode === option.value ? 'cel-chip-active' : 'cel-chip-idle',
                    ].join(' ')}
                  >
                    {option.label}
                  </button>
                ))}
              </div>

              {llmMode === 'vendor' ? (
                <>
                  {/* 商家胶囊：点即追加该厂家为一条降级渠道 */}
                  <div>
                    <p className="mb-2 text-xs text-ink-500">点击厂家追加到降级链，自动带出协议 / Base URL / 模型，只需填 API Key</p>
                    <div className="flex flex-wrap gap-2">
                      {LLM_VENDORS.map((v) => (
                        <button
                          key={v.value}
                          type="button"
                          onClick={() => addVendorChannel(v)}
                          className="cel-chip cel-chip-idle rounded-md px-3 py-1.5 text-xs font-medium transition"
                        >
                          + {v.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {/* 降级链：vendor 渠道走精简编辑（协议/BaseURL/模型只读，Key 可填，可拖序/删） */}
                  <PoolEditor
                    rows={llmProviders}
                    onChange={setLlmDraft}
                    fields={[
                      { key: 'name', label: '名称', type: 'text' },
                      { key: 'provider', label: '协议', type: 'select', default: 'openai', options: [
                        { value: 'openai', label: 'OpenAI Chat Completions' },
                        { value: 'openai-responses', label: 'OpenAI Responses API' },
                        { value: 'anthropic', label: 'anthropic' },
                        { value: 'gemini', label: 'gemini（Google Gemini）' },
                        { value: 'azure', label: 'azure（Azure OpenAI）' },
                        { value: 'ollama', label: 'ollama（本地，无需 Key）' },
                      ] },
                      { key: 'baseUrl', label: 'Base URL', type: 'text' },
                      { key: 'chatModel', label: '模型名', type: 'text' },
                      { key: 'apiKey', label: 'API Key', type: 'secret' },
                      { key: 'timeoutSeconds', label: '超时（秒）', type: 'number' },
                    ]}
                    empty={{ name: '', provider: 'openai', baseUrl: '', chatModel: '', apiKey: '', enabled: true, timeoutSeconds: 30 }}
                  />
                </>
              ) : (
                <PoolEditor rows={llmProviders} onChange={setLlmDraft} fields={LLM_FIELDS} empty={{ name: '', provider: 'openai', baseUrl: '', chatModel: '', apiKey: '', enabled: true, timeoutSeconds: 30 }} />
              )}
            </div>
          )}
          {tab === 'embedding' && (
            <div className="space-y-3">
              <PoolEditor rows={embeddingProviders} onChange={setEmbDraft} fields={EMBEDDING_FIELDS} empty={{ kind: 'openai', url: '', apiKey: '', model: '' }} />
              <div className="rounded-xl bg-ink-50 p-4">
                <TextField
                  label="库内向量模型标识（embeddingModelTag）"
                  value={embeddingModelTag}
                  onChange={(e) => setModelTagDraft(e.target.value)}
                  placeholder="向量库现有数据是用哪个模型生成的，照抄上方渠道的「模型」名"
                />
                <p className="mt-2 text-xs leading-5 text-ink-500">
                  检索时「模型」与此标识不一致的渠道会被直接跳过，避免查询向量与库存向量跨模型错位导致搜索结果静默劣化。
                  <span className="font-medium">换嵌入模型必须先全量重建向量库，再把此处改成新模型名。</span>
                  留空表示不检查（不推荐）。
                </p>
                {(embeddingProviders || []).some((prov) => (prov.model || '').trim() && (prov.model || '').trim().toLowerCase() !== embeddingModelTag.trim().toLowerCase()) && (
                  <p className="mt-2 rounded-lg bg-rose-500/10 px-3 py-2 text-xs leading-5 text-rose-700">
                    ⚠ 有渠道的「模型」与上方标识不一致——这些渠道在检索时将被跳过。若刚换了新模型，请确认向量库已按新模型全量重建后再填写。
                  </p>
                )}
              </div>
            </div>
          )}
          {tab === 'rerank' && <PoolEditor rows={rerankProviders} onChange={setRerankDraft} fields={RERANK_FIELDS} empty={{ url: '', apiKey: '', model: '' }} />}
          {tab === 'search' && <PoolEditor rows={searchEngines} onChange={setSearchDraft} fields={SEARCH_FIELDS} empty={{ name: '', provider: 'langsearch', apiKey: '', endpoint: '', enabled: true, monthlyQuota: 0 }} />}
          {tab === 'vision' && <PoolEditor rows={visionProviders} onChange={setVisionDraft} fields={VISION_FIELDS} empty={{ name: '', provider: 'openai', baseUrl: 'https://apihub.agnes-ai.com/v1', model: 'agnes-image-20-flash', apiKey: '', enabled: true, timeoutSeconds: 30 }} />}
          {tab === 'turnstile' && <PoolEditor rows={turnstileProviders} onChange={setTurnstileDraft} fields={TURNSTILE_FIELDS} empty={{ name: '', siteKey: '', secretKey: '', enabled: true }} />}
          {tab === 'map' && (
            <div className="space-y-3">
              {mapProviders.length === 0 && <p className="py-2 text-xs text-ink-400">暂无提供商</p>}
              {mapProviders.map((row, index) => (
                <MapProviderKeysEditor key={row.name} row={row} index={index} values={mapKeys} onChange={setMapKeys} onToggle={() => toggleMap(row.name)} onMove={moveMap} total={mapProviders.length} />
              ))}
              {/* 天地图瓦片 Key 池 */}
              <TileKeyPoolSection />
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

/** 地图供应商服务端 Key 号池编辑器：多行输入，每行一个 Key，按行序调用 429/失效自动切下一把 */
function MapProviderKeysEditor({ row, index, values, onChange, onToggle, onMove, total }) {
  const [text, setText] = useState(() => {
    const val = values[row.name]
    return Array.isArray(val) ? val.join('\n') : String(val || '')
  })

  // 依赖 values 变化时同步本地文本（外部 reload 回填）
  useEffect(() => {
    const val = values[row.name]
    const next = Array.isArray(val) ? val.join('\n') : String(val || '')
    if (next !== text) setText(next)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values])

  const update = (nextText) => {
    setText(nextText)
    // 保留末尾空行（回车后未输入下一把 key 时不被吃掉），保存时由后端过滤空值
    const keys = nextText.split('\n').map((k) => k.trim())
    onChange((prev) => ({ ...prev, [row.name]: keys }))
  }

  return (
    <div className="cel-ink bg-crest/5 p-4">
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm font-medium text-ink-800">
          <input type="checkbox" checked={Boolean(row.enabled)} onChange={onToggle} className="accent-track" />
          <span className="font-mono">#{index + 1}</span> {row.label}
        </label>
        <span className="ml-auto flex gap-1">
          <Button size="sm" variant="ghost" disabled={index === 0} onClick={() => onMove(index, -1)}>上移</Button>
          <Button size="sm" variant="ghost" disabled={index === total - 1} onClick={() => onMove(index, 1)}>下移</Button>
        </span>
      </div>
      {row.keyPoolSize > 0 && <Badge tone={row.keyConfigured ? 'success' : 'warning'}>号池 {row.keyPoolSize} 把</Badge>}
      {row.keyConfigured ? <Badge tone="success">Key 已配置</Badge> : <Badge tone="warning">Key 未配置</Badge>}
      <label className="mb-1 mt-2 block text-xs text-ink-500">服务端 Key 号池（每行一个 Key，按行序调用，429/失效自动切下一把；全部失效才降级到下一家）</label>
      <textarea
        value={text}
        onChange={(e) => update(e.target.value)}
        rows={Math.max(2, Math.min(text.split('\n').length + 1, 6))}
        placeholder="每行输入一个服务端 Key"
        className="w-full rounded-lg bg-white/[0.03] px-3 py-2 font-mono text-xs text-ink-900 ring-1 ring-white/10 focus:outline-none focus:ring-brand-500 scrollbar-thin"
        spellCheck="false"
      />
    </div>
  )
}

/** 天地图瓦片 Key 池管理：多行输入，每行一个 Key，多个 Key 分摊前端瓦片 QPS 避免 429 */
function TileKeyPoolSection() {
  const [flash, showFlash] = useFlash()
  const { loading, error, data, reload } = useAsyncData(() => apiClient.get('/api/admin/map-providers/tile-keys'), [])
  const [keysText, setKeysText] = useState('')
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)

  // 初始化时把后端 keys 填入文本框（仅首次）
  useEffect(() => {
    if (data?.keys && !dirty) {
      setKeysText(Array.isArray(data.keys) ? data.keys.join('\n') : '')
    }
  }, [data, dirty])

  const save = async () => {
    if (saving) return
    setSaving(true)
    try {
      const keys = keysText.split('\n').map((k) => k.trim()).filter(Boolean)
      const result = await apiClient.put('/api/admin/map-providers/tile-keys', { keys })
      if (result?.ok === false) throw new Error(result?.summary || '保存失败')
      setDirty(false)
      showFlash(`已保存 ${keys.length} 个天地图瓦片 Key。`)
      reload()
    } catch (err) {
      showFlash(err?.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mt-4 rounded-xl bg-white/[0.03] p-4 ring-1 ring-white/[0.06]">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium text-ink-800">天地图瓦片 Key 池</p>
          <p className="mt-0.5 text-xs text-ink-500">每行一个 Key，前端启动时随机取一个，多个 Key 分摊用户 QPS 避免 429。池为空时回落 VITE_TIANDITU_WEB_KEY。</p>
        </div>
        <Button size="sm" loading={saving} disabled={!dirty || saving} onClick={save}>保存</Button>
      </div>
      {flash && <p className="mb-2 text-xs text-emerald-600">{flash}</p>}
      {error && <ErrorBar error={error} onRetry={reload} />}
      {loading && <LoadingBlock text="正在加载 Key 池…" className="py-4" />}
      {!loading && !error && (
        <div className="space-y-2">
          <p className="text-xs text-ink-400">
            当前池大小：<Badge tone="brand">{data?.poolSize ?? 0}</Badge>
            {data?.keysMasked?.length > 0 && <span className="ml-2 font-mono">{data.keysMasked.join(', ')}</span>}
          </p>
          <textarea
            value={keysText}
            onChange={(e) => { setKeysText(e.target.value); setDirty(true) }}
            placeholder={'每行输入一个天地图 Web Key\n例如 abc123def456...'}
            rows={4}
            className="w-full rounded-lg bg-white/[0.03] px-3 py-2 font-mono text-xs text-ink-900 ring-1 ring-white/10 focus:outline-none focus:ring-brand-500 scrollbar-thin"
            spellCheck="false"
          />
        </div>
      )}
    </div>
  )
}

export default AdminProvidersPage
