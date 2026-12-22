/**
 * 应用入口。
 *
 * Provider 顺序有讲究：Toast 在最外层（其它层的错误都可能要弹提示），
 * 然后是 Site（顶栏要读站点名）与 Auth（顶栏要读用户态）。
 *
 * 路由树刻意是「平铺」的，不用嵌套 Outlet —— 原因：普通页要顶栏页脚、
 * 认证页要整页居中且无顶栏，两套外壳用同一个根 path 会互相覆盖。
 * 这里每个页面自己包一层外壳，路由表因此一目了然。
 */
import { StrictMode, Suspense } from 'react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import './styles'
import { AppShell, PlainShell } from './components/AppShell'
import { RequireGuard } from './router/RequireGuard'
import { adminGroups, routes } from './router/routes'
import type { Guard } from './router/routes'
import { AuthProvider } from './store/auth'
import { SiteProvider } from './store/site'
import { ToastProvider } from './store/toast'
import AdminLayout from './pages/admin/AdminLayout'
import NotFound from './pages/NotFound'

/**
 * 懒加载页面的哨兵。
 *
 * 为什么必须有：React Router 的 data router 不提供 Suspense 边界，
 * 而 React.lazy 在路由切换时会 suspend。React 18 在"同步渲染中 suspend
 * 却没有边界"时直接抛 Minified React error #426，整页崩成
 * "Unexpected Application Error"。
 *
 * 注意：首屏整页刷新时能侥幸渲染，光测整页就会漏掉这个 bug ——
 * 必须用站内跳转（history.pushState）才能复现。
 */
function PageFallback() {
  return (
    <div className="loading">
      <span className="spin" /> 加载中
    </div>
  )
}

function withSuspense(node: ReactNode) {
  return <Suspense fallback={<PageFallback />}>{node}</Suspense>
}

/** 普通页面：顶栏 + 内容 + 页脚 + 守卫 */
function page(element: ReactNode, guard: Guard = 'public') {
  return (
    <AppShell>
      <RequireGuard guard={guard}>{withSuspense(element)}</RequireGuard>
    </AppShell>
  )
}

/** 认证页面：整页居中，无顶栏 */
function plain(element: ReactNode, guard: Guard = 'public') {
  return (
    <PlainShell>
      <RequireGuard guard={guard}>{withSuspense(element)}</RequireGuard>
    </PlainShell>
  )
}

const router = createBrowserRouter([
  // ---- 用户侧 ----
  ...routes.map((r) => ({
    path: r.path,
    element: r.plain ? plain(<r.element />, r.guard) : page(<r.element />, r.guard),
  })),

  // ---- 后台 ----
  {
    path: '/admin',
    element: page(<AdminLayout />, 'admin'),
    children: adminGroups.flatMap((g) =>
      g.items.map((it) => ({ path: it.path, element: withSuspense(<it.element />) }))
    ),
  },

  { path: '*', element: page(<NotFound />) },
])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <SiteProvider>
        <AuthProvider>
          <RouterProvider router={router} />
        </AuthProvider>
      </SiteProvider>
    </ToastProvider>
  </StrictMode>
)
