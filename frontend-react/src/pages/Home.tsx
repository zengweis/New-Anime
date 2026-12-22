/**
 * 首页：追番更新 + 最近入库。
 *
 * 首屏只依赖 `/api/home` 一个接口，拿不到就展示空态。
 * （「继续观看」已移除：它只对已登录且有播放记录的人有意义，
 *   却要在首屏多等一个 /api/me/continue 请求，性价比很低；
 *   需要续看时从播放页「上一集/继续」或个人主页的历史列表进入。）
 */
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { contentApi } from '../api/endpoints'
import type { HomeData } from '../api/types'
import { AnimeCard } from '../components/AnimeCard'
import { Empty, Loading } from '../components/ui'
import { useAuth } from '../store/auth'
import { useToast } from '../store/toast'

const EMPTY_HOME: HomeData = {
  recent: [],
  fav_updates: [],
  stats: { anime: 0, episode: 0 },
}

export default function Home() {
  const { user } = useAuth()
  const { toastErr } = useToast()
  const [loading, setLoading] = useState(true)
  const [home, setHome] = useState<HomeData>(EMPTY_HOME)

  useEffect(() => {
    let cancelled = false

    async function load() {
      try {
        const data = await contentApi.home()
        if (!cancelled) setHome(data)
      } catch (e) {
        if (!cancelled) toastErr(e)
      }
      if (!cancelled) setLoading(false)
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [toastErr])

  if (loading) {
    return (
      <div className="wrap page">
        <Loading />
      </div>
    )
  }

  return (
    <div className="wrap page">
      {/* 追番更新 */}
      {home.fav_updates?.length > 0 && (
        <section className="mb-14">
          <div className="between mb-8">
            <h2>我的追番</h2>
            <Link to="/me" className="small">
              全部追番 →
            </Link>
          </div>
          <div className="grid">
            {home.fav_updates.map((a) => (
              <AnimeCard key={a.id} anime={a} showProgress />
            ))}
          </div>
        </section>
      )}

      {/* 最近入库 */}
      <section>
        <div className="between mb-8">
          <h2>最近入库</h2>
          <span className="small muted-3">
            共 {home.stats.anime} 部 · {home.stats.episode} 集
          </span>
        </div>

        {home.recent.length > 0 ? (
          <div className="grid">
            {home.recent.map((a) => (
              <AnimeCard key={a.id} anime={a} />
            ))}
          </div>
        ) : (
          <Empty
            title="库里还没有番剧"
            desc={user?.role === 'admin' ? '添加订阅源并配置匹配规则后，新番会自动出现在这里' : undefined}
            action={
              user?.role === 'admin' ? (
                <Link to="/admin/feeds" className="btn btn-primary mt-14">
                  去后台配置
                </Link>
              ) : undefined
            }
          />
        )}
      </section>
    </div>
  )
}
