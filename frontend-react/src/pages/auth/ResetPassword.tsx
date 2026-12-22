import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { authApi } from '../../api/endpoints'
import { Button, Field } from '../../components/ui'
import { useToast } from '../../store/toast'

export default function ResetPassword() {
  const { toast, toastErr } = useToast()
  const [params] = useSearchParams()
  const token = params.get('token') || ''

  const [password, setPassword] = useState('')
  const [password2, setPassword2] = useState('')
  const [busy, setBusy] = useState(false)
  const [ok, setOk] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    if (!token) {
      toast('链接缺少令牌', 'err')
      return
    }
    if (password !== password2) {
      toast('两次输入的密码不一致', 'err')
      return
    }
    setBusy(true)
    try {
      await authApi.resetPassword(token, password)
      setOk(true)
      toast('密码已重置')
    } catch (err) {
      toastErr(err)
    }
    setBusy(false)
  }

  return (
    <div className="auth-wrap">
      <div className="auth-box">
        <div className="auth-brand">
          <div className="n">设置新密码</div>
          <div className="d">至少 8 位，需同时包含字母和数字</div>
        </div>

        <div className="card">
          {ok ? (
            <div className="empty">
              <div className="big">密码已重置</div>
              <div>现在可以用新密码登录了</div>
              <Link to="/login" className="btn btn-primary mt-14">
                去登录
              </Link>
            </div>
          ) : (
            <form className="stack" onSubmit={submit}>
              <Field label="新密码">
                <input
                  className="input"
                  type="password"
                  autoComplete="new-password"
                  autoFocus
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </Field>
              <Field label="确认新密码">
                <input
                  className="input"
                  type="password"
                  autoComplete="new-password"
                  value={password2}
                  onChange={(e) => setPassword2(e.target.value)}
                />
              </Field>
              <Button type="submit" variant="primary" size="lg" block disabled={busy}>
                {busy && <span className="spin" />}
                {busy ? '提交中' : '确认修改'}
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
