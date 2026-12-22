/**
 * 修改密码（二级页面 /user/:id/password）。
 *
 * 为什么从「账号设置」里拆出来独立成页：
 *   原先是和其他卡片挤在一个竖排列表里，用户要翻过「编辑资料」才能看到它；
 *   而且密码是最敏感的操作，混在普通资料编辑旁边容易误触。
 *   拆成独立 URL 之后：可以单独发链接、可以浏览器后退、
 *   也让「账号设置」页聚焦在「展示型资料」上。
 *
 * 权限：路由层要求登录（guard: 'auth'），页面内再校验 id 是不是自己 ——
 * 否则任何登录用户都能打开 /user/别人/password 看到一个可他提交不了的假表单。
 */
import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { authApi } from '../../api/endpoints'
import { Button, Field, Loading } from '../../components/ui'
import { useAuth } from '../../store/auth'
import { useToast } from '../../store/toast'

export default function ChangePassword() {
  const { id } = useParams<{ id: string }>()
  const { user, phase } = useAuth()
  const { toast, toastErr } = useToast()

  const [pwd, setPwd] = useState({ old_password: '', new_password: '', new_password2: '' })
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)

  // 登录态未确认前不渲染表单，避免闪一下再跳走
  if (phase !== 'ready') {
    return (
      <div className="wrap page">
        <Loading />
      </div>
    )
  }

  // 不是本人：直接送回自己的主页，不暴露「这里有个密码页」
  if (!user || String(user.id) !== String(id)) {
    return <Navigate to={user ? `/user/${user.id}` : '/login'} replace />
  }

  const tooShort = pwd.new_password.length > 0 && pwd.new_password.length < 8
  const mismatch =
    pwd.new_password2.length > 0 && pwd.new_password !== pwd.new_password2

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return

    if (!pwd.old_password) {
      toast('请输入当前密码', 'err')
      return
    }
    if (pwd.new_password.length < 8) {
      toast('新密码至少 8 位', 'err')
      return
    }
    if (pwd.new_password !== pwd.new_password2) {
      toast('两次输入的新密码不一致', 'err')
      return
    }
    if (pwd.new_password === pwd.old_password) {
      toast('新密码不能与当前密码相同', 'err')
      return
    }

    setBusy(true)
    try {
      await authApi.changePassword(pwd.old_password, pwd.new_password)
      setPwd({ old_password: '', new_password: '', new_password2: '' })
      setDone(true)
      toast('密码已修改')
    } catch (err) {
      toastErr(err)
    }
    setBusy(false)
  }

  return (
    <div className="wrap page">
      <div className="mb-14">
        <Link to={`/user/${user.id}`} className="small">
          ← 返回个人主页
        </Link>
        <h1 className="mt-8">修改密码</h1>
      </div>

      <div className="card" style={{ maxWidth: 460 }}>
        {done ? (
          <div className="empty">
            <div className="big">密码已修改</div>
            <div>当前会话仍然有效，无需重新登录</div>
            <Link to={`/user/${user.id}`} className="btn btn-primary mt-14">
              返回个人主页
            </Link>
          </div>
        ) : (
          <form className="stack" onSubmit={submit}>
            <Field label="当前密码">
              <input
                className="input"
                type="password"
                autoComplete="current-password"
                autoFocus
                value={pwd.old_password}
                onChange={(e) => setPwd({ ...pwd, old_password: e.target.value })}
              />
            </Field>

            <Field
              label="新密码"
              hint={tooShort ? '至少 8 位，需同时包含字母和数字' : '至少 8 位，含字母和数字'}
            >
              <input
                className="input"
                type="password"
                autoComplete="new-password"
                value={pwd.new_password}
                onChange={(e) => setPwd({ ...pwd, new_password: e.target.value })}
              />
            </Field>

            <Field label="确认新密码">
              <input
                className="input"
                type="password"
                autoComplete="new-password"
                value={pwd.new_password2}
                onChange={(e) => setPwd({ ...pwd, new_password2: e.target.value })}
              />
            </Field>

            {mismatch && <div className="alert alert-err">两次输入的新密码不一致</div>}

            <div className="row-gap">
              <Button type="submit" variant="primary" disabled={busy}>
                {busy ? '提交中…' : '确认修改'}
              </Button>
              <Link to={`/user/${user.id}`} className="btn btn-sm btn-ghost">
                取消
              </Link>
            </div>

            <div className="alert">
              忘记当前密码？可以退出登录后走「
              <Link to="/forgot-password">忘记密码</Link>
              」流程，通过邮箱重置。
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
