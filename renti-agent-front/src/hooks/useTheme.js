import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

export const THEME_STORAGE_KEY = 'renti.theme'
export const THEME_CHANGE_EVENT = 'renti:theme-change'
export const THEMES = ['dark', 'light']

function normalizeTheme(value) {
  return THEMES.includes(value) ? value : 'dark'
}

export function getInitialTheme() {
  if (typeof window === 'undefined') return 'dark'
  return normalizeTheme(window.localStorage.getItem(THEME_STORAGE_KEY))
}

export function applyTheme(theme) {
  const nextTheme = normalizeTheme(theme)
  if (typeof document === 'undefined') return nextTheme
  document.documentElement.dataset.theme = nextTheme
  document.documentElement.style.colorScheme = nextTheme
  return nextTheme
}

export function persistTheme(theme) {
  const nextTheme = applyTheme(theme)
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme)
    window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT, { detail: nextTheme }))
  }
  return nextTheme
}

export function useThemePreference() {
  const [theme, setTheme] = useState(() => applyTheme(getInitialTheme()))
  const transitionRef = useRef(null)

  useEffect(() => {
    const syncTheme = (event) => {
      const nextTheme = event.type === 'storage'
        ? event.newValue
        : event.detail
      setTheme(applyTheme(nextTheme))
    }

    window.addEventListener(THEME_CHANGE_EVENT, syncTheme)
    window.addEventListener('storage', syncTheme)
    return () => {
      window.removeEventListener(THEME_CHANGE_EVENT, syncTheme)
      window.removeEventListener('storage', syncTheme)
    }
  }, [])

  const setPreferredTheme = (nextTheme, origin) => {
    const normalized = normalizeTheme(nextTheme)
    const reduce =
      typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    // 只应用主题 + 持久化，不派发 THEME_CHANGE_EVENT——persistTheme 派发事件会触发
    // syncTheme 再次 applyTheme/setTheme，主题被应用两遍（间隔几毫秒），造成二次闪变
    const applySilent = () => {
      flushSync(() => setTheme(applyTheme(normalized)))
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, normalized)
      } catch {
        /* 忽略存储失败 */
      }
    }
    // 兜底：完整持久化（含事件），用于不支持转场 / 减弱动效 / 连点场景
    const applyFull = () => flushSync(() => setTheme(persistTheme(normalized)))
    // View Transitions API：环形揭示——新主题从点击位置（缺省为屏幕中心）扩散覆盖。
    // 连点兜底：转场进行中再调用直接应用主题。
    if (
      typeof document !== 'undefined' &&
      typeof document.startViewTransition === 'function' &&
      !transitionRef.current &&
      !reduce
    ) {
      try {
        const x = origin?.x ?? window.innerWidth / 2
        const y = origin?.y ?? window.innerHeight / 2
        document.documentElement.style.setProperty('--vt-origin-x', `${x}px`)
        document.documentElement.style.setProperty('--vt-origin-y', `${y}px`)
        // 切换期间禁用元素过渡（transition-colors 等），避免颜色二次淡变
        document.documentElement.classList.add('vt-switching')
        const transition = document.startViewTransition(applySilent)
        transitionRef.current = transition
        transition.finished
          .then(() => {
            // 转场结束后补发事件，通知地图等非 React 消费者换肤
            window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT, { detail: normalized }))
          })
          .catch(() => {})
          .finally(() => {
            transitionRef.current = null
            document.documentElement.classList.remove('vt-switching')
          })
      } catch {
        applyFull()
      }
    } else {
      applyFull()
    }
  }

  const toggleTheme = (x, y) => {
    const hasOrigin = Number.isFinite(x) && Number.isFinite(y)
    setPreferredTheme(theme === 'dark' ? 'light' : 'dark', hasOrigin ? { x, y } : null)
  }

  return {
    theme,
    isDark: theme === 'dark',
    setTheme: setPreferredTheme,
    toggleTheme,
  }
}

