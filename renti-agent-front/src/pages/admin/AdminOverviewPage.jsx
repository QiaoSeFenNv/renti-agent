import { Link } from 'react-router-dom'

import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx'
import { EmptyState, LoadingBlock } from '../../components/ui/Feedback.jsx'
import StatCard from '../../features/admin/components/StatCard.jsx'
import { ErrorBar } from '../../features/admin/components/Notice.jsx'
import { useAsyncData } from '../../features/admin/hooks.js'
import { pick } from '../../features/admin/utils.js'
import { adminService } from '../../services/adminService.js'

/** 已知计数指标的中文标签映射，其余字段动态兜底展示 */
const COUNT_LABELS = {
  users: '注册用户',
  verifiedUsers: '已验证用户',
  verified_users: '已验证用户',
  favorites: '收藏记录',
  searchHistory: '搜索历史',
  search_history: '搜索历史',
  listings: '已发布房源',
  activeListings: '在架房源',
  candidates: '采集候选',
  pendingCandidates: '待审核候选',
  subscribers: '订阅用户',
  activeUserSessions: '活跃会话',
  userInteractions: '交互记录',
  audits: '检索审计',
  retrievalAudits: '检索审计',
  traces: 'Agent 追踪',
  agentTraces: 'Agent 追踪',
  notifications: '公告',
  interactions: '交互记录',
  sources: '数据源',
}

function Icon({ d }) {
  return (
    <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  )
}

const QUICK_LINKS = [
  { to: '/admin/pipeline', title: '检索链路', desc: '检索主链路可视化', icon: 'M3 17l6-6 4 4 8-8m0 0h-5m5 0v5' },
  { to: '/admin/ingestion', title: '采集中心', desc: '爬虫与候选审核', icon: 'M4 13h4l2 3h4l2-3h4M4 13l2-7h12l2 7M4 13v5a1 1 0 001 1h14a1 1 0 001-1v-5' },
  { to: '/admin/listings', title: '房源管理', desc: '检索 / 编辑 / 上下架', icon: 'M3 11l9-7 9 7M5 10v9a1 1 0 001 1h4v-6h4v6h4a1 1 0 001-1v-9' },
  { to: '/admin/vector-store', title: '向量库 Qdrant', desc: '声呐 · 索引与检索', icon: 'M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3zm0 9v9m0-9L4 7.5M12 12l8-4.5' },
  { to: '/admin/graph-store', title: '图谱 Neo4j', desc: '海图 · 节点与查询', icon: 'M6 18a2 2 0 100-4 2 2 0 000 4zm12-8a2 2 0 100-4 2 2 0 000 4zm0 10a2 2 0 100-4 2 2 0 000 4zM7.5 14.5l9-6m-9 7l9 2' },
  { to: '/admin/providers', title: '接口提供商', desc: 'LLM / 嵌入 / 重排 / 地图', icon: 'M4 21v-7m0-4V3m8 18v-9m0-4V3m8 18v-5m0-4V3M1 14h6m2-6h6m2 8h6' },
]

function labelForCount(key) {
  return COUNT_LABELS[key] ?? key
}

function AdminOverviewPage() {
  const { loading, error, data, reload } = useAsyncData(() => adminService.getOverview(), [])

  const counts = pick(data, 'counts') ?? {}
  const countEntries = Object.entries(counts).filter(([, value]) => typeof value === 'number')

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-xl uppercase tracking-wide">控制台总览</h1>
        <p className="mt-1 text-sm text-crest/70">驾驶舱仪表：平台核心指标与各管理面板快捷入口</p>
      </div>

      {error && <ErrorBar error={error} onRetry={reload} />}
      {loading && <LoadingBlock text="航行中…" />}

      {!loading && !error && (
        <>
          {countEntries.length === 0 ? (
            <Card>
              <EmptyState title="暂无指标数据" description="后端未返回 counts 统计，请检查 /api/admin/overview" />
            </Card>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-4">
              {countEntries.map(([key, value]) => (
                <StatCard key={key} label={labelForCount(key)} value={value} />
              ))}
            </div>
          )}

          <Card>
            <CardHeader title="快捷入口" description="进入各管理面板（浮标 / 赛道 / 驾驶舱）" />
            <CardBody>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {QUICK_LINKS.map((link) => (
                  <Link
                    key={link.to}
                    to={link.to}
                    className="cel-ink group flex items-start gap-3 bg-hull p-3.5 transition hover:-translate-y-0.5 hover:bg-mid/20"
                  >
                    <span className="text-mid" aria-hidden="true"><Icon d={link.icon} /></span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-ink-900 group-hover:text-mid">
                        {link.title}
                      </span>
                      <span className="mt-0.5 block text-xs leading-5 text-ink-400">{link.desc}</span>
                    </span>
                  </Link>
                ))}
              </div>
            </CardBody>
          </Card>
        </>
      )}
    </div>
  )
}

export default AdminOverviewPage
