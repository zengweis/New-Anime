import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { authApi } from '../../api/endpoints'
import { Button, Field } from '../../components/ui'
import { useToast } from '../../store/toast'

export default function ForgotPassword() {
  const { toast, toastErr } = useToast()
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || !email.trim()) return
    setBusy(true)
    try {
      const r = await authApi.forgotPassword(email.trim())
      setSent(true)
      toast(r?.msg || '若该邮箱已注册，重置链接已发送')
    } catch (err) {
      toastErr(err)
    }
    setBusy(false)
  }

  return (
    <div className="auth-wrap">
      <div className="auth-box">
        <div className="auth-brand">
          <div className="n">找回密码</div>
          <div className="d">输入注册邮箱，我们会发送重置链接</div>
        </div>

        <div className="card">
          {sent ? (
            <div className="empty">
              <div className="big">邮件已发送</div>
              <div>请查收邮件（含垃圾箱），链接 1 小时内有效</div>
              <Link to="/login" className="btn mt-14">
                返回登录
              </Link>
            </div>
          ) : (
            <form className="stack" onSubmit={submit}>
              <Field label="注册邮箱">
                <input
                  className="input"
                  type="email"
                  autoFocus
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </Field>
              <Button type="submit" variant="primary" size="lg" block disabled={busy}>
                {busy && <span className="spin" />}
                {busy ? '发送中' : '发送重置链接'}
              </Button>
            </form>
          )}
        </div>

        <div className="auth-foot">
          <Link to="/login">返回登录</Link>
        </div>
      </div>
    </div>
  )
}
