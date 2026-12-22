/**
 * 后台：邀请码。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { adminApi } from '../../api/endpoints'
import type { InviteItem } from '../../api/endpoints'
import { Button, Field, Loading, Modal, PageHead, Tag } from '../../components/ui'
import type { TagKind } from '../../components/ui'
import { formatTime } from '../../lib/format'
import { copyText } from '../../lib/utils'
import { useToast } from '../../store/toast'

interface GenForm {
  count: number
  max_uses: number
  expire_days: number
  note: string
}

const EMPTY_FORM: GenForm = { count: 5, max_uses: 1, expire_days: 30, note: '' }

/** 一个码的展示状态 */
function stateOf(c: InviteItem): { cn: string; kind: TagKind } {
  if (c.status !== 1) return { cn: '已作废', kind: 'mute' }
  if (c.expired) return { cn: '已过期', kind: 'warn' }
  if (c.used_real >= c.max_uses) return { cn: '已用尽', kind: 'warn' }
  return { cn: '可用', kind: 'ok' }
}

export default function Invites() {
  const { toast, toastErr } = useToast()

  const [loading, setLoading] = useState(true)
  const [list, setList] = useState<InviteItem[]>([])
  const [busy, setBusy] = useState('')

  const [show, setShow] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [justCreated, setJustCreated] = useState<string[]>([])
  const [form, setForm] = useState<GenForm>(EMPTY_FORM)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const d = await adminApi.invites()
      setList(d.list || [])
    } catch (e) {
      toastErr(e)
    }
    setLoading(false)
  }, [toastErr])

  useEffect(() => {
    void load()
  }, [load])

  const stats = useMemo(() => {
    const active = list.filter((c) => c.status === 1 && !c.expired)
    const available = active.filter((c) => c.used_real < c.max_uses).length
    return { enabled: active.length, available }
  }, [list])

  function openNew() {
    setJustCreated([])
    setForm(EMPTY_FORM)
    setShow(true)
  }

  async function generate() {
    const n = Number(form.count)
    if (!Number.isInteger(n) || n < 1 || n > 200) {
      toast('数量需为 1-200 的整数', 'err')
      return
    }
    setGenerating(true)
    try {
      const d = await adminApi.createInvites({
        count: n,
        max_uses: Number(form.max_uses) || 1,
        expire_days: Number(form.expire_days) || 0,
        note: form.note.trim(),
      })
      setJustCreated(d.codes || [])
      toast(`已生成 ${d.count} 个邀请码`)
      await load()
    } catch (e) {
      toastErr(e)
    }
    setGenerating(false)
  }

  async function copyCode(code: string) {
    try {
      await copyText(code)
      toast('已复制')
    } catch {
      toastErr('复制失败，请手动选择')
    }
  }

  async function copyAll() {
    if (!justCreated.length) return
    try {
      await copyText(justCreated.join('\n'))
      toast('已复制')
    } catch {
      toastErr('复制失败，请手动选择')
    }
  }

  async function toggle(c: InviteItem) {
    setBusy('tg' + c.id)
    try {
      const r = await adminApi.toggleInvite(c.id)
      toast(r?.status === 1 ? '已启用' : '已作废')
      await load()
    } catch (e) {
      toastErr(e)
    }
    setBusy('')
  }

  async function del(c: InviteItem) {
    if (!window.confirm(`删除邀请码 ${c.code}？`)) return
    setBusy('del' + c.id)
    try {
      await adminApi.deleteInvite(c.id)
      toast('已删除')
      await load()
    } catch (e) {
      toastErr(e)
    }
    setBusy('')
  }

  return (
    <div>
      <PageHead
        title="邀请码"
        desc={`共 ${list.length} 个码，其中 ${stats.enabled} 个生效、${stats.available} 个还有可用次数。注册开关在「设置 → 注册」里控制。`}
        right={
          <Button variant="primary" size="sm" onClick={openNew}>
            生成邀请码
          </Button>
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
                    <th style={{ width: 190 }}>邀请码</th>
                    <th style={{ width: 92 }}>状态</th>
                    <th style={{ width: 96 }}>已用 / 上限</th>
                    <th style={{ width: 132 }}>过期时间</th>
                    <th>备注</th>
                    <th style={{ width: 132 }}>创建时间</th>
                    <th style={{ width: 148 }} />
                  </tr>
                </thead>
                <tbody>
                  {list.map((c) => {
                    const st = stateOf(c)
                    return (
                      <tr key={c.id}>
                        <td>
                          <button
                            className="code-cell"
                            title={'点击复制 ' + c.code}
                            onClick={() => void copyCode(c.code)}
                          >
                            {c.code}
                          </button>
                        </td>
                        <td>
                          <Tag kind={st.kind}>{st.cn}</Tag>
                        </td>
                        <td className="nowrap">
                          <span className={c.used_real >= c.max_uses ? 'muted-3' : 'strong'}>
                            {c.used_real}
                          </span>
                          <span className="muted-3"> / {c.max_uses}</span>
                        </td>
                        <td className="nowrap muted-3 small">
                          {c.expires_at ? formatTime(c.expires_at) : '永久'}
                        </td>
                        <td className="small muted break" style={{ maxWidth: 200 }}>
                          {c.note || '—'}
                        </td>
                        <td className="nowrap muted-3 small">{formatTime(c.created_at)}</td>
                        <td className="right nowrap">
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={!!busy}
                            onClick={() => void toggle(c)}
                          >
                            {c.status === 1 ? '作废' : '启用'}
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            disabled={!!busy}
                            onClick={() => void del(c)}
                          >
                            删除
                          </Button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty">
              <div className="big">还没有邀请码</div>
              <div>点右上角批量生成</div>
            </div>
          )}
        </div>
      )}

      {show && (
        <Modal
          title="生成邀请码"
          onClose={() => setShow(false)}
          footer={
            <>
              <Button onClick={() => setShow(false)}>关闭</Button>
              <Button variant="primary" disabled={generating} onClick={() => void generate()}>
                {generating ? '生成中…' : '生成'}
              </Button>
            </>
          }
        >
          <div className="stack">
            <div className="form-grid">
              <Field label="数量">
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={200}
                  value={form.count}
                  onChange={(e) => setForm({ ...form, count: Number(e.target.value) })}
                />
              </Field>
              <Field label="每码可用次数">
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={100}
                  value={form.max_uses}
                  onChange={(e) => setForm({ ...form, max_uses: Number(e.target.value) })}
                />
              </Field>
              <Field label="有效天数（0 = 永久）">
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={3650}
                  value={form.expire_days}
                  onChange={(e) => setForm({ ...form, expire_days: Number(e.target.value) })}
                />
              </Field>
            </div>

            <Field label="备注（可选）">
              <input
                className="input"
                placeholder="如：给 A 组同学的批次"
                value={form.note}
                onChange={(e) => setForm({ ...form, note: e.target.value })}
              />
            </Field>

            {justCreated.length > 0 && (
              <div className="field">
                <div className="between">
                  <label className="label">本次生成（{justCreated.length} 个）</label>
                  <Button size="sm" variant="ghost" onClick={() => void copyAll()}>
                    全部复制
                  </Button>
                </div>
                <div className="code-block">{justCreated.join('\n')}</div>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  )
}
