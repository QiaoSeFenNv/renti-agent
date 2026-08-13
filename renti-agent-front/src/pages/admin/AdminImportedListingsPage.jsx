import { useState } from 'react'

import Badge from '../../components/ui/Badge.jsx'
import Button from '../../components/ui/Button.jsx'
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx'
import { TextField } from '../../components/ui/Input.jsx'
import { EmptyState, LoadingBlock } from '../../components/ui/Feedback.jsx'
import { ErrorBar, SuccessBar } from '../../features/admin/components/Notice.jsx'
import Pagination from '../../features/admin/components/Pagination.jsx'
import { useAsyncData, useFlash } from '../../features/admin/hooks.js'
import { adminService } from '../../services/adminService.js'

const STATUS_TONE = { indexed: 'success', failed: 'danger', pending: 'warning' }

/** 后台「用户导入房源」管理：全量列表（可按用户/城市过滤）、索引状态、手动重试 */
function AdminImportedListingsPage() {
  const [params, setParams] = useState({ userId: '', city: '', page: 0 })
  const [reloadKey, setReloadKey] = useState(0)
  const [flash, showFlash] = useFlash(2500)

  const { loading, error, data, reload } = useAsyncData(() => {
    const query = {}
    if (params.userId.trim()) query.userId = params.userId.trim()
    if (params.city.trim()) query.city = params.city.trim()
    query.page = params.page
    query.size = 20
    return adminService.getImportedListings(query)
  }, [params, reloadKey])

  const rows = Array.isArray(data?.rows) ? data.rows : []

  const reindex = async (id) => {
    try {
      const result = await adminService.reindexImportedListing(id)
      showFlash(result?.summary || '已触发重试')
      setReloadKey((k) => k + 1)
    } catch (err) {
      showFlash(err?.message || '重试失败')
    }
  }

  return (
    <div className="space-y-4 animate-fade-up">
      <div>
        <h1 className="font-display text-xl uppercase tracking-wide">用户导入房源</h1>
        <p className="mt-1 text-sm text-crest/70">用户导入房源记录、索引状态与手动重试</p>
      </div>

      <SuccessBar message={flash} />
      {error && <ErrorBar error={error} onRetry={reload} />}

      <Card>
        <CardHeader title="过滤" actions={<Button size="sm" variant="secondary" onClick={reload}>刷新</Button>} />
        <CardBody className="flex flex-wrap items-end gap-3">
          <TextField label="用户 ID" value={params.userId} onChange={(e) => setParams({ ...params, userId: e.target.value, page: 0 })} placeholder="如 20" className="w-40" />
          <TextField label="城市" value={params.city} onChange={(e) => setParams({ ...params, city: e.target.value, page: 0 })} placeholder="上海" className="w-40" />
        </CardBody>
      </Card>

      <Card>
        <CardBody className="p-0">
          {loading && <LoadingBlock text="正在加载用户导入房源…" className="py-10" />}
          {!loading && !error && rows.length === 0 && (
            <EmptyState title="暂无用户导入房源" description="用户在页面导入自有房源后会出现在这里。" className="py-10" />
          )}
          {!loading && rows.length > 0 && (
            <>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-ink-400">
                    <th className="px-4 py-2.5 font-medium">用户</th>
                    <th className="px-4 py-2.5 font-medium">城市</th>
                    <th className="px-4 py-2.5 font-medium">标题 / 小区</th>
                    <th className="px-4 py-2.5 font-medium">租金</th>
                    <th className="px-4 py-2.5 font-medium">索引状态</th>
                    <th className="px-4 py-2.5 font-medium">更新时间</th>
                    <th className="px-4 py-2.5 font-medium">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} className="border-t border-white/[0.06]">
                      <td className="px-4 py-2.5 font-mono">{row.userId}</td>
                      <td className="px-4 py-2.5">{row.city}</td>
                      <td className="px-4 py-2.5">
                        <p className="text-ink-900">{row.summary?.title || row.listingId}</p>
                        <p className="text-ink-400">{row.summary?.community || ''}</p>
                      </td>
                      <td className="px-4 py-2.5">{row.summary?.rentPrice || '—'}</td>
                      <td className="px-4 py-2.5">
                        <Badge tone={STATUS_TONE[row.indexStatus] ?? 'neutral'}>{row.indexStatus}</Badge>
                        {row.indexError && (
                          <p className="mt-1 max-w-[260px] truncate text-rose-400" title={row.indexError}>{row.indexError}</p>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-ink-400">
                        {row.updatedAt ? String(row.updatedAt).slice(0, 19).replace('T', ' ') : '—'}
                      </td>
                      <td className="px-4 py-2.5">
                        <Button size="sm" variant="ghost" onClick={() => reindex(row.id)}>重试索引</Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pagination
                page={data?.page ?? 0}
                totalPages={Math.ceil((data?.total ?? 0) / 20)}
                total={data?.total ?? 0}
                hasMore={rows.length >= 20}
                onChange={(p) => setParams((prev) => ({ ...prev, page: p }))}
                className="border-t border-white/[0.06]"
              />
            </>
          )}
        </CardBody>
      </Card>
    </div>
  )
}

export default AdminImportedListingsPage
