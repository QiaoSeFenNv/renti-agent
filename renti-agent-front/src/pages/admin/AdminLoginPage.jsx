import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import Button from '../../components/ui/Button.jsx'
import HCaptcha from '../../components/ui/HCaptcha.jsx'
import { useAdminAuthStore } from '../../store/adminAuthStore.js'
import apiClient from '../../services/apiClient.js'

/**
 * 管理后台登录页：赛璐璐竞速风（黄昏天空带 + 太阳 + 墨线面板），与后台菜单主题一致。
 * 顶部一条天空带 + 太阳圆盘 hero，居中墨线卡片，hCaptcha 人机校验防爆破。
 */
function AdminLoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const login = useAdminAuthStore((state) => state.login)

  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [turnstileToken, setTurnstileToken] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [captchaEnabled, setCaptchaEnabled] = useState(false)

  useEffect(() => {
    let disposed = false
    apiClient
      .get('/api/auth/features')
      .then((data) => {
        if (!disposed) setCaptchaEnabled(Boolean(data?.captchaEnabled))
      })
      .catch(() => {})
    return () => { disposed = true }
  }, [])

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (!username.trim() || !password) {
      setError('请输入管理员账号与密码')
      return
    }
    setSubmitting(true)
    setError('')
    try {
      const data = await login({ username: username.trim(), password, turnstileToken })
      if (data?.ok && data?.admin) {
        navigate(location.state?.from || '/admin', { replace: true })
      } else {
        setError(data?.summary || data?.message || '登录失败，请检查账号密码')
        if (captchaEnabled) {
          window.hcaptcha?.reset?.(window._rentiHcaptchaWidgetId)
          window.hcaptcha?.execute?.(window._rentiHcaptchaWidgetId)
        }
        setTurnstileToken('')
      }
    } catch (err) {
      setError(err?.message || '登录失败，请稍后重试')
      if (captchaEnabled) {
        window.hcaptcha?.reset?.(window._rentiHcaptchaWidgetId)
        window.hcaptcha?.execute?.(window._rentiHcaptchaWidgetId)
      }
      setTurnstileToken('')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div data-ui="admin" className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-hull px-4">
      {/* 顶部黄昏天空带 + 太阳 hero */}
      <div className="absolute inset-x-0 top-0 h-40">
        <div className="skyband h-full" />
        <div className="sun-disc absolute top-6 left-1/2 h-20 w-20 -translate-x-1/2" />
        <div className="absolute inset-x-0 bottom-0 h-3 bg-abyss" />
      </div>

      <div className="admin-auth-panel relative z-10 w-full max-w-sm p-8">
        <div className="mb-6 flex flex-col items-center gap-3">
          <span className="cel-ink flex h-12 w-12 items-center justify-center bg-mid font-display text-xl leading-none text-foam shadow-ink" aria-hidden="true">R</span>
          <div className="text-center">
            <h1 className="font-display text-lg uppercase tracking-wide text-foam">管理控制台</h1>
            <p className="mt-0.5 font-mono text-xs uppercase tracking-wider text-crest/70">Authorized Access Only</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <span className="mb-1.5 block text-sm font-medium text-crest">管理员账号</span>
            <input
              type="text"
              autoComplete="username"
              placeholder="用户名或邮箱"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              className="admin-auth-field h-11 w-full rounded-[var(--radius-field)] border-2 border-abyss px-3.5 text-sm outline-none transition placeholder:text-crest/40 focus:border-track"
            />
          </div>
          <div>
            <span className="mb-1.5 block text-sm font-medium text-crest">密码</span>
            <input
              type="password"
              autoComplete="current-password"
              placeholder="请输入密码"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="admin-auth-field h-11 w-full rounded-[var(--radius-field)] border-2 border-abyss px-3.5 text-sm outline-none transition placeholder:text-crest/40 focus:border-track"
            />
          </div>

          {/* 人机校验：hCaptcha（替换图形验证码），后台关闭时不显示 */}
          {captchaEnabled && <HCaptcha onToken={setTurnstileToken} />}

          {error && (
            <p className="cel-ink bg-coral px-3 py-2 text-xs text-foam" role="alert">{error}</p>
          )}

          <Button type="submit" block loading={submitting}>
            登录
          </Button>
        </form>

        <p className="mt-5 text-center font-mono text-[10px] uppercase tracking-widest text-crest/50">
          Renti Agent · Admin Mesh
        </p>
      </div>
    </div>
  )
}

export default AdminLoginPage