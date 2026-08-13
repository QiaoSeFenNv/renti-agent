import { useState } from 'react'
import Button from '../../components/ui/Button.jsx'
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx'
import { LoadingBlock } from '../../components/ui/Feedback.jsx'
import { TextField } from '../../components/ui/Input.jsx'
import SecretField from '../../features/admin/components/SecretField.jsx'
import { ErrorBar, SuccessBar } from '../../features/admin/components/Notice.jsx'
import { useAsyncData, useFlash } from '../../features/admin/hooks.js'
import { pick, read } from '../../features/admin/utils.js'
import { adminService } from '../../services/adminService.js'

/**
 * 平台配置：认证 / 邮件 + 系统参数 + Redis 集群。
 * LLM / 搜索引擎已迁往「接口提供商」页。
 */

function RedisPool({ rows, onChange }) {
  const update = (i, k, v) => onChange(rows.map((r, idx) => (idx === i ? { ...r, [k]: v } : r)))
  const remove = (i) => onChange(rows.filter((_, idx) => idx !== i))
  return (
    <div className="space-y-3">
      {rows.length === 0 && <p className="text-xs text-ink-400">未配置实例 = 缓存/限流全部禁用（业务回落 PG / 直连上游）</p>}
      {rows.map((row, i) => (
        <div key={i} className="cel-ink bg-crest/5 p-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-mono text-sm font-medium text-ink-800">分片 {i + 1}</span>
            <Button size="sm" variant="ghost" onClick={() => remove(i)}>删除</Button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <TextField label="实例名" value={row.name || ''} onChange={(e) => update(i, 'name', e.target.value)} placeholder="shining-pup" />
            <SecretField label="连接串" value={row.url || ''} onChange={(v) => update(i, 'url', v)} />
          </div>
        </div>
      ))}
      <Button size="sm" variant="secondary" onClick={() => onChange([...rows, { name: '', url: '', enabled: true }])}>+ 添加实例</Button>
    </div>
  )
}

function AdminPlatformConfigPage() {
  const { loading, error, data, reload } = useAsyncData(() => adminService.getIntegrationsConfig(), [])
  const [draft, setDraft] = useState(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(null)
  const [flash, showFlash] = useFlash()

  const auth = pick(data, 'auth') ?? {}
  const smtp = pick(auth, 'smtp') ?? {}
  const system = pick(data, 'system') ?? {}
  const redis = pick(data, 'redis') ?? {}

  if (!loading && !error && data && draft === null) {
    setDraft({
      auth: {
        guestLoginEnabled: read(auth, 'guestLoginEnabled') !== false,
        smtp: {
          enabled: Boolean(read(smtp, 'enabled')), host: read(smtp, 'host', ''), port: read(smtp, 'port', 465),
          username: read(smtp, 'username', ''), password: read(smtp, 'password', ''), from: read(smtp, 'from', ''), ssl: read(smtp, 'ssl', true),
        },
      },
      system: {
        curlHelperUrl: read(system, 'curlHelperUrl', ''), imageProxy: read(system, 'imageProxy', ''),
        agentBaseUrl: read(system, 'agentBaseUrl', ''), imageCacheDir: read(system, 'imageCacheDir', ''),
      },
      redisInstances: Array.isArray(read(redis, 'instances')) ? redis.instances.map((r) => ({ name: r.name, url: r.url, enabled: r.enabled !== false })) : [],
      redis: {
        keyPrefix: read(redis, 'keyPrefix', 'renti:'), timeoutSeconds: read(redis, 'timeoutSeconds', 3),
        upstreamCache: read(pick(redis, 'features') ?? {}, 'upstreamCache') !== false,
        llmCache: read(pick(redis, 'features') ?? {}, 'llmCache') !== false,
        rateLimit: read(pick(redis, 'features') ?? {}, 'rateLimit') !== false,
        sessionCache: Boolean(read(pick(redis, 'features') ?? {}, 'sessionCache')),
        mapSeconds: read(pick(redis, 'ttl') ?? {}, 'mapSeconds', 86400),
        embeddingSeconds: read(pick(redis, 'ttl') ?? {}, 'embeddingSeconds', 86400),
        llmSeconds: read(pick(redis, 'ttl') ?? {}, 'llmSeconds', 3600),
      },
    })
  }

  const setField = (section, key, value) => setDraft((prev) => ({ ...prev, [section]: { ...prev[section], [key]: value } }))
  const setSmtp = (key, value) => setDraft((prev) => ({ ...prev, auth: { ...prev.auth, smtp: { ...prev.auth.smtp, [key]: value } } }))

  const handleSave = async () => {
    setSaving(true); setSaveError(null)
    try {
      await adminService.updateIntegrationsConfig({
        auth: { guestLoginEnabled: Boolean(draft.auth.guestLoginEnabled), smtp: { ...draft.auth.smtp, port: Number(draft.auth.smtp.port) || 465, enabled: Boolean(draft.auth.smtp.enabled), ssl: Boolean(draft.auth.smtp.ssl) } },
        system: draft.system,
        redis: {
          instances: draft.redisInstances.map((r) => ({ ...r, enabled: r.enabled !== false })),
          keyPrefix: draft.redis.keyPrefix,
          timeoutSeconds: Number(draft.redis.timeoutSeconds) || 3,
          features: { upstreamCache: Boolean(draft.redis.upstreamCache), llmCache: Boolean(draft.redis.llmCache), rateLimit: Boolean(draft.redis.rateLimit), sessionCache: Boolean(draft.redis.sessionCache) },
          ttl: { mapSeconds: Number(draft.redis.mapSeconds) || 86400, embeddingSeconds: Number(draft.redis.embeddingSeconds) || 86400, llmSeconds: Number(draft.redis.llmSeconds) || 3600 },
        },
      })
      showFlash('平台配置已保存'); setDraft(null); reload()
    } catch (e) { setSaveError(e) } finally { setSaving(false) }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-xl uppercase tracking-wide">平台配置</h1>
        <p className="mt-1 text-sm text-crest/70">认证 / 邮件、系统参数与 Redis 集群</p>
      </div>

      <SuccessBar message={flash} />
      {saveError && <ErrorBar error={saveError} />}
      {error && <ErrorBar error={error} onRetry={reload} />}
      {loading && <LoadingBlock text="航行中…" />}

      {draft && (
        <>
          <Card>
            <CardHeader title="认证与邮件" description="游客登录开关 + 注册验证码邮件的 SMTP 投递" />
            <CardBody className="space-y-4">
              <label className="flex items-center gap-2 text-sm text-ink-700">
                <input type="checkbox" className="h-4 w-4 accent-track" checked={draft.auth.guestLoginEnabled} onChange={(e) => setField('auth', 'guestLoginEnabled', e.target.checked)} />
                允许游客登录（关闭后登录页隐藏游客入口）
              </label>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <label className="flex items-center gap-2 text-sm text-ink-700">
                  <input type="checkbox" className="h-4 w-4 accent-track" checked={draft.auth.smtp.enabled} onChange={(e) => setSmtp('enabled', e.target.checked)} />
                  启用 SMTP 发信
                </label>
                <TextField label="SMTP 主机" value={draft.auth.smtp.host} onChange={(e) => setSmtp('host', e.target.value)} placeholder="smtp.example.com" />
                <TextField label="端口" type="number" value={draft.auth.smtp.port} onChange={(e) => setSmtp('port', e.target.value)} />
                <TextField label="用户名" value={draft.auth.smtp.username} onChange={(e) => setSmtp('username', e.target.value)} />
                <SecretField label="密码" value={draft.auth.smtp.password} onChange={(v) => setSmtp('password', v)} />
                <TextField label="发件人地址" value={draft.auth.smtp.from} onChange={(e) => setSmtp('from', e.target.value)} placeholder="noreply@example.com" />
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Redis 集群" description="key 按一致性哈希分片到各实例；缓存失效不影响功能" />
            <CardBody className="space-y-5">
              <RedisPool rows={draft.redisInstances} onChange={(rows) => setDraft((prev) => ({ ...prev, redisInstances: rows }))} />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <TextField label="键前缀" value={draft.redis.keyPrefix} onChange={(e) => setField('redis', 'keyPrefix', e.target.value)} />
                <TextField label="命令超时（秒）" type="number" value={draft.redis.timeoutSeconds} onChange={(e) => setField('redis', 'timeoutSeconds', e.target.value)} />
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {[
                  ['upstreamCache', '上游结果缓存'], ['llmCache', 'LLM 确定性回答缓存'],
                  ['rateLimit', '限流与任务锁'], ['sessionCache', '会话热层'],
                ].map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 text-sm text-ink-700">
                    <input type="checkbox" className="h-4 w-4 accent-track" checked={Boolean(draft.redis[key])} onChange={(e) => setField('redis', key, e.target.checked)} />
                    {label}
                  </label>
                ))}
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="系统参数" description="留空即回落 .env 默认值；除缓存目录外均即时生效" />
            <CardBody className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <TextField label="Agent 服务地址" value={draft.system.agentBaseUrl} onChange={(e) => setField('system', 'agentBaseUrl', e.target.value)} placeholder="http://127.0.0.1:8001" />
                <TextField label="curl_cffi 中继地址" value={draft.system.curlHelperUrl} onChange={(e) => setField('system', 'curlHelperUrl', e.target.value)} placeholder="留空 = 关闭中继" />
                <TextField label="图片回源代理" value={draft.system.imageProxy} onChange={(e) => setField('system', 'imageProxy', e.target.value)} placeholder="http://127.0.0.1:7897" />
                <TextField label="图片磁盘缓存目录" value={draft.system.imageCacheDir} onChange={(e) => setField('system', 'imageCacheDir', e.target.value)} placeholder="data/listing-images" />
              </div>
            </CardBody>
          </Card>

          <div className="flex justify-end">
            <Button loading={saving} onClick={handleSave}>保存全部配置</Button>
          </div>
        </>
      )}
    </div>
  )
}

export default AdminPlatformConfigPage
