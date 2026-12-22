/**
 * 守卫组件。
 *
 * 替换旧版 `router.beforeEach` 里的一串 if：现在每个页面自己声明需要什么，
 * 由这个组件在渲染前判定，未通过就 <Navigate> 重定向（不产生一次白屏挂载）。
 */
import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../store/auth'
import type { Guard } from './routes'

interface Props {
  guard?: Guard
  children: ReactNode
}

export function RequireGuard({ guard = 'public', children }: Props) {
  const { user, phase } = useAuth()
  const location = useLocation()

  // 还在确认登录态：先憋住渲染，避免已登录用户被误弹到登录页
  if (guard !== 'public' && phase !== 'ready') {
    return (
      <div className="loading">
        <span className="spin" /> 加载中
      </div>
    )
  }

  if (guard === 'auth' && !user) {
    return <Navigate to="/login" replace state={{ redirect: location.pathname + location.search }} />
  }

  if (guard === 'admin' && user?.role !== 'admin') {
    return <Navigate to="/" replace />
  }

  if (guard === 'guest' && user) {
    return <Navigate to="/" replace />
  }

  return <>{children}</>
}
