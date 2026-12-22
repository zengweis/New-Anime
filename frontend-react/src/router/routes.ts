/**
 * 路由表。
 *
 * 与旧版的对应关系一一保留（路径不变，深链接不会失效）。
 * 权限用一个 `guard` 字段声明，由 <RequireGuard> 统一判定，
 * 而不是像旧版那样散布在 meta 上再在 beforeEach 里 if 串。
 */
import { lazy } from 'react'
import type { ComponentType, LazyExoticComponent } from 'react'

export type Guard = 'public' | 'auth' | 'admin' | 'guest'

export interface RouteDef {
  path: string
  element: LazyExoticComponent<ComponentType>
  guard?: Guard
  /** 整页布局（无顶栏/页脚），登录注册类页面用 */
  plain?: boolean
  children?: RouteDef[]
}

export const routes: RouteDef[] = [
  { path: '/', element: lazy(() => import('../pages/Home')), guard: 'public' },
  { path: '/browse', element: lazy(() => import('../pages/Browse')), guard: 'public' },
  { path: '/anime/:id', element: lazy(() => import('../pages/AnimeDetail')), guard: 'public' },
  { path: '/play/:id', element: lazy(() => import('../pages/Player')), guard: 'auth' },
  // /me 现在只是一个重定向页（→ /user/{自己}），未登录的跳转由页面内部处理
  { path: '/me', element: lazy(() => import('../pages/Me')), guard: 'public' },
  { path: '/user/:id', element: lazy(() => import('../pages/UserHome')), guard: 'public' },
  // 二级页：修改密码。必须登录；页面内部还会校验 id 是否本人。
  // React Router v6 按「具体度」排序，/:id/password 不会被 /:id 抢走，顺序不影响。
  {
    path: '/user/:id/password',
    element: lazy(() => import('../pages/user/ChangePassword')),
    guard: 'auth',
  },
  { path: '/wish', element: lazy(() => import('../pages/WishWall')), guard: 'public' },
  // 站内信（登录后可见）
  { path: '/messages', element: lazy(() => import('../pages/Messages')), guard: 'auth' },
  // 一起看房间：房间页 + 分享链接落地页
  { path: '/watch/:roomId', element: lazy(() => import('../pages/WatchRoom')), guard: 'public' },
  { path: '/share/watchroom/:token', element: lazy(() => import('../pages/ShareWatchRoom')), guard: 'public' },

  { path: '/login', element: lazy(() => import('../pages/auth/Login')), guard: 'guest', plain: true },
  { path: '/register', element: lazy(() => import('../pages/auth/Register')), guard: 'guest', plain: true },
  { path: '/verify-email', element: lazy(() => import('../pages/auth/VerifyEmail')), guard: 'public', plain: true },
  { path: '/forgot-password', element: lazy(() => import('../pages/auth/ForgotPassword')), guard: 'guest', plain: true },
  { path: '/reset-password', element: lazy(() => import('../pages/auth/ResetPassword')), guard: 'public', plain: true },
]

/** 后台子路由（由 AdminLayout 渲染成嵌套） */
export interface AdminRouteDef {
  path: string
  element: LazyExoticComponent<ComponentType>
  label: string
  group: string
}

export const adminGroups: Array<{ title: string; items: AdminRouteDef[] }> = [
  {
    title: '内容',
    items: [
      { path: '', element: lazy(() => import('../pages/admin/Overview')), label: '总览', group: '内容' },
      { path: 'animes', element: lazy(() => import('../pages/admin/Animes')), label: '番剧管理', group: '内容' },
      { path: 'rules', element: lazy(() => import('../pages/admin/Rules')), label: '匹配规则', group: '内容' },
      { path: 'wishes', element: lazy(() => import('../pages/admin/AdminWishes')), label: '许愿墙', group: '内容' },
      { path: 'danmaku', element: lazy(() => import('../pages/admin/Danmaku')), label: '弹幕', group: '内容' },
    ],
  },
  {
    title: '采集',
    items: [
      { path: 'feeds', element: lazy(() => import('../pages/admin/Feeds')), label: '订阅源', group: '采集' },
      { path: 'items', element: lazy(() => import('../pages/admin/Items')), label: '条目池', group: '采集' },
    ],
  },
  {
    title: '运行',
    items: [
      { path: 'downloads', element: lazy(() => import('../pages/admin/Downloads')), label: '下载任务', group: '运行' },
      { path: 'uploads', element: lazy(() => import('../pages/admin/S3Tasks')), label: '上传任务', group: '运行' },
    ],
  },
  {
    title: '系统',
    items: [
      { path: 'users', element: lazy(() => import('../pages/admin/Users')), label: '用户', group: '系统' },
      { path: 'messages', element: lazy(() => import('../pages/admin/Messages')), label: '站内信', group: '系统' },
      { path: 'invites', element: lazy(() => import('../pages/admin/Invites')), label: '邀请码', group: '系统' },
      { path: 'settings', element: lazy(() => import('../pages/admin/Settings')), label: '设置', group: '系统' },
    ],
  },
]
