import { useState } from 'react'

import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx'
import { EmptyState, LoadingBlock } from '../../components/ui/Feedback.jsx'
import { ErrorBar } from '../../features/admin/components/Notice.jsx'
import { useAsyncData } from '../../features/admin/hooks.js'
import apiClient from '../../services/apiClient.js'

/**
 * 地图/接口提供商管理：勾选启用 + 上下排序。按序调用、前一家失败自动降级下一家；
 * 保存后即时生效，作用范围含 LLM 工具链（周边/通勤/定位等地图能力）。
 */
function AdminMapProvidersPage() {
  const { loading, error, data, reload } = useAsyncData(() => apiClient.get('/api/admin/map-providers'), [])
  const [draft, setDraft] = useState(null)
  const [keys, setKeys] = useState({})
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')

  const providers = draft ?? (Array.isArray(data?.providers) ? data.providers : [])
  const dirty = Boolean(draft) || Object.values(keys).some((value) => String(value || '').trim() !== '')

  const ensureDraft = () => {
    if (!draft) setDraft(providers.map((row) => ({ ...row })))
    return draft ?? providers.map((row) => ({ ...row }))
  }

  const toggleEnabled = (name) => {
    const next = ensureDraft().map((row) => (row.name === name ? { ...row, enabled: !row.enabled } : row))
    setDraft(next)
  }

  const move = (index, delta) => {
    const rows = ensureDraft().slice()
    const target = index + delta
    if (target < 0 || target >= rows.length) return
    const [row] = rows.splice(index, 1)
    rows.splice(target, 0, row)
    setDraft(rows)
  }

  const save = async () => {
    if (saving) return
    setSaving(true)
    setNotice('')
    try {
      const rows = ensureDraft()
      const payload = {
        order: rows.map((row) => row.name),
        enabled: Object.fromEntries(rows.map((row) => [row.name, Boolean(row.enabled)])),
        keys: Object.fromEntries(
          Object.entries(keys)
            .map(([name, value]) => [name, String(value || '').trim()])
            .filter(([, value]) => value !== ''),
        ),
      }
      const result = await apiClient.put('/api/admin/map-providers', payload)
      if (result?.ok === false) throw new Error(result?.summary || '保存失败')
      setDraft(null)
      setKeys({})
      setNotice('已保存并即时生效（含 LLM 工具链）。')
      reload()
    } catch (err) {
      setNotice(err?.message || '保存失败，请稍后重试')
    } finally {
      setSaving(false)
    }
  }

  const totalCalls = (calls) => Object.values(calls || {}).reduce((sum, value) => sum + Number(value || 0), 0)

  return (
    <div className="space-y-4 animate-fade-up">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink-900">地图 / 接口提供商</h1>
          <p className="mt-1 text-sm text-ink-400">
            勾选启用并排序：按顺序调用，前一家出错自动降级下一家。地理编码、周边 POI、通勤路线、AI 工具链全部走此配置。
          </p>
        </div>
        <div className="flex items-center gap-2">
          {dirty && (
            <Button variant="secondary" size="sm" onClick={() => { setDraft(null); setKeys({}) }}>
              放弃修改
            </Button>
          )}
          <Button size="sm" loading={saving} disabled={!dirty || saving} onClick={save}>
            保存并生效
          </Button>
        </div>
      </div>

      {error && <ErrorBar error={error} onRetry={reload} />}
      {notice && <p className="text-xs text-emerald-600">{notice}</p>}
      {loading && <LoadingBlock text="正在加载提供商配置…" className="py-10" />}
      {!loading && !error && providers.length === 0 && (
        <Card>
          <EmptyState title="暂无提供商" className="py-10" />
        </Card>
      )}

      <div className="space-y-3">
        {providers.map((row, index) => (
          <Card key={row.name}>
            <CardBody className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={Boolean(row.enabled)}
                  onChange={() => toggleEnabled(row.name)}
                  aria-label={`启用 ${row.label}`}
                />
                <span className="w-6 text-center font-mono text-sm text-ink-400">#{index + 1}</span>
                <span className="text-sm font-medium text-ink-900">{row.label}</span>
              </label>
              <Badge tone={row.keyConfigured ? 'success' : 'warning'}>
                {row.keyConfigured ? 'Key 已配置' : 'Key 未配置'}
              </Badge>
              <span className="font-mono text-xs text-ink-400">累计调用 {totalCalls(row.calls)} 次</span>
              <span className="ml-auto flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => move(index, -1)}
                  disabled={index === 0}
                  className="rounded-full px-2.5 py-1 text-xs text-ink-500 ring-1 ring-white/10 transition hover:text-ink-900 disabled:opacity-40"
                >
                  ↑ 上移
                </button>
                <button
                  type="button"
                  onClick={() => move(index, 1)}
                  disabled={index === providers.length - 1}
                  className="rounded-full px-2.5 py-1 text-xs text-ink-500 ring-1 ring-white/10 transition hover:text-ink-900 disabled:opacity-40"
                >
                  ↓ 下移
                </button>
              </span>
              {Object.keys(row.calls || {}).length > 0 && (
                <div className="w-full text-xs text-ink-400">
                  {Object.entries(row.calls).map(([capability, count]) => (
                    <span key={capability} className="mr-3 font-mono">
                      {capability}:{count}
                    </span>
                  ))}
                </div>
              )}
              <div className="w-full">
                <label className="block text-xs text-ink-500" htmlFor={`key-${row.name}`}>
                  服务端 Key{row.keyMasked ? `（当前 ${row.keyMasked}）` : '（当前未配置）'}
                </label>
                <input
                  id={`key-${row.name}`}
                  type="password"
                  autoComplete="new-password"
                  value={keys[row.name] ?? ''}
                  onChange={(e) => setKeys((prev) => ({ ...prev, [row.name]: e.target.value }))}
                  placeholder="留空则不修改；填 - 表示清空并回落 .env"
                  className="mt-1 w-full rounded-lg bg-white/[0.03] px-3 py-2 font-mono text-xs text-ink-900 ring-1 ring-white/10 focus:outline-none focus:ring-brand-500"
                />
              </div>
            </CardBody>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader title="说明" />
        <CardBody className="space-y-1.5 text-xs leading-5 text-ink-500">
          <p>· 天地图为国家地理信息公共服务平台，个人开发者免费；高德为商业配额。建议天地图在前、高德兜底。</p>
          <p>· Key 存于数据库配置中心，保存后即时生效；留空表示不修改，填 - 清空后回落 .env 的兜底值。</p>
          <p>· 调用计数为本次进程启动以来的累计值，重启后清零；地理编码命中持久缓存时不产生任何调用。</p>
          <p>· 前端地图瓦片渲染由 VITE_MAP_PROVIDER 环境变量控制（需重新构建前端），此页只管服务端接口。</p>
        </CardBody>
      </Card>
    </div>
  )
}

export default AdminMapProvidersPage
