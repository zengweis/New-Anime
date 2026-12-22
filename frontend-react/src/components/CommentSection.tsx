/**
 * 剧集评论区（挂在播放页底部，每集一份）。
 *
 * 设计取舍：
 *   · 只做两层（评论 + 回复）。深层树在窄屏排版会崩，查询也变复杂，收益远小于成本。
 *   · 回复默认只显示前 3 条，超出显示「还有 N 条回复」，点击再拉全量。
 *     避免一条热门评论带 50 条回复把整页撑爆。
 *   · 点赞是乐观更新（先改 UI 再发请求），失败才回滚 —— 点赞这种高频轻操作
 *     等 200ms 网络往返再变颜色，手感很差。
 *   · 删除自己的评论用 confirm 二次确认后直接刷新列表（不做局部删除动画）。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { contentApi } from '../api/endpoints'
import type { CommentItem, CommentReply } from '../api/types'
import { Button, Empty, Loading } from '../components/ui'
import { formatTime } from '../lib/format'
import { useAuth } from '../store/auth'
import { useToast } from '../store/toast'

/** 单条评论的正文长度上限，与后端 CommentService::MAX_LEN 保持一致 */
const MAX_LEN = 2000

/** 头像：加载失败或为空时退化成首字母块 */
function Avatar({ user }: { user: CommentItem['user'] }) {
  const [broken, setBroken] = useState(false)
  const name = user.nickname || user.username || '?'
  const initial = name.slice(0, 1).toUpperCase()

  useEffect(() => {
    setBroken(false)
  }, [user.avatar])

  return (
    <Link to={`/user/${user.id}`} className="cm-avatar" title={name}>
      {user.avatar && !broken ? (
        <img src={user.avatar} alt={name} onError={() => setBroken(true)} />
      ) : (
        <span>{initial}</span>
      )}
    </Link>
  )
}

/** 点赞按钮：乐观更新 */
function LikeBtn({
  comment,
  onToggle,
}: {
  comment: { id: number; liked?: boolean; like_count: number }
  onToggle: (id: number) => void
}) {
  return (
    <button
      type="button"
      className={`cm-act${comment.liked ? ' on' : ''}`}
      onClick={() => onToggle(comment.id)}
      title={comment.liked ? '取消点赞' : '点赞'}
    >
      <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden>
        <path
          d="M12 21s-7-4.5-9-9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c-2 4.5-9 9-9 9z"
          fill={comment.liked ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth="1.8"
        />
      </svg>
      {comment.like_count > 0 && <span>{comment.like_count}</span>}
    </button>
  )
}

/** 评论正文：保留换行，不解析任何 HTML */
function Body({ text }: { text: string }) {
  return <div className="cm-body">{text}</div>
}

export default function CommentSection({ episodeId }: { episodeId: number }) {
  const { user } = useAuth()
  const { toast, toastErr } = useToast()

  /** 管理员可以删任何人的评论（后端也会再校验一次，这里只控制按钮是否显示） */
  const isAdmin = user?.role === 'admin'

  const [loading, setLoading] = useState(true)
  const [list, setList] = useState<CommentItem[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState(20)

  // 发表框
  const [text, setText] = useState('')
  const [posting, setPosting] = useState(false)
  const areaRef = useRef<HTMLTextAreaElement>(null)

  // 回复目标（null = 发一级评论）
  const [replyTo, setReplyTo] = useState<CommentItem | CommentReply | null>(null)
  const replyAreaRef = useRef<HTMLTextAreaElement>(null)

  const load = useCallback(
    async (p = 1) => {
      setLoading(true)
      try {
        const d = await contentApi.comments(episodeId, { page: p, per_page: perPage })
        setList(d.list || [])
        setTotal(d.total || 0)
        setPage(d.page || p)
        setPerPage(d.per_page || perPage)
      } catch (e) {
        toastErr(e)
      }
      setLoading(false)
    },
    [episodeId, perPage, toastErr]
  )

  useEffect(() => {
    void load(1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodeId])

  /** 发表一级评论 */
  async function submit() {
    const content = text.trim()
    if (!content || posting) return
    if (!user) {
      toast('请先登录', 'err')
      return
    }
    setPosting(true)
    try {
      await contentApi.createComment(episodeId, { content })
      setText('')
      toast('评论已发布')
      await load(1) // 回到第一页看自己刚发的
    } catch (e) {
      toastErr(e)
    }
    setPosting(false)
  }

  /** 发表回复 */
  async function submitReply(content: string) {
    if (!replyTo || posting) return
    const c = content.trim()
    if (!c) return
    setPosting(true)
    try {
      await contentApi.createComment(episodeId, { content: c, parent_id: replyTo.id })
      setReplyTo(null)
      toast('回复已发布')
      await load(page)
    } catch (e) {
      toastErr(e)
    }
    setPosting(false)
  }

  /** 点赞：先改 UI，失败回滚 */
  function toggleLike(id: number) {
    if (!user) {
      toast('请先登录', 'err')
      return
    }

    const patch = (items: CommentReply[]): CommentReply[] =>
      items.map((c) => {
        if (c.id !== id) return c
        const liked = !c.liked
        return { ...c, liked, like_count: Math.max(0, c.like_count + (liked ? 1 : -1)) }
      })

    // 一级评论
    setList((prev) =>
      prev.map((c) => {
        if (c.id === id) {
          const liked = !c.liked
          return { ...c, liked, like_count: Math.max(0, c.like_count + (liked ? 1 : -1)) }
        }
        return { ...c, replies: patch(c.replies) }
      })
    )

    contentApi
      .likeComment(id)
      .then((d) => {
        // 用服务端的权威值校正（可能被别人同时点赞，本地算的会偏）
        setList((prev) =>
          prev.map((c) => {
            if (c.id === id) return { ...c, liked: d.liked, like_count: d.like_count }
            return {
              ...c,
              replies: c.replies.map((r) =>
                r.id === id ? { ...r, liked: d.liked, like_count: d.like_count } : r
              ),
            }
          })
        )
      })
      .catch((e) => {
        // 回滚：重新拉一次最省事，也避免手写反向 patch 出错
        toastErr(e)
        void load(page)
      })
  }

  /**
   * 删除评论。
   *
   * 作者删自己的、管理员删任何人的 —— 后端会再校验一遍权限。
   * 管理员删别人的评论时文案更明确一点，避免误操作时不知道自己在删谁的东西。
   */
  async function remove(id: number, isMine?: boolean, authorName?: string) {
    const msg =
      !isMine && isAdmin && authorName
        ? `确定删除 ${authorName} 的这条评论？（管理员操作）`
        : '确定删除这条评论？'
    if (!window.confirm(msg)) return
    try {
      await contentApi.deleteComment(id)
      toast('已删除')
      await load(page)
    } catch (e) {
      toastErr(e)
    }
  }

  /** 展开某条评论的全部回复 */
  async function expandReplies(item: CommentItem) {
    try {
      const d = await contentApi.replies(item.id)
      setList((prev) =>
        prev.map((c) => (c.id === item.id ? { ...c, replies: d.list || [], reply_count: (d.list || []).length } : c))
      )
    } catch (e) {
      toastErr(e)
    }
  }

  const pages = Math.max(1, Math.ceil(total / perPage))

  return (
    <section className="mt-22">
      <div className="between mb-8">
        <h2>评论</h2>
        <span className="small muted-3">{total > 0 ? `共 ${total} 条` : '还没有评论'}</span>
      </div>

      {/* 发表框 */}
      {user ? (
        <div className="cm-editor">
          <textarea
            ref={areaRef}
            className="cm-input"
            placeholder="说说你对这一集的看法…"
            value={text}
            maxLength={MAX_LEN}
            rows={3}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              // Ctrl/Cmd + Enter 快捷发送
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault()
                void submit()
              }
            }}
          />
          <div className="between mt-8">
            <span className="tiny muted-3">
              {text.length > 0 ? `${text.length}/${MAX_LEN}` : ''}
            </span>
            <Button variant="primary" size="sm" disabled={posting || !text.trim()} onClick={submit}>
              {posting ? '发布中…' : '发表评论'}
            </Button>
          </div>
        </div>
      ) : (
        <div className="cm-editor cm-guest">
          <span className="muted">登录后参与评论</span>
          <Link to="/login" className="btn btn-sm btn-primary">
            去登录
          </Link>
        </div>
      )}

      {/* 列表 */}
      {loading ? (
        <Loading text="加载评论" />
      ) : list.length === 0 ? (
        <Empty title="还没有评论" desc="来抢占第一个沙发" />
      ) : (
        <div className="cm-list">
          {list.map((c) => (
            <article key={c.id} className="cm-item">
              <Avatar user={c.user} />

              <div className="grow cm-main">
                <div className="cm-head">
                  <Link to={`/user/${c.user.id}`} className="cm-name">
                    {c.user.nickname || c.user.username}
                  </Link>
                  <span className="cm-time">{formatTime(c.created_at)}</span>
                  {c.is_mine && <span className="cm-mine">我</span>}
                </div>

                <Body text={c.content} />

                <div className="cm-acts">
                  <LikeBtn comment={c} onToggle={toggleLike} />
                  <button
                    type="button"
                    className="cm-act"
                    onClick={() => {
                      setReplyTo(c)
                      setTimeout(() => replyAreaRef.current?.focus(), 0)
                    }}
                  >
                    回复
                  </button>
                  {(c.is_mine || isAdmin) && (
                    <button
                      type="button"
                      className="cm-act danger"
                      title={c.is_mine ? '删除自己的评论' : '管理员删除'}
                      onClick={() => void remove(c.id, c.is_mine, c.user.nickname || c.user.username)}
                    >
                      删除
                    </button>
                  )}
                </div>

                {/* 回复区 */}
                {c.reply_count > c.replies.length && (
                  <button
                    type="button"
                    className="cm-more"
                    onClick={() => void expandReplies(c)}
                  >
                    还有 {c.reply_count - c.replies.length} 条回复，点击展开
                  </button>
                )}

                {c.replies.length > 0 && (
                  <div className="cm-replies">
                    {c.replies.map((r) => (
                      <div key={r.id} className="cm-reply">
                        <Avatar user={r.user} />
                        <div className="grow cm-main">
                          <div className="cm-head">
                            <Link to={`/user/${r.user.id}`} className="cm-name">
                              {r.user.nickname || r.user.username}
                            </Link>
                            <span className="cm-time">{formatTime(r.created_at)}</span>
                            {r.is_mine && <span className="cm-mine">我</span>}
                          </div>
                          <Body text={r.content} />
                          <div className="cm-acts">
                            <LikeBtn comment={r} onToggle={toggleLike} />
                            <button
                              type="button"
                              className="cm-act"
                              onClick={() => {
                                setReplyTo(r)
                                setTimeout(() => replyAreaRef.current?.focus(), 0)
                              }}
                            >
                              回复
                            </button>
                            {(r.is_mine || isAdmin) && (
                              <button
                                type="button"
                                className="cm-act danger"
                                title={r.is_mine ? '删除自己的回复' : '管理员删除'}
                                onClick={() => void remove(r.id, r.is_mine, r.user.nickname || r.user.username)}
                              >
                                删除
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* 行内回复框 */}
                {replyTo && (replyTo.id === c.id || c.replies.some((r) => r.id === replyTo.id)) && (
                  <ReplyBox
                    target={replyTo}
                    posting={posting}
                    inputRef={replyAreaRef}
                    onCancel={() => setReplyTo(null)}
                    onSubmit={submitReply}
                  />
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {/* 分页 */}
      {pages > 1 && (
        <div className="cm-pager">
          <Button size="sm" disabled={page <= 1} onClick={() => void load(page - 1)}>
            上一页
          </Button>
          <span className="small muted-3">
            {page} / {pages}
          </span>
          <Button size="sm" disabled={page >= pages} onClick={() => void load(page + 1)}>
            下一页
          </Button>
        </div>
      )}
    </section>
  )
}

/** 行内回复输入框 */
function ReplyBox({
  target,
  posting,
  inputRef,
  onCancel,
  onSubmit,
}: {
  target: CommentItem | CommentReply
  posting: boolean
  inputRef: React.RefObject<HTMLTextAreaElement>
  onCancel: () => void
  onSubmit: (content: string) => void
}) {
  const [v, setV] = useState('')

  return (
    <div className="cm-replybox">
      <textarea
        ref={inputRef}
        className="cm-input"
        rows={2}
        maxLength={MAX_LEN}
        placeholder={`回复 ${target.user.nickname || target.user.username}…`}
        value={v}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault()
            onSubmit(v)
          }
        }}
      />
      <div className="row-gap mt-8" style={{ justifyContent: 'flex-end' }}>
        <Button size="sm" onClick={onCancel}>
          取消
        </Button>
        <Button size="sm" variant="primary" disabled={posting || !v.trim()} onClick={() => onSubmit(v)}>
          {posting ? '发送中…' : '回复'}
        </Button>
      </div>
    </div>
  )
}
