import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Footer from '../components/site/SiteFooter.jsx'
import SiteHeader from '../components/site/SiteHeader.jsx'
import Modal from '../components/ui/Modal.jsx'
import Button from '../components/ui/Button.jsx'
import { TextField } from '../components/ui/Input.jsx'
import { userService } from '../services/userService.js'
import { useAuthStore } from '../store/authStore.js'

/**
 * 用户端通用布局：顶部导航 + 内容区 + 页脚。
 * 头像下拉「修改密码」弹窗 + 改后重新登录在此统一承载。
 */
function SiteLayout({ children }) {
  const navigate = useNavigate()
  const logout = useAuthStore((state) => state.logout)
  const [pwdOpen, setPwdOpen] = useState(false)
  const [pwd, setPwd] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' })
  const [pwdErrors, setPwdErrors] = useState({})
  const [pwdState, setPwdState] = useState({ status: 'idle', message: '' })

  const closeModal = () => {
    setPwdOpen(false)
    setPwd({ currentPassword: '', newPassword: '', confirmPassword: '' })
    setPwdErrors({})
    setPwdState({ status: 'idle', message: '' })
  }

  const handleChangePassword = async (event) => {
    event.preventDefault()
    const errors = {}
    if (!pwd.currentPassword) errors.currentPassword = '请输入当前密码'
    if (pwd.newPassword.length < 10) {
      errors.newPassword = '新密码至少 10 位'
    } else if (!/[A-Za-z]/.test(pwd.newPassword) || !/\d/.test(pwd.newPassword)) {
      errors.newPassword = '新密码需同时包含字母和数字'
    }
    if (pwd.confirmPassword !== pwd.newPassword) errors.confirmPassword = '两次输入的新密码不一致'
    setPwdErrors(errors)
    if (Object.keys(errors).length > 0) return

    setPwdState({ status: 'loading', message: '' })
    try {
      const data = await userService.changePassword(pwd)
      if (data && data.ok === false) {
        setPwdErrors(data.fieldErrors || {})
        setPwdState({ status: 'error', message: data.summary || '修改失败，请稍后重试。' })
        return
      }
      setPwdState({ status: 'success', message: '密码已更新，请重新登录。' })
      closeModal()
      await logout()
      navigate('/login')
    } catch (err) {
      setPwdErrors(err?.payload?.fieldErrors || {})
      setPwdState({ status: 'error', message: err.message || '修改失败，请稍后重试。' })
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-ink-50">
      <SiteHeader onOpenChangePassword={() => setPwdOpen(true)} />
      <main className="flex-1">{children}</main>
      <Footer />
      <Modal open={pwdOpen} onClose={closeModal} title="修改密码" size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={closeModal}>取消</Button>
            <Button type="submit" form="site-change-pwd" loading={pwdState.status === 'loading'}>更新密码</Button>
          </>
        }
      >
        <form id="site-change-pwd" onSubmit={handleChangePassword} className="space-y-4">
          <TextField label="当前密码" type="password" autoComplete="current-password" value={pwd.currentPassword}
            onChange={(e) => setPwd((c) => ({ ...c, currentPassword: e.target.value }))} error={pwdErrors.currentPassword} />
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField label="新密码" type="password" autoComplete="new-password" value={pwd.newPassword}
              onChange={(e) => setPwd((c) => ({ ...c, newPassword: e.target.value }))} error={pwdErrors.newPassword} />
            <TextField label="确认新密码" type="password" autoComplete="new-password" value={pwd.confirmPassword}
              onChange={(e) => setPwd((c) => ({ ...c, confirmPassword: e.target.value }))} error={pwdErrors.confirmPassword} />
          </div>
          {pwdState.message && (
            <p className={`text-sm ${pwdState.status === 'success' ? 'text-emerald-600' : 'text-rose-600'}`} role="status">{pwdState.message}</p>
          )}
          <p className="text-[11px] leading-4 text-ink-400">新密码至少 10 位，需包含字母和数字；修改后需重新登录。</p>
        </form>
      </Modal>
    </div>
  )
}

export default SiteLayout
