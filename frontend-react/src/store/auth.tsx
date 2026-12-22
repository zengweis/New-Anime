/**
 * 认证状态。
 *
 * 与旧版的差异：把「载入用户」做成显式状态机（idle / loading / ready），
 * 路由守卫据此等待，不再依赖一个 ready 布尔 + 隐式 loading promise。
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { authApi } from '../api/endpoints'
import { onUnauthorized } from '../api/http'
import { getToken, setToken } from '../api/token'
import type { LoginResult, User } from '../api/types'

type AuthPhase = 'idle' | 'loading' | 'ready'

interface AuthContextValue {
  user: User | null
  phase: AuthPhase
  login: (account: string, password: string) => Promise<LoginResult>
  logout: () => void
  reload: () => Promise<User | null>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [phase, setPhase] = useState<AuthPhase>('idle')
  // 并发去重：多个组件同时触发 reload 只发一次请求
  const inflight = useRef<Promise<User | null> | null>(null)

  const reload = useCallback(async (): Promise<User | null> => {
    if (inflight.current) return inflight.current

    if (!getToken()) {
      setUser(null)
      setPhase('ready')
      return null
    }

    setPhase((p) => (p === 'ready' ? p : 'loading'))
    inflight.current = (async () => {
      try {
        const me = await authApi.me()
        setUser(me)
        return me
      } catch {
        setUser(null)
        return null
      } finally {
        inflight.current = null
        setPhase('ready')
      }
    })()

    return inflight.current
  }, [])

  const login = useCallback(async (account: string, password: string) => {
    const result = await authApi.login(account, password)
    setToken(result.token)
    setUser(result.user)
    setPhase('ready')
    return result
  }, [])

  const logout = useCallback(() => {
    setToken('')
    setUser(null)
    setPhase('ready')
  }, [])

  // 首次挂载就载入用户，避免路由守卫多等一帧
  useEffect(() => {
    void reload()
  }, [reload])

  // 令牌失效统一收口：清空本地用户态，跳转由路由守卫的下一次渲染处理
  useEffect(() => {
    onUnauthorized(() => {
      setUser(null)
      setPhase('ready')
    })
    return () => onUnauthorized(null)
  }, [])

  const value = useMemo(
    () => ({ user, phase, login, logout, reload }),
    [user, phase, login, logout, reload]
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth 必须在 <AuthProvider> 内使用')
  return ctx
}
