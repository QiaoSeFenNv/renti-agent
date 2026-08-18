import Badge from '../../components/ui/Badge.jsx'
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx'
import { useAsyncData } from '../../features/admin/hooks.js'
import { adminService } from '../../services/adminService.js'

/**
 * 检索链路：检索主链路的「赛道线」阶段地图。
 * 意图理解 → 定位 → 召回 → 排序 → 摘要，荧光绿航路 + 节点圆点，
 * 当前降级/异常阶段为太阳黄「太阳」圆盘，每阶段显示生效配置 + 健康状态。
 */

const FALLBACK_STAGES = [
  { key: 'intent', label: '意图理解', detail: 'LLM 配置池（有序降级）' },
  { key: 'locate', label: '定位', detail: '地图 / 接口提供商（天地图 → 高德）' },
  { key: 'recall', label: '召回', detail: '向量库 Qdrant · 图谱 Neo4j · MQE / HyDE' },
  { key: 'rank', label: '排序', detail: '候选池 → LLM 复排' },
  { key: 'summary', label: '摘要', detail: 'LLM 生成 + 引用来源' },
]

const STATUS_TONE = { ok: 'success', warn: 'warning', error: 'danger', idle: 'neutral' }
const STATUS_TEXT = { ok: '正常', warn: '降级', error: '异常', idle: '未测试' }

function StageNode({ stage, index, activeIndex }) {
  const tone = STATUS_TONE[stage.status] ?? 'neutral'
  const isActive = index === activeIndex
  return (
    <div className="relative flex flex-col items-center text-center">
      <span
        className={['z-10 h-6 w-6 border-2 border-hull', isActive ? 'bg-sun' : 'bg-track'].join(' ')}
        style={{ borderRadius: '9999px' }}
        aria-hidden="true"
      />
      <p className="mt-2 font-mono text-xs font-semibold uppercase tracking-wide text-foam">{stage.label}</p>
      <Badge tone={tone} className="mt-1">{STATUS_TEXT[stage.status] ?? '—'}</Badge>
      <p className="mt-2 max-w-[12rem] text-xs leading-5 text-crest/80">{stage.detail}</p>
    </div>
  )
}

function AdminPipelinePage() {
  const { loading, error, data } = useAsyncData(() => adminService.getPipelineStatus(), [])

  const stages = Array.isArray(data?.stages) && data.stages.length ? data.stages : FALLBACK_STAGES
  const activeIndex = Array.isArray(data?.stages) ? data.stages.findIndex((s) => s.status !== 'ok') : -1

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-xl uppercase tracking-wide">检索链路</h1>
        <p className="mt-1 text-sm text-crest/70">意图理解 → 定位 → 召回 → 排序 → 摘要 —— 在数据海洋上竞速航行</p>
      </div>

      {error && (
        <Card>
          <CardBody className="text-sm text-coral">
            实时状态获取失败（后端聚合端点未就绪），当前展示静态航道图。
          </CardBody>
        </Card>
      )}

      <Card>
        <CardHeader
          title="检索航道"
          description="荧光绿航路 = 主链路；太阳黄圆盘 = 当前降级/异常阶段；点进各配置页可调校该阶段"
        />
        <CardBody>
          {loading ? (
            <div className="py-10 text-center font-mono text-sm text-ink-400">正在扫描检索链路状态…</div>
          ) : (
            <div className="relative overflow-x-auto pb-4">
              <div className="absolute left-0 right-0 top-3 h-1 bg-track" aria-hidden="true" />
              <div className="relative flex min-w-[640px] items-start justify-between gap-4">
                {stages.map((stage, index) => (
                  <StageNode key={stage.key} stage={stage} index={index} activeIndex={activeIndex} />
                ))}
              </div>
            </div>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="各阶段配置入口" description="每一阶段都对应一个可独立调校的配置页" />
        <CardBody className="space-y-2 text-sm">
          {[
            ['意图理解 / 摘要', '接口提供商 · LLM 配置池', '/admin/providers'],
            ['定位', '接口提供商 · 地图', '/admin/providers'],
            ['召回', '向量库 Qdrant / 图谱 Neo4j / RAG 策略', '/admin/vector-store'],
            ['排序', 'RAG 策略 · LLM 复排', '/admin/rag-strategy'],
          ].map(([stage, target, href]) => (
            <div key={stage} className="flex items-center gap-3 border-b-2 border-hull/30 py-2 last:border-0">
              <span className="h-2 w-2 bg-track" style={{ borderRadius: '9999px' }} aria-hidden="true" />
              <span className="w-32 shrink-0 font-medium text-ink-900">{stage}</span>
              <span className="text-ink-400">{target}</span>
              <a href={href} className="ml-auto font-mono text-xs text-mid hover:text-crest">进入 →</a>
            </div>
          ))}
        </CardBody>
      </Card>
    </div>
  )
}

export default AdminPipelinePage
