import { useEffect, useRef, useState } from 'react'

const SITE_KEY = 'a3f6f41e-a5ec-4ba8-b3aa-6d023dc80ae0'

/**
 * hCaptcha 人机校验 widget（替换 Cloudflare Turnstile）。
 * 脚本由 index.html 加载；渲染隐形挑战框，通过后回调 onToken(token)。
 * widgetId 存到 window._rentiHcaptchaWidgetId，登录失败时可全局重置重试。
 */
function HCaptcha({ onToken, className = '' }) {
  const containerRef = useRef(null)
  const widgetIdRef = useRef(null)
  const [rendered, setRendered] = useState(false)

  useEffect(() => {
    let cancelled = false
    const renderWidget = () => {
      if (cancelled || rendered || !containerRef.current || !window.hcaptcha) return
      widgetIdRef.current = window.hcaptcha.render(containerRef.current, {
        sitekey: SITE_KEY,
        theme: 'dark',
        size: 'invisible',
        callback: (token) => onToken?.(token),
        'error-callback': () => onToken?.(''),
        'expired-callback': () => onToken?.(''),
      })
      // 暴露给登录页做失败后的重置
      window._rentiHcaptchaWidgetId = widgetIdRef.current
      setRendered(true)
      window.hcaptcha.execute(widgetIdRef.current)
    }
    if (window.hcaptcha) {
      renderWidget()
    } else {
      const timer = setInterval(() => {
        if (window.hcaptcha) {
          clearInterval(timer)
          renderWidget()
        }
      }, 250)
      return () => clearInterval(timer)
    }
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return <div ref={containerRef} className={className} aria-label="人机校验" />
}

export default HCaptcha
