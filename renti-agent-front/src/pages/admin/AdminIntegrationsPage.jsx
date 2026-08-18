import { useState } from 'react'

import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx'
import { SelectField, TextField } from '../../components/ui/Input.jsx'
import { LoadingBlock } from '../../components/ui/Feedback.jsx'
import { ErrorBar, SuccessBar } from '../../features/admin/components/Notice.jsx'
import SecretField from '../../features/admin/components/SecretField.jsx'
import { useAsyncData, useFlash } from '../../features/admin/hooks.js'
import { pick, read } from '../../features/admin/utils.js'
import { adminService } from '../../services/adminService.js'

/** 折叠分区容器 */
function Section({ title, description, defaultOpen = true, children }) {
  return (
    <details className="group rounded-2xl bg-surface shadow-card ring-1 ring-white/[0.06]" open={defaultOpen}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4">
        <div>
          <h3 className="text-sm font-semibold text-ink-900">{title}</h3>
          {description && <p className="mt-0.5 text-xs text-ink-500">{description}</p>}
        </div>
        <svg
          className="h-4 w-4 shrink-0 text-ink-400 transition-transform group-open:rotate-180"
          viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </summary>
      <div className="border-t border-white/[0.06] px-5 py-4">{children}</div>
    </details>
  )
}

/** 空白搜索引擎 */
const emptySearchEngine = () => ({ name: '', provider: 'langsearch', apiKey: '', endpoint: '', enabled: true, monthlyQuota: 0 })

/** 搜索引擎编辑器：并发调用各家、LLM 综合判断；空表 = 禁用搜索工具 */
function SearchEnginePool({ rows, onChange }) {
  const update = (index, key, value) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, [key]: value } : row)))
  const remove = (index) => onChange(rows.filter((_, i) => i !== index))

  return (
    <div className="space-y-3">
      {rows.length === 0 && (
        <p className="text-xs text-ink-400">
          未配置引擎 = 聊天页「联网查询」开关不会生效（LLM 看不到 web_search 工具）。
        </p>
      )}
      {rows.map((row, index) => (
        <div key={index} className="rounded-xl bg-white/[0.02] p-4 ring-1 ring-white/[0.06]">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Badge tone={row.enabled === false ? 'muted' : 'success'}>引擎 {index + 1}</Badge>
              <span className="text-sm font-medium text-ink-800">{row.name || row.provider || '未命名'}</span>
            </div>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1.5 text-xs text-ink-600">
                <input type="checkbox" checked={row.enabled !== false} onChange={(e) => update(index, 'enabled', e.target.checked)} className="h-4 w-4 rounded accent-brand-500" />
                启用
              </label>
              <Button size="sm" variant="ghost" onClick={() => remove(index)}>删除</Button>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField label="名称" value={row.name} onChange={(e) => update(index, 'name', e.target.value)} placeholder="tavily-main" />
            <SelectField label="Provider" value={row.provider} onChange={(e) => update(index, 'provider', e.target.value)}>
              <option value="langsearch">langsearch（免费）</option>
              <option value="tavily">tavily（有额度）</option>
            </SelectField>
            <SecretField label="API Key" value={row.apiKey} onChange={(v) => update(index, 'apiKey', v)} />
            <TextField label="端点（留空用默认）" value={row.endpoint} onChange={(e) => update(index, 'endpoint', e.target.value)} placeholder="https://api.tavily.com/search" />
            <TextField label="月配额（仅 Tavily，0=不限）" type="number" value={row.monthlyQuota} onChange={(e) => update(index, 'monthlyQuota', e.target.value)} />
          </div>
        </div>
      ))}
      <Button size="sm" variant="secondary" onClick={() => onChange([...rows, emptySearchEngine()])}>+ 添加引擎</Button>
    </div>
  )
}

/** 空白池成员 */
const emptyProvider = () => ({
  name: '', provider: 'openai', baseUrl: '', apiKey: '', chatModel: '', enabled: true, timeoutSeconds: 30,
})

/** 空白识图池成员（OpenAI 兼容，base64 直传，服务端不落盘） */
const emptyVisionProvider = () => ({
  name: '', provider: 'openai', baseUrl: 'https://apihub.agnes-ai.com/v1',
  apiKey: '', model: 'agnes-image-20-flash', enabled: true, timeoutSeconds: 30,
})

/**
 * 识图模型号池编辑器：有序降级链，额度用尽 / 高并发时自动切下一个。
 * 每个成员自带模型名，同一网关多 key 可拆多行轮询分摊额度。
 */
function VisionProviderPool({ rows, onChange }) {
  const update = (index, key, value) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, [key]: value } : row)))
  const remove = (index) => onChange(rows.filter((_, i) => i !== index))
  const move = (index, delta) => {
    const target = index + delta
    if (target < 0 || target >= rows.length) return
    const next = [...rows]
    ;[next[index], next[target]] = [next[target], next[index]]
    onChange(next)
  }

  return (
    <div className="space-y-3">
      {rows.length === 0 && (
        <p className="text-xs text-ink-400">
          尚未配置识图。工作台「导入房源 → 图片识别」会提示未配置，请添加至少一个号。
        </p>
      )}
      {rows.map((row, index) => (
        <div key={index} className="rounded-xl bg-white/[0.02] p-4 ring-1 ring-white/[0.06]">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Badge tone={row.enabled === false ? 'muted' : 'success'}>号 {index + 1}</Badge>
              <span className="text-sm font-medium text-ink-800">{row.name || row.baseUrl || '未命名'}</span>
            </div>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1.5 text-xs text-ink-600">
                <input
                  type="checkbox"
                  checked={row.enabled !== false}
                  onChange={(e) => update(index, 'enabled', e.target.checked)}
                  className="h-4 w-4 rounded accent-brand-500"
                />
                启用
              </label>
              <Button size="sm" variant="ghost" onClick={() => move(index, -1)} disabled={index === 0}>上移</Button>
              <Button size="sm" variant="ghost" onClick={() => move(index, 1)} disabled={index === rows.length - 1}>下移</Button>
              <Button size="sm" variant="ghost" onClick={() => remove(index)}>删除</Button>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField label="名称" value={row.name} onChange={(e) => update(index, 'name', e.target.value)} placeholder="agnes-image" />
            <TextField label="Base URL（OpenAI 兼容）" value={row.baseUrl} onChange={(e) => update(index, 'baseUrl', e.target.value)} placeholder="https://apihub.agnes-ai.com/v1" />
            <TextField label="模型名" value={row.model} onChange={(e) => update(index, 'model', e.target.value)} placeholder="agnes-image-20-flash" />
            <SecretField label="API Key" value={row.apiKey} onChange={(v) => update(index, 'apiKey', v)} />
            <TextField label="超时（秒）" type="number" min="1" max="300" value={row.timeoutSeconds} onChange={(e) => update(index, 'timeoutSeconds', e.target.value)} />
          </div>
        </div>
      ))}
      <Button size="sm" variant="secondary" onClick={() => onChange([...rows, emptyVisionProvider()])}>
        + 添加上游号
      </Button>
    </div>
  )
}

/**
 * LLM 配置池编辑器：有序降级链，自上而下依次尝试，前一个失败自动切下一个。
 * 每个成员自带模型名，因此不同网关的模型命名不一致也能混用。
 */
function LlmProviderPool({ rows, onChange }) {
  const update = (index, key, value) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, [key]: value } : row)))
  const remove = (index) => onChange(rows.filter((_, i) => i !== index))
  const move = (index, delta) => {
    const target = index + delta
    if (target < 0 || target >= rows.length) return
    const next = [...rows]
    ;[next[index], next[target]] = [next[target], next[index]]
    onChange(next)
  }

  return (
    <div className="space-y-3">
      {rows.length === 0 && (
        <p className="text-xs text-ink-400">
          尚未配置池成员。池为空时回落下方「单端点（兼容旧配置）」的参数。
        </p>
      )}
      {rows.map((row, index) => (
        <div key={index} className="rounded-xl bg-white/[0.02] p-4 ring-1 ring-white/[0.06]">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Badge tone={row.enabled === false ? 'muted' : 'success'}>{index + 1}</Badge>
              <span className="text-sm font-medium text-ink-800">{row.name || row.baseUrl || '未命名端点'}</span>
            </div>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1.5 text-xs text-ink-600">
                <input
                  type="checkbox"
                  checked={row.enabled !== false}
                  onChange={(e) => update(index, 'enabled', e.target.checked)}
                  className="h-4 w-4 rounded accent-brand-500"
                />
                启用
              </label>
              <Button size="sm" variant="ghost" onClick={() => move(index, -1)} disabled={index === 0}>上移</Button>
              <Button size="sm" variant="ghost" onClick={() => move(index, 1)} disabled={index === rows.length - 1}>下移</Button>
              <Button size="sm" variant="ghost" onClick={() => remove(index)}>删除</Button>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField label="名称" value={row.name} onChange={(e) => update(index, 'name', e.target.value)} placeholder="主网关" />
            <SelectField label="协议" value={row.provider} onChange={(e) => update(index, 'provider', e.target.value)}>
              <option value="openai">OpenAI Chat Completions</option>
              <option value="openai-responses">OpenAI Responses API</option>
              <option value="anthropic">anthropic</option>
            </SelectField>
            <TextField label="Base URL" value={row.baseUrl} onChange={(e) => update(index, 'baseUrl', e.target.value)} placeholder="https://api.deepseek.com" />
            <TextField label="模型名" value={row.chatModel} onChange={(e) => update(index, 'chatModel', e.target.value)} placeholder="deepseek-chat" />
            <SecretField label="API Key" value={row.apiKey} onChange={(v) => update(index, 'apiKey', v)} />
            <TextField label="超时（秒）" type="number" min="1" max="300" value={row.timeoutSeconds} onChange={(e) => update(index, 'timeoutSeconds', e.target.value)} />
          </div>
        </div>
      ))}
      <Button size="sm" variant="secondary" onClick={() => onChange([...rows, emptyProvider()])}>
        + 添加端点
      </Button>
    </div>
  )
}

/* ---------------- 系统集成配置（LLM / RAG / Neo4j） ---------------- */

function IntegrationsSection() {
  const { loading, error, data, reload } = useAsyncData(() => adminService.getIntegrationsConfig(), [])
  const [draft, setDraft] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(null)
  const [testing, setTesting] = useState(false)
  const [testResults, setTestResults] = useState(null)
  const [searchTesting, setSearchTesting] = useState(false)
  const [searchResults, setSearchResults] = useState(null)
  const [flash, showFlash] = useFlash(2000)

  const llm = pick(data, 'llm') ?? {}
  const rag = pick(data, 'rag') ?? {}
  const neo4j = pick(data, 'neo4j') ?? {}
  const auth = pick(data, 'auth') ?? {}
  const system = pick(data, 'system') ?? {}
  const search = pick(data, 'search') ?? {}
  const vision = pick(data, 'vision') ?? {}
  // 旧版响应的 LLM 字段带 deepseek 前缀，新版为 baseUrl/chatModel/...，按响应实际形态选择提交字段名
  const legacyLlm = 'deepseekBaseUrl' in llm || 'deepseek_base_url' in llm

  if (!loading && !error && data && draft === null) {
    setDraft({
      llmProviders: Array.isArray(read(llm, 'providers'))
        ? read(llm, 'providers').map((row) => ({ ...emptyProvider(), ...row }))
        : [],
      visionProviders: Array.isArray(read(vision, 'providers'))
        ? read(vision, 'providers').map((row) => ({ ...emptyVisionProvider(), ...row }))
        : [],
      system: {
        curlHelperUrl: read(system, 'curlHelperUrl', ''),
        imageProxy: read(system, 'imageProxy', ''),
        agentBaseUrl: read(system, 'agentBaseUrl', ''),
        imageCacheDir: read(system, 'imageCacheDir', ''),
      },
      searchEngines: Array.isArray(read(search, 'engines'))
        ? read(search, 'engines').map((row) => ({ ...emptySearchEngine(), ...row }))
        : [],
      searchTimeout: read(search, 'timeoutSeconds', 15),
      llm: {
        baseUrl: read(llm, 'baseUrl') ?? read(llm, 'deepseekBaseUrl') ?? '',
        chatModel: read(llm, 'chatModel') ?? read(llm, 'deepseekChatModel') ?? 'deepseek-chat',
        timeoutSeconds: read(llm, 'timeoutSeconds') ?? read(llm, 'deepseekTimeoutSeconds') ?? 60,
        apiKey: read(llm, 'deepseekApiKey', ''),
        clearApiKey: false,
      },
      rag: {
        qdrantUrl: read(rag, 'qdrantUrl', ''),
        qdrantCollection: read(rag, 'qdrantCollection', ''),
        jinaUrl: read(rag, 'jinaUrl', ''),
        jinaModel: read(rag, 'jinaModel', ''),
        embeddingProvider: read(rag, 'embeddingProvider', 'auto'),
        localEmbeddingDimensions: read(rag, 'localEmbeddingDimensions', 384),
        mqeEnabled: Boolean(read(rag, 'mqeEnabled')),
        hydeEnabled: Boolean(read(rag, 'hydeEnabled')),
        llmRerankEnabled: Boolean(read(rag, 'llmRerankEnabled')),
        llmRerankTopN: read(rag, 'llmRerankTopN', 12),
        queryExpansionProvider: read(rag, 'queryExpansionProvider', 'local'),
        proxyUrl: read(rag, 'proxyUrl', ''),
        timeoutSeconds: read(rag, 'timeoutSeconds', 30),
        qdrantApiKey: read(rag, 'qdrantApiKey', ''),
        clearQdrantApiKey: false,
        jinaApiKey: read(rag, 'jinaApiKey', ''),
        clearJinaApiKey: false,
      },
      neo4j: {
        url: read(neo4j, 'url', ''),
        username: read(neo4j, 'username', 'neo4j'),
        database: read(neo4j, 'database', 'neo4j'),
        transport: read(neo4j, 'transport', 'auto'),
        proxyUrl: read(neo4j, 'proxyUrl', ''),
        insecureSkipVerify: Boolean(read(neo4j, 'insecureSkipVerify')),
        timeoutSeconds: read(neo4j, 'timeoutSeconds', 15),
        apiKey: read(neo4j, 'apiKey', ''),
        clearApiKey: false,
      },
      auth: {
        guestLoginEnabled: read(auth, 'guestLoginEnabled') !== false,
        inviteRequired: read(auth, 'inviteRequired') === true,
      },
    })
  }

  const setField = (section, key, value) =>
    setDraft((prev) => ({ ...prev, [section]: { ...prev[section], [key]: value } }))

  const handleTest = async () => {
    setTesting(true)
    setTestResults(null)
    try {
      const result = await adminService.testLlmPool()
      setTestResults(Array.isArray(result?.results) ? result.results : [])
    } catch (err) {
      setSaveError(err)
    } finally {
      setTesting(false)
    }
  }

  const handleSearchTest = async () => {
    setSearchTesting(true)
    setSearchResults(null)
    try {
      const result = await adminService.testSearch()
      setSearchResults(Array.isArray(result?.results) ? result.results : [])
    } catch (err) {
      setSaveError(err)
    } finally {
      setSearchTesting(false)
    }
  }

  const handleSave = async () => {
    setSaving(true)
    setSaveError(null)
    const llmPayload = legacyLlm
      ? {
          deepseekBaseUrl: draft.llm.baseUrl,
          deepseekChatModel: draft.llm.chatModel,
          deepseekTimeoutSeconds: Number(draft.llm.timeoutSeconds) || 60,
          deepseekApiKey: draft.llm.apiKey,
          clearDeepseekApiKey: draft.llm.clearApiKey,
        }
      : {
          baseUrl: draft.llm.baseUrl,
          chatModel: draft.llm.chatModel,
          timeoutSeconds: Number(draft.llm.timeoutSeconds) || 60,
          apiKey: draft.llm.apiKey,
          clearApiKey: draft.llm.clearApiKey,
        }
    llmPayload.providers = draft.llmProviders.map((row) => ({
      ...row,
      enabled: row.enabled !== false,
      timeoutSeconds: Number(row.timeoutSeconds) || 30,
    }))
    try {
      await adminService.updateIntegrationsConfig({
        llm: llmPayload,
        rag: {
          ...draft.rag,
          localEmbeddingDimensions: Number(draft.rag.localEmbeddingDimensions) || 384,
          llmRerankTopN: Number(draft.rag.llmRerankTopN) || 12,
          timeoutSeconds: Number(draft.rag.timeoutSeconds) || 30,
        },
        neo4j: {
          ...draft.neo4j,
          timeoutSeconds: Number(draft.neo4j.timeoutSeconds) || 15,
        },
        auth: {
          guestLoginEnabled: Boolean(draft.auth.guestLoginEnabled),
          inviteRequired: Boolean(draft.auth.inviteRequired),
        },
        vision: {
          providers: draft.visionProviders.map((row) => ({
            ...row,
            enabled: row.enabled !== false,
            timeoutSeconds: Number(row.timeoutSeconds) || 30,
          })),
        },
        system: draft.system,
        search: {
          engines: draft.searchEngines.map((row) => ({ ...row, enabled: row.enabled !== false, monthlyQuota: Number(row.monthlyQuota) || 0 })),
          timeoutSeconds: Number(draft.searchTimeout) || 15,
        },
      })
      showFlash('配置已保存，已即时生效')
      setDraft((prev) => ({
        ...prev,
        llm: { ...prev.llm, apiKey: '', clearApiKey: false },
        rag: { ...prev.rag, qdrantApiKey: '', clearQdrantApiKey: false, jinaApiKey: '', clearJinaApiKey: false },
        neo4j: { ...prev.neo4j, apiKey: '', clearApiKey: false },
      }))
      reload()
    } catch (err) {
      setSaveError(err)
    } finally {
      setSaving(false)
    }
  }

  if (loading) return <LoadingBlock text="正在加载系统集成配置…" className="py-10" />
  if (error) return <ErrorBar error={error} onRetry={reload} />
  if (!draft) return null

  const llmConfigured = Boolean(read(llm, 'apiKeyConfigured') ?? read(llm, 'deepseekApiKeyConfigured'))

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-ink-900">系统集成</h2>
        <Button size="sm" loading={saving} onClick={handleSave}>
          保存全部配置
        </Button>
      </div>
      <SuccessBar message={flash} />
      {saveError && <ErrorBar error={saveError} />}

      <Section title="认证" description="游客登录开关 + 邀请码注册">
        <label className="flex items-center gap-2 text-sm text-ink-700">
          <input
            type="checkbox"
            checked={draft.auth.guestLoginEnabled}
            onChange={(e) => setField('auth', 'guestLoginEnabled', e.target.checked)}
            className="h-4 w-4 rounded accent-brand-500"
          />
          允许游客登录（无需注册即可体验平台；关闭后登录页隐藏游客入口）
        </label>
        <label className="mt-4 flex items-center gap-2 text-sm text-ink-700">
          <input
            type="checkbox"
            checked={draft.auth.inviteRequired}
            onChange={(e) => setField('auth', 'inviteRequired', e.target.checked)}
            className="h-4 w-4 rounded accent-brand-500"
          />
          注册需邀请码（开启后必须使用有效邀请码才能注册；关闭则任意注册）
        </label>
      </Section>

      <Section
        title="LLM 配置池"
        description="有序降级链：自上而下依次调用，前一个端点失败自动切下一个；每个成员自带模型名"
      >
        <LlmProviderPool
          rows={draft.llmProviders}
          onChange={(rows) => setDraft((prev) => ({ ...prev, llmProviders: rows }))}
        />
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button size="sm" variant="secondary" loading={testing} onClick={handleTest}>
            测试全部端点
          </Button>
          <span className="text-xs text-ink-400">测试的是已保存的配置，改动请先保存</span>
        </div>
        {testResults && (
          <div className="mt-3 space-y-1.5">
            {testResults.length === 0 && <p className="text-xs text-ink-400">配置池为空。</p>}
            {testResults.map((row, index) => (
              <div key={index} className="flex flex-wrap items-center gap-2 text-xs">
                <Badge tone={row.ok ? 'success' : 'danger'}>{row.ok ? '可用' : '失败'}</Badge>
                <span className="text-ink-700">{row.name}</span>
                <span className="font-mono text-ink-400">{row.chatModel} · {row.latencyMs}ms</span>
                {!row.ok && <span className="text-rose-500">{row.error}</span>}
              </div>
            ))}
          </div>
        )}
        <p className="mt-3 text-xs leading-5 text-ink-400">
          池内至少保留一个可用端点。保存后即时生效，Java 侧的深度查询、房源洞察、URL 解析、
          LLM 重排都会按此顺序降级；流式问答由 Python 服务按同样顺序回退。
        </p>
      </Section>

      <Section title="LLM 单端点（兼容旧配置）" description="配置池为空时才生效，建议改用上方配置池">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField label="Base URL" value={draft.llm.baseUrl} onChange={(e) => setField('llm', 'baseUrl', e.target.value)} />
          <SelectField label="Chat Model" value={draft.llm.chatModel} onChange={(e) => setField('llm', 'chatModel', e.target.value)}>
            <option value="deepseek-chat">deepseek-chat</option>
            <option value="deepseek-reasoner">deepseek-reasoner</option>
          </SelectField>
          <SecretField
            label="API Key"
            value={draft.llm.apiKey}
            onChange={(v) => setField('llm', 'apiKey', v)}
            configured={llmConfigured}
            clearChecked={draft.llm.clearApiKey}
            onClearChange={(v) => setField('llm', 'clearApiKey', v)}
          />
          <TextField label="超时（秒）" type="number" min="1" max="120" value={draft.llm.timeoutSeconds} onChange={(e) => setField('llm', 'timeoutSeconds', e.target.value)} />
        </div>
      </Section>

      <Section
        title="搜索引擎"
        description="联网查询工具：同 URL 多 key 轮询分摊额度，不同引擎并发、LLM 综合判断；空表则搜索工具禁用"
      >
        <SearchEnginePool
          rows={draft.searchEngines}
          onChange={(rows) => setDraft((prev) => ({ ...prev, searchEngines: rows }))}
        />
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <TextField label="引擎超时（秒）" type="number" min="1" max="60" className="w-44" value={draft.searchTimeout} onChange={(e) => setField('searchTimeout', e.target.value)} />
          <Button size="sm" variant="secondary" loading={searchTesting} onClick={handleSearchTest}>测试全部引擎</Button>
          <span className="text-xs text-ink-400">测试的是已保存的配置</span>
        </div>
        {searchResults && (
          <div className="mt-3 space-y-1.5">
            {searchResults.length === 0 && <p className="text-xs text-ink-400">未配置引擎。</p>}
            {searchResults.map((row, index) => (
              <div key={index} className="flex flex-wrap items-center gap-2 text-xs">
                <Badge tone={row.ok ? 'success' : 'danger'}>{row.ok ? '可用' : '失败'}</Badge>
                <span className="text-ink-700">{row.name}</span>
                <span className="font-mono text-ink-400">{row.latencyMs}ms{typeof row.results === 'number' ? ` · ${row.results} 条` : ''}</span>
                {!row.ok && <span className="text-rose-500">{row.error}</span>}
              </div>
            ))}
          </div>
        )}
        <p className="mt-3 text-xs leading-5 text-ink-400">
          LangSearch 免费直配；Tavily 有免费额度。同 Provider + 同端点的多行 key 会按轮询分摊调用，
          天然适合「多个 Tavily key」——每次查询只用一个 key，额度用尽那张自动跳过、换下一张。
          建议给每张 Tavily key 配「月配额」由后台计数。点击「测试全部引擎」会消耗各引擎少量查询额度。
          真实搜索由 Python 经 curl_cffi 发出，个别网络下 JVM 探活可能失败但实际可用，以实际搜索为准。
        </p>
      </Section>

      <Section
        title="识图模型号池"
        description="工作台「图片识别」用：base64 直传识图 API，服务端不落盘；有序降级，额度用尽自动切下一个号"
      >
        <VisionProviderPool
          rows={draft.visionProviders}
          onChange={(rows) => setDraft((prev) => ({ ...prev, visionProviders: rows }))}
        />
        <p className="mt-3 text-xs leading-5 text-ink-400">
          支持同一网关多个 key 拆成多行分摊额度，或混合不同网关做高并发负载。保存后即时生效，
          工作台导入房源 Tab 用「图片识别」，一次性识别图上任意套房源并把能读到的字段回填表单。
        </p>
      </Section>

      <Section
        title="系统参数"
        description="留空即回落 .env 默认值；除缓存目录外均即时生效"
        defaultOpen={false}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField
            label="Agent 服务地址"
            value={draft.system.agentBaseUrl}
            onChange={(e) => setField('system', 'agentBaseUrl', e.target.value)}
            placeholder="http://127.0.0.1:8001"
          />
          <TextField
            label="curl_cffi 中继地址"
            value={draft.system.curlHelperUrl}
            onChange={(e) => setField('system', 'curlHelperUrl', e.target.value)}
            placeholder="留空 = 关闭中继，Java 直连上游"
          />
          <TextField
            label="图片回源代理"
            value={draft.system.imageProxy}
            onChange={(e) => setField('system', 'imageProxy', e.target.value)}
            placeholder="http://127.0.0.1:7897，填 off 表示直连"
          />
          <TextField
            label="图片磁盘缓存目录（改后需重启）"
            value={draft.system.imageCacheDir}
            onChange={(e) => setField('system', 'imageCacheDir', e.target.value)}
            placeholder="data/listing-images"
          />
        </div>
        <p className="mt-3 text-xs leading-5 text-ink-400">
          中继用于绕过 Cloudflare 对 JVM TLS 指纹的拦截（嵌入/重排请求转发到本机 Python 服务）。
          图片代理填 off / none / direct 表示直连；配置的代理连不上时自动回源直连。
        </p>
      </Section>
    </div>
  )
}

/* ---------------- 页面主体 ---------------- */

/**
 * 集成配置：LLM / 认证等外部服务接入。
 */
function AdminIntegrationsPage() {
  return (
    <div className="space-y-8 animate-fade-up">
      <div>
        <h1 className="text-xl font-semibold text-ink-900">集成配置</h1>
        <p className="mt-1 text-sm text-ink-400">外部服务接入配置</p>
      </div>

      <IntegrationsSection />
    </div>
  )
}

export default AdminIntegrationsPage
