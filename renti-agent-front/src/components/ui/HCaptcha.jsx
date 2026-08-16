import { useEffect, useRef, useState } from 'react'

const SITE_KEY = 'a3f6f41e-a5ec-4ba8-b3aa-6d023dc80ae0'

/**
 * hCaptcha 人机校验 widget（可见勾选框模式）。
 * 用户勾选通过后回调 onToken(token)；失败/过期重置 → onToken('')。
 */
function HCaptcha({ onToken, className = '' }) {
  const containerRef = useRef(null)
  const [rendered, setRendered] = useState(false)

  useEffect(() => {
    let cancelled = false
    const renderWidget = () => {
      if (cancelled || rendered || !containerRef.current || !window.hcaptcha) return
      window.hcaptcha.render(containerRef.current, {
        sitekey: SITE_KEY,
        theme: 'dark',
        callback: (token) => onToken?.(token),
        'error-callback': () => onToken?.(''),
        'expired-callback': () => onToken?.(''),
      })
      setRendered(true)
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
