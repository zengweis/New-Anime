/**
 * 番剧封面卡片。
 *
 * 一处判断「封面加载失败要显示占位」，避免首页/番剧库/我的追番各写一遍。
 */
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { SEASON_CN } from '../lib/format'
import type { Anime } from '../api/types'

interface Props {
  anime: Anime
  showProgress?: boolean
}

export function AnimeCard({ anime, showProgress }: Props) {
  const [imgError, setImgError] = useState(false)

  const title = anime.title_cn || anime.title || '未命名'

  const meta = [
    anime.year,
    anime.season ? SEASON_CN[anime.season] + '季' : '',
    anime.ep_count ? anime.ep_count + ' 集' : '',
  ]
    .filter(Boolean)
    .join(' · ')

  const watched = Number(anime.watched_ep) || 0
  const total = Number(anime.ep_count) || 0
  const progressText = !showProgress
    ? ''
    : watched <= 0
      ? '尚未观看'
      : total > 0
        ? `看到 ${watched} / ${total}`
        : `看到 ${watched}`

  return (
    <Link to={`/anime/${anime.id}`} className="anime-card">
      <div className="cover">
        {anime.cover && !imgError ? (
          <img src={anime.cover} alt={title} loading="lazy" onError={() => setImgError(true)} />
        ) : (
          <span className="ph">{title.slice(0, 6)}</span>
        )}

        {anime.has_new ? (
          <span className="badge badge-new">更新</span>
        ) : anime.ep_count ? (
          <span className="badge">{anime.ep_count} 集</span>
        ) : null}
      </div>

      <div className="body">
        <div className="t" title={title}>
          {title}
        </div>
        <div className="m ellip">{progressText || meta || '—'}</div>
      </div>
    </Link>
  )
}
