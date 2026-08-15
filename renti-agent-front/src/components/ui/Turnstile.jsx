import { useEffect, useRef, useState } from 'react'

const SITE_KEY = '0x4AAAAAAEQkZMhFW775r_mU'

/**
 * Cloudflare Turnstile 人机校验 widget。
 * 渲染一个隐形/managed 挑战框，通过后回调 onToken(token)。
 * token 随登录请求一起发给后端校验。
 * 失败/过期会自动重置（onToken('')），提交方据此禁用按钮。
 */
function Turnstile({ onToken, className = '' }) {
  const containerRef = useRef(null)
  const widgetIdRef = useRef(null)
  const [rendered, setRendered] = useState(false)

  useEffect(() => {
    let cancelled = false
    const renderWidget = () => {
      if (cancelled || rendered || !containerRef.current || !window.turnstile) return
      widgetIdRef.current = window.turnstile.render(containerRef.current, {
        sitekey: SITE_KEY,
        theme: 'dark',
        callback: (token) => onToken?.(token),
        'error-callback': () => onToken?.(''),
        'expired-callback': () => onToken?.(''),
      })
      setRendered(true)
    }
    // api.js async defer 加载，可能未就绪——轮询等它
    if (window.turnstile) {
      renderWidget()
    } else {
      const timer = setInterval(() => {
        if (window.turnstile) {
          clearInterval(timer)
          renderWidget()
        }
      }, 200)
      return () => clearInterval(timer)
    }
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return <div ref={containerRef} className={className} aria-label="人机校验" />
}

export default Turnstile
