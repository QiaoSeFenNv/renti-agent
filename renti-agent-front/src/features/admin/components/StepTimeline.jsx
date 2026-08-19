import Badge from '../../../components/ui/Badge.jsx'
import { formatMs, read } from '../utils.js'

const STATUS_TONES = {
  ok: 'success',
  success: 'success',
  completed: 'success',
  error: 'danger',
  failed: 'danger',
  fallback: 'warning',
  partial: 'warning',
}

function statusTone(status) {
  return STATUS_TONES[String(status ?? '').toLowerCase()] ?? 'neutral'
}

/**
 * 步骤时间线：steps / toolTrace 纵向展示。
 * 每个节点展示 tool 名、status 徽标与 durationMs 耗时。
 */
function StepTimeline({ steps }) {
  if (!steps || steps.length === 0) {
    return <p className="text-xs text-ink-400">（无步骤记录）</p>
  }
  return (
    <ol className="relative space-y-4 border-l border-white/[0.06] pl-5">
      {steps.map((step, index) => {
        const status = read(step, 'status')
        const tone = statusTone(status)
        const dotColor =
          tone === 'success' ? 'bg-emerald-500' : tone === 'danger' ? 'bg-rose-500' : tone === 'warning' ? 'bg-amber-500' : 'bg-ink-300'
        return (
          <li key={index} className="relative">
            <span className={['absolute -left-[26px] top-1 h-2.5 w-2.5 rounded-full ring-4 ring-white', dotColor].join(' ')} aria-hidden="true" />
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-ink-900">
                {read(step, 'tool') ?? read(step, 'name') ?? read(step, 'node') ?? `步骤 ${index + 1}`}
              </span>
              {status && <Badge tone={tone}>{String(status)}</Badge>}
              {read(step, 'durationMs') !== undefined && (
                <span className="text-xs tabular-nums text-ink-400">{formatMs(read(step, 'durationMs'))}</span>
              )}
            </div>
            {read(step, 'summary') && (
              <p className="mt-1 break-all text-xs leading-5 text-ink-500">{read(step, 'summary')}</p>
            )}
          </li>
        )
      })}
    </ol>
  )
}

export default StepTimeline