import { useEffect, useState } from 'react'
import { animate, useReducedMotion } from 'framer-motion'

/**
 * 数字滚动：从 0 快速滚动到 target（framer-motion ease-out 曲线）。
 * 尊重减弱动效偏好：直接展示最终值。
 *
 * @param {number|*} target 目标数值；非数字时原样返回
 * @param {number} [durationMs] 动画时长
 * @returns {number|*} 当前展示值
 */
export function useCountUp(target, durationMs = 600) {
  const reduce = useReducedMotion()
  const [display, setDisplay] = useState(() => (Number.isFinite(Number(target)) ? 0 : target))

  useEffect(() => {
    const numeric = Number(target)
    if (!Number.isFinite(numeric)) {
      setDisplay(target)
      return undefined
    }
    if (reduce) {
      setDisplay(numeric)
      return undefined
    }
    const controls = animate(0, numeric, {
      duration: durationMs / 1000,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (value) => setDisplay(Math.round(value)),
    })
    return () => controls.stop()
  }, [target, durationMs, reduce])

  return display
}

export default useCountUp
