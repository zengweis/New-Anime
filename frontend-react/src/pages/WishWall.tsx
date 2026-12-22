/**
 * 许愿墙：星空 Hero + 许愿表单 + 卡片墙。
 *
 * 星空与流星是纯 CSS 装饰（aria-hidden），星星位置用确定性伪随机，
 * 避免每次渲染都跳位。
 */
import { useEffect, useState } from 'react'
import { meApi } from '../api/endpoints'
import type { Wish } from '../api/types'
import { Empty, Tag } from '../components/ui'
import type { TagKind } from '../components/ui'
import { formatTime } from '../lib/format'
import { stableStarStyle } from '../lib/utils'
import { useAuth } from '../store/auth'
import { useToast } from '../store/toast'

const STAR_COUNT = 40

function statusKind(status: number): TagKind {
  if (status === 1) return 'ok'
  if (status === 2) return 'warn'
  if (status === 3) return 'mute'
  return 'brand'
}

export default function WishWall() {
  const { user } = useAuth()
  const { toast, toastErr } = useToast()

  const [wishes, setWishes] = useState<Wish[]>([])
  const [loading, setLoading] = useState(true)
  const [name, setName] = useState('')
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const d = await meApi.wishes()
      setWishes(d.list || [])
    } catch (e) {
      toastErr(e)
    }
    setLoading(false)
  }

  useEffect(() => {
    void load()
  }, [])

  async function submit() {
    if (!user) {
      toast('请先登录再许愿', 'err')
      return
    }
    if (!name.trim()) {
      toast('请填写想看的动漫名称', 'err')
      return
    }
    setSubmitting(true)
    try {
      await meApi.createWish(name.trim(), note.trim())
      toast('许愿成功，愿它早日上线')
      setName('')
      setNote('')
      await load()
    } catch (e) {
      toastErr(e)
    }
    setSubmitting(false)
  }

  return (
    <div className="wrap page">
      {/* 星空 Hero + 许愿框 */}
      <div className="wish-hero">
        <div className="stars" aria-hidden="true">
          {Array.from({ length: STAR_COUNT }, (_, i) => (
            <span key={i} className="star" style={stableStarStyle(i + 1)} />
          ))}
        </div>
        <span className="meteor m1" />
        <span className="meteor m2" />
        <span className="meteor m3" />

        <h1 className="hero-title">许愿墙</h1>
        <p className="hero-sub">想看哪部番？在这里许个愿，说不定下一部入库的就是它。</p>

        <div className="wish-form">
          <input
            className="wish-input"
            placeholder="输入想看的动漫名称…"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void submit()}
          />
          <input
            className="wish-input wish-note"
            placeholder="补充说明"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void submit()}
          />
          <button className="wish-btn" disabled={submitting} onClick={() => void submit()}>
            {submitting ? '许愿中…' : '许愿'}
          </button>
        </div>
        {!user && <div className="hero-tip">登录后才能许愿</div>}
      </div>

      {/* 卡片墙 */}
      {loading ? (
        <div className="loading" style={{ padding: '40px 0' }}>
          <span className="spin" /> 加载中
        </div>
      ) : (
        <>
          <div className="between" style={{ margin: '22px 0 14px' }}>
            <h2>大家的愿望</h2>
            <span className="small muted-3">共 {wishes.length} 条</span>
          </div>

          {wishes.length > 0 ? (
            <div className="wish-grid">
              {wishes.map((w, i) => (
                <div
                  key={w.id}
                  className={`wish-card${w.status === 1 ? ' done' : w.status === 2 ? ' wip' : w.status === 3 ? ' rejected' : ''}`}
                  style={{ animationDelay: Math.min(i, 20) * 40 + 'ms' }}
                >
                  <div className="wish-name">{w.anime_name}</div>
                  {w.note && <div className="wish-note-text">{w.note}</div>}
                  <div className="wish-meta">
                    <Tag kind={statusKind(w.status)}>{w.status_cn}</Tag>
                    <span className="tiny muted-3">
                      {w.is_mine ? '我' : w.user?.nickname} · {formatTime(w.created_at)}
                    </span>
                  </div>
                  {w.status !== 0 && w.result_note && (
                    <div className="wish-result">{w.result_note}</div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <Empty title="还没有愿望" desc="来做第一个许愿的人吧" />
          )}
        </>
      )}
    </div>
  )
}
