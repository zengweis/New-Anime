/**
 * 应用外壳：顶栏 + 内容 + 页脚 + Toast。
 *
 * 与旧 App.vue 的差异：
 *   - 搜索框改成受控 + 提交走路由，不再用 watch 回填
 *   - 页脚/顶栏只在这里出现一次，plain 布局（登录注册）单独一个 <Outlet> 分支
 */
import { useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { meApi } from '../api/endpoints'
import { useAuth } from '../store/auth'
import { useSite } from '../store/site'
import { useToast } from '../store/toast'

const NAV = [
  { to: '/', label: '首页', end: true },
  { to: '/browse', label: '番剧库' },
  { to: '/me', label: '个人主页' },
]

export function AppShell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth()
  const site = useSite()
  const { toast, toasts } = useToast()
  const navigate = useNavigate()
  const location = useLocation()
  const [keyword, setKeyword] = useState('')
  /** 头像加载失败就降级成首字，否则会一直显示一个破图方块 */
  const [avatarErr, setAvatarErr] = useState(false)
  const [unread, setUnread] = useState(0)

  // 未读站内信数：登录后轮询，收到页面内「messages-changed」事件时立即刷新
  useEffect(() => {
    if (!user) {
      setUnread(0)
      return
    }
    let alive = true
    const refresh = () => {
      meApi
        .unreadMessageCount()
        .then((d) => {
          if (alive) setUnread(Number(d.count) || 0)
        })
        .catch(() => {})
    }
    refresh()
    const timer = window.setInterval(refresh, 30000)
    window.addEventListener('messages-changed', refresh)
    return () => {
      alive = false
      window.clearInterval(timer)
      window.removeEventListener('messages-changed', refresh)
    }
  }, [user?.id])

  // 换账号（用户 id 变了）时重置，否则新用户的正常头像也会被挡掉
  useEffect(() => {
    setAvatarErr(false)
  }, [user?.id, user?.avatar])

  // 从别的页面点「番剧库」带 keyword 过来时，回填输入框
  useEffect(() => {
    const q = new URLSearchParams(location.search).get('keyword')
    setKeyword(q || '')
  }, [location.search])

  function submitSearch(e: FormEvent) {
    e.preventDefault()
    const q = keyword.trim()
    navigate(q ? `/browse?keyword=${encodeURIComponent(q)}` : '/browse')
  }

  function doLogout() {
    logout()
    toast('已退出登录')
    navigate('/')
  }

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/" className="logo">
            {site.name}
          </Link>

          <nav className="nav">
            {NAV.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                end={n.end}
                className={({ isActive }) => (isActive ? 'on' : undefined)}
              >
                {n.label}
              </NavLink>
            ))}
          </nav>

          <div className="spacer" />

          <form className="row-gap" style={{ width: 210 }} onSubmit={submitSearch}>
            <input
              className="input input-sm"
              type="search"
              placeholder="搜索番剧"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
          </form>

          {user ? (
            <>
              {user.role === 'admin' && (
                <Link to="/admin" className="btn btn-sm">
                  管理后台
                </Link>
              )}
              <Link
                to="/messages"
                className="topbar-msg"
                title={unread > 0 ? `站内信（${unread} 条未读）` : '站内信'}
              >
                <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden>
                  <path
                    d="M4 6h16v12H4z"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M4 7l8 6 8-6"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinejoin="round"
                  />
                </svg>
                {unread > 0 && (
                  <span className="topbar-badge">{unread > 99 ? '99+' : unread}</span>
                )}
              </Link>
              <div className="row-gap">
                {/*
                 * 用户名做成链接去个人主页（/user/:id）。
                 * 加 title 是为了说明「点这里能看主页」—— 纯文字链接没有视觉暗示，
                 * 用户不会想到它可以点。
                 */}
                <Link
                  to={`/user/${user.id}`}
                  className="topbar-user"
                  title="查看我的个人主页"
                >
                  {user.avatar && !avatarErr ? (
                    <img
                      src={user.avatar}
                      alt=""
                      className="topbar-avatar"
                      onError={() => setAvatarErr(true)}
                    />
                  ) : (
                    <span className="topbar-avatar initial">
                      {(user.nickname || user.username).slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="small">{user.nickname || user.username}</span>
                </Link>
                <button className="btn btn-sm btn-ghost" onClick={doLogout}>
                  退出
                </button>
              </div>
            </>
          ) : (
            <>
              <Link to="/login" className="btn btn-sm">
                登录
              </Link>
              <Link to="/register" className="btn btn-sm btn-primary">
                注册
              </Link>
            </>
          )}
        </div>
      </header>

      <main>
        {children}
      </main>

      <footer className="center muted-3 tiny" style={{ padding: '28px 20px 40px' }}>
        {site.name} · {site.tagline}
      </footer>

      <div className="toast-wrap">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind === 'err' ? 'toast-err' : 'toast-ok'}`}>
            {t.msg}
          </div>
        ))}
      </div>
    </>
  )
}

/** 整页布局（登录/注册/验证/重置密码），没有顶栏页脚 */
export function PlainShell({ children }: { children: ReactNode }) {
  const { toasts } = useToast()
  return (
    <>
      {children}
      <div className="toast-wrap">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind === 'err' ? 'toast-err' : 'toast-ok'}`}>
            {t.msg}
          </div>
        ))}
      </div>
    </>
  )
}
