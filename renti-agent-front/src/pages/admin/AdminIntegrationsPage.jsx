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

/* ---------------- 系统集成配置（LLM / RAG / Neo4j） ---------------- */

function IntegrationsSection() {
  const { loading, error, data, reload } = useAsyncData(() => adminService.getIntegrationsConfig(), [])
  const [draft, setDraft] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(null)
  const [flash, showFlash] = useFlash(2000)

  const llm = pick(data, 'llm') ?? {}
  const rag = pick(data, 'rag') ?? {}
  const neo4j = pick(data, 'neo4j') ?? {}
  const auth = pick(data, 'auth') ?? {}
  const smtp = pick(auth, 'smtp') ?? {}
  // 旧版响应的 LLM 字段带 deepseek 前缀，新版为 baseUrl/chatModel/...，按响应实际形态选择提交字段名
  const legacyLlm = 'deepseekBaseUrl' in llm || 'deepseek_base_url' in llm

  if (!loading && !error && data && draft === null) {
    setDraft({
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

      <Section title="LLM（DeepSeek）" description="对话模型接入参数">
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
