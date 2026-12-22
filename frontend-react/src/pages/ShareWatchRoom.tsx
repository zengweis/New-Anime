/**
 * 房间分享链接落地页 /share/watchroom/:token（token = uid + 房间号6位）。
 * 解析 token → 查房间信息；无需密码直接进房间；需要密码则校验后带密码进入。
 */
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { watchApi } from '../api/endpoints'
import { getToken, setActiveWatchGuestToken, setWatchGuestToken } from '../api/token'
import { Button, Loading } from '../components/ui'
import { useToast } from '../store/toast'

export default function ShareWatchRoom() {
  const { token } = useParams<{ token: string }>()
  const navigate = useNavigate()
  const { toastErr } = useToast()

  const [loading, setLoading] = useState(true)
  const [errorMsg, setErrorMsg] = useState('')
  const [roomId, setRoomId] = useState(0)
  const [hasPwd, setHasPwd] = useState(false)
  const [password, setPassword] = useState('')
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    let cancelled = false
    async function run() {
      setLoading(true)
      setErrorMsg('')
      try {
        const tk = String(token || '')
        if (!/^\d+$/.test(tk) || tk.length <= 6) {
          throw new Error('分享链接无效')
        }
        const id = Number(tk.slice(-6))
        setRoomId(id)
        const r = getToken() ? await watchApi.info(id) : await watchApi.infoGuest(id, tk)
        if (cancelled) return
        if (!r.has_password) {
          // 无需密码：直接进房间页（房间页会建立 WS）
          navigate(`/watch/${id}?share=${encodeURIComponent(tk)}`, {
            replace: true,
            state: { share_token: tk },
          })
          return
        }
        setHasPwd(true)
        setLoading(false)
      } catch (e) {
        if (!cancelled) {
          setErrorMsg(e instanceof Error ? e.message : String(e))
          setLoading(false)
        }
      }
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [token, navigate])

  async function verify() {
    if (!password.trim() || checking) return
    setChecking(true)
    try {
      const tk = String(token || '')
      if (getToken()) {
        await watchApi.join(roomId, password.trim())
      } else {
        const r = await watchApi.joinGuest(roomId, tk, password.trim())
        const guest = String(r.guest_token || '')
        if (guest) {
          setWatchGuestToken(roomId, guest)
          setActiveWatchGuestToken(guest)
        }
      }
      sessionStorage.setItem(`watch_pwd_${roomId}`, password.trim())
      navigate(`/watch/${roomId}?share=${encodeURIComponent(tk)}`, {
        replace: true,
        state: { password: password.trim(), share_token: tk },
      })
    } catch (e) {
      toastErr(e)
    }
    setChecking(false)
  }

  if (loading) {
    return (
      <div className="wrap page">
        <Loading text="正在打开房间…" />
      </div>
    )
  }

  if (errorMsg) {
    return (
      <div className="wrap page">
        <div className="card empty">
          <div className="big">房间链接无效</div>
          <div>{errorMsg}</div>
          <div className="mt-14">
            <Link to="/" className="btn btn-sm">
              返回首页
            </Link>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="wrap page">
      <div className="card" style={{ maxWidth: 420, margin: '40px auto' }}>
        <h2>输入房间密码</h2>
        <div className="small muted-3 mt-8">这个房间开启了密码保护，请输入分享者给的房间密码。</div>
        <div className="row-gap mt-14">
          <input
            className="input"
            type="password"
            placeholder="房间密码"
            maxLength={32}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void verify()}
          />
          <Button variant="primary" disabled={checking || !password.trim()} onClick={() => void verify()}>
            {checking ? '验证中…' : '进入房间'}
          </Button>
        </div>
        {!hasPwd && <div className="tiny muted-3 mt-8">无需密码，正在进入…</div>}
      </div>
    </div>
  )
}
