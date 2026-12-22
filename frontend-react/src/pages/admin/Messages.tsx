/**
 * 后台：站内信。
 *
 * 上半部分是发送表单（全站正常用户 / 指定用户名），下半部分是按批次聚合的发送记录，
 * 能直接看到每批的接收人数与已读人数。
 */
import { useCallback, useEffect, useState } from 'react'
import { adminApi } from '../../api/endpoints'
import type { MessageAdminBatch } from '../../api/types'
import { Button, Field, Loading, PageHead, Pager } from '../../components/ui'
import { formatTime } from '../../lib/format'
import { useToast } from '../../store/toast'

export default function AdminMessages() {
  const { toast, toastErr } = useToast()

  const [loading, setLoading] = useState(true)
  const [list, setList] = useState<MessageAdminBatch[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [stats, setStats] = useState({ sent: 0, read: 0 })
  const perPage = 20

  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [target, setTarget] = useState<'all' | 'users'>('all')
  const [usernames, setUsernames] = useState('')
  const [sending, setSending] = useState(false)

  const load = useCallback(
    async (p = 1) => {
      setLoading(true)
      try {
        const d = await adminApi.messages({ page: p, per_page: perPage })
        setList(d.list || [])
        setTotal(d.total || 0)
        setPage(d.page || p)
        setStats(d.stats || { sent: 0, read: 0 })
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

  async function send() {
    const t = title.trim()
    const c = content.trim()
    if (!t) {
      toast('请填写标题', 'err')
      return
    }
    if (!c) {
      toast('请填写正文', 'err')
      return
    }
    const names = usernames
      .split(/[\s,，;；]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (target === 'users' && names.length === 0) {
      toast('请填写接收用户的用户名', 'err')
      return
    }
    const tip =
      target === 'all'
        ? `确定发送给全部正常用户？`
        : `确定发送给 ${names.length} 个指定用户？`
    if (!window.confirm(tip)) return

    setSending(true)
    try {
      const r = await adminApi.sendMessage({
        title: t,
        content: c,
        target,
        usernames: target === 'users' ? names : [],
      })
      toast(`已发送给 ${r.recipient_count} 位用户`)
      setTitle('')
      setContent('')
      setUsernames('')
      await load(1)
    } catch (e) {
      toastErr(e)
    }
    setSending(false)
  }

  const pages = Math.max(1, Math.ceil(total / perPage))
  const readRate = stats.sent > 0 ? Math.round((stats.read / stats.sent) * 100) : 0

  return (
    <div>
      <PageHead
        title="站内信"
        desc={`已发送 ${stats.sent} 封，累计已读 ${stats.read} 封（${readRate}%）。`}
        right={
          <Button size="sm" variant="ghost" onClick={() => void load(page)}>
            刷新
          </Button>
        }
      />

      <div className="card card-tight mb-14">
        <div className="card-head">
          <h3>发送站内信</h3>
        </div>
        <div className="stack">
          <Field label="标题" required hint={`最多 120 字（当前 ${title.length}）`}>
            <input
              className="input"
              maxLength={120}
              placeholder="例如：站点维护通知"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </Field>
          <Field label="正文" required hint={`最多 5000 字（当前 ${content.length}）`}>
            <textarea
              className="textarea"
              rows={5}
              maxLength={5000}
              placeholder="输入要发送的内容…"
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
          </Field>
          <Field label="接收对象">
            <div className="seg">
              <button
                type="button"
                className={`seg-item${target === 'all' ? ' on' : ''}`}
                onClick={() => setTarget('all')}
              >
                全部正常用户
              </button>
              <button
                type="button"
                className={`seg-item${target === 'users' ? ' on' : ''}`}
                onClick={() => setTarget('users')}
              >
                指定用户
              </button>
            </div>
          </Field>
          {target === 'users' && (
            <Field label="用户名" required hint="多个用户名用逗号、空格或换行分隔">
              <textarea
                className="textarea"
                rows={2}
                placeholder="alice, bob"
                value={usernames}
                onChange={(e) => setUsernames(e.target.value)}
              />
            </Field>
          )}
          <div className="row-gap" style={{ justifyContent: 'flex-end' }}>
            <Button variant="primary" disabled={sending} onClick={() => void send()}>
              {sending ? '发送中…' : '发送'}
            </Button>
          </div>
        </div>
      </div>

      {loading ? (
        <Loading />
      ) : (
        <div className="card card-tight">
          {list.length > 0 ? (
            <div className="table-scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th>标题</th>
                    <th>内容</th>
                    <th style={{ width: 90 }}>接收人数</th>
                    <th style={{ width: 130 }}>已读</th>
                    <th style={{ width: 110 }}>发送人</th>
                    <th style={{ width: 130 }}>发送时间</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((b) => (
                    <tr key={b.batch_id}>
                      <td className="bold">{b.title}</td>
                      <td className="small muted-3 ellip" style={{ maxWidth: 320 }} title={b.content}>
                        {b.content}
                      </td>
                      <td className="nowrap">{b.recipient_count}</td>
                      <td className="nowrap">
                        {b.read_count} / {b.recipient_count}
                        <span className="muted-3">
                          {' '}
                          ({b.recipient_count > 0 ? Math.round((b.read_count / b.recipient_count) * 100) : 0}%)
                        </span>
                      </td>
                      <td className="small nowrap">{b.sender_name}</td>
                      <td className="nowrap muted-3 small">{formatTime(b.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty">
              <div className="big">还没有发送记录</div>
              <div>填写上方表单发送第一封站内信</div>
            </div>
          )}
        </div>
      )}

      <Pager page={page} pages={pages} onChange={(p) => void load(p)} />
    </div>
  )
}
