import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import Button from '../../components/ui/Button.jsx'
import { TextField } from '../../components/ui/Input.jsx'
import { useAdminAuthStore } from '../../store/adminAuthStore.js'
import apiClient from '../../services/apiClient.js'

/**
 * 管理后台登录页：渐变背景 + 昼夜双主题 hero + 图形验证码防爆破。
 */
function AdminLoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const login = useAdminAuthStore((state) => state.login)

  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [captchaId, setCaptchaId] = useState('')
  const [captchaImg, setCaptchaImg] = useState('')
  const [captchaCode, setCaptchaCode] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const loadCaptcha = async () => {
    try {
      const { captchaId, captchaImage } = await apiClient.get('/api/admin/captcha')
      setCaptchaId(captchaId)
      // 后端已返回 data:image/png;base64, 前缀，直接用
      setCaptchaImg(captchaImage)
      setCaptchaCode('')
    } catch {
      setCaptchaImg('')
    }
  }
  useEffect(() => { loadCaptcha() }, [])

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (!username.trim() || !password) {
      setError('请输入管理员账号与密码')
      return
    }
    if (!captchaCode.trim()) {
      setError('请输入验证码')
      loadCaptcha()
      return
    }
    setSubmitting(true)
    setError('')
    try {
      const data = await login({ username: username.trim(), password, captchaId, captchaCode })
      if (data?.ok && data?.admin) {
        navigate(location.state?.from || '/admin', { replace: true })
      } else {
        setError(data?.summary || data?.message || '登录失败，请检查账号密码')
        loadCaptcha()
      }
    } catch (err) {
      setError(err?.message || '登录失败，请稍后重试')
      loadCaptcha()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="relative flex min-h-screen overflow-hidden bg-gradient-to-br from-slate-950 via-slate-900 to-slate-800">
      <div className="pointer-events-none absolute -top-32 -left-32 h-96 w-96 rounded-full bg-cyan-500/20 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-32 -right-32 h-96 w-96 rounded-full bg-indigo-500/20 blur-3xl" />
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,rgba(59,130,246,0.08),transparent_60%)]" />

      <div className="relative z-10 hidden flex-1 flex-col justify-between p-12 lg:flex">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-500/90 font-display text-lg text-white shadow-lg">R</span>
          <div className="text-lg font-semibold tracking-wide text-white">Renti Agent Mesh</div>
        </div>
        <div>
          <h2 className="font-display text-4xl font-bold leading-tight tracking-tight text-white">
            房源智能代理<br />运维控制台
          </h2>
          <p className="mt-3 max-w-sm text-sm leading-6 text-slate-400">
            多城市房源码、向量检索、图谱与缓存集群的统一管理入口。
            所有耗时任务异步执行，配置即改即生效。
          </p>
          <div className="mt-8 flex gap-6 text-slate-300">
            {[['6', '城市覆盖'], ['20k+', '房源节点'], ['5ms', '向量召回']].map(([v, l]) => (
              <div key={l}>
                <div className="font-display text-2xl font-bold text-cyan-400">{v}</div>
                <div className="mt-0.5 text-xs text-slate-500">{l}</div>
              </div>
            ))}
          </div>
        </div>
        <p className="text-xs text-slate-600">© 2026 · 仅供授权人员访问</p>
      </div>

      <div className="relative z-10 flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-white/10 bg-white/[0.04] p-8 shadow-2xl backdrop-blur-xl">
          <div className="mb-8">
            <h1 className="text-2xl font-semibold tracking-tight text-white">管理登录</h1>
            <p className="mt-1 text-sm text-slate-400">Authorized Access Only · 请输入账号与验证码</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            <TextField
              label="管理员账号"
              autoComplete="username"
              placeholder="用户名或邮箱"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              className="border-white/10 bg-white/[0.03] text-white placeholder:text-slate-500 focus:border-cyan-400"
            />
            <TextField
              label="密码"
              type="password"
              autoComplete="current-password"
              placeholder="请输入密码"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="border-white/10 bg-white/[0.03] text-white placeholder:text-slate-500 focus:border-cyan-400"
            />

            <div>
              <span className="mb-1.5 block text-sm font-medium text-slate-300">验证码</span>
              <div className="flex items-center gap-3">
                <input
                  type="text"
                  value={captchaCode}
                  onChange={(e) => setCaptchaCode(e.target.value)}
                  placeholder="输入图上字符"
                  aria-label="验证码"
                  autoComplete="off"
                  className="h-11 w-full flex-1 rounded-lg border border-white/10 bg-white/[0.03] px-3.5 font-mono text-sm text-white placeholder:text-slate-500 outline-none focus:border-cyan-400"
                />
                {captchaImg ? (
                  <button type="button" onClick={loadCaptcha} title="点击刷新" className="shrink-0 overflow-hidden rounded-lg border border-white/10">
                    <img src={captchaImg} alt="验证码" className="h-11 w-[110px] object-cover" />
                  </button>
                ) : (
                  <button type="button" onClick={loadCaptcha} className="shrink-0 rounded-lg border border-cyan-400/40 px-3 text-xs text-cyan-300">加载</button>
                )}
              </div>
            </div>

            {error && (
              <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300" role="alert">{error}</p>
            )}

            <Button type="submit" block loading={submitting} className="mt-2">
              登录
            </Button>
          </form>

          <p className="mt-6 text-center text-xs text-slate-500">
            连续失败将触发验证码刷新 · 请勿暴力尝试
          </p>
        </div>
      </div>
    </div>
  )
}

export default AdminLoginPage