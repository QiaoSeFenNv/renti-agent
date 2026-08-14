import { useMemo, useState } from 'react'

import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx'
import { TextField } from '../../components/ui/Input.jsx'
import { EmptyState, LoadingBlock } from '../../components/ui/Feedback.jsx'
import Drawer from '../../features/admin/components/Drawer.jsx'
import { ErrorBar, SuccessBar } from '../../features/admin/components/Notice.jsx'
import StatCard from '../../features/admin/components/StatCard.jsx'
import { useAsyncData, useFlash } from '../../features/admin/hooks.js'
import { extractItems, formatTime, pick, read } from '../../features/admin/utils.js'
import { adminService } from '../../services/adminService.js'

/* ---------------- 概览统计条 ---------------- */

function OverviewStats({ plugins }) {
  const { loading, error, data, reload } = useAsyncData(() => adminService.getIngestionOverview(), [])
  const counts = pick(data, 'counts') ?? {}
  const sources = pick(data, 'sources') ?? []

  const cityCount = useMemo(() => {
    if (!plugins) return undefined
    return new Set(plugins.map((p) => read(p, 'city')).filter(Boolean)).size
  }, [plugins])

  if (loading) return <LoadingBlock text="正在加载采集概览…" className="py-8" />
  if (error) return <ErrorBar error={error} onRetry={reload} />

  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
      <StatCard label="已发布房源" value={read(counts, 'published', 0)} tone="success" />
      <StatCard label="疑似下架" value={read(counts, 'unavailable', 0)} tone="danger" />
      <StatCard label="数据源" value={Array.isArray(sources) ? sources.length : read(counts, 'sources', 0)} />
      <StatCard label="接入城市" value={cityCount ?? read(counts, 'cities', 0)} tone="brand" />
    </div>
  )
}

/* ---------------- 三级：① 城市矩阵 ---------------- */

function CityMatrix({ plugins, onSelect }) {
  const groups = useMemo(() => {
    const map = {}
    for (const plugin of plugins) {
      const city = read(plugin, 'city') ?? '未知'
      if (!map[city]) map[city] = { city, plugins: [] }
      map[city].plugins.push(plugin)
    }
    const cities = Object.values(map)
    cities.sort((a, b) => (a.city === '上海' ? -1 : b.city === '上海' ? 1 : a.city.localeCompare(b.city, 'zh')))
    return cities
  }, [plugins])

  if (groups.length === 0) {
    return <Card><CardBody><EmptyState title="暂无采集插件" className="py-10" /></CardBody></Card>
  }

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-semibold text-ink-900">按城市</h2>
        <span className="text-xs text-ink-400">点击城市进入其采集源管理</span>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {groups.map(({ city, plugins: cityPlugins }) => {
          const hasError = cityPlugins.some((p) => read(p, 'schedule')?.lastStatus === 'error')
          return (
            <button
              key={city}
              type="button"
              onClick={() => onSelect(city)}
              className="cel-ink group rounded-xl bg-surface p-4 text-left shadow-ink transition hover:-translate-y-0.5 hover:border-track"
            >
              <div className="flex items-center justify-between">
                <span className="font-display text-lg uppercase tracking-wide text-ink-900">{city}</span>
                {hasError ? <Badge tone="danger">有异常</Badge> : <Badge tone="neutral">{cityPlugins.length} 源</Badge>}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {cityPlugins.map((p) => (
                  <span key={read(p, 'id')} className="cel-chip cel-chip-idle rounded px-1.5 py-0.5 text-[10px]">
                    {read(p, 'provider')}
                  </span>
                ))}
              </div>
            </button>
          )
        })}
      </div>
    </section>
  )
}

/* ---------------- 三级：② 城市插件表格 ---------------- */

const PROVIDER_LABEL = { beike: '贝壳', lianjia: '链家', ziroom: '自如', mofang: '魔方', guanyu: '冠寓', wellcee: 'Wellcee', xiaohongshu: '小红书' }

function PluginTable({ plugins, onOpen }) {
  const rows = plugins.map((plugin) => {
    const schedule = read(plugin, 'schedule') ?? {}
    const status = read(schedule, 'lastStatus')
    return { plugin, label: read(plugin, 'label') ?? read(plugin, 'id'),
      provider: PROVIDER_LABEL[read(plugin, 'provider')] ?? read(plugin, 'provider'),
      lastRun: read(schedule, 'lastRunAt'), status, nextRun: read(schedule, 'nextRunAt'),
      lastSummary: read(schedule, 'lastSummary') }
  })

  return (
    <div className="overflow-x-auto rounded-xl ring-1 ring-white/[0.06] scrollbar-thin">
      <table className="min-w-full divide-y divide-white/[0.06] text-sm">
        <thead>
          <tr>
            {['采集源', '品牌', '上次运行', '状态', '下次调度', ''].map((h) => (
              <th key={h} className="whitespace-nowrap px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wide text-ink-400">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.06]">
          {rows.map((row) => (
            <tr key={read(row.plugin, 'id')} className="transition hover:bg-white/[0.04]">
              <td className="max-w-[220px] truncate px-4 py-2.5 font-medium text-ink-800">{row.label}</td>
              <td className="px-4 py-2.5"><Badge tone="info">{row.provider}</Badge></td>
              <td className="whitespace-nowrap px-4 py-2.5 text-xs text-ink-500">{row.lastRun ? formatTime(row.lastRun) : '—'}</td>
              <td className="px-4 py-2.5">
                {status === 'success' ? <Badge tone="success">成功</Badge>
                  : status === 'error' ? <Badge tone="danger" title={row.lastSummary}>失败</Badge>
                  : <Badge tone="neutral">未运行</Badge>}
              </td>
              <td className="whitespace-nowrap px-4 py-2.5 text-xs text-ink-500">
                {read(row.plugin, 'schedule')?.enabled ? (row.nextRun ? formatTime(row.nextRun) : '已启用') : '—'}
              </td>
              <td className="px-4 py-2.5 text-right">
                <Button size="sm" variant="secondary" onClick={() => onOpen(row.plugin)}>管理</Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/* ---------------- 三级：③ 单插件操作抽屉 ---------------- */

function PluginDrawer({ plugin, onClose, onFlash, onRunDone }) {
  const pluginId = read(plugin, 'id')
  const schedule = read(plugin, 'schedule') ?? {}
  const defaults = read(plugin, 'defaultOptions') ?? {}
  const scheduleOptions = read(schedule, 'options') ?? {}
  const merged = { ...defaults, ...scheduleOptions }
  const keywordMode = Object.prototype.hasOwnProperty.call(defaults, 'keyword')
  const [form, setForm] = useState(() => ({
    url: read(merged, 'url', ''), pages: read(merged, 'pages', 1),
    geocode: read(merged, 'geocode') !== false, cleanupMissing: read(merged, 'cleanupMissing') !== false,
    keyword: read(merged, 'keyword', '上海租房'), limit: read(merged, 'limit', 12),
    scheduleEnabled: Boolean(read(schedule, 'enabled')), intervalMinutes: read(schedule, 'intervalMinutes', 1440),
  }))
  const [running, setRunning] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [result, setResult] = useState(null)

  const setField = (k, v) => setForm((prev) => ({ ...prev, [k]: v }))

  const options = () =>
    keywordMode
      ? { keyword: form.keyword.trim() || '上海租房', limit: Math.max(1, Math.min(Number(form.limit) || 12, 50)) }
      : { url: form.url, pages: Number(form.pages) || 1, geocode: form.geocode, cleanupMissing: form.cleanupMissing }

  const handleRun = async () => {
    setRunning(true); setError(null); setResult(null)
    try {
      const r = await adminService.runCrawlerPlugin(pluginId, { options: options() })
      setResult(r); onFlash(r?.ok === false ? '采集已结束（未成功）' : '采集任务已执行'); onRunDone?.()
    } catch (err) { setError(err) } finally { setRunning(false) }
  }

  const handleStop = async () => {
    setStopping(true)
    try {
      const r = await adminService.stopCrawlerPlugin(pluginId)
      onFlash(r?.stopped ? '已发送停止指令，采集进程正在终止' : '当前没有正在运行的采集任务')
    } catch (err) { setError(err) } finally { setStopping(false) }
  }

  const handleSave = async () => {
    setSaving(true); setError(null)
    try {
      await adminService.updateCrawlerSchedule(pluginId, {
        enabled: form.scheduleEnabled, intervalMinutes: Number(form.intervalMinutes) || 1440, options: options(),
      })
      onFlash('调度配置已保存'); onRunDone?.()
    } catch (err) { setError(err) } finally { setSaving(false) }
  }

  const stats = [
    ['输入', result?.totalInput], ['入候选', result?.candidatesCreated], ['更新', result?.candidatesUpdated],
    ['自动发布', result?.publishedSynced], ['质量拦截', result?.qualityBlocked], ['合并重复', result?.mergedDuplicates],
  ].filter(([, v]) => v != null)

  return (
    <Drawer
      open
      onClose={onClose}
      title={read(plugin, 'label') ?? pluginId}
      size="lg"
      subtitle={`${read(plugin, 'city') ?? '—'} · ${PROVIDER_LABEL[read(plugin, 'provider')] ?? read(plugin, 'provider')}`}
      footer={
        <>
          {read(plugin, 'supportsStop') && <Button variant="danger" size="sm" loading={stopping} onClick={handleStop}>停止</Button>}
          <Button variant="secondary" size="sm" loading={saving} onClick={handleSave}>保存调度</Button>
          <Button size="sm" loading={running} onClick={handleRun}>运行采集</Button>
        </>
      }
    >
      <div className="space-y-5">
        <p className="text-xs leading-5 text-ink-500">{read(plugin, 'description')}</p>
        {error && <ErrorBar error={error} />}

        <section>
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-400">运行参数</h4>
          {keywordMode ? (
            <div className="space-y-3">
              <TextField label="搜索关键词" value={form.keyword} onChange={(e) => setField('keyword', e.target.value)} hint="多个关键词用逗号或空格分隔（最多 5 个）" />
              <TextField label="每个关键词抓取条数" type="number" min="1" max="50" value={form.limit} onChange={(e) => setField('limit', e.target.value)} />
            </div>
          ) : (
            <div className="space-y-3">
              <TextField label="抓取页数" type="number" min="1" max="10" value={form.pages} onChange={(e) => setField('pages', e.target.value)} />
              <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-ink-700">
                <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 rounded accent-brand-500" checked={form.geocode} onChange={(e) => setField('geocode', e.target.checked)} />坐标补全</label>
                <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 rounded accent-brand-500" checked={form.cleanupMissing} onChange={(e) => setField('cleanupMissing', e.target.checked)} />清理未命中旧房源</label>
              </div>
            </div>
          )}
        </section>

        {result && (
          <section>
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-400">本次运行结果</h4>
            <Badge tone={read(result, 'ok') ? 'success' : 'danger'}>{read(result, 'ok') ? '成功' : '未成功'}</Badge>
            <span className="ml-2 text-xs text-ink-400">{read(result, 'summary')}</span>
            {stats.length > 0 && (
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {stats.map(([label, value]) => (
                  <div key={label} className="rounded-lg bg-ink-50 px-3 py-2">
                    <div className="text-lg font-semibold text-ink-900">{value}</div>
                    <div className="text-[10px] text-ink-400">{label}</div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        <section>
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-400">定时调度</h4>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex items-center gap-2 text-sm text-ink-700">
              <input type="checkbox" className="h-4 w-4 rounded accent-brand-500" checked={form.scheduleEnabled} onChange={(e) => setField('scheduleEnabled', e.target.checked)} />启用
            </label>
            <label className="block w-36">
              <span className="mb-1 block text-xs font-medium text-ink-500">间隔（分钟）</span>
              <input type="number" min="15" max="10080" className="field-surface h-9 w-full rounded-lg border-2 border-abyss px-3 text-sm focus:border-track" value={form.intervalMinutes} onChange={(e) => setField('intervalMinutes', e.target.value)} />
            </label>
            {read(schedule, 'nextRunAt') && <span className="text-xs text-ink-400">下次：{formatTime(read(schedule, 'nextRunAt'))}</span>}
          </div>
        </section>
      </div>
    </Drawer>
  )
}

/* ---------------- 采集中心主组件 ---------------- */

function AdminIngestionPage() {
  const [flash, showFlash] = useFlash()
  const [activeCity, setActiveCity] = useState(null)
  const [activePlugin, setActivePlugin] = useState(null)
  const { loading, error, data, reload } = useAsyncData(() => adminService.getCrawlerPlugins(), [])
  const plugins = pick(data, 'plugins') ?? extractItems(data)

  const cityPlugins = plugins.filter((p) => read(p, 'city') === activeCity)

  return (
    <div className="space-y-8 animate-fade-up">
      <div>
        <h1 className="font-display text-xl uppercase tracking-wide">采集中心</h1>
        <p className="mt-1 text-sm text-crest/70">数据接入：城市采集源、运行与定时调度</p>
      </div>

      <SuccessBar message={flash} />

      <OverviewStats plugins={plugins} />

      {loading && <LoadingBlock text="正在加载采集源…" className="py-8" />}
      {error && <ErrorBar error={error} onRetry={reload} />}

      {!loading && !error && !activeCity && (
        <CityMatrix plugins={plugins} onSelect={(city) => setActiveCity(city)} />
      )}

      {!loading && !error && activeCity && (
        <section className="space-y-3">
          <div className="flex items-center gap-3">
            <Button size="sm" variant="secondary" onClick={() => setActiveCity(null)} aria-label="返回城市列表">← 返回</Button>
            <h2 className="font-display text-lg uppercase tracking-wide text-ink-900">{activeCity}</h2>
            <Badge tone="neutral">{cityPlugins.length} 个采集源</Badge>
          </div>
          <PluginTable plugins={cityPlugins} onOpen={(p) => setActivePlugin(p)} />
        </section>
      )}

      {activePlugin && (
        <PluginDrawer
          plugin={activePlugin}
          onClose={() => setActivePlugin(null)}
          onFlash={showFlash}
          onRunDone={reload}
        />
      )}
    </div>
  )
}

export default AdminIngestionPage