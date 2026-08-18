import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'

/**
 * 判断 Modal 当前的渲染上下文是否处于后台（[data-ui="admin"]）子树内。
 * Modal 通过 portal 挂到 body，祖先样式无法从 DOM 继承，因此用一个
 * 跟随父树的隐形哨兵节点探测，避免把后台暗色主题误带到前台亮色页面。
 */
function useAdminContext() {
  const sentinelRef = useRef(null)
  const [isAdmin, setIsAdmin] = useState(false)

  useEffect(() => {
    setIsAdmin(Boolean(sentinelRef.current?.closest?.('[data-ui="admin"]')))
  }, [])

  return { sentinelRef, isAdmin }
}

/**
 * 模态框：浅色赛璐璐浮层卡片 + 深色遮罩（无 blur），Esc/点击遮罩关闭。
 * 进入/离场由 framer-motion 驱动（快速 scale + opacity）。
 *
 * @param {object} props
 * @param {boolean} props.open
 * @param {() => void} props.onClose
 * @param {string} [props.title]
 * @param {'sm'|'md'|'lg'|'xl'} [props.size]
 * @param {'admin'|'front'} [props.ui] - 显式指定主题作用域；缺省时自动探测
 */
function Modal({ open, onClose, title, size = 'md', children, footer, ui }) {
  const reduce = useReducedMotion()
  const { sentinelRef, isAdmin } = useAdminContext()

  useEffect(() => {
    if (!open) return undefined
    const handleKey = (event) => {
      if (event.key === 'Escape') onClose?.()
    }
    document.addEventListener('keydown', handleKey)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', handleKey)
      document.body.style.overflow = ''
    }
  }, [open, onClose])

  const sizes = {
    sm: 'max-w-sm',
    md: 'max-w-lg',
    lg: 'max-w-2xl',
    xl: 'max-w-4xl',
  }

  const transition = { duration: reduce ? 0.08 : 0.16, ease: [0.22, 1, 0.36, 1] }
  const closedScale = reduce ? 1 : 0.97

  return (
    <>
      {/* 跟随父树的隐形哨兵，用于探测是否处于后台作用域 */}
      {/* 放 portal 外面才能访问祖先的 [data-ui="admin"] */}
      <span
        ref={sentinelRef}
        aria-hidden="true"
        className="pointer-events-none fixed h-0 w-0 opacity-0"
      />
      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              className="fixed inset-0 z-50 flex items-center justify-center p-4"
              role="dialog"
              aria-modal="true"
              aria-label={title}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduce ? 0.08 : 0.12 }}
            >
              <motion.div
                className="absolute inset-0 bg-black/70"
                onClick={onClose}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={transition}
              />
              <motion.div
                className={[
                  'relative w-full bg-surface text-ink-700 cel-ink shadow-ink',
                  sizes[size] ?? sizes.md,
                ].join(' ')}
                data-ui={ui ?? (isAdmin ? 'admin' : 'front')}
                initial={{ opacity: 0, scale: closedScale }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: closedScale }}
                transition={transition}
              >
                <div className="flex items-center justify-between border-b-2 border-hull px-5 py-4">
                  <h3 className="text-base font-semibold text-ink-900">{title}</h3>
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="关闭"
                    className="p-1.5 text-ink-400 transition hover:bg-abyss hover:text-foam"
                  >
                    <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                      <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z" />
                    </svg>
                  </button>
                </div>
                <div className="max-h-[70vh] overflow-y-auto px-5 py-4 scrollbar-thin">{children}</div>
                {footer && <div className="flex justify-end gap-2 border-t-2 border-hull px-5 py-3.5">{footer}</div>}
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  )
}

export default Modal