import { motion, useReducedMotion } from 'framer-motion'

/**
 * 工作流波浪传递动画。
 *
 * 核心：脉冲（亮线段）沿折线波浪路径从球1单向生长涌向球3，
 * 到达每个球时触发该球弹跳 + 冲击环扩散——脉冲是因，弹跳是果。
 *
 * 编排：
 *   ●01 弹跳+冲击环 ──脉冲沿波浪生长──→ ●02 弹跳+冲击环 ──脉冲继续──→ ●03 弹跳+冲击环 ──(停顿)──↺
 */

const PULSE_DUR = 2.6
const GROW_END = 0.82
const PAUSE = 1.0
const CYCLE = PULSE_DUR + PAUSE

const BALL_X = [10, 50, 90]

function buildWavePath() {
  return [
    `M ${BALL_X[0]} 20`,
    `Q 20 7, 30 20`,
    `Q 40 33, ${BALL_X[1]} 20`,
    `Q 60 7, 70 20`,
    `Q 80 33, ${BALL_X[2]} 20`,
  ].join(' ')
}

function ringVariants(delay) {
  return {
    initial: { scale: 0, opacity: 0 },
    animate: {
      scale: [0, 1.6],
      opacity: [0.5, 0],
      transition: {
        duration: 0.6,
        delay,
        repeat: Infinity,
        repeatDelay: CYCLE - 0.6,
        ease: 'easeOut',
      },
    },
  }
}

function ballVariants(delay) {
  return {
    initial: { y: 0, scale: 1 },
    animate: {
      y: [0, -24, 0, -7, 0],
      scale: [1, 1.12, 1, 1.04, 1],
      transition: {
        duration: 0.75,
        delay,
        repeat: Infinity,
        repeatDelay: CYCLE - 0.75,
        repeatType: 'loop',
        ease: 'easeOut',
      },
    },
  }
}

function WorkflowWave({ steps }) {
  const reduce = useReducedMotion()
  const path = buildWavePath()

  const ballDelays = [
    0,
    PULSE_DUR * 0.5 * GROW_END,
    PULSE_DUR * GROW_END * 0.96,
  ]

  if (reduce) {
    return (
      <ol className="relative mt-14 grid gap-10 md:grid-cols-3 md:gap-6">
        {steps.map((step) => (
          <li key={step.no} className="relative text-center md:px-4">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-surface font-mono text-sm font-semibold text-brand-300 ring-1 ring-brand-400/40 shadow-glow">
              {step.no}
            </span>
            <h3 className="mt-4 text-sm font-semibold text-ink-900">{step.title}</h3>
            <p className="mx-auto mt-2 max-w-[16rem] text-sm leading-6 text-ink-500">{step.description}</p>
          </li>
        ))}
      </ol>
    )
  }

  return (
    <div className="relative mt-14">
      <svg
        className="pointer-events-none absolute left-0 right-0 top-0 hidden h-16 w-full md:block"
        viewBox="0 0 100 40"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path d={path} fill="none" stroke="rgba(29,78,216,0.1)" strokeWidth="1.5" strokeLinecap="round" />

        <motion.path
          d={path}
          fill="none"
          stroke="url(#pulseGrad)"
          strokeWidth="2.8"
          strokeLinecap="round"
          initial={{ pathLength: 0, opacity: 0 }}
          animate={{
            pathLength: [0, GROW_END, GROW_END],
            opacity: [0, 1, 0],
          }}
          transition={{
            duration: PULSE_DUR,
            times: [0, GROW_END, 1],
            repeat: Infinity,
            repeatDelay: PAUSE,
            ease: 'easeInOut',
          }}
        />

        <defs>
          <linearGradient id="pulseGrad" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#1D4ED8" stopOpacity="0.7" />
            <stop offset="50%" stopColor="#22D3EE" stopOpacity="1" />
            <stop offset="100%" stopColor="#1D4ED8" stopOpacity="0.7" />
          </linearGradient>
        </defs>
      </svg>

      <ol className="relative grid gap-10 md:grid-cols-3 md:gap-6">
        {steps.map((step, index) => {
          const rv = ringVariants(ballDelays[index])
          const bv = ballVariants(ballDelays[index])
          return (
            <li key={step.no} className="relative text-center md:px-4">
              <div className="relative inline-flex h-10 w-10 items-center justify-center">
                <motion.span
                  className="absolute inset-0 rounded-full ring-2 ring-cyan-400"
                  initial={rv.initial}
                  animate={rv.animate}
                />
                <motion.span
                  className="relative z-10 inline-flex h-10 w-10 items-center justify-center rounded-full bg-surface font-mono text-sm font-semibold text-brand-300 ring-1 ring-brand-400/40 shadow-glow"
                  initial={bv.initial}
                  animate={bv.animate}
                >
                  {step.no}
                </motion.span>
              </div>
              <h3 className="mt-4 text-sm font-semibold text-ink-900">{step.title}</h3>
              <p className="mx-auto mt-2 max-w-[16rem] text-sm leading-6 text-ink-500">{step.description}</p>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

export default WorkflowWave