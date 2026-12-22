/**
 * 站内信收件箱。
 *
 * 列表按时间倒序分页；未读高亮并带标记点，点击「查看」会先标已读再跳转（如点赞通知 → 播放页）。
 * 每次已读/删除后广播 messages-changed，顶栏未读角标即时刷新。
 */
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { meApi } from '../api/endpoints'
import type { MessageItem } from '../api/types'
import { Button, Empty, Loading, PageHead, Pager, Tag } from '../components/ui'
import type { TagKind } from '../components/ui'
import { formatTime } from '../lib/format'
import { useToast } from '../store/toast'

const KIND_META: Record<string, { label: string; kind: TagKind }> = {
  like: { label: '点赞', kind: 'brand' },
  admin: { label: '管理员', kind: 'warn' },
  system: { label: '系统', kind: 'brand' },
}

function notifyChanged() {
  window.dispatchEvent(new Event('messages-changed'))
}

export default function Messages() {
  const { toast, toastErr } = useToast()
  const navigate = useNavigate()

  const [loading, setLoading] = useState(true)
  const [list, setList] = useState<MessageItem[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [unread, setUnread] = useState(0)
  const [busy, setBusy] = useState(false)
  const perPage = 20

  const load = useCallback(
    async (p = 1) => {
      setLoading(true)
      try {
        const d = await meApi.messages({ page: p, per_page: perPage })
        setList(d.list || [])
        setTotal(d.total || 0)
        setPage(d.page || p)
        setUnread(d.unread || 0)
      } catch (e) {
        toastErr(e)
      }
      setLoading(false)
    },
    [toastErr]
  )

  useEffect(() => {
    void load(1)
  }, [load])

  async function markRead(m: MessageItem) {
    if (m.is_read) return
    setList((prev) => prev.map((x) => (x.id === m.id ? { ...x, is_read: true } : x)))
    setUnread((n) => Math.max(0, n - 1))
    try {
      await meApi.readMessage(m.id)
      notifyChanged()
    } catch (e) {
      toastErr(e)
      void load(page)
    }
  }

  async function open(m: MessageItem) {
    await markRead(m)
    if (m.link) navigate(m.link)
  }

  async function readAll() {
    if (busy || unread === 0) return
    setBusy(true)
    try {
      const d = await meApi.readAllMessages()
      toast(`已标记 ${d.updated || 0} 条为已读`)
      setList((prev) => prev.map((x) => ({ ...x, is_read: true })))
      setUnread(0)
      notifyChanged()
    } catch (e) {
      toastErr(e)
    }
    setBusy(false)
  }

  async function del(m: MessageItem) {
    if (!window.confirm('删除这条站内信？')) return
    setBusy(true)
    try {
      await meApi.deleteMessage(m.id)
      toast('已删除')
      await load(page)
      notifyChanged()
    } catch (e) {
      toastErr(e)
    }
    setBusy(false)
  }

  const pages = Math.max(1, Math.ceil(total / perPage))

  return (
    <div className="wrap page">
      <PageHead
        title="站内信"
        desc={unread > 0 ? `共 ${total} 条，其中 ${unread} 条未读` : `共 ${total} 条，已全部阅读`}
        right={
          <Button size="sm" disabled={busy || unread === 0} onClick={() => void readAll()}>
            全部标为已读
          </Button>
        }
      />

      {loading ? (
        <Loading text="加载站内信" />
      ) : list.length === 0 ? (
        <Empty title="还没有站内信" desc="收到管理员通知或评论点赞时会出现在这里" />
      ) : (
        <div className="msg-list">
          {list.map((m) => {
            const meta = KIND_META[m.kind] || { label: '消息', kind: 'mute' as TagKind }
            return (
              <article key={m.id} className={`msg-item${m.is_read ? '' : ' unread'}`}>
                <div className="msg-head">
                  {!m.is_read && <span className="msg-dot" />}
                  <span className="msg-title">{m.title}</span>
                  <Tag kind={meta.kind}>{meta.label}</Tag>
                  <span className="spacer" />
                  <span className="cm-time">{formatTime(m.created_at)}</span>
                </div>
                <div className="msg-body">{m.content}</div>
                <div className="msg-foot">
                  <span className="tiny muted-3">
                    {m.sender ? `${m.sender.nickname || m.sender.username} 发送` : '系统通知'}
                    {m.is_read ? ' · 已读' : ' · 未读'}
                  </span>
                  <div className="row-gap">
                    {!m.is_read && (
                      <Button size="sm" onClick={() => void markRead(m)}>
                        标为已读
                      </Button>
                    )}
                    {m.link && (
                      <Button size="sm" variant="primary" onClick={() => void open(m)}>
                        查看
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={busy}
                      onClick={() => void del(m)}
                    >
                      删除
                    </Button>
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}

      <Pager page={page} pages={pages} onChange={(p) => void load(p)} />
    </div>
  )
}
