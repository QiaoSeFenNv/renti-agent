import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'

import AuthShell from '../components/site/AuthShell.jsx'
import Button from '../components/ui/Button.jsx'
import Card, { CardBody } from '../components/ui/Card.jsx'
import TextField from '../components/ui/Input.jsx'
import apiClient from '../services/apiClient.js'
import { useAuthStore } from '../store/authStore.js'

/**
 * 独立登录页：email + password。
 * 成功后跳回 location.state.from 或 /cities；
 * 邮箱未验证时引导到注册页的验证码步骤。
 */
function LoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const login = useAuthStore((state) => state.login)
  const guestLogin = useAuthStore((state) => state.guestLogin)

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [captchaId, setCaptchaId] = useState('')
  const [captchaImg, setCaptchaImg] = useState('')
  const [captchaCode, setCaptchaCode] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [guestLoading, setGuestLoading] = useState(false)

  const loadCaptcha = async () => {
    try {
      const { captchaId, captchaImage } = await apiClient.get('/api/auth/captcha')
      setCaptchaId(captchaId)
      setCaptchaImg(captchaImage)  // 后端已带 data:image/png;base64, 前缀
      setCaptchaCode('')
    } catch {
      setCaptchaImg('')
    }
  }
  useEffect(() => { loadCaptcha() }, [])

  const goVerify = (verifyEmail, devCode) => {
    navigate('/register', {
      state: { step: 'verify', email: verifyEmail || email, devCode: devCode || '' },
    })
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    const errors = {}
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) errors.email = '请输入有效的邮箱地址'
    if (!password) errors.password = '请输入密码'
    setFieldErrors(errors)
    setError('')
    if (Object.keys(errors).length > 0) return

    setLoading(true)
    try {
      const data = await login({ email: email.trim(), password, captchaId, captchaCode })
      if (data?.requiresVerification) {
        setError('该邮箱尚未完成验证，请先输入验证码完成验证。')
        goVerify(data.email, data.devVerificationCode)
        return
      }
      if (data?.ok && data?.user) {
        navigate(location.state?.from || '/cities', { replace: true })
        return
      }
      setFieldErrors(data?.fieldErrors || {})
      setError(data?.summary || data?.message || '登录失败，请检查邮箱与密码。')
      loadCaptcha()
    } catch (err) {
      if (err?.code === 'email_unverified' || err?.payload?.requiresVerification) {
        setError('该邮箱尚未完成验证，请先输入验证码完成验证。')
        goVerify(err?.payload?.email, err?.payload?.devVerificationCode)
        return
      }
      setFieldErrors(err?.payload?.fieldErrors || {})
      setError(err.message || '登录失败，请稍后重试。')
      loadCaptcha()
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthShell
      brandTitle="欢迎回来，继续你的找房进程"
      brandDescription="地图圈定 + AI 需求理解，收藏、历史与个性化设置都会在登录后同步到你的工作台。"
    >
      <Card>
        <CardBody className="px-6 py-8 sm:px-8">
          <h1 className="text-2xl font-semibold tracking-tight text-ink-900">登录</h1>
          <p className="mt-1.5 text-sm text-ink-500">使用注册邮箱登录 Renti Agent</p>

          <form className="mt-6 space-y-4" onSubmit={handleSubmit} noValidate>
            <TextField
              label="邮箱"
              type="email"
              name="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              error={fieldErrors.email}
            />
            <TextField
              label="密码"
              type="password"
              name="password"
              autoComplete="current-password"
              placeholder="请输入密码"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              error={fieldErrors.password}
            />

            {/* 验证码 */}
            <div>
              <span className="mb-1.5 block text-sm font-medium text-ink-700">验证码</span>
              <div className="flex items-center gap-3">
                <input
                  type="text"
                  value={captchaCode}
                  onChange={(e) => setCaptchaCode(e.target.value)}
                  placeholder="输入图上字符"
                  aria-label="验证码"
                  autoComplete="off"
                  className="h-11 w-full flex-1 rounded-xl border-2 border-abyss bg-hull px-3.5 font-mono text-sm text-ink-900 outline-none transition placeholder:text-ink-400 focus:border-track"
                />
                {captchaImg ? (
                  <button type="button" onClick={loadCaptcha} title="点击刷新" className="shrink-0 overflow-hidden rounded-xl border-2 border-abyss">
                    <img src={captchaImg} alt="验证码" className="h-11 w-[110px] object-cover" />
                  </button>
                ) : (
                  <button type="button" onClick={loadCaptcha} className="shrink-0 rounded-xl border-2 border-brand-300/40 px-3 text-xs text-brand-300">加载</button>
                )}
              </div>
            </div>

            {error && (
              <p className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700 ring-1 ring-inset ring-rose-100" role="alert">
                {error}
              </p>
            )}

            <Button type="submit" block size="lg" loading={loading}>
              登录
            </Button>
          </form>

          <OAuthSection />

          <p className="mt-6 text-center text-sm text-ink-500">
            没有账号？
            <Link to="/register" className="ml-1 font-medium text-brand-300 transition hover:text-brand-200">
              去注册
            </Link>
          </p>
        </CardBody>
      </Card>
    </AuthShell>
  )
}

export default LoginPage

/** 登录扩展区：游客登录（后台开关控制）+ 第三方登录；用 /api/auth/features 探测可用性 */
function OAuthSection() {
  const navigate = useNavigate()
  const guestLogin = useAuthStore((state) => state.guestLogin)
  const [features, setFeatures] = useState({ guestLogin: false, linuxdo: false })
  const [guestLoading, setGuestLoading] = useState(false)
  const [guestError, setGuestError] = useState('')
  const oauthError = new URLSearchParams(window.location.search).get('oauthError') || ''

  useEffect(() => {
    let disposed = false
    apiClient
      .get('/api/auth/features')
      .then((data) => {
        if (!disposed) {
          setFeatures({ guestLogin: Boolean(data?.guestLogin), linuxdo: Boolean(data?.linuxdo) })
        }
      })
      .catch(() => {})
    return () => {
      disposed = true
    }
  }, [])

  const handleGuest = async () => {
    setGuestLoading(true)
    setGuestError('')
    try {
      const data = await guestLogin()
      if (data?.ok === false) {
        setGuestError(data?.summary || data?.message || '游客登录失败')
        return
      }
      navigate('/cities', { replace: true })
    } catch (err) {
      setGuestError(err?.message || '游客登录失败，请稍后重试')
    } finally {
      setGuestLoading(false)
    }
  }

  if (!features.guestLogin && !features.linuxdo && !oauthError) return null

  return (
    <div className="mt-5">
      {oauthError && (
        <p className="mb-3 rounded-xl bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700 ring-1 ring-inset ring-rose-100" role="alert">
          第三方登录失败：{oauthError}
        </p>
      )}
      {guestError && (
        <p className="mb-3 rounded-xl bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700 ring-1 ring-inset ring-rose-100" role="alert">
          {guestError}
        </p>
      )}

      {features.guestLogin && (
        <>
          <div className="flex items-center gap-3 text-xs text-ink-300">
            <span className="h-px flex-1 bg-white/10" />
            或
            <span className="h-px flex-1 bg-white/10" />
          </div>
          <button
            type="button"
            onClick={handleGuest}
            disabled={guestLoading}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-white/[0.05] px-4 py-2.5 text-sm font-medium text-ink-700 ring-1 ring-inset ring-white/10 transition hover:ring-brand-400/50 disabled:opacity-50"
          >
            <span aria-hidden="true">👤</span>
            {guestLoading ? '正在进入…' : '游客登录'}
          </button>
          <p className="mt-1.5 text-center text-[11px] text-ink-400">无需注册，立即体验平台找房功能</p>
        </>
      )}

      {features.linuxdo && (
        <>
          <div className="flex items-center gap-3 text-xs text-ink-300">
            <span className="h-px flex-1 bg-white/10" />
            或
            <span className="h-px flex-1 bg-white/10" />
          </div>
          <button
            type="button"
            onClick={() => {
              window.location.href = '/api/auth/oauth/linuxdo/authorize'
            }}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-white/[0.05] px-4 py-2.5 text-sm font-medium text-ink-700 ring-1 ring-inset ring-white/10 transition hover:ring-brand-400/50"
          >
            <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#f0b400] text-[10px] font-bold text-black">L</span>
            使用 Linux.do 账号登录
          </button>
        </>
      )}
    </div>
  )
}
