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

/** 空白 Redis 实例 */
const emptyRedisInstance = () => ({ name: '', url: '', enabled: true })

/**
 * Redis 集群实例编辑器：key 按一致性哈希分片到各实例，容量与带宽按实例数叠加。
 * 增删实例只迁移约 1/N 的 key，剩余缓存仍然命中。
 */
function RedisInstancePool({ rows, onChange }) {
  const update = (index, key, value) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, [key]: value } : row)))
  const remove = (index) => onChange(rows.filter((_, i) => i !== index))

  return (
    <div className="space-y-3">
      {rows.length === 0 && (
        <p className="text-xs text-ink-400">
          未配置实例 = 缓存/限流全部禁用，业务走原路径（PG / 直连上游），功能不受影响。
        </p>
      )}
      {rows.map((row, index) => (
        <div key={index} className="rounded-xl bg-white/[0.02] p-4 ring-1 ring-white/[0.06]">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Badge tone={row.enabled === false ? 'muted' : 'success'}>分片 {index + 1}</Badge>
              <span className="text-sm font-medium text-ink-800">{row.name || '未命名实例'}</span>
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
              <Button size="sm" variant="ghost" onClick={() => remove(index)}>删除</Button>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField
              label="实例名（改名会让该实例上的缓存失效）"
              value={row.name}
              onChange={(e) => update(index, 'name', e.target.value)}
              placeholder="shining-pup"
            />
            <SecretField label="连接串" value={row.url} onChange={(v) => update(index, 'url', v)} />
          </div>
        </div>
      ))}
      <Button size="sm" variant="secondary" onClick={() => onChange([...rows, emptyRedisInstance()])}>
        + 添加实例
      </Button>
    </div>
  )
}

/** 空白池成员 */
const emptyProvider = () => ({
  name: '', provider: 'openai', baseUrl: '', apiKey: '', chatModel: '', enabled: true, timeoutSeconds: 30,
})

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
              <option value="openai">openai（OpenAI 兼容）</option>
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
  const [redisTesting, setRedisTesting] = useState(false)
  const [redisResults, setRedisResults] = useState(null)
  const [searchTesting, setSearchTesting] = useState(false)
  const [searchResults, setSearchResults] = useState(null)
  const [flash, showFlash] = useFlash(2000)

  const llm = pick(data, 'llm') ?? {}
  const rag = pick(data, 'rag') ?? {}
  const neo4j = pick(data, 'neo4j') ?? {}
  const auth = pick(data, 'auth') ?? {}
  const smtp = pick(auth, 'smtp') ?? {}
  const system = pick(data, 'system') ?? {}
  const redis = pick(data, 'redis') ?? {}
  const search = pick(data, 'search') ?? {}
  // 旧版响应的 LLM 字段带 deepseek 前缀，新版为 baseUrl/chatModel/...，按响应实际形态选择提交字段名
  const legacyLlm = 'deepseekBaseUrl' in llm || 'deepseek_base_url' in llm

  if (!loading && !error && data && draft === null) {
    setDraft({
      llmProviders: Array.isArray(read(llm, 'providers'))
        ? read(llm, 'providers').map((row) => ({ ...emptyProvider(), ...row }))
        : [],
      system: {
        curlHelperUrl: read(system, 'curlHelperUrl', ''),
        imageProxy: read(system, 'imageProxy', ''),
        agentBaseUrl: read(system, 'agentBaseUrl', ''),
        imageCacheDir: read(system, 'imageCacheDir', ''),
      },
      redisInstances: Array.isArray(read(redis, 'instances'))
        ? read(redis, 'instances').map((row) => ({ ...emptyRedisInstance(), ...row }))
        : [],
      searchEngines: Array.isArray(read(search, 'engines'))
        ? read(search, 'engines').map((row) => ({ ...emptySearchEngine(), ...row }))
        : [],
      searchTimeout: read(search, 'timeoutSeconds', 15),
      redis: {
        keyPrefix: read(redis, 'keyPrefix', 'renti:'),
        timeoutSeconds: read(redis, 'timeoutSeconds', 3),
        upstreamCache: read(pick(redis, 'features') ?? {}, 'upstreamCache') !== false,
        llmCache: read(pick(redis, 'features') ?? {}, 'llmCache') !== false,
        rateLimit: read(pick(redis, 'features') ?? {}, 'rateLimit') !== false,
        sessionCache: Boolean(read(pick(redis, 'features') ?? {}, 'sessionCache')),
        mapSeconds: read(pick(redis, 'ttl') ?? {}, 'mapSeconds', 86400),
        embeddingSeconds: read(pick(redis, 'ttl') ?? {}, 'embeddingSeconds', 86400),
        llmSeconds: read(pick(redis, 'ttl') ?? {}, 'llmSeconds', 3600),
      },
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
        smtp: {
          enabled: Boolean(read(smtp, 'enabled')),
          host: read(smtp, 'host', ''),
          port: read(smtp, 'port', 465),
          username: read(smtp, 'username', ''),
          password: read(smtp, 'password', ''),
          from: read(smtp, 'from', ''),
          ssl: read(smtp, 'ssl', true),
        },
      },
    })
  }

  const setField = (section, key, value) =>
    setDraft((prev) => ({ ...prev, [section]: { ...prev[section], [key]: value } }))

  const setSmtpField = (key, value) =>
    setDraft((prev) => ({ ...prev, auth: { ...prev.auth, smtp: { ...prev.auth.smtp, [key]: value } } }))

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

  const handleRedisTest = async () => {
    setRedisTesting(true)
    setRedisResults(null)
    try {
      const result = await adminService.testRedis()
      setRedisResults(Array.isArray(result?.results) ? result.results : [])
    } catch (err) {
      setSaveError(err)
    } finally {
      setRedisTesting(false)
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
          smtp: {
            ...draft.auth.smtp,
            port: Number(draft.auth.smtp.port) || 465,
            enabled: Boolean(draft.auth.smtp.enabled),
            ssl: Boolean(draft.auth.smtp.ssl),
          },
        },
        system: draft.system,
        search: {
          engines: draft.searchEngines.map((row) => ({ ...row, enabled: row.enabled !== false, monthlyQuota: Number(row.monthlyQuota) || 0 })),
          timeoutSeconds: Number(draft.searchTimeout) || 15,
        },
        redis: {
          instances: draft.redisInstances.map((row) => ({ ...row, enabled: row.enabled !== false })),
          keyPrefix: draft.redis.keyPrefix,
          timeoutSeconds: Number(draft.redis.timeoutSeconds) || 3,
          features: {
            upstreamCache: Boolean(draft.redis.upstreamCache),
            llmCache: Boolean(draft.redis.llmCache),
            rateLimit: Boolean(draft.redis.rateLimit),
            sessionCache: Boolean(draft.redis.sessionCache),
          },
          ttl: {
            mapSeconds: Number(draft.redis.mapSeconds) || 86400,
            embeddingSeconds: Number(draft.redis.embeddingSeconds) || 86400,
            llmSeconds: Number(draft.redis.llmSeconds) || 3600,
          },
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

      <Section title="认证与邮件" description="游客登录开关 + 注册验证码邮件的 SMTP 投递">
        <label className="flex items-center gap-2 text-sm text-ink-700">
          <input
            type="checkbox"
            checked={draft.auth.guestLoginEnabled}
            onChange={(e) => setField('auth', 'guestLoginEnabled', e.target.checked)}
            className="h-4 w-4 rounded accent-brand-500"
          />
          允许游客登录（无需注册即可体验平台；关闭后登录页隐藏游客入口）
        </label>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="flex items-center gap-2 text-sm text-ink-700">
            <input
              type="checkbox"
              checked={draft.auth.smtp.enabled}
              onChange={(e) => setSmtpField('enabled', e.target.checked)}
              className="h-4 w-4 rounded accent-brand-500"
            />
            启用 SMTP 发信
          </label>
          <TextField label="SMTP 主机" value={draft.auth.smtp.host} onChange={(e) => setSmtpField('host', e.target.value)} placeholder="smtp.example.com" />
          <TextField label="端口" type="number" value={draft.auth.smtp.port} onChange={(e) => setSmtpField('port', e.target.value)} />
          <TextField label="用户名" value={draft.auth.smtp.username} onChange={(e) => setSmtpField('username', e.target.value)} />
          <SecretField label="密码" value={draft.auth.smtp.password} onChange={(v) => setSmtpField('password', v)} />
          <TextField label="发件人地址" value={draft.auth.smtp.from} onChange={(e) => setSmtpField('from', e.target.value)} placeholder="noreply@example.com" />
          <label className="flex items-center gap-2 text-sm text-ink-700">
            <input
              type="checkbox"
              checked={draft.auth.smtp.ssl}
              onChange={(e) => setSmtpField('ssl', e.target.checked)}
              className="h-4 w-4 rounded accent-brand-500"
            />
            SSL 加密（465 端口）
          </label>
        </div>
        <p className="mt-3 text-xs leading-5 text-ink-400">
          发信建议：服务器上可自建 Postfix 或使用任意 SMTP 服务；为域名配置 SPF/DKIM 可提高送达率。
          未启用 SMTP 时，注册验证码仅写入 email_outbox 表并在响应中回显（开发态），上线前请务必配置。
        </p>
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
        title="Redis 集群"
        description="key 按一致性哈希分片到各实例，容量与带宽按实例数叠加；缓存失效不影响功能"
      >
        <RedisInstancePool
          rows={draft.redisInstances}
          onChange={(rows) => setDraft((prev) => ({ ...prev, redisInstances: rows }))}
        />

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField label="键前缀" value={draft.redis.keyPrefix} onChange={(e) => setField('redis', 'keyPrefix', e.target.value)} placeholder="renti:" />
          <TextField label="命令超时（秒）" type="number" min="0.5" max="30" step="0.5" value={draft.redis.timeoutSeconds} onChange={(e) => setField('redis', 'timeoutSeconds', e.target.value)} />
        </div>

        <div className="mt-5">
          <p className="mb-2 text-xs font-medium text-ink-600">启用的功能</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {[
              ['upstreamCache', '上游结果缓存（地图 POI / 通勤 / 查询向量）'],
              ['llmCache', 'LLM 确定性回答缓存（不含聊天）'],
              ['rateLimit', '限流与任务锁'],
              ['sessionCache', '会话热层（读 Redis、miss 回落 PG）'],
            ].map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 text-sm text-ink-700">
                <input
                  type="checkbox"
                  checked={Boolean(draft.redis[key])}
                  onChange={(e) => setField('redis', key, e.target.checked)}
                  className="h-4 w-4 rounded accent-brand-500"
                />
                {label}
              </label>
            ))}
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <TextField label="地图缓存 TTL（秒）" type="number" value={draft.redis.mapSeconds} onChange={(e) => setField('redis', 'mapSeconds', e.target.value)} />
          <TextField label="向量缓存 TTL（秒）" type="number" value={draft.redis.embeddingSeconds} onChange={(e) => setField('redis', 'embeddingSeconds', e.target.value)} />
          <TextField label="LLM 缓存 TTL（秒）" type="number" value={draft.redis.llmSeconds} onChange={(e) => setField('redis', 'llmSeconds', e.target.value)} />
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button size="sm" variant="secondary" loading={redisTesting} onClick={handleRedisTest}>
            测试全部实例
          </Button>
          <span className="text-xs text-ink-400">测试的是已保存的配置，改动请先保存</span>
        </div>
        {redisResults && (
          <div className="mt-3 space-y-1.5">
            {redisResults.length === 0 && <p className="text-xs text-ink-400">未配置实例。</p>}
            {redisResults.map((row, index) => (
              <div key={index} className="flex flex-wrap items-center gap-2 text-xs">
                <Badge tone={row.ok ? 'success' : 'danger'}>{row.ok ? '可用' : '失败'}</Badge>
                <span className="text-ink-700">{row.name}</span>
                <span className="font-mono text-ink-400">{row.host} · {row.latencyMs}ms</span>
                {row.ok && <span className="font-mono text-ink-400">{row.keys} keys · {row.memory}</span>}
                {!row.ok && <span className="text-rose-500">{row.error}</span>}
              </div>
            ))}
          </div>
        )}
        <p className="mt-3 text-xs leading-5 text-ink-400">
          Redis 是可失去的热层：某个实例挂掉或额度耗尽时，落在它上面的 key 自动按未命中处理，
          业务回落 PG / 直连上游，只损性能不损功能。Upstash 免费库实测单个上限 64MB，
          分片后按实例数叠加，用「测试全部实例」盯各库水位。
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
