/**
 * 指标卡：概览页/统计条使用的数字卡片（驾驶舱仪表）。
 * 数值型 value 会从 0 滚动到目标值；等宽大数字（深色）+ 状态色圆点。
 */
import useCountUp from '../../../hooks/useCountUp.js'

const TONE_DOT = {
  default: 'bg-hull',
  brand: 'bg-mid',
  success: 'bg-track',
  warning: 'bg-sun',
  danger: 'bg-coral',
}

function StatCard({ label, value, hint, icon, tone = 'default', className = '' }) {
  const display = useCountUp(value, 600)
  const rendered = typeof display === 'number' ? display.toLocaleString() : display
  return (
    <div
      className={[
        'bg-surface text-ink-700 shadow-card ring-[length:var(--hairline)] ring-ink-200/70 cel-card px-5 py-4',
        className,
      ].join(' ')}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-mono text-[13px] font-medium uppercase tracking-wide text-ink-400">
          <span className={['h-2 w-2', TONE_DOT[tone] ?? TONE_DOT.default].join(' ')} aria-hidden="true" />
          {label}
        </p>
        {icon && <span className="text-base text-ink-300" aria-hidden="true">{icon}</span>}
      </div>
      <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-ink-900">
        {rendered ?? '—'}
      </p>
      {hint && <p className="mt-1 text-xs text-ink-400">{hint}</p>}
    </div>
  )
}

export default StatCard
