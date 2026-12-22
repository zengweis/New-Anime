/**
 * 邮箱验证。
 *
 * 页面一进来就拿 query 里的 token 去验，所以用一个三态机渲染：
 * loading → ok / fail。失败分支额外提供「重发验证邮件」。
 */
import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { authApi } from '../../api/endpoints'
import { Button, Field } from '../../components/ui'
import { useToast } from '../../store/toast'

type Phase = 'loading' | 'ok' | 'fail'

export default function VerifyEmail() {
  const { toast, toastErr } = useToast()
  const [params] = useSearchParams()
  const token = params.get('token') || ''

  const [phase, setPhase] = useState<Phase>('loading')
  const [msg, setMsg] = useState('')
  const [email, setEmail] = useState('')
  const [resending, setResending] = useState(false)
  const started = useRef(false)

  useEffect(() => {
    // StrictMode 下 effect 会跑两次，用 ref 挡住重复提交
    if (started.current) return
    started.current = true

    if (!token) {
      setPhase('fail')
      setMsg('链接缺少验证令牌，请从邮件里重新点击')
      return
    }

    authApi
      .verifyEmail(token)
      .then(() => {
        setPhase('ok')
        setMsg('邮箱验证成功，现在可以登录了')
      })
      .catch((e: unknown) => {
        setPhase('fail')
        setMsg(e instanceof Error ? e.message : '验证失败')
      })
  }, [token])

  async function resend() {
    if (!email.trim()) {
      toast('请先填写注册邮箱', 'err')
      return
    }
    setResending(true)
    try {
      const r = await authApi.resendVerify(email.trim())
      toast(r?.msg || '若邮箱未验证，验证信已重新发送')
    } catch (e) {
      toastErr(e)
    }
    setResending(false)
  }

  return (
    <div className="auth-wrap">
      <div className="auth-box">
        <div className="card">
          {phase === 'loading' ? (
            <div className="loading">
              <span className="spin" /> 正在验证
            </div>
          ) : phase === 'ok' ? (
            <div className="empty">
              <div className="big">{msg}</div>
              <Link to="/login" className="btn btn-primary mt-14">
                去登录
              </Link>
            </div>
          ) : (
            <>
              <div className="empty" style={{ paddingBottom: 20 }}>
                <div className="big">验证失败</div>
                <div>{msg}</div>
              </div>

              <div className="divider" />

              <div className="stack-s">
                <Field label="重新发送验证邮件">
                  <div className="row-gap">
                    <input
                      className="input"
                      type="email"
                      placeholder="注册邮箱"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                    <Button disabled={resending} onClick={resend}>
                      {resending ? '发送中' : '发送'}
                    </Button>
                  </div>
                </Field>
              </div>
            </>
          )}
        </div>

        <div className="auth-foot">
          <Link to="/login">返回登录</Link>
        </div>
      </div>
    </div>
  )
}
