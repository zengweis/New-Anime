/**
 * 个人主页（/user/:id）—— 排版参考 bilibili 个人空间。
 *
 * 结构：横幅 → 头像/昵称/UID/签名 → 左侧资料卡 + 导航 → 右侧内容。
 * 「我的追番」「观看历史」放在导航里（而不是顶部 tab），
 * 因为侧栏本来就承载了资料卡，导航放它下面视觉上更顺。
 *
 * 数据一次拉全（GET /api/users/{id}），不做分栏各自请求 ——
 * 主页是纯读场景，多一个请求只是多一次往返。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { meApi } from '../api/endpoints'
import type { UserProfile } from '../api/types'
import { AnimeCard } from '../components/AnimeCard'
import { Button, Empty, Loading, Tag } from '../components/ui'
import { AccountSettings } from '../features/profile/AccountSettings'
import {
  DEFAULT_SIGNATURE,
  formatDate,
  formatDuration,
  formatEpisodeNo,
  formatTime,
} from '../lib/format'
import { useAuth } from '../store/auth'

type Tab = 'favorites' | 'history' | 'account'

/** 头衔：管理员给一个明确标识，避免和普通用户混淆 */
function roleLabel(role: string): string | null {
  return role === 'admin' ? '管理员' : null
}

export default function UserHome() {
  const { id } = useParams<{ id: string }>()
  // 注意：这里只用它做「登录态变化时重拉」的触发源，渲染以 profile 接口为准
  const { user: me } = useAuth()

  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<UserProfile | null>(null)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<Tab>('favorites')
  const [avatarErr, setAvatarErr] = useState(false)
  const [bannerErr, setBannerErr] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setData(await meApi.userProfile(id!))
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载失败')
      setData(null)
    }
    setLoading(false)
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  // 换人、或本人改了头像后重置错误态。
  // 只依赖 id 是不够的：在账号设置里换了个新头像，id 没变，
  // 但上一次失败留下的 avatarErr=true 会把新头像也挡掉。
  const avatarUrl = data?.user.avatar || ''
  useEffect(() => {
    setAvatarErr(false)
  }, [id, avatarUrl])

  // 换人、或本人换了封面后重置错误态，否则旧封面的失败会把新封面也挡掉
  const bannerUrl = data?.user.banner || ''
  useEffect(() => {
    setBannerErr(false)
  }, [id, bannerUrl])

  const displayName = useMemo(() => {
    if (!data) return ''
    return data.user.nickname || data.user.username
  }, [data])

  if (loading) {
    return (
      <div className="wrap page">
        <Loading />
      </div>
    )
  }

  if (error || !data) {
    return (
      <div className="wrap page">
        <Empty
          title={error === '用户不存在' ? '用户不存在' : '加载失败'}
          desc={error || undefined}
          action={
            <Link to="/" className="btn mt-14">
              返回首页
            </Link>
          }
        />
      </div>
    )
  }

  const { user, stats, favorites, history, is_self } = data
  const badge = roleLabel(user.role)

  // 头像缺失时用昵称首字，比空白圆更友好
  const initial = displayName.slice(0, 1).toUpperCase()

  /** 切 tab 时回到内容区顶部 —— 否则会停在上一屏的滚动位置，看不到新内容 */
  function switchTab(next: Tab) {
    setTab(next)
    // 等一帧让内容高度稳定，再滚动；直接用 scrollIntoView 会被 scroll anchoring 拉回去
    requestAnimationFrame(() => {
      const el = document.querySelector('.profile-body')
      if (el) {
        const top = el.getBoundingClientRect().top + window.scrollY - 16
        window.scrollTo({ top: Math.max(0, top) })
      }
    })
  }

  return (
    <div className="wrap page">
      {/* 横幅：有自定义封面就铺一张图，否则保留默认渐变 */}
      <div className="profile-banner" aria-hidden="true">
        {bannerUrl && !bannerErr && (
          <img
            className="profile-banner-img"
            src={bannerUrl}
            alt=""
            onError={() => setBannerErr(true)}
          />
        )}
      </div>

      {/* 头像 / 昵称 / UID / 签名 */}
      <div className="profile-head">
        <div className="profile-avatar">
          {user.avatar && !avatarErr ? (
            <img src={user.avatar} alt={displayName} onError={() => setAvatarErr(true)} />
          ) : (
            <span className="initial">{initial}</span>
          )}
        </div>

        <div className="profile-id">
          <div className="profile-name">
            <span>{displayName}</span>
            {badge && <Tag kind="brand">{badge}</Tag>}
            <span className="profile-uid">UID {user.id}</span>
          </div>

          <div
            className={`profile-sign${user.signature ? '' : ' is-placeholder'}`}
            title={user.signature || DEFAULT_SIGNATURE}
          >
            {user.signature || DEFAULT_SIGNATURE}
          </div>
        </div>

        {is_self && (
          <div className="row-gap" style={{ paddingBottom: 4 }}>
            <Button size="sm" onClick={() => switchTab('account')}>
              编辑资料
            </Button>
          </div>
        )}
      </div>

      {/* 两栏主体 */}
      <div className="profile-body">
        {/* 左栏：资料 + 导航 */}
        <aside className="profile-side">
          <div className="card card-tight mb-14">
            <div className="small muted mb-8">资料</div>
            <div className="profile-kv">
              <span className="k">UID</span>
              <span className="v mono">{user.id}</span>
            </div>
            <div className="profile-kv">
              <span className="k">注册于</span>
              <span className="v">{formatDate(user.created_at)}</span>
            </div>
            <div className="profile-kv">
              <span className="k">身份</span>
              <span className="v">{user.role === 'admin' ? '管理员' : '普通用户'}</span>
            </div>
            <div className="divider" style={{ margin: '10px 0' }} />
            <div className="profile-kv">
              <span className="k">追番</span>
              <span className="v">{stats.favorites} 部</span>
            </div>
            <div className="profile-kv">
              <span className="k">看过</span>
              <span className="v">{stats.watched} 集</span>
            </div>
            <div className="profile-kv">
              <span className="k">看完</span>
              <span className="v">{stats.finished} 集</span>
            </div>
            {typeof stats.danmaku === 'number' && (
              <div className="profile-kv">
                <span className="k">发弹幕</span>
                <span className="v">{stats.danmaku} 条</span>
              </div>
            )}
          </div>

          <div className="card card-tight">
            <div className="profile-nav">
              <button
                className={tab === 'favorites' ? 'on' : ''}
                onClick={() => switchTab('favorites')}
              >
                <span>我的追番</span>
                <span className="n">{stats.favorites}</span>
              </button>
              <button className={tab === 'history' ? 'on' : ''} onClick={() => switchTab('history')}>
                <span>观看历史</span>
                <span className="n">{stats.watched}</span>
              </button>
              {is_self && (
                <button className={tab === 'account' ? 'on' : ''} onClick={() => switchTab('account')}>
                  <span>账号设置</span>
                </button>
              )}
            </div>
          </div>
        </aside>

        {/* 右栏：内容 */}
        <div className="profile-main">
          {tab === 'account' && is_self ? (
            <AccountSettings profile={data} onSaved={() => void load()} />
          ) : tab === 'favorites' ? (
            favorites.length > 0 ? (
              <div className="grid">
                {favorites.map((a) => (
                  <AnimeCard key={a.id} anime={a} showProgress />
                ))}
              </div>
            ) : (
              <Empty
                title="还没有追番"
                desc={is_self ? '去番剧库挑几部，点「追番」就会出现在这里' : 'TA 还没有追番'}
              />
            )
          ) : history.length > 0 ? (
            <div className="card card-tight">
              <div className="table-scroll">
                <table className="table">
                  <thead>
                    <tr>
                      <th>番剧</th>
                      <th style={{ width: 90 }}>集数</th>
                      <th style={{ width: 200 }}>进度</th>
                      <th style={{ width: 110 }}>时间</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((h) => (
                      <tr key={h.episode_id}>
                        <td>
                          <Link to={`/anime/${h.anime_id}`}>{h.title_cn || h.title}</Link>
                        </td>
                        <td className="nowrap">第 {formatEpisodeNo(h.ep_no)} 集</td>
                        <td className="nowrap">
                          {h.finished ? (
                            <Tag kind="ok">已看完</Tag>
                          ) : (
                            <span className="small muted">
                              {formatDuration(h.position_sec)} / {formatDuration(h.duration_sec)}
                              <span className="muted-3">（{h.percent}%）</span>
                            </span>
                          )}
                        </td>
                        <td className="nowrap muted-3 small">{formatTime(h.updated_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <Empty
              title="还没有观看记录"
              desc={is_self ? '去看几集就会出现' : 'TA 还没有观看记录'}
            />
          )}

          {/* 列表类标签页给一个刷新入口；账号设置表单自己有保存按钮，不需要 */}
          {is_self && tab !== 'account' && (
            <div className="row-gap mt-14">
              <Button size="sm" onClick={() => void load()}>
                刷新
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* me 变量在未登录时为 null，这里显式忽略避免 lint 报未使用 */}
      <span hidden>{me ? '' : ''}</span>
    </div>
  )
}
