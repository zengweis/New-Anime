/**
 * /me → /user/{自己的 id}
 *
 * 保留这条路由的原因：
 *   ① 旧链接、书签、外部引用都还在用 /me，删掉会直接 404
 *   ② 顶栏导航「我的追番」指向 /me，改成写死 id 反而要在渲染时算 URL
 *
 * 用 Navigate replace（而不是 push），这样浏览器后退不会在
 * /me → /user/20 之间来回弹。
 */
import { Navigate } from 'react-router-dom'
import { Loading } from '../components/ui'
import { useAuth } from '../store/auth'

export default function Me() {
  const { user, phase } = useAuth()

  // 登录态还没确认：先别跳，否则会把已登录用户送去登录页
  if (phase !== 'ready') {
    return (
      <div className="wrap page">
        <Loading />
      </div>
    )
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ redirect: '/me' }} />
  }

  return <Navigate to={`/user/${user.id}`} replace />
}
