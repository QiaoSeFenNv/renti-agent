import { useState } from 'react'
import { useNavigate } from 'react-router-dom'

import Button from '../../components/ui/Button.jsx'
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx'
import { TextField } from '../../components/ui/Input.jsx'
import { ErrorBar, SuccessBar } from '../../features/admin/components/Notice.jsx'
import { useAdminAuthStore } from '../../store/adminAuthStore.js'
import { adminService } from '../../services/adminService.js'

/** 新密码客户端校验，返回错误文案；合规返回 null（与后端 PasswordService.policyError 一致） */
function policyError(password) {
  if (!password || password.length < 10) return '密码至少需要 10 位。'
  if (password.length > 128) return '密码不能超过 128 位。'
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return '密码需要同时包含字母和数字。'
  if (/\s/.test(password)) return '密码不能包含空白字符。'
  return null
}

/**
 * 账号与安全：当前管理员自助修改密码。
 * 成功后后端吊销全部管理会话，前端提示后跳回登录页。
 */
function AdminSettingsPage() {
  const admin = useAdminAuthStore((state) => state.admin)
  const reset = useAdminAuthStore((state) => state.reset)
  const navigate = useNavigate()

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [success, setSuccess] = useState('')

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (!currentPassword) {
      setError('请输入当前密码')
      return
    }
    const fieldError = policyError(newPassword)
    if (fieldError) {
      setError(fieldError)
      return
    }
    if (newPassword !== confirmPassword) {
      setError('两次输入的新密码不一致')
      return
    }
    if (newPassword === currentPassword) {
      setError('新密码不能与当前密码相同')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const data = await adminService.changeAdminPassword({ currentPassword, newPassword })
      if (data?.ok) {
        setSuccess(data.summary || '密码已修改，请重新登录。')
        setCurrentPassword('')
        setNewPassword('')
        setConfirmPassword('')
        setTimeout(() => {
          reset()
          navigate('/admin/login')
        }, 1500)
      } else {
        setError(data?.fieldErrors?.password || data?.summary || '修改失败，请重试')
      }
    } catch (err) {
      setError(err?.message || '修改失败，请重试')
    } finally {
      setSaving(false)
    }
  }

  const accountName = admin?.displayName || admin?.username || '管理员'

  return (
    <div className="space-y-6 animate-fade-up">
      <div>
        <h1 className="font-display text-xl uppercase tracking-wide">账号与安全</h1>
        <p className="mt-1 text-sm text-ink-400">修改当前登录的管理员密码（{accountName}）</p>
      </div>

      <Card className="max-w-xl">
        <CardHeader
          title="修改密码"
          description="新密码至少 10 位，需同时包含字母和数字，不能包含空白字符。修改成功后所有管理会话将退出，请重新登录。"
        />
        <CardBody>
          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            {success && <SuccessBar message={success} />}
            {error && <ErrorBar error={error} />}
            <TextField
              label="当前密码"
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              placeholder="请输入当前密码"
            />
            <TextField
              label="新密码"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              placeholder="至少 10 位，含字母和数字"
            />
            <TextField
              label="确认新密码"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              placeholder="再次输入新密码"
            />
            <div className="flex justify-end pt-1">
              <Button
                type="submit"
                loading={saving}
                disabled={!currentPassword || !newPassword || !confirmPassword}
              >
                确认修改
              </Button>
            </div>
          </form>
        </CardBody>
      </Card>
    </div>
  )
}

export default AdminSettingsPage
