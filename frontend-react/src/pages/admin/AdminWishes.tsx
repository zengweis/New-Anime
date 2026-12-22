/**
 * 后台：许愿墙管理。
 */
import { useCallback, useEffect, useState } from 'react'
import { adminApi } from '../../api/endpoints'
import type { WishAdminItem } from '../../api/endpoints'
import { Button, Field, Loading, Modal, PageHead, Tag } from '../../components/ui'
import type { TagKind } from '../../components/ui'
import { formatTime } from '../../lib/format'
import { useToast } from '../../store/toast'

const STATUS_CN: Record<number, string> = {
  0: '许愿中',
  1: '已实现',
  2: '实现中',
  3: '暂无计划',
}

function statusKind(status: number): TagKind {
  if (status === 1) return 'ok'
  if (status === 2) return 'warn'
  if (status === 3) return 'mute'
  return 'brand'
}

export default function AdminWishes() {
  const { toast, toastErr } = useToast()

  const [loading, setLoading] = useState(true)
  const [list, setList] = useState<WishAdminItem[]>([])
  const [busyId, setBusyId] = useState(0)
  const [dailyLimit, setDailyLimit] = useState(5)
  const [savingLimit, setSavingLimit] = useState(false)

  // 修改状态弹窗
  const [resolving, setResolving] = useState<WishAdminItem | null>(null)
  const [resolveStatus, setResolveStatus] = useState(0)
  const [resolveNote, setResolveNote] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const d = await adminApi.wishes()
      setList(d.list || [])
      setDailyLimit(d.daily_limit || 5)
    } catch (e) {
      toastErr(e)
    }
    setLoading(false)
  }, [toastErr])

  useEffect(() => {
    void load()
  }, [load])

  async function saveLimit() {
    setSavingLimit(true)
    try {
      const d = await adminApi.setWishLimit(Number(dailyLimit) || 5)
      setDailyLimit(d?.daily_limit ?? dailyLimit)
      toast(d?.msg || '每日上限已更新')
    } catch (e) {
      toastErr(e)
    }
    setSavingLimit(false)
  }

  function openResolve(w: WishAdminItem) {
    setResolving(w)
    setResolveStatus(Number(w.status))
    setResolveNote(w.result_note || '')
  }

  async function confirmResolve() {
    const w = resolving
    if (!w) return

    const note = resolveNote.trim()
    if (Number(resolveStatus) === Number(w.status) && note === (w.result_note || '')) {
      toast('状态和备注都没有变化', 'err')
      return
    }

    setBusyId(w.id)
    try {
      await adminApi.resolveWish(w.id, Number(resolveStatus), note || null)
      toast('状态已更新')
      setResolving(null)
      await load()
    } catch (e) {
      toastErr(e)
    }
    setBusyId(0)
  }

  async function del(w: WishAdminItem) {
    if (!window.confirm(`删除「${w.anime_name}」的许愿？`)) return
    setBusyId(w.id)
    try {
      await adminApi.deleteWish(w.id)
      toast('已删除')
      await load()
    } catch (e) {
      toastErr(e)
    }
    setBusyId(0)
  }

  return (
    <div>
      <PageHead
        title="许愿墙"
        desc="用户许愿想看的动漫，标记结果后用户能在许愿墙看到。"
        right={
          <>
            <span className="small muted-3 nowrap">每账户每日上限</span>
            <input
              className="input input-sm"
              type="number"
              min={1}
              max={100}
              style={{ width: 70 }}
              value={dailyLimit}
              onChange={(e) => setDailyLimit(Number(e.target.value))}
            />
            <Button size="sm" disabled={savingLimit} onClick={() => void saveLimit()}>
              {savingLimit ? '保存中…' : '保存'}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void load()}>
              刷新
            </Button>
          </>
        }
      />

      {loading ? (
        <Loading />
      ) : (
        <div className="card card-tight">
          {list.length > 0 ? (
            <div className="table-scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th style={{ width: 46 }}>ID</th>
                    <th>动漫名称</th>
                    <th style={{ width: 120 }}>许愿人</th>
                    <th>备注</th>
                    <th style={{ width: 90 }}>状态</th>
                    <th style={{ width: 150 }}>时间</th>
                    <th style={{ width: 190 }} />
                  </tr>
                </thead>
                <tbody>
                  {list.map((w) => (
                    <tr key={w.id}>
                      <td className="muted-3">{w.id}</td>
                      <td className="bold">{w.anime_name}</td>
                      <td className="nowrap small">{w.nickname || w.username}</td>
                      <td className="small muted-3 ellip" style={{ maxWidth: 240 }} title={w.note || ''}>
                        {w.note || '—'}
                      </td>
                      <td>
                        <Tag kind={statusKind(w.status)}>{w.status_cn}</Tag>
                        {w.result_note && <div className="tiny muted-3 mt-8">{w.result_note}</div>}
                      </td>
                      <td className="nowrap muted-3 small">{formatTime(w.created_at)}</td>
                      <td className="right nowrap">
                        <Button
                          size="sm"
                          disabled={busyId === w.id}
                          onClick={() => openResolve(w)}
                        >
                          改状态
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          disabled={busyId === w.id}
                          onClick={() => void del(w)}
                        >
                          删除
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty">
              <div className="big">还没有许愿数据</div>
            </div>
          )}
        </div>
      )}

      {resolving && (
        <Modal
          title="修改状态"
          onClose={() => setResolving(null)}
          footer={
            <>
              <Button onClick={() => setResolving(null)}>取消</Button>
              <Button
                variant="primary"
                disabled={busyId === resolving.id}
                onClick={() => void confirmResolve()}
              >
                确认
              </Button>
            </>
          }
        >
          <div className="small muted mb-14">
            「{resolving.anime_name}」当前：{STATUS_CN[resolving.status] || '许愿中'}
          </div>
          <div className="stack">
            <Field label="新状态">
              <select
                className="select"
                value={resolveStatus}
                onChange={(e) => setResolveStatus(Number(e.target.value))}
              >
                <option value={0}>许愿中</option>
                <option value={2}>实现中</option>
                <option value={1}>已实现</option>
                <option value={3}>暂无计划</option>
              </select>
            </Field>
            <Field label="备注（可选）">
              <textarea
                className="textarea"
                rows={2}
                placeholder="例如：已入库第 6 集，可追"
                value={resolveNote}
                onChange={(e) => setResolveNote(e.target.value)}
              />
            </Field>
          </div>
        </Modal>
      )}
    </div>
  )
}
