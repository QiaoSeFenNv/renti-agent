import { motion, useReducedMotion } from 'framer-motion'
import useCountUp from '../../hooks/useCountUp.js'
import { boundScore } from './detailUtils.js'

/** 环形评分：进页从 0 扫弧到实际分值，数字同步滚动 */
function ScoreRing({ score = 0, size = 88, label = '综合评分' }) {
  const bounded = boundScore(score)
  const reduce = useReducedMotion()
  const radius = 40
  const circumference = 2 * Math.PI * radius
  const display = useCountUp(bounded, 800)

  return (
    <div className="cel-ink shadow-ink relative inline-flex items-center justify-center rounded-full bg-surface-deep" style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90" aria-hidden="true">
        <circle cx="50" cy="50" r={radius} fill="none" strokeWidth="9" className="stroke-ink-100" />
        <motion.circle
          cx="50"
          cy="50"
          r={radius}
          fill="none"
          strokeWidth="9"
          strokeLinecap="round"
          className="stroke-brand-500"
          strokeDasharray={circumference}
          initial={{ strokeDashoffset: circumference }}
          animate={{ strokeDashoffset: circumference * (1 - bounded / 100) }}
          transition={{ duration: reduce ? 0 : 0.8, ease: [0.16, 0.78, 0.24, 1] }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center" aria-label={`${label} ${bounded} 分`}>
        <span className="text-xl font-semibold leading-none text-foam">{display}</span>
        <span className="mt-1 text-[10px] text-ink-300">{label}</span>
      </div>
    </div>
  )
}

export default ScoreRing
