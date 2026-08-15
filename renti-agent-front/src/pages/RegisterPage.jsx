import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'

import AuthShell from '../components/site/AuthShell.jsx'
import Button from '../components/ui/Button.jsx'
import Card, { CardBody } from '../components/ui/Card.jsx'
import TextField from '../components/ui/Input.jsx'
import apiClient from '../services/apiClient.js'
import { useAuthStore } from '../store/authStore.js'

/**
 * 独立注册页：邮箱 + 昵称 + 密码 + 邀请码。
 * 后台 auth.inviteRequired=true 时邀请码必填；关闭时可留空直接注册。
 */
function RegisterPage() {
  const navigate = useNavigate()
  const register = useAuthStore((state) => state.register)

  const [inviteRequired, setInviteRequired] = useState(true)
  const [email, setEmail] = useState('')
  const [nickname, setNickname] = useState('')
  const [password, setPassword] = useState('')
  const [inviteCode, setInviteCode] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let disposed = false
    apiClient
      .get('/api/auth/features')
      .then((data) => {
        if (!disposed) setInviteRequired(Boolean(data?.inviteRequired))
      })
      .catch(() => {})
    return () => {
      disposed = true
    }
  }, [])

  const validateForm = () => {
    const errors = {}
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) errors.email = '请输入有效的邮箱地址'
    if (!nickname.trim()) errors.nickname = '请输入昵称'
    if (password.length < 10) {
      errors.password = '密码至少 10 位'
    } else if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      errors.password = '密码需同时包含字母和数字'
    } else if (/\s/.test(password)) {
      errors.password = '密码不能包含空格'
    }
    if (inviteRequired && !inviteCode.trim()) errors.inviteCode = '请输入邀请码'
    return errors
  }

  const handleRegister = async (event) => {
    event.preventDefault()
    const errors = validateForm()
    setFieldErrors(errors)
    setError('')
    if (Object.keys(errors).length > 0) return

    setLoading(true)
    try {
      const data = await register({
        email: email.trim(),
        password,
        nickname: nickname.trim(),
        inviteCode: inviteCode.trim(),
      })
      if (data && data.ok === false) {
        setFieldErrors(data.fieldErrors || {})
        setError(data.summary || data.message || '注册失败，请稍后重试。')
        return
      }
      setSuccess('注册成功，现在可以登录了。')
      setTimeout(() => navigate('/login', { replace: true }), 1200)
    } catch (err) {
      setFieldErrors(err?.payload?.fieldErrors || {})
      setError(err.message || '注册失败，请稍后重试。')
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthShell
      brandTitle="创建账号，开启 AI 找房工作台"
      brandDescription="注册后即可使用地图圈定搜索、AI 推荐与深度分析，并同步收藏与偏好设置。"
    >
      <Card>
        <CardBody className="px-6 py-8 sm:px-8">
          <h1 className="text-2xl font-semibold tracking-tight text-ink-900">注册</h1>
          <p className="mt-1.5 text-sm text-ink-500">
            {inviteRequired ? '需要有效邀请码才能注册加入平台' : '填写以下信息即可完成注册'}
          </p>

          <form className="mt-6 space-y-4" onSubmit={handleRegister} noValidate>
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
              label="昵称"
              name="nickname"
              autoComplete="nickname"
              placeholder="工作台中展示的名字"
              value={nickname}
              onChange={(event) => setNickname(event.target.value)}
              error={fieldErrors.nickname}
            />
            <TextField
              label="密码"
              type="password"
              name="password"
              autoComplete="new-password"
              placeholder="至少 10 位，包含字母和数字"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              error={fieldErrors.password}
            />
            {inviteRequired && (
              <TextField
                label="邀请码"
                name="inviteCode"
                autoComplete="off"
                placeholder="向已注册用户索取邀请码"
                value={inviteCode}
                onChange={(event) => setInviteCode(event.target.value)}
                error={fieldErrors.inviteCode}
                hint="需邀请码注册时必填，向已有用户索取"
              />
            )}

            {error && (
              <p className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700 ring-1 ring-inset ring-rose-100" role="alert">
                {error}
              </p>
            )}
            {success && (
              <p className="rounded-xl bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-700 ring-1 ring-inset ring-emerald-100" role="status">
                {success}
              </p>
            )}

            <Button type="submit" block size="lg" loading={loading} disabled={Boolean(success)}>
              注册
            </Button>
          </form>

          <p className="mt-6 text-center text-sm text-ink-500">
            已有账号？
            <Link to="/login" className="ml-1 font-medium text-brand-300 transition hover:text-brand-200">
              去登录
            </Link>
          </p>
        </CardBody>
      </Card>
    </AuthShell>
  )
}

export default RegisterPage