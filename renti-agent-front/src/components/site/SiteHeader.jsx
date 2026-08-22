import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'

import { useThemePreference } from '../../hooks/useTheme.js'
import { useAuthStore } from '../../store/authStore.js'
import { userService } from '../../services/userService.js'
import Button from '../ui/Button.jsx'
import Modal from '../ui/Modal.jsx'

/** 站点 logo：渐变描边暗色方块 + 房子火花 */
export function BrandMark({ className = 'h-8 w-8' }) {
  return (
    <span
      className={[
        'relative inline-flex items-center justify-center rounded-xl bg-surface text-white',
        'ring-1 ring-white/15 shadow-glow',
        className,
      ].join(' ')}
      aria-hidden="true"
    >
      <span className="absolute inset-0 rounded-xl bg-brand-gradient opacity-20" />
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="relative h-5 w-5">
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M3.5 10.5 12 3.75l8.5 6.75M5.5 9v10.5a.75.75 0 0 0 .75.75H10v-5.25h4v5.25h3.75a.75.75 0 0 0 .75-.75V9"
        />
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M18.75 2.25 19.3 3.7l1.45.55-1.45.55-.55 1.45-.55-1.45-1.45-.55 1.45-.55.55-1.45Z"
          fill="#22d3ee"
          stroke="#22d3ee"
          strokeWidth="0.5"
        />
      </svg>
    </span>
  )
}

const NAV_ITEMS = [
  { to: '/', label: '首页', end: true },
  { to: '/cities', label: '城市工作台' },
  { to: '/workspace', label: '我的工作台' },
]

export function ThemeToggleButton({ isDark, onToggle, className = '' }) {
  const reduce = useReducedMotion()
  const label = isDark ? '切换到亮色主题' : '切换到暗色主题'
  const iconTransition = { duration: 0.18, ease: [0.22, 1, 0.36, 1] }
  // 减弱动效：只保留淡入淡出，去掉旋转/缩放
  const iconFrom = reduce ? { opacity: 0 } : { opacity: 0, rotate: -90, scale: 0.6 }
  const iconTo = reduce ? { opacity: 1 } : { opacity: 1, rotate: 0, scale: 1 }
  const iconExit = reduce ? { opacity: 0 } : { opacity: 0, rotate: 90, scale: 0.6 }

  return (
    <button
      type="button"
      onClick={(event) => onToggle(event.clientX, event.clientY)}
      aria-label={label}
      title={label}
      className={[
        'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full',
        'text-ink-500 ring-1 ring-inset ring-white/10 transition',
        'hover:bg-white/[0.06] hover:text-ink-900 focus-visible:outline focus-visible:outline-2',
        'focus-visible:outline-offset-2 focus-visible:outline-brand-400',
        className,
      ].join(' ')}
    >
      <span className="relative flex h-4 w-4 items-center justify-center" aria-hidden="true">
        <AnimatePresence initial={false}>
          {isDark ? (
            <motion.span
              key="sun"
              initial={iconFrom}
              animate={iconTo}
              exit={iconExit}
              transition={iconTransition}
              className="absolute inset-0 flex items-center justify-center"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="4.5" />
                <path d="M12 2.75v2M12 19.25v2M4.42 4.42l1.42 1.42M18.16 18.16l1.42 1.42M2.75 12h2M19.25 12h2M4.42 19.58l1.42-1.42M18.16 5.84l1.42-1.42" />
              </svg>
            </motion.span>
          ) : (
            <motion.span
              key="moon"
              initial={iconFrom}
              animate={iconTo}
              exit={iconExit}
              transition={iconTransition}
              className="absolute inset-0 flex items-center justify-center"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M20.25 14.2A8.25 8.25 0 0 1 9.8 3.75 8.25 8.25 0 1 0 20.25 14.2Z" />
              </svg>
            </motion.span>
          )}
        </AnimatePresence>
      </span>
    </button>
  )
}

/**
 * 站点顶部导航：logo + 主导航 + 登录态区域。
 * 置顶透明，滚动后切换为玻璃拟态深色底。
 */
function SiteHeader({ onOpenChangePassword }) {
  const navigate = useNavigate()
  const { status, user, fetchSession, logout } = useAuthStore()
  const { isDark, toggleTheme } = useThemePreference()
  const [scrolled, setScrolled] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef(null)
  const [unreadCount, setUnreadCount] = useState(0)
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [feedbackContent, setFeedbackContent] = useState('')
  const [feedbackState, setFeedbackState] = useState({ status: 'idle', message: '' })

  useEffect(() => {
    if (status === 'idle') fetchSession()
  }, [status, fetchSession])

  // 登录态下轮询未读公告数（头像红点）；未登录不请求
  useEffect(() => {
    if (status !== 'authenticated') return undefined
    const load = async () => {
      try {
        const data = await userService.getUnreadNotificationCount()
        if (data?.ok) setUnreadCount(Number(data.unreadCount) || 0)
      } catch {
        /* 静默忽略（网络/权限问题不阻塞导航） */
      }
    }
    load()
    const timer = setInterval(load, 60_000)
    return () => clearInterval(timer)
  }, [status])

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    if (!menuOpen) return undefined
    const onClickOutside = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', onClickOutside)
    return () => document.removeEventListener('mousedown', onClickOutside)
  }, [menuOpen])

  const nickname = user?.nickname || user?.displayName || user?.email || '用户'
  const avatarChar = nickname.trim().charAt(0).toUpperCase() || 'U'

  const handleLogout = async () => {
    setMenuOpen(false)
    await logout()
    navigate('/')
  }

  const closeFeedback = () => {
    setFeedbackOpen(false)
    setFeedbackContent('')
    setFeedbackState({ status: 'idle', message: '' })
  }

  const handleFeedbackSubmit = async () => {
    if (!feedbackContent.trim()) {
      setFeedbackState({ status: 'error', message: '请填写反馈内容' })
      return
    }
    setFeedbackState({ status: 'loading', message: '' })
    try {
      const data = await userService.createFeedback(feedbackContent)
      if (data && data.ok === false) {
        setFeedbackState({ status: 'error', message: data.summary || '提交失败，请稍后重试。' })
        return
      }
      setFeedbackState({ status: 'success', message: data.summary || '反馈已提交，感谢你的建议！' })
      setTimeout(closeFeedback, 1200)
    } catch (err) {
      setFeedbackState({ status: 'error', message: err.message || '提交失败，请稍后重试。' })
    }
  }

  return (
    <header
      className={[
        'sticky top-0 z-40 transition-all duration-300',
        scrolled && isDark
          ? 'border-b border-white/[0.06] bg-surface-deep/70 shadow-card backdrop-blur-xl'
          : scrolled
            ? 'border-b border-ink-200 bg-surface/85 shadow-card backdrop-blur-xl'
            : 'border-b border-transparent bg-transparent',
      ].join(' ')}
    >
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link to="/" className="group flex items-center gap-2.5" aria-label="Renti Agent 首页">
          <BrandMark />
          <span className={['font-display text-base font-semibold tracking-tight text-ink-900 transition', isDark ? 'group-hover:text-white' : 'group-hover:text-brand-600'].join(' ')}>
            Renti Agent
          </span>
        </Link>

        <nav className="hidden items-center gap-1 md:flex" aria-label="主导航">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                [
                  'rounded-full px-4 py-2 text-sm font-medium transition-colors',
                  isActive && isDark
                    ? 'bg-white/[0.08] text-white ring-1 ring-inset ring-white/10'
                    : isActive
                      ? 'bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-100'
                      : isDark
                        ? 'text-ink-500 hover:bg-white/[0.05] hover:text-ink-900'
                        : 'text-ink-600 hover:bg-ink-100 hover:text-ink-900',
                ].join(' ')
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <ThemeToggleButton isDark={isDark} onToggle={toggleTheme} />
          {status === 'loading' || status === 'idle' ? (
            <span className="h-9 w-9 animate-pulse rounded-full bg-white/10" aria-hidden="true" />
          ) : status === 'authenticated' && user ? (
            <div className="relative" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((open) => !open)}
                aria-label="用户菜单"
                aria-expanded={menuOpen}
                className="flex items-center gap-2 rounded-full py-1 pl-1 pr-3 ring-1 ring-transparent transition hover:bg-white/[0.06] hover:ring-white/10"
              >
                <span className="relative flex h-8 w-8 items-center justify-center rounded-full bg-brand-gradient text-sm font-semibold text-white shadow-glow" aria-hidden="true">
                  {avatarChar}
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        setMenuOpen(false)
                        navigate('/workspace?tab=notifications')
                      }}
                      aria-label={`${unreadCount} 条未读公告，前往通知页查看`}
                      title={`${unreadCount} 条未读公告`}
                      className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-surface transition hover:bg-rose-600 hover:scale-110"
                    >
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </button>
                  )}
                </span>
                <span className="max-w-[8rem] truncate text-sm font-medium text-ink-700">{nickname}</span>
                <svg
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  className={['h-4 w-4 text-ink-400 transition-transform', menuOpen ? 'rotate-180' : ''].join(' ')}
                  aria-hidden="true"
                >
                  <path
                    fillRule="evenodd"
                    d="M5.22 7.22a.75.75 0 0 1 1.06 0L10 10.94l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 8.28a.75.75 0 0 1 0-1.06Z"
                    clipRule="evenodd"
                  />
                </svg>
              </button>
              {menuOpen && (
                <div className="cel-panel absolute right-0 mt-2 w-44 overflow-hidden rounded-[var(--radius-field)] py-1.5 animate-fade-in">
                  <Link
                    to="/workspace"
                    onClick={() => setMenuOpen(false)}
                    className="cel-menu-item block px-4 py-2 text-sm transition"
                  >
                    我的工作台
                  </Link>
                  <button
                    type="button"
                    onClick={() => { setMenuOpen(false); onOpenChangePassword?.() }}
                    className="cel-menu-item block w-full px-4 py-2 text-left text-sm transition"
                  >
                    修改密码
                  </button>
                  <button
                    type="button"
                    onClick={() => { setMenuOpen(false); setFeedbackOpen(true) }}
                    className="cel-menu-item block w-full px-4 py-2 text-left text-sm transition"
                  >
                    意见反馈
                  </button>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="block w-full px-4 py-2 text-left text-sm text-rose-700 transition hover:bg-rose-500/15"
                  >
                    退出登录
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              <Button variant="secondary" onClick={() => navigate('/login')}>
                登录
              </Button>
              <Button onClick={() => navigate('/register')}>
                注册
              </Button>
            </>
          )}
        </div>
      </div>

      {/* 意见反馈弹窗 */}
      <Modal
        open={feedbackOpen}
        onClose={closeFeedback}
        title="意见反馈"
        size="sm"
        footer={(
          <>
            <Button variant="secondary" onClick={closeFeedback}>取消</Button>
            <Button
              type="submit"
              form="site-feedback-form"
              loading={feedbackState.status === 'loading'}
              disabled={feedbackState.status === 'success'}
            >
              提交反馈
            </Button>
          </>
        )}
      >
        <form
          id="site-feedback-form"
          onSubmit={(event) => { event.preventDefault(); handleFeedbackSubmit() }}
          className="space-y-3"
        >
          <div>
            <label htmlFor="site-feedback-content" className="mb-1.5 block text-[length:var(--label-fs)] font-medium text-ink-700">
              反馈内容
            </label>
            <textarea
              id="site-feedback-content"
              rows={5}
              maxLength={500}
              placeholder="欢迎反馈问题或建议（最多 500 字）"
              className="cel-field field-surface w-full rounded-[var(--radius-field)] border-2 border-abyss px-3 py-2.5 text-[length:var(--field-fs)] transition duration-75 placeholder:text-ink-400 focus:border-track focus:shadow-fresnel"
              value={feedbackContent}
              onChange={(event) => setFeedbackContent(event.target.value)}
            />
            <p className="mt-1 text-right text-[11px] text-ink-400">{feedbackContent.length}/500</p>
          </div>
          {feedbackState.message && (
            <p className={`text-sm ${feedbackState.status === 'success' ? 'text-emerald-600' : 'text-rose-600'}`} role="status">
              {feedbackState.message}
            </p>
          )}
        </form>
      </Modal>

      {/* 移动端导航 */}
      <nav
        className="flex items-center gap-1 overflow-x-auto px-4 pb-2 md:hidden"
        aria-label="移动端导航"
      >
        {NAV_ITEMS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              [
                'shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition-colors',
                isActive && isDark
                  ? 'bg-white/[0.08] text-white ring-1 ring-inset ring-white/10'
                  : isActive
                    ? 'bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-100'
                    : isDark
                      ? 'text-ink-500 hover:bg-white/[0.05] hover:text-ink-900'
                      : 'text-ink-600 hover:bg-ink-100 hover:text-ink-900',
              ].join(' ')
            }
          >
            {item.label}
          </NavLink>
        ))}
      </nav>
    </header>
  )
}

export default SiteHeader
