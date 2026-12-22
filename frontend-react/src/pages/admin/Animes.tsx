/**
 * 后台：番剧管理。
 *
 * 一个页面承担三件事，所以内部按「列表 / 编辑弹窗 / 管理弹窗」分块：
 *   ① 列表 + 增删改
 *   ② 管理弹窗：已经下载的集、单集上传/解除远端关联、磁力与远程补档
 */
import { useCallback, useEffect, useState } from 'react'
import { adminApi } from '../../api/endpoints'
import type { Anime } from '../../api/types'
import type { EpisodeAdminItem, RemoteObject } from '../../api/endpoints'
import { Button, Field, Loading, Modal, PageHead, Tag } from '../../components/ui'
import type { TagKind } from '../../components/ui'
import { formatSize, formatTime, SEASON_OPTIONS, SEASON_CN } from '../../lib/format'
import { useToast } from '../../store/toast'

const PER_PAGE = 30

interface AnimeForm {
  title: string
  title_cn: string
  alias: string
  cover: string
  year: string | number
  season: string | number
  summary: string
  status: number
}

const EMPTY_FORM: AnimeForm = {
  title: '',
  title_cn: '',
  alias: '',
  cover: '',
  year: '',
  season: '',
  summary: '',
  status: 0,
}

const STORAGE_TAG: Record<string, [string, TagKind]> = {
  local: ['本地', 'mute'],
  both: ['本地+远程', 'brand'],
  remote: ['远程', 'ok'],
  missing: ['文件缺失', 'danger'],
}

export default function Animes() {
  const { toast, toastErr } = useToast()

  // ---------------- 列表 ----------------
  const [loading, setLoading] = useState(true)
  const [list, setList] = useState<Anime[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [keyword, setKeyword] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const d = await adminApi.animes({ page, per_page: PER_PAGE, keyword: keyword.trim() })
      setList(d.list || [])
      setTotal(d.total || 0)
    } catch (e) {
      toastErr(e)
    }
    setLoading(false)
  }, [page, keyword, toastErr])

  useEffect(() => {
    void load()
  }, [load])

  // ---------------- 编辑弹窗 ----------------
  const [show, setShow] = useState(false)
  const [editing, setEditing] = useState<Anime | null>(null)
  const [form, setForm] = useState<AnimeForm>(EMPTY_FORM)
  const [busy, setBusy] = useState(false)

  function openNew() {
    setEditing(null)
    setForm(EMPTY_FORM)
    setShow(true)
  }

  function openEdit(a: Anime) {
    setEditing(a)
    setForm({
      title: a.title || '',
      title_cn: a.title_cn || '',
      alias: a.alias || '',
      cover: a.cover || '',
      year: a.year || '',
      season: a.season || '',
      summary: a.summary || '',
      status: a.status ?? 0,
    })
    setShow(true)
  }

  async function submit() {
    if (!form.title.trim() && !form.title_cn.trim()) {
      toast('标题不能为空', 'err')
      return
    }
    setBusy(true)
    try {
      const payload = {
        ...form,
        title: form.title.trim() || form.title_cn.trim(),
        year: form.year ? Number(form.year) : 0,
        season: form.season ? Number(form.season) : 0,
        status: Number(form.status),
      } as unknown as Partial<Anime>

      if (editing) {
        await adminApi.updateAnime(editing.id, payload)
        toast('已保存')
      } else {
        await adminApi.createAnime(payload)
        toast('已创建')
      }
      setShow(false)
      await load()
    } catch (e) {
      toastErr(e)
    }
    setBusy(false)
  }

  async function del(a: Anime) {
    if (
      !window.confirm(
        `删除「${a.title_cn || a.title}」？\n该操作会同时删除它的所有集数和规则，不可恢复。`
      )
    )
      return
    try {
      await adminApi.deleteAnime(a.id)
      toast('已删除')
      await load()
    } catch (e) {
      toastErr(e)
    }
  }

  // ---------------- 管理弹窗 ----------------
  const [manageTarget, setManageTarget] = useState<Anime | null>(null)
  const [episodes, setEpisodes] = useState<EpisodeAdminItem[]>([])
  const [loadingEps, setLoadingEps] = useState(false)
  const [s3Enabled, setS3Enabled] = useState(false)
  const [epBusy, setEpBusy] = useState(0)

  // 删除单集：确认弹窗 + 三个勾选项
  const [deleteTarget, setDeleteTarget] = useState<EpisodeAdminItem | null>(null)
  const [delOpts, setDelOpts] = useState({
    delete_remote: true,
    delete_local: true,
    delete_subtitles: true,
  })
  const [deleting, setDeleting] = useState(false)

  // 补档
  const [backfillTab, setBackfillTab] = useState<'magnet' | 'remote'>('magnet')
  const [magnet, setMagnet] = useState('')
  const [magnetTitle, setMagnetTitle] = useState('')
  const [backfilling, setBackfilling] = useState(false)

  const [remoteList, setRemoteList] = useState<RemoteObject[]>([])
  const [remoteLoading, setRemoteLoading] = useState(false)
  const [remotePrefix, setRemotePrefix] = useState('')
  const [selectedKeys, setSelectedKeys] = useState<string[]>([])
  const [remoteTitle, setRemoteTitle] = useState('')
  const [remoteEpNo, setRemoteEpNo] = useState('')
  const [remoteBusy, setRemoteBusy] = useState(false)

  const openManage = useCallback(
    async (a: Anime) => {
      setManageTarget(a)
      setMagnet('')
      setMagnetTitle('')
      setEpisodes([])
      setBackfillTab('magnet')
      setRemoteList([])
      setSelectedKeys([])
      setRemotePrefix('')
      setRemoteTitle('')
      setRemoteEpNo('')
      setLoadingEps(true)
      try {
        const d = await adminApi.animeEpisodes(a.id)
        setEpisodes(d.list || [])
        setS3Enabled(!!d.s3_enabled)
      } catch (e) {
        toastErr(e)
      }
      setLoadingEps(false)
    },
    [toastErr]
  )

  async function loadRemote() {
    if (!manageTarget) return
    setRemoteLoading(true)
    try {
      const d = await adminApi.remoteCandidates(manageTarget.id, {
        prefix: remotePrefix.trim(),
        limit: 100,
      })
      setRemoteList(d.list || [])
    } catch (e) {
      toastErr(e)
    }
    setRemoteLoading(false)
  }

  function toggleKey(key: string) {
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    )
  }

  function toggleAllRemote() {
    const free = remoteList.filter((o) => !o.used).map((o) => o.key)
    setSelectedKeys((prev) => (prev.length === free.length && free.length > 0 ? [] : free))
  }

  async function submitRemote() {
    if (!manageTarget || !selectedKeys.length) {
      toast('请先勾选要补档的远程文件', 'err')
      return
    }
    setRemoteBusy(true)
    try {
      const d = await adminApi.backfillRemote(manageTarget.id, {
        keys: selectedKeys,
        // 只勾一个时才允许人工指定集数/标题
        title: selectedKeys.length === 1 ? remoteTitle.trim() : '',
        ep_no: selectedKeys.length === 1 ? remoteEpNo.trim() : '',
      })
      toast(d.msg || '补档完成')
      d.failed?.slice(0, 3).forEach((f) => toast(`${f.key}：${f.error}`, 'err'))
      setSelectedKeys([])
      setRemoteEpNo('')
      setRemoteTitle('')
      await openManage(manageTarget)
      await load()
    } catch (e) {
      toastErr(e)
    }
    setRemoteBusy(false)
  }

  async function uploadEp(e: EpisodeAdminItem, force = false) {
    setEpBusy(e.id)
    try {
      const d = await adminApi.s3Upload(e.id, force)
      toast(
        d?.reason === 'waiting_remux'
          ? '等待 remux 完成后自动上传'
          : '上传完成' + (d?.purged ? '，本地已删除' : '')
      )
      if (manageTarget) await openManage(manageTarget)
    } catch (err) {
      toastErr(err)
    }
    setEpBusy(0)
  }

  async function unlinkEp(e: EpisodeAdminItem) {
    if (!window.confirm('解除该集的远端关联？\n远端对象不会被删除，本地文件保留。')) return
    setEpBusy(e.id)
    try {
      await adminApi.s3Unlink(e.id)
      toast('已解除关联')
      if (manageTarget) await openManage(manageTarget)
    } catch (err) {
      toastErr(err)
    }
    setEpBusy(0)
  }

  /** 打开删除确认：默认按「该集实际有什么」勾选，避免用户删了个空 */
  function openDelete(e: EpisodeAdminItem) {
    setDeleteTarget(e)
    setDelOpts({
      // 远端有对象才默认勾选远端
      delete_remote: !!e.s3_key,
      // 本地有文件才默认勾选本地（storage 为 remote 时表示本地已无副本）
      delete_local: e.storage !== 'remote',
      delete_subtitles: true,
    })
  }

  async function confirmDelete() {
    const e = deleteTarget
    if (!e || deleting) return
    setDeleting(true)
    try {
      const r = await adminApi.deleteEpisode(e.id, delOpts)
      // http 层只透出 data，后端的 msg 拿不到，这里用本地文案
      toast(`已删除第 ${e.ep_no} 集${r.notes?.length ? '（' + r.notes.join('，') + '）' : ''}`)
      // 后端会把「未完成项」单独返回，逐条提示，避免用户以为全删成功了
      r.errors?.forEach((msg) => toast(msg, 'err'))
      setDeleteTarget(null)
      if (manageTarget) await openManage(manageTarget)
      await load()
    } catch (err) {
      toastErr(err)
    }
    setDeleting(false)
  }

  async function backfill() {
    if (!manageTarget) return
    if (!magnet.trim() || !magnet.trim().startsWith('magnet:')) {
      toast('请粘贴合法的磁力链接', 'err')
      return
    }
    setBackfilling(true)
    try {
      const d = await adminApi.backfillAnime(manageTarget.id, {
        magnet: magnet.trim(),
        title: magnetTitle.trim(),
      })
      toast(d.ep_no ? `已补录 第${d.ep_no}集` : '已补录')
      setMagnet('')
      setMagnetTitle('')
      await openManage(manageTarget)
      await load()
    } catch (e) {
      toastErr(e)
    }
    setBackfilling(false)
  }

  const totalPages = Math.ceil(total / PER_PAGE)

  return (
    <div>
      <PageHead
        title="番剧管理"
        right={
          <Button variant="primary" size="sm" onClick={openNew}>
            新建番剧
          </Button>
        }
      />

      <div className="card card-tight mb-14">
        <div className="row-gap">
          <input
            className="input input-sm"
            style={{ width: 240 }}
            placeholder="搜索标题 / 原名"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                setPage(1)
                void load()
              }
            }}
          />
          <Button
            size="sm"
            onClick={() => {
              setPage(1)
              void load()
            }}
          >
            搜索
          </Button>
          <div className="spacer" />
          <span className="small muted-3">共 {total} 部</span>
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
                    <th style={{ width: 46 }}>ID</th>
                    <th>标题</th>
                    <th style={{ width: 96 }}>年份</th>
                    <th style={{ width: 66 }}>集数</th>
                    <th style={{ width: 82 }}>规则</th>
                    <th style={{ width: 82 }}>状态</th>
                    <th style={{ width: 106 }}>更新</th>
                    <th style={{ width: 180 }} />
                  </tr>
                </thead>
                <tbody>
                  {list.map((a) => (
                    <tr key={a.id}>
                      <td className="muted-3">{a.id}</td>
                      <td>
                        <div>{a.title_cn || a.title}</div>
                        {a.title_cn && a.title !== a.title_cn && (
                          <div className="tiny muted-3 ellip" style={{ maxWidth: 320 }}>
                            {a.title}
                          </div>
                        )}
                      </td>
                      <td className="nowrap">
                        {a.year || '—'}
                        {a.season ? <span className="muted-3">{SEASON_CN[a.season]}</span> : null}
                      </td>
                      <td>{a.real_eps}</td>
                      <td>
                        <Tag kind={(a.rule_count || 0) > 0 ? 'ok' : 'warn'}>{a.rule_count}</Tag>
                      </td>
                      <td>
                        <Tag kind={a.status === 1 ? 'mute' : 'brand'}>
                          {a.status === 1 ? '完结' : '连载'}
                        </Tag>
                      </td>
                      <td className="nowrap muted-3 small">{formatTime(a.updated_at)}</td>
                      <td className="right nowrap">
                        <Button size="sm" onClick={() => void openManage(a)}>
                          管理
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => openEdit(a)}>
                          编辑
                        </Button>
                        <Button size="sm" variant="danger" onClick={() => void del(a)}>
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
              <div className="big">还没有番剧</div>
              <div>去「匹配规则」页粘贴一条 RSS 标题，一键建番</div>
            </div>
          )}
        </div>
      )}

      {total > PER_PAGE && (
        <div className="pager">
          <button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            上一页
          </button>
          <span className="info">
            {page} / {totalPages}
          </span>
          <button
            className="btn btn-sm"
            disabled={page * PER_PAGE >= total}
            onClick={() => setPage(page + 1)}
          >
            下一页
          </button>
        </div>
      )}

      {/* ---------- 编辑弹窗 ---------- */}
      {show && (
        <Modal
          title={editing ? '编辑番剧' : '新建番剧'}
          onClose={() => setShow(false)}
          footer={
            <>
              <Button onClick={() => setShow(false)}>取消</Button>
              <Button variant="primary" disabled={busy} onClick={() => void submit()}>
                {busy ? '保存中…' : '保存'}
              </Button>
            </>
          }
        >
          <div className="stack">
            <div className="form-grid">
              <Field label="中文名">
                <input
                  className="input"
                  placeholder="用于展示"
                  value={form.title_cn}
                  onChange={(e) => setForm({ ...form, title_cn: e.target.value })}
                />
              </Field>
              <Field label="原始名 / 主标题" required>
                <input
                  className="input"
                  placeholder="留空则用中文名"
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                />
              </Field>
              <Field label="年份">
                <input
                  className="input"
                  type="number"
                  placeholder="2026"
                  value={form.year}
                  onChange={(e) => setForm({ ...form, year: e.target.value })}
                />
              </Field>
              <Field label="季度">
                <select
                  className="select"
                  value={form.season}
                  onChange={(e) => setForm({ ...form, season: e.target.value })}
                >
                  <option value="">—</option>
                  {SEASON_OPTIONS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="状态">
                <select
                  className="select"
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: Number(e.target.value) })}
                >
                  <option value={0}>连载中</option>
                  <option value={1}>已完结</option>
                </select>
              </Field>
            </div>

            <Field label="别名（| 分隔）">
              <input
                className="input"
                placeholder="其他译名"
                value={form.alias}
                onChange={(e) => setForm({ ...form, alias: e.target.value })}
              />
            </Field>

            <Field label="封面地址">
              <input
                className="input"
                placeholder="https://..."
                value={form.cover}
                onChange={(e) => setForm({ ...form, cover: e.target.value })}
              />
            </Field>

            <Field label="简介">
              <textarea
                className="textarea"
                rows={3}
                value={form.summary}
                onChange={(e) => setForm({ ...form, summary: e.target.value })}
              />
            </Field>
          </div>
        </Modal>
      )}

      {/* ---------- 管理弹窗 ---------- */}
      {manageTarget && (
        <Modal title={`管理：${manageTarget.title_cn || manageTarget.title}`} wide onClose={() => setManageTarget(null)}>
          {loadingEps ? (
            <Loading />
          ) : (
            <div className="stack">
              {/* 已下载集数 */}
              <div>
                <div className="small muted mb-8">已下载 {episodes.length} 集</div>
                <div className="table-scroll" style={{ maxHeight: 300, overflow: 'auto' }}>
                  <table className="table table-tight">
                    <thead>
                      <tr>
                        <th style={{ width: 60 }}>集</th>
                        <th>文件</th>
                        <th style={{ width: 90 }}>存储</th>
                        <th style={{ width: 210 }} />
                      </tr>
                    </thead>
                    <tbody>
                      {episodes.map((e) => {
                        const st = STORAGE_TAG[e.storage || 'local'] || STORAGE_TAG.local
                        return (
                          <tr key={e.id}>
                            <td className="nowrap">{e.ep_no}</td>
                            <td className="tiny break" style={{ maxWidth: 320 }}>
                              {e.title || e.remux_path || '—'}
                            </td>
                            <td>
                              <Tag kind={st[1]}>{st[0]}</Tag>
                            </td>
                            <td className="right nowrap">
                              {s3Enabled && (
                                <>
                                  <Button
                                    size="sm"
                                    disabled={epBusy === e.id}
                                    onClick={() => void uploadEp(e)}
                                  >
                                    {epBusy === e.id ? '…' : '上传'}
                                  </Button>
                                  {e.s3_key && (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      disabled={epBusy === e.id}
                                      onClick={() => void unlinkEp(e)}
                                    >
                                      解除
                                    </Button>
                                  )}
                                </>
                              )}
                              <Button
                                size="sm"
                                variant="danger"
                                disabled={epBusy === e.id}
                                onClick={() => openDelete(e)}
                              >
                                删除
                              </Button>
                            </td>
                          </tr>
                        )
                      })}
                      {!episodes.length && (
                        <tr>
                          <td colSpan={4} className="empty">
                            还没有下载完成的集
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="divider" />

              {/* 补档 */}
              <div className="seg">
                <button
                  className={`seg-item${backfillTab === 'magnet' ? ' on' : ''}`}
                  onClick={() => setBackfillTab('magnet')}
                >
                  磁力补档
                </button>
                {s3Enabled && (
                  <button
                    className={`seg-item${backfillTab === 'remote' ? ' on' : ''}`}
                    onClick={() => setBackfillTab('remote')}
                  >
                    远程补档
                  </button>
                )}
              </div>

              {backfillTab === 'magnet' ? (
                <div className="stack-s">
                  <Field label="磁力链接">
                    <input
                      className="input input-mono"
                      placeholder="magnet:?xt=urn:btih:..."
                      value={magnet}
                      onChange={(e) => setMagnet(e.target.value)}
                    />
                  </Field>
                  <Field label="标题（可选，用于解析集号）">
                    <input
                      className="input"
                      value={magnetTitle}
                      onChange={(e) => setMagnetTitle(e.target.value)}
                    />
                  </Field>
                  <Button variant="primary" disabled={backfilling} onClick={() => void backfill()}>
                    {backfilling ? '提交中…' : '补档'}
                  </Button>
                </div>
              ) : (
                <div className="stack-s">
                  <div className="row-gap">
                    <input
                      className="input input-mono grow"
                      placeholder="对象键前缀（可选）"
                      value={remotePrefix}
                      onChange={(e) => setRemotePrefix(e.target.value)}
                    />
                    <Button size="sm" disabled={remoteLoading} onClick={() => void loadRemote()}>
                      {remoteLoading ? '加载中…' : '列出远端对象'}
                    </Button>
                    {remoteList.length > 0 && (
                      <Button size="sm" variant="ghost" onClick={toggleAllRemote}>
                        全选可用
                      </Button>
                    )}
                  </div>

                  {remoteList.length > 0 && (
                    <div className="table-scroll" style={{ maxHeight: 240, overflow: 'auto' }}>
                      <table className="table table-tight">
                        <tbody>
                          {remoteList.map((o) => (
                            <tr key={o.key}>
                              <td style={{ width: 34 }}>
                                <input
                                  type="checkbox"
                                  disabled={o.used}
                                  checked={selectedKeys.includes(o.key)}
                                  onChange={() => toggleKey(o.key)}
                                />
                              </td>
                              <td className="tiny break">{o.key}</td>
                              <td className="nowrap tiny muted-3">{formatSize(o.size || 0)}</td>
                              <td>{o.used && <Tag kind="mute">已使用</Tag>}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {selectedKeys.length === 1 && (
                    <div className="form-grid">
                      <Field label="集数（可选）">
                        <input
                          className="input"
                          value={remoteEpNo}
                          onChange={(e) => setRemoteEpNo(e.target.value)}
                        />
                      </Field>
                      <Field label="标题（可选）">
                        <input
                          className="input"
                          value={remoteTitle}
                          onChange={(e) => setRemoteTitle(e.target.value)}
                        />
                      </Field>
                    </div>
                  )}

                  <Button
                    variant="primary"
                    disabled={remoteBusy || !selectedKeys.length}
                    onClick={() => void submitRemote()}
                  >
                    {remoteBusy ? '提交中…' : `补档已选 ${selectedKeys.length} 个`}
                  </Button>
                </div>
              )}
            </div>
          )}
        </Modal>
      )}

      {/* ---------- 删除单集确认 ---------- */}
      {deleteTarget && (
        <Modal
          title="删除这一集"
          onClose={() => setDeleteTarget(null)}
          footer={
            <>
              <Button onClick={() => setDeleteTarget(null)} disabled={deleting}>
                取消
              </Button>
              <Button variant="danger" disabled={deleting} onClick={() => void confirmDelete()}>
                {deleting ? '删除中…' : '确认删除'}
              </Button>
            </>
          }
        >
          <div className="stack">
            <div className="alert alert-warn">
              <div className="bold">
                第 {deleteTarget.ep_no} 集
                {deleteTarget.resolution ? ` · ${deleteTarget.resolution}` : ''}
              </div>
              <div className="tiny break mt-8">
                {deleteTarget.title || deleteTarget.remux_path || '（无文件名）'}
              </div>
            </div>

            <div className="small muted">选择要一并删除的内容：</div>

            <label className="check">
              <input
                type="checkbox"
                checked={delOpts.delete_remote}
                disabled={!deleteTarget.s3_key}
                onChange={(e) => setDelOpts({ ...delOpts, delete_remote: e.target.checked })}
              />
              删除对象存储里的远端副本
              {!deleteTarget.s3_key && <span className="muted-3 tiny">（该集无远端副本）</span>}
            </label>

            <label className="check">
              <input
                type="checkbox"
                checked={delOpts.delete_local}
                onChange={(e) => setDelOpts({ ...delOpts, delete_local: e.target.checked })}
              />
              删除本地文件（源文件 + remux 产物）
            </label>

            <label className="check">
              <input
                type="checkbox"
                checked={delOpts.delete_subtitles}
                onChange={(e) => setDelOpts({ ...delOpts, delete_subtitles: e.target.checked })}
              />
              清理字幕缓存
            </label>

            <div className="alert">
              <div>
                <b>剧集记录一定会被删除</b>，无论上面怎么勾。
                只删本地文件、保留远端的话，播放会自动走对象存储。
              </div>
              {s3Enabled && (
                <div className="tiny muted-3 mt-8">
                  如果只是想解除远端关联、保留这一集，请用列表里的「解除」按钮。
                </div>
              )}
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
