/**
 * 注册。
 *
 * 站点配置（是否开放注册、是否需要邀请码/邮箱验证/人工审核）决定表单形态，
 * 所以进页面先 await 一次 site 配置，避免先渲染出错误表单再闪烁。
 */
import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { authApi } from '../../api/endpoints'
import { Button, Field, Loading } from '../../components/ui'
import { useSite } from '../../store/site'
import { useToast } from '../../store/toast'

export default function Register() {
  const site = useSite()
  const { toast, toastErr } = useToast()
  const navigate = useNavigate()

  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [doneMsg, setDoneMsg] = useState('')
  const [form, setForm] = useState({
    username: '',
    email: '',
    password: '',
    password2: '',
    invite_code: '',
  })

  // SiteProvider 已经拉过配置，这里只需等它 ready
  if (!site.ready) {
    return (
      <div className="auth-wrap">
        <div className="auth-box">
          <Loading />
        </div>
      </div>
    )
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    if (form.password !== form.password2) {
      toast('两次输入的密码不一致', 'err')
      return
    }
    setBusy(true)
    try {
      const d = await authApi.register({
        username: form.username,
        email: form.email,
        password: form.password,
        invite_code: form.invite_code,
      })
      setDoneMsg(d.msg || '注册成功')
      setDone(true)
      if (!d.need_verify && !d.need_approve) {
        toast('注册成功，正在跳转登录')
        window.setTimeout(() => navigate('/login', { replace: true }), 1400)
      }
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
          <div className="d">注册账号</div>
        </div>

        {!site.registerEnabled ? (
          <div className="card">
            <div className="empty">
              <div className="big">本站已关闭注册</div>
              <div>请联系管理员开通账号</div>
            </div>
          </div>
        ) : done ? (
          <div className="card">
            <div className="empty">
              <div className="big">{doneMsg}</div>
              {site.needVerify ? (
                <div>请前往邮箱点击验证链接，完成后再登录</div>
              ) : site.needApprove ? (
                <div>账号需要管理员审核通过后才能登录</div>
              ) : null}
              <Link to="/login" className="btn btn-primary mt-14">
                去登录
              </Link>
            </div>
          </div>
        ) : (
          <div className="card">
            <form className="stack" onSubmit={submit}>
              <Field label="用户名" required>
                <input
                  className="input"
                  placeholder="2-20 位，中文或字母开头"
                  autoComplete="username"
                  value={form.username}
                  onChange={(e) => setForm({ ...form, username: e.target.value })}
                />
              </Field>

              <Field label="邮箱" required>
                <input
                  className="input"
                  type="email"
                  placeholder="用于验证和找回密码"
                  autoComplete="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                />
              </Field>

              <Field label="密码" required>
                <input
                  className="input"
                  type="password"
                  placeholder="至少 8 位，含字母和数字"
                  autoComplete="new-password"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                />
              </Field>

              <Field label="确认密码" required>
                <input
                  className="input"
                  type="password"
                  autoComplete="new-password"
                  value={form.password2}
                  onChange={(e) => setForm({ ...form, password2: e.target.value })}
                />
              </Field>

              {site.needInvite && (
                <Field label="邀请码" required hint="本站为邀请制，请向管理员索取">
                  <input
                    className="input input-mono"
                    placeholder="AN-XXXX-XXXX"
                    value={form.invite_code}
                    onChange={(e) => setForm({ ...form, invite_code: e.target.value })}
                  />
                </Field>
              )}

              {site.needVerify && (
                <div className="alert mt-8">注册后需要前往邮箱点击验证链接才能登录</div>
              )}

              <Button type="submit" variant="primary" size="lg" block disabled={busy}>
                {busy && <span className="spin" />}
                {busy ? '提交中' : '注册'}
              </Button>
            </form>
          </div>
        )}

        <div className="auth-foot">
          已有账号？
          <Link to="/login">去登录</Link>
        </div>
      </div>
    </div>
  )
}
