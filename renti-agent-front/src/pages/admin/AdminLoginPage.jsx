import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

import Button from '../../components/ui/Button.jsx'
import { TextField } from '../../components/ui/Input.jsx'
import { useAdminAuthStore } from '../../store/adminAuthStore.js'

/**
 * 管理后台登录页：黄昏天空带 + 太阳 hero，居中泡沫白卡片。
 */
function AdminLoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const login = useAdminAuthStore((state) => state.login)

  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (!username.trim() || !password) {
      setError('请输入管理员账号与密码')
      return
    }
    setSubmitting(true)
    setError('')
    try {
      const data = await login({ username: username.trim(), password })
      if (data?.ok && data?.admin) {
        navigate(location.state?.from || '/admin', { replace: true })
      } else {
        setError(data?.summary || data?.message || '登录失败，请检查账号密码')
      }
    } catch (err) {
      setError(err?.message || '登录失败，请稍后重试')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div data-ui="admin" className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-hull px-4">
      <div className="cel-panel relative z-10 w-full max-w-sm p-8">
        <div className="mb-6 flex flex-col items-center gap-3">
          <span className="cel-ink flex h-12 w-12 items-center justify-center bg-mid font-display text-xl leading-none text-foam shadow-ink" aria-hidden="true">R</span>
          <div className="text-center">
            <h1 className="font-display text-lg uppercase tracking-wide text-ink-900">管理控制台</h1>
            <p className="mt-0.5 font-mono text-xs uppercase tracking-wider text-ink-400">Authorized Access Only</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <TextField
            label="管理员账号"
            autoComplete="username"
            placeholder="用户名或邮箱"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />
          <TextField
            label="密码"
            type="password"
            autoComplete="current-password"
            placeholder="请输入密码"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          {error && (
            <p className="cel-ink bg-coral px-3 py-2 text-xs text-foam" role="alert">
              {error}
            </p>
          )}
          <Button type="submit" block loading={submitting}>
            登录
          </Button>
        </form>
      </div>
    </div>
  )
}

export default AdminLoginPage
