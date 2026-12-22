/**
 * 后台：订阅源管理。
 */
import { useCallback, useEffect, useState } from 'react'
import { adminApi } from '../../api/endpoints'
import type { RssFeed } from '../../api/types'
import { Button, Field, Loading, Modal, PageHead, Tag } from '../../components/ui'
import { formatTime } from '../../lib/format'
import { useToast } from '../../store/toast'

const DEFAULT_URL = 'https://dmhy.org/topics/rss/sort_id/2/rss.xml'

interface FormState {
  name: string
  url: string
  enabled: boolean
  auto_down: boolean
  filter_re: string
  exclude_re: string
  min_res: string
}

const EMPTY_FORM: FormState = {
  name: '',
  url: DEFAULT_URL,
  enabled: true,
  auto_down: false,
  filter_re: '',
  exclude_re: '',
  min_res: '1080',
}

export default function Feeds() {
  const { toast, toastErr } = useToast()
  const [loading, setLoading] = useState(true)
  const [list, setList] = useState<RssFeed[]>([])
  const [busy, setBusy] = useState('')

  const [show, setShow] = useState(false)
  const [editing, setEditing] = useState<RssFeed | null>(null)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const d = await adminApi.feeds()
      setList(d.list || [])
    } catch (e) {
      toastErr(e)
    }
    setLoading(false)
  }, [toastErr])

  useEffect(() => {
    void load()
  }, [load])

  function openNew() {
    setEditing(null)
    setForm(EMPTY_FORM)
    setShow(true)
  }

  function openEdit(f: RssFeed) {
    setEditing(f)
    setForm({
      name: f.name || '',
      url: f.url || '',
      enabled: !!Number(f.enabled),
      auto_down: !!Number(f.auto_down),
      filter_re: f.filter_re || '',
      exclude_re: f.exclude_re || '',
      min_res: f.min_res || '1080',
    })
    setShow(true)
  }

  async function submit() {
    if (!form.name.trim() || !form.url.trim()) {
      toast('名称和地址不能为空', 'err')
      return
    }
    setBusy('save')
    try {
      const body = {
        ...form,
        enabled: form.enabled as unknown as number,
        auto_down: form.auto_down as unknown as number,
      }
      if (editing) {
        await adminApi.updateFeed(editing.id, body)
        toast('已保存')
      } else {
        await adminApi.createFeed(body)
        toast('已添加')
      }
      setShow(false)
      await load()
    } catch (e) {
      toastErr(e)
    }
    setBusy('')
  }

  async function toggle(f: RssFeed, field: 'enabled' | 'auto_down') {
    try {
      await adminApi.updateFeed(f.id, { [field]: Number(f[field]) ? 0 : 1 })
      await load()
    } catch (e) {
      toastErr(e)
    }
  }

  async function fetchOne(f: RssFeed) {
    setBusy('fetch' + f.id)
    try {
      const r = await adminApi.fetchFeed(f.id)
      toast(`抓取 ${r.fetch.fetched} 条，新增 ${r.fetch.new} 条，加种 ${r.auto?.added ?? 0}`)
      await load()
    } catch (e) {
      toastErr(e)
    }
    setBusy('')
  }

  async function del(f: RssFeed) {
    if (!window.confirm(`删除订阅源「${f.name}」？`)) return
    try {
      await adminApi.deleteFeed(f.id)
      toast('已删除')
      await load()
    } catch (e) {
      toastErr(e)
    }
  }

  return (
    <div>
      <PageHead
        title="订阅源"
        desc="dmhy 的 RSS 地址。开启「自动下载」后，命中匹配规则的条目会自动加进 qBittorrent。"
        right={
          <Button variant="primary" size="sm" onClick={openNew}>
            添加订阅源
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
                    <th>名称</th>
                    <th>地址</th>
                    <th style={{ width: 72 }}>启用</th>
                    <th style={{ width: 96 }}>自动下载</th>
                    <th style={{ width: 86 }}>最低画质</th>
                    <th style={{ width: 118 }}>上次抓取</th>
                    <th style={{ width: 74 }}>条数</th>
                    <th style={{ width: 158 }} />
                  </tr>
                </thead>
                <tbody>
                  {list.map((f) => (
                    <tr key={f.id}>
                      <td className="nowrap">{f.name}</td>
                      <td className="tiny muted break" style={{ maxWidth: 300 }}>
                        {f.url}
                      </td>
                      <td>
                        <button className="btn btn-sm btn-ghost" onClick={() => void toggle(f, 'enabled')}>
                          <Tag kind={Number(f.enabled) ? 'ok' : 'mute'}>
                            {Number(f.enabled) ? '开' : '关'}
                          </Tag>
                        </button>
                      </td>
                      <td>
                        <button className="btn btn-sm btn-ghost" onClick={() => void toggle(f, 'auto_down')}>
                          <Tag kind={Number(f.auto_down) ? 'brand' : 'mute'}>
                            {Number(f.auto_down) ? '开' : '关'}
                          </Tag>
                        </button>
                      </td>
                      <td className="nowrap">{f.min_res || '—'}</td>
                      <td className="nowrap muted-3 small">{formatTime(f.last_fetch)}</td>
                      <td>{f.last_count || 0}</td>
                      <td className="right nowrap">
                        <Button size="sm" disabled={!!busy} onClick={() => void fetchOne(f)}>
                          {busy === 'fetch' + f.id ? '抓取中…' : '抓取'}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => openEdit(f)}>
                          编辑
                        </Button>
                        <Button size="sm" variant="danger" onClick={() => void del(f)}>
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
              <div className="big">还没有订阅源</div>
              <div>点右上角添加，或执行 php bin/seed.php 初始化默认源</div>
            </div>
          )}
        </div>
      )}

      {show && (
        <Modal
          title={editing ? '编辑订阅源' : '添加订阅源'}
          onClose={() => setShow(false)}
          footer={
            <>
              <Button onClick={() => setShow(false)}>取消</Button>
              <Button variant="primary" disabled={busy === 'save'} onClick={() => void submit()}>
                {busy === 'save' ? '保存中…' : '保存'}
              </Button>
            </>
          }
        >
          <div className="stack">
            <Field label="名称">
              <input
                className="input"
                placeholder="dmhy 動畫"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </Field>

            <Field
              label="RSS 地址"
              hint="動畫分类：/topics/rss/sort_id/2/rss.xml · 关键词：/topics/rss/rss.xml?keyword=xxx"
            >
              <input
                className="input input-mono"
                placeholder={DEFAULT_URL}
                value={form.url}
                onChange={(e) => setForm({ ...form, url: e.target.value })}
              />
            </Field>

            <div className="form-grid">
              <Field label="最低画质">
                <select
                  className="select"
                  value={form.min_res}
                  onChange={(e) => setForm({ ...form, min_res: e.target.value })}
                >
                  <option value="2160">2160P</option>
                  <option value="1080">1080P</option>
                  <option value="720">720P</option>
                  <option value="">不限</option>
                </select>
              </Field>

              <Field label="开关">
                <div className="row-gap" style={{ height: 36 }}>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={form.enabled}
                      onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
                    />
                    启用
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={form.auto_down}
                      onChange={(e) => setForm({ ...form, auto_down: e.target.checked })}
                    />
                    自动下载
                  </label>
                </div>
              </Field>
            </div>

            <Field label="包含正则（可选）">
              <input
                className="input input-mono"
                placeholder="标题必须匹配，留空则不过滤"
                value={form.filter_re}
                onChange={(e) => setForm({ ...form, filter_re: e.target.value })}
              />
            </Field>

            <Field label="排除正则（可选）">
              <input
                className="input input-mono"
                placeholder="标题命中则丢弃，如：招募|合集"
                value={form.exclude_re}
                onChange={(e) => setForm({ ...form, exclude_re: e.target.value })}
              />
            </Field>
          </div>
        </Modal>
      )}
    </div>
  )
}
