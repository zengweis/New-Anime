/**
 * 后台外壳：侧边导航 + 内容区。
 *
 * 导航结构由 `router/routes.ts` 的 adminGroups 驱动，增删页面只改那一处。
 */
import { NavLink, Outlet } from 'react-router-dom'
import { adminGroups } from '../../router/routes'

export default function AdminLayout() {
  return (
    <div className="wrap-wide page">
      <div className="admin-shell">
        <aside className="admin-side">
          {adminGroups.map((group) => (
            <div key={group.title}>
              <div className="grp">{group.title}</div>
              {group.items.map((item) => (
                <NavLink
                  key={item.path}
                  to={item.path ? `/admin/${item.path}` : '/admin'}
                  end={item.path === ''}
                  className={({ isActive }) => (isActive ? 'on' : undefined)}
                >
                  {item.label}
                </NavLink>
              ))}
            </div>
          ))}
        </aside>

        <div className="admin-main">
          <Outlet />
        </div>
      </div>
    </div>
  )
}
