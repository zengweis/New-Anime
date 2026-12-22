/**
 * 后台：用户管理。
 */
import { useCallback, useEffect, useState } from 'react'
import { adminApi } from '../../api/endpoints'
import type { User } from '../../api/types'
import { Button, Field, Loading, Modal, PageHead, Tag } from '../../components/ui'
import type { TagKind } from '../../components/ui'
import { formatTime } from '../../lib/format'
import { useAuth } from '../../store/auth'
import { useToast } from '../../store/toast'

const PER_PAGE = 30
const STATUS_OPTS = [
  { v: -1, cn: '全部' },
  { v: 1, cn: '正常' },
  { v: 0, cn: '待验证邮箱' },
  { v: 2, cn: '待审核' },
  { v: 9, cn: '已禁用' },
]

const STATUS_KIND: Record<number, TagKind> = {
  0: 'warn',
  1: 'ok',
  2: 'brand',
  9: 'mute',
}

interface CreateForm {
  username: string
  email: string
  password: string
  nickname: string
  role: string
}

const EMPTY_FORM: CreateForm = { username: '', email: '', password: '', nickname: '', role: 'user' }

export default function Users() {
  const { user: self } = useAuth()
  const { toast, toastErr } = useToast()

  const [loading, setLoading] = useState(true)
  const [list, setList] = useState<User[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [busy, setBusy] = useState('')

  const [statusFilter, setStatusFilter] = useState(-1)
  const [keyword, setKeyword] = useState('')

  const [show, setShow] = useState(false)
  const [form, setForm] = useState<CreateForm>(EMPTY_FORM)
  const [formErr, setFormErr] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const d = await adminApi.users({
        page,
        per_page: PER_PAGE,
        status: statusFilter,
        keyword: keyword.trim(),
      })
      setList(d.list || [])
      setTotal(d.total || 0)
    } catch (e) {
      toastErr(e)
    }
    setLoading(false)
  }, [page, statusFilter, keyword, toastErr])

  useEffect(() => {
    void load()
  }, [load])

  function openNew() {
    setForm(EMPTY_FORM)
    setFormErr('')
    setShow(true)
  }

  async function createUser() {
    setFormErr('')
    if (!form.username.trim()) return setFormErr('请填写用户名')
    if (!/^[\u4e00-\u9fa5A-Za-z][\u4e00-\u9fa5A-Za-z0-9_-]{1,19}$/.test(form.username.trim()))
      return setFormErr('用户名 2-20 位，中文/字母开头')
    if (!/^\S+@\S+\.\S+$/.test(form.email.trim())) return setFormErr('邮箱格式不正确')
    if ((form.password || '').length < 8) return setFormErr('密码至少 8 位')

    setBusy('create')
    try {
      await adminApi.createUser({
        username: form.username.trim(),
        email: form.email.trim().toLowerCase(),
        password: form.password,
        nickname: form.nickname.trim(),
        role: form.role,
      })
      toast('账号已创建')
      setShow(false)
      await load()
    } catch (e) {
      setFormErr(e instanceof Error ? e.message : '创建失败')
    }
    setBusy('')
  }

  async function setStatus(u: User, status: number) {
    const label = { 0: '置为待验证', 1: '放行', 2: '置为待审核', 9: '禁用' }[status]
    if (!window.confirm(`确定将「${u.username}」${label}？`)) return
    setBusy('st' + u.id)
    try {
      const r = await adminApi.setUserStatus(u.id, status)
      toast(r?.msg || '已更新')
      await load()
    } catch (e) {
      toastErr(e)
    }
    setBusy('')
  }

  async function setRole(u: User, role: string) {
    setBusy('role' + u.id)
    try {
      await adminApi.setUserRole(u.id, role)
      toast(role === 'admin' ? '已设为管理员' : '已降为普通用户')
      await load()
    } catch (e) {
      toastErr(e)
    }
    setBusy('')
  }

  async function del(u: User) {
    if (!window.confirm(`删除用户「${u.username}」？其收藏与观看记录会一并删除，且不可恢复。`)) return
    setBusy('del' + u.id)
    try {
      await adminApi.deleteUser(u.id)
      toast('已删除')
      await load()
    } catch (e) {
      toastErr(e)
    }
    setBusy('')
  }

  const totalPages = Math.ceil(total / PER_PAGE)

  return (
    <div>
      <PageHead
        title="用户"
        desc={`共 ${total} 个账号。状态：0 待验证邮箱 · 1 正常 · 2 待审核 · 9 已禁用。`}
        right={
          <Button variant="primary" size="sm" onClick={openNew}>
            新建账号
          </Button>
        }
      />

      <div className="card card-tight mb-14">
        <div className="row-gap" style={{ flexWrap: 'wrap' }}>
          <div className="seg">
            {STATUS_OPTS.map((s) => (
              <button
                key={s.v}
                className={`seg-item${statusFilter === s.v ? ' on' : ''}`}
                onClick={() => {
                  setStatusFilter(s.v)
                  setPage(1)
                }}
              >
                {s.cn}
              </button>
            ))}
          </div>
          <input
            className="input"
            style={{ maxWidth: 240 }}
            placeholder="用户名 / 邮箱 / 昵称"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && setPage(1)}
          />
          <Button size="sm" onClick={() => setPage(1)}>
            搜索
          </Button>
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
                    <th style={{ width: 56 }}>ID</th>
                    <th>用户名</th>
                    <th>邮箱</th>
                    <th style={{ width: 96 }}>角色</th>
                    <th style={{ width: 104 }}>状态</th>
                    <th style={{ width: 132 }}>最后登录</th>
                    <th style={{ width: 132 }}>注册时间</th>
                    <th style={{ width: 214 }} />
                  </tr>
                </thead>
                <tbody>
                  {list.map((u) => (
                    <tr key={u.id}>
                      <td className="muted-3">{u.id}</td>
                      <td className="nowrap">
                        <span className="strong">{u.username}</span>
                        {self?.id === u.id && <Tag kind="brand">我</Tag>}
                      </td>
                      <td className="tiny muted break" style={{ maxWidth: 220 }}>
                        {u.email}
                      </td>
                      <td>
                        <Tag kind={u.role === 'admin' ? 'brand' : 'mute'}>
                          {u.role === 'admin' ? '管理员' : '用户'}
                        </Tag>
                      </td>
                      <td>
                        <Tag kind={STATUS_KIND[u.status ?? 1] || 'mute'}>{u.status_cn}</Tag>
                      </td>
                      <td className="nowrap muted-3 small">{formatTime(u.last_login)}</td>
                      <td className="nowrap muted-3 small">{formatTime(u.created_at)}</td>
                      <td className="right nowrap">
                        {self?.id !== u.id && u.status !== 1 && (
                          <Button size="sm" disabled={!!busy} onClick={() => void setStatus(u, 1)}>
                            放行
                          </Button>
                        )}
                        {self?.id !== u.id && u.status !== 9 && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={!!busy}
                            onClick={() => void setStatus(u, 9)}
                          >
                            禁用
                          </Button>
                        )}
                        {self?.id !== u.id && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={!!busy}
                            onClick={() => void setRole(u, u.role === 'admin' ? 'user' : 'admin')}
                          >
                            {u.role === 'admin' ? '降权' : '升管'}
                          </Button>
                        )}
                        {self?.id !== u.id && (
                          <Button
                            size="sm"
                            variant="danger"
                            disabled={!!busy}
                            onClick={() => void del(u)}
                          >
                            删除
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty">
              <div className="big">没有匹配的用户</div>
              <div>换个筛选条件试试</div>
            </div>
          )}

          {total > PER_PAGE && (
            <div className="pager">
              <button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                上一页
              </button>
              <span className="small muted-3">
                {page} / {totalPages}
              </span>
              <button
                className="btn btn-sm"
                disabled={page >= totalPages}
                onClick={() => setPage(page + 1)}
              >
                下一页
              </button>
            </div>
          )}
        </div>
      )}

      {show && (
        <Modal
          title="新建账号"
          onClose={() => setShow(false)}
          footer={
            <>
              <Button onClick={() => setShow(false)}>取消</Button>
              <Button variant="primary" disabled={busy === 'create'} onClick={() => void createUser()}>
                {busy === 'create' ? '创建中…' : '创建'}
              </Button>
            </>
          }
        >
          <div className="stack">
            <Field label="用户名">
              <input
                className="input"
                placeholder="2-20 位，中文/字母开头"
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
              />
            </Field>
            <Field label="邮箱">
              <input
                className="input"
                placeholder="用于登录与找回密码"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </Field>
            <Field label="初始密码" hint="创建后请自行转告用户，系统不会展示二次">
              <input
                className="input"
                type="text"
                placeholder="至少 8 位，含字母和数字"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
            </Field>
            <div className="form-grid">
              <Field label="昵称（可选）">
                <input
                  className="input"
                  placeholder="默认同用户名"
                  value={form.nickname}
                  onChange={(e) => setForm({ ...form, nickname: e.target.value })}
                />
              </Field>
              <Field label="角色">
                <select
                  className="select"
                  value={form.role}
                  onChange={(e) => setForm({ ...form, role: e.target.value })}
                >
                  <option value="user">普通用户</option>
                  <option value="admin">管理员</option>
                </select>
              </Field>
            </div>
            {formErr && <div className="alert alert-err">{formErr}</div>}
          </div>
        </Modal>
      )}
    </div>
  )
}
