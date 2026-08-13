import { useMemo, useState } from 'react'

import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx'
import { TextField } from '../../components/ui/Input.jsx'
import { EmptyState, LoadingBlock } from '../../components/ui/Feedback.jsx'
import JsonBlock from '../../features/admin/components/JsonBlock.jsx'
import { ErrorBar, SuccessBar } from '../../features/admin/components/Notice.jsx'
import Pagination from '../../features/admin/components/Pagination.jsx'
import StatCard from '../../features/admin/components/StatCard.jsx'
import { useAsyncData, useFlash } from '../../features/admin/hooks.js'
import { extractItems, formatTime, pick, read } from '../../features/admin/utils.js'
import { adminService } from '../../services/adminService.js'

/* ---------------- 概览统计条 ---------------- */

function OverviewStats() {
  const { loading, error, data, reload } = useAsyncData(() => adminService.getIngestionOverview(), [])
  const counts = pick(data, 'counts') ?? {}
  const sources = pick(data, 'sources') ?? []

  if (loading) return <LoadingBlock text="正在加载采集概览…" className="py-8" />
  if (error) return <ErrorBar error={error} onRetry={reload} />

  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
      <StatCard label="已发布" value={read(counts, 'published', 0)} tone="success" />
      <StatCard label="疑似下架" value={read(counts, 'unavailable', 0)} tone="danger" />
      <StatCard label="数据源" value={Array.isArray(sources) ? sources.length : read(counts, 'sources', 0)} />
    </div>
  )
}

/* ---------------- 爬虫插件卡片 ---------------- */

function PluginCard({ plugin, onFlash }) {
  const pluginId = read(plugin, 'id')
  const schedule = read(plugin, 'schedule') ?? {}
  const defaults = read(plugin, 'defaultOptions') ?? {}
  const scheduleOptions = read(schedule, 'options') ?? {}
  const merged = { ...defaults, ...scheduleOptions }
  // 关键词型插件：入参为 keyword/limit，而非 URL/分页
  const keywordMode = Object.prototype.hasOwnProperty.call(defaults, 'keyword')
  const supportsStop = Boolean(read(plugin, 'supportsStop'))

  const [form, setForm] = useState(() => ({
    url: read(merged, 'url', ''),
    pages: read(merged, 'pages', 1),
    geocode: read(merged, 'geocode') !== false,
    cleanupMissing: read(merged, 'cleanupMissing') !== false,
    keyword: read(merged, 'keyword', '上海租房'),
    limit: read(merged, 'limit', 12),
    skipDetail: Boolean(read(merged, 'skipDetail')),
    scheduleEnabled: Boolean(read(schedule, 'enabled')),
    intervalMinutes: read(schedule, 'intervalMinutes', 1440),
  }))
  const [running, setRunning] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [savingSchedule, setSavingSchedule] = useState(false)
  const [error, setError] = useState(null)
  const [jobResult, setJobResult] = useState(null)

  const setField = (key, value) => setForm((prev) => ({ ...prev, [key]: value }))

  const options = () =>
    keywordMode
      ? {
          keyword: form.keyword.trim() || '上海租房',
          limit: Math.max(1, Math.min(Number(form.limit) || 12, 50)),
          skipDetail: form.skipDetail,
        }
      : {
          url: form.url,
          pages: Number(form.pages) || 1,
          geocode: form.geocode,
          cleanupMissing: form.cleanupMissing,
        }

  const handleRun = async () => {
    setRunning(true)
    setError(null)
    setJobResult(null)
    try {
      const result = await adminService.runCrawlerPlugin(pluginId, { options: options() })
      setJobResult(result)
      onFlash(result?.ok === false ? '采集已结束（未成功）' : '采集任务已执行')
    } catch (err) {
      setError(err)
    } finally {
      setRunning(false)
    }
  }

  const handleStop = async () => {
    setStopping(true)
    try {
      const result = await adminService.stopCrawlerPlugin(pluginId)
      onFlash(result?.stopped ? '已发送停止指令，采集进程正在终止' : '当前没有正在运行的采集任务')
    } catch (err) {
      setError(err)
    } finally {
      setStopping(false)
    }
  }

  const handleSaveSchedule = async () => {
    setSavingSchedule(true)
    setError(null)
    try {
      await adminService.updateCrawlerSchedule(pluginId, {
        enabled: form.scheduleEnabled,
        intervalMinutes: Number(form.intervalMinutes) || 1440,
        options: options(),
      })
      onFlash('调度配置已保存')
    } catch (err) {
      setError(err)
    } finally {
      setSavingSchedule(false)
    }
  }

  return (
    <Card>
      <CardHeader
        title={read(plugin, 'label') ?? pluginId}
        description={read(plugin, 'description')}
        actions={(
          <div className="flex items-center gap-2">
            {read(plugin, 'city') && <Badge tone="neutral">{read(plugin, 'city')}</Badge>}
            {read(plugin, 'provider') && <Badge tone="info">{read(plugin, 'provider')}</Badge>}
          </div>
        )}
      />
      <CardBody className="space-y-4">
        {error && <ErrorBar error={error} />}

        {keywordMode ? (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <TextField
                className="sm:col-span-2"
                label="搜索关键词"
                value={form.keyword}
                onChange={(e) => setField('keyword', e.target.value)}
                placeholder="上海租房, 静安寺 整租"
                hint="支持多个关键词，用逗号或空格分隔（最多 5 个）"
              />
              <TextField
                label="每个关键词抓取条数"
                type="number"
                min="1"
                max="50"
                value={form.limit}
                onChange={(e) => setField('limit', e.target.value)}
              />
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-ink-700">
              <label className="flex items-center gap-2">
                <input type="checkbox" className="h-4 w-4 rounded accent-brand-500" checked={form.skipDetail} onChange={(e) => setField('skipDetail', e.target.checked)} />
                跳过笔记正文（更快，仅按标题提取字段）
              </label>
            </div>
          </>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField label="抓取页数" type="number" min="1" max="10" value={form.pages} onChange={(e) => setField('pages', e.target.value)} />
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-ink-700">
              <label className="flex items-center gap-2">
                <input type="checkbox" className="h-4 w-4 rounded accent-brand-500" checked={form.geocode} onChange={(e) => setField('geocode', e.target.checked)} />
                使用天地图补坐标
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" className="h-4 w-4 rounded accent-brand-500" checked={form.cleanupMissing} onChange={(e) => setField('cleanupMissing', e.target.checked)} />
                清理本次未命中的旧房源
              </label>
            </div>
          </>
        )}

        <div className="flex flex-wrap items-end gap-3 rounded-xl bg-ink-50 p-3">
          <label className="flex items-center gap-2 text-sm text-ink-700">
            <input type="checkbox" className="h-4 w-4 rounded accent-brand-500" checked={form.scheduleEnabled} onChange={(e) => setField('scheduleEnabled', e.target.checked)} />
            启用定时调度
          </label>
          <label className="block w-36">
            <span className="mb-1 block text-xs font-medium text-ink-500">间隔（分钟）</span>
            <input
              type="number"
              min="15"
              max="10080"
              className="h-9 w-full rounded-xl border-0 bg-black/30 px-3 text-sm ring-1 ring-inset ring-white/10 focus:ring-2 focus:ring-brand-500/80"
              value={form.intervalMinutes}
              onChange={(e) => setField('intervalMinutes', e.target.value)}
            />
          </label>
          <Button size="sm" variant="secondary" loading={savingSchedule} onClick={handleSaveSchedule}>
            保存调度
          </Button>
          {read(schedule, 'lastRunAt') && (
            <span className="text-xs text-ink-400">
              上次：{formatTime(read(schedule, 'lastRunAt'))} · {read(schedule, 'lastSummary') ?? read(schedule, 'lastStatus') ?? ''}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3">
          <Button size="sm" loading={running} onClick={handleRun}>
            运行采集
          </Button>
          {supportsStop && running && (
            <Button size="sm" variant="danger" loading={stopping} onClick={handleStop}>
              停止采集
            </Button>
          )}
          {read(schedule, 'nextRunAt') && (
            <span className="text-xs text-ink-400">下次调度：{formatTime(read(schedule, 'nextRunAt'))}</span>
          )}
        </div>

        {jobResult && (
          <div>
            <h5 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-400">运行结果</h5>
            <JsonBlock value={jobResult} maxHeight="max-h-64" />
          </div>
        )}
      </CardBody>
    </Card>
  )
}

function PluginSection({ onFlash }) {
  const { loading, error, data, reload } = useAsyncData(() => adminService.getCrawlerPlugins(), [])
  const [runningDue, setRunningDue] = useState(false)
  const [dueResult, setDueResult] = useState(null)
  const [dueError, setDueError] = useState(null)
  const [cityFilter, setCityFilter] = useState('all')
  const [pluginPage, setPluginPage] = useState(1)
  const [pluginPageSize, setPluginPageSize] = useState(10)

  const plugins = pick(data, 'plugins') ?? extractItems(data)
  const cityTabs = useMemo(() => {
    const cities = [...new Set(plugins.map((plugin) => read(plugin, 'city')).filter(Boolean))]
    return [{ key: 'all', label: '全部' }, ...cities.map((city) => ({ key: city, label: city }))]
  }, [plugins])
  const filteredPlugins = useMemo(
    () => (cityFilter === 'all' ? plugins : plugins.filter((plugin) => read(plugin, 'city') === cityFilter)),
    [plugins, cityFilter],
  )
  const pluginTotalPages = Math.max(1, Math.ceil(filteredPlugins.length / pluginPageSize))
  const pluginSafePage = Math.min(pluginPage, pluginTotalPages)
  const pagedPlugins = filteredPlugins.slice((pluginSafePage - 1) * pluginPageSize, pluginSafePage * pluginPageSize)

  const handleRunDue = async () => {
    setRunningDue(true)
    setDueError(null)
    try {
      const result = await adminService.runDueCrawlerSchedules()
      setDueResult(result)
      onFlash('到期任务已触发')
      reload()
    } catch (err) {
      setDueError(err)
    } finally {
      setRunningDue(false)
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex items-end justify-between gap-3">
        <h2 className="text-base font-semibold text-ink-900">爬虫插件与调度</h2>
        <Button size="sm" variant="secondary" loading={runningDue} onClick={handleRunDue}>
          运行到期任务
        </Button>
      </div>
      {dueError && <ErrorBar error={dueError} />}
      {dueResult && <JsonBlock value={dueResult} maxHeight="max-h-48" />}
      {loading && <LoadingBlock text="正在加载插件…" className="py-8" />}
      {error && <ErrorBar error={error} onRetry={reload} />}
      {!loading && !error && plugins.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="按城市筛选采集点">
          {cityTabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={cityFilter === tab.key}
              onClick={() => {
                setCityFilter(tab.key)
                setPluginPage(1)
              }}
              className={[
                'rounded-full px-3 py-1.5 text-xs font-medium ring-1 ring-inset transition',
                cityFilter === tab.key
                  ? 'bg-brand-600 text-white ring-brand-400/50'
                  : 'bg-white/[0.04] text-ink-500 ring-white/10 hover:text-ink-900',
              ].join(' ')}
            >
              {tab.label}
              <span className="ml-1 opacity-70">
                {tab.key === 'all' ? plugins.length : plugins.filter((p) => read(p, 'city') === tab.key).length}
              </span>
            </button>
          ))}
        </div>
      )}
      {!loading && !error && plugins.length === 0 && (
        <Card>
          <EmptyState title="暂无采集插件" className="py-10" />
        </Card>
      )}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {pagedPlugins.map((plugin) => (
          <PluginCard key={read(plugin, 'id')} plugin={plugin} onFlash={onFlash} />
        ))}
      </div>
      {!loading && !error && filteredPlugins.length > 0 && (
        <Pagination
          page={pluginSafePage}
          totalPages={pluginTotalPages}
          total={filteredPlugins.length}
          onChange={setPluginPage}
          pageSize={pluginPageSize}
          onPageSizeChange={(size) => {
            setPluginPageSize(size)
            setPluginPage(1)
          }}
        />
      )}
    </section>
  )
}

/**
 * 采集中心：概览统计与爬虫插件/调度。
 * 房源发布已改由前台用户在自己的工作台「导入房源」中操作；后台采集质量不通过的直接丢弃。
 */
function AdminIngestionPage() {
  const [flash, showFlash] = useFlash()

  return (
    <div className="space-y-8 animate-fade-up">
      <div>
        <h1 className="font-display text-xl uppercase tracking-wide">采集中心</h1>
        <p className="mt-1 text-sm text-crest/70">数据接入：爬虫插件运行与定时调度</p>
      </div>

      <SuccessBar message={flash} />

      <OverviewStats />
      <PluginSection onFlash={showFlash} />
    </div>
  )
}

export default AdminIngestionPage
