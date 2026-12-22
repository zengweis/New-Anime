/**
 * 番剧详情：封面 + 信息 + 追番 + 选集。
 *
 * 「继续播放」的目标：优先第一个没看完的集，全看完则回到第一集。
 * 多版本片源时，链接上带 ?version= 指向选中的那份。
 */
import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { contentApi, meApi } from '../api/endpoints'
import type { Anime, EpisodeBrief } from '../api/types'
import { Button, Empty, Loading, Tag } from '../components/ui'
import { SEASON_CN, formatDuration, formatEpisodeNo } from '../lib/format'
import { useAuth } from '../store/auth'
import { useToast } from '../store/toast'

/** 播放链接：选中的版本不是主 id 时把 version 带上 */
function playTarget(ep: EpisodeBrief): string {
  const selected = Number(ep.selected_version_id) || ep.id
  return Number(selected) === Number(ep.id)
    ? `/play/${ep.id}`
    : `/play/${ep.id}?version=${selected}`
}

export default function AnimeDetail() {
  const { id } = useParams<{ id: string }>()
  const { user } = useAuth()
  const { toast, toastErr } = useToast()

  const [loading, setLoading] = useState(true)
  const [anime, setAnime] = useState<Anime | null>(null)
  const [episodes, setEpisodes] = useState<EpisodeBrief[]>([])
  const [busyFav, setBusyFav] = useState(false)
  const [imgError, setImgError] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const d = await contentApi.anime(id!)
      setAnime(d.anime)
      setEpisodes(d.episodes || [])
    } catch (e) {
      toastErr(e)
    }
    setLoading(false)
  }, [id, toastErr])

  useEffect(() => {
    void load()
  }, [load])

  async function toggleFav() {
    if (!anime) return
    if (!user) {
      toast('请先登录', 'err')
      return
    }
    setBusyFav(true)
    try {
      const on = anime.is_fav
      const d = on ? await meApi.removeFavorite(anime.id) : await meApi.addFavorite(anime.id)
      setAnime({ ...anime, is_fav: d.is_fav })
      toast(d.is_fav ? '已加入追番' : '已取消追番')
    } catch (e) {
      toastErr(e)
    }
    setBusyFav(false)
  }

  if (loading) {
    return (
      <div className="wrap page">
        <Loading />
      </div>
    )
  }

  if (!anime) {
    return (
      <div className="wrap page">
        <Empty title="番剧不存在" />
      </div>
    )
  }

  const title = anime.title_cn || anime.title || ''
  const aliasParts: string[] = []
  if (anime.title_cn && anime.title && anime.title_cn !== anime.title) aliasParts.push(anime.title)
  if (anime.alias) aliasParts.push(anime.alias)

  const metaBits: string[] = []
  if (anime.year) metaBits.push(anime.year + ' 年')
  if (anime.season) metaBits.push(SEASON_CN[anime.season] + '季')
  metaBits.push(anime.status === 1 ? '已完结' : '连载中')

  // 优先第一个没看完的，全看完（或都没看过）时落到第一集
  const watchNext = episodes.find((e) => !e.progress?.finished) || episodes[0] || null
  const hasProgress = episodes.some((e) => e.progress)

  return (
    <div className="wrap page">
      {/* 头部信息 */}
      <div className="row-gap" style={{ alignItems: 'flex-start', gap: 22, flexWrap: 'wrap' }}>
        <div style={{ width: 190, flex: 'none' }}>
          <div className="anime-card" style={{ cursor: 'default' }}>
            <div className="cover">
              {anime.cover && !imgError ? (
                <img src={anime.cover} alt={title} onError={() => setImgError(true)} />
              ) : (
                <span className="ph">{title.slice(0, 6)}</span>
              )}
            </div>
          </div>
        </div>

        <div className="grow" style={{ minWidth: 260 }}>
          <h1>{title}</h1>
          {aliasParts.length > 0 && (
            <div className="muted small mt-8 break">{aliasParts.join(' / ')}</div>
          )}
          <div className="muted-3 small mt-8">{metaBits.join(' · ')}</div>

          <div className="wrapflex mt-14">
            <Tag>{episodes.length} 集</Tag>
            {anime.last_ep ? <Tag>最新 {formatEpisodeNo(anime.last_ep)}</Tag> : null}
            {anime.updated_at ? (
              <Tag kind="mute">更新于 {String(anime.updated_at).slice(0, 10)}</Tag>
            ) : null}
          </div>

          <div className="wrapflex mt-14">
            {watchNext && (
              <Link to={playTarget(watchNext)} className="btn btn-primary">
                {hasProgress ? '继续播放' : '开始观看'}
              </Link>
            )}
            <Button disabled={busyFav} onClick={toggleFav}>
              {anime.is_fav ? '已追番' : '+ 追番'}
            </Button>
          </div>

          {anime.summary && (
            <p className="muted small mt-14" style={{ maxWidth: 640 }}>
              {anime.summary}
            </p>
          )}
        </div>
      </div>

      {/* 选集 */}
      <section className="mt-22">
        <div className="between mb-8">
          <h2>选集</h2>
          <span className="small muted-3">共 {episodes.length} 集</span>
        </div>

        {episodes.length > 0 ? (
          <div className="ep-grid">
            {episodes.map((e) => {
              const progress = e.progress
              const inProgress = progress && !progress.finished
              return (
                <Link
                  key={e.id}
                  to={playTarget(e)}
                  className={`ep${progress?.finished ? ' watched' : ''}`}
                  title={e.title || ''}
                >
                  <span className="dot" />
                  <span className="no">{formatEpisodeNo(e.ep_no)}</span>
                  {e.versions && e.versions.length > 1 && (
                    <Tag kind="mute">{e.versions.length} 个版本</Tag>
                  )}
                  <span className="grow ellip muted-3 tiny">
                    {inProgress ? formatDuration(progress.position_sec) : e.resolution || ''}
                  </span>
                </Link>
              )
            })}
          </div>
        ) : (
          <Empty title="还没有可播放的集数" />
        )}
      </section>
    </div>
  )
}
