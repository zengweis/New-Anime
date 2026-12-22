import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Button, Field } from '../../components/ui'
import { useAuth } from '../../store/auth'
import { useSite } from '../../store/site'
import { useToast } from '../../store/toast'

interface RedirectState {
  redirect?: string
}

export default function Login() {
  const { login } = useAuth()
  const site = useSite()
  const { toast, toastErr } = useToast()
  const navigate = useNavigate()
  const location = useLocation()

  const [account, setAccount] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || !account.trim() || !password) return
    setBusy(true)
    try {
      const d = await login(account.trim(), password)
      toast('欢迎回来，' + (d.user.nickname || d.user.username))
      // 守卫把来源路径放在 state.redirect 里，优先回原地
      const from = (location.state as RedirectState | null)?.redirect
      const redirect = from || new URLSearchParams(location.search).get('redirect') || '/'
      navigate(redirect, { replace: true })
    } catch (err) {
      toastErr(err)
    }
    setBusy(false)
  }

  return (
    <div className="auth-wrap">
      <div className="auth-box">
        <div className="auth-brand">
          <div className="n">{site.name}</div>
          <div className="d">登录后开始追番</div>
        </div>

        <div className="card">
          <form className="stack" onSubmit={submit}>
            <Field label="用户名或邮箱">
              <input
                className="input"
                autoComplete="username"
                autoFocus
                value={account}
                onChange={(e) => setAccount(e.target.value)}
              />
            </Field>
            <Field label="密码">
              <input
                className="input"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            <Button type="submit" variant="primary" size="lg" block disabled={busy}>
              {busy && <span className="spin" />}
              {busy ? '登录中' : '登录'}
            </Button>
          </form>

          <div className="between mt-14">
            <Link to="/forgot-password" className="small">
              忘记密码？
            </Link>
            <Link to="/register" className="small">
              注册新账号
            </Link>
          </div>
        </div>

        <div className="auth-foot">
          <Link to="/">← 返回首页</Link>
        </div>
      </div>
    </div>
  )
}
