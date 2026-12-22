/**
 * 站点公开配置（/api/auth/config）。
 *
 * 全站单例：顶栏、登录页、注册页都读这份，只请求一次。
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { authApi } from '../api/endpoints'

export interface SiteState {
  name: string
  tagline: string
  registerEnabled: boolean
  needInvite: boolean
  needVerify: boolean
  needApprove: boolean
  /** 全站背景图地址，空字符串表示不启用 */
  bgUrl: string
  /** 背景遮罩不透明度 0.3~1；越大背景越淡、文字越清楚 */
  bgOpacity: number
  ready: boolean
}

const INITIAL: SiteState = {
  name: '小橘动漫站',
  tagline: '私人追番库',
  registerEnabled: true,
  needInvite: false,
  needVerify: false,
  needApprove: false,
  bgUrl: '',
  bgOpacity: 0.82,
  ready: false,
}

interface SiteContextValue extends SiteState {
  reload: () => Promise<void>
}

const SiteContext = createContext<SiteContextValue | null>(null)

/**
 * 把背景图应用到页面。
 *
 * 实现方式：在 <html> 上挂 CSS 变量，由 styles/base.css 里的 body::before 消费。
 * 不用 inline style 直接改 background 的原因：
 *   ① 遮罩需要一层半透明叠层，否则花哨背景会把正文盖得看不清；
 *   ② 变量方案让样式集中在 CSS 里，JS 只管传值，职责更清。
 *
 * 传空串 = 清除背景，回到默认纯色底。
 */
function applyBackground(url: string, opacity: number): void {
  const root = document.documentElement
  if (!url) {
    root.style.removeProperty('--site-bg-image')
    root.style.removeProperty('--site-bg-mask')
    root.removeAttribute('data-has-bg')
    return
  }
  // 用双引号包住 URL，避免地址里的括号/逗号破坏 CSS 语法
  root.style.setProperty('--site-bg-image', `url("${url.replace(/"/g, '%22')}")`)
  root.style.setProperty('--site-bg-mask', String(opacity))
  root.setAttribute('data-has-bg', '1')
}

export function SiteProvider({ children }: { children: ReactNode }) {
  const [site, setSite] = useState<SiteState>(INITIAL)

  const reload = useCallback(async () => {
    let next = INITIAL
    try {
      const c = await authApi.config()
      const opacity = Number(c.site_bg_opacity)
      next = {
        name: c.site_name || INITIAL.name,
        tagline: INITIAL.tagline,
        registerEnabled: !!c.enabled,
        needInvite: !!c.need_invite,
        needVerify: !!c.need_verify,
        needApprove: !!c.need_approve,
        bgUrl: c.site_bg_url || '',
        bgOpacity: Number.isFinite(opacity) && opacity > 0 ? Math.min(1, Math.max(0.3, opacity)) : 0.82,
        ready: true,
      }
    } catch {
      // 拉不到就用默认值，不阻塞渲染
      next = { ...INITIAL, ready: true }
    }
    setSite(next)
    document.title = next.name
    applyBackground(next.bgUrl, next.bgOpacity)
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  const value = useMemo(() => ({ ...site, reload }), [site, reload])
  return <SiteContext.Provider value={value}>{children}</SiteContext.Provider>
}

export function useSite(): SiteContextValue {
  const ctx = useContext(SiteContext)
  if (!ctx) throw new Error('useSite 必须在 <SiteProvider> 内使用')
  return ctx
}
