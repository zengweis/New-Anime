/**
 * 后台：条目池。
 *
 * 三种出路：加种 / 建番（自动归类历史条目）/ 改派到已有番剧。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { adminApi } from '../../api/endpoints'
import type { Anime, RssItem } from '../../api/types'
import { Alert, Button, Field, Loading, Modal, PageHead, Tag } from '../../components/ui'
import type { TagKind } from '../../components/ui'
import { formatEpisodeNo, formatTime, SEASON_OPTIONS } from '../../lib/format'
import { useToast } from '../../store/toast'

const PER_PAGE = 50

const STATUS_CN: Record<number, string> = {
  0: '待处理',
  1: '已加种',
  2: '已入库',
  3: '已忽略',
  4: '失败',
}
const STATUS_KIND: Record<number, TagKind> = {
  0: 'brand',
  1: 'warn',
  2: 'ok',
  3: 'mute',
  4: 'danger',
}

interface CreateForm {
  item_id: number
  title: string
  title_cn: string
  year: string
  season: string
  cover: string
  pattern: string
  ep_capture: number
  auto_download: boolean
  sourceTitle: string
}

export default function Items() {
  const { toast, toastErr } = useToast()

  const [loading, setLoading] = useState(true)
  const [list, setList] = useState<RssItem[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [busy, setBusy] = useState('')

  const [statusFilter, setStatusFilter] = useState('')
  const [unmatched, setUnmatched] = useState(false)
  const [keyword, setKeyword] = useState('')

  const pages = useMemo(() => Math.max(1, Math.ceil(total / PER_PAGE)), [total])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const d = await adminApi.items({
        page,
        per_page: PER_PAGE,
        status: statusFilter,
        unmatched: unmatched ? 1 : '',
        keyword: keyword.trim(),
      })
      setList(d.list || [])
      setTotal(d.total || 0)
    } catch (e) {
      toastErr(e)
    }
    setLoading(false)
  }, [page, statusFilter, unmatched, keyword, toastErr])

  useEffect(() => {
    void load()
  }, [load])

  function search() {
    setPage(1)
  }

  async function downloadItem(it: RssItem) {
    setBusy('dl' + it.id)
    try {
      const r = await adminApi.downloadItem(it.id)
      toast(r.msg || '已加种')
      await load()
    } catch (e) {
      toastErr(e)
    }
    setBusy('')
  }

  async function ignoreItem(it: RssItem) {
    try {
      await adminApi.ignoreItem(it.id)
      toast('已忽略')
      await load()
    } catch (e) {
      toastErr(e)
    }
  }

  // ---------------- 一键建番 ----------------
  const [createShow, setCreateShow] = useState(false)
  const [createForm, setCreateForm] = useState<CreateForm | null>(null)
  const [creating, setCreating] = useState(false)
  const [draftLoading, setDraftLoading] = useState(false)

  async function openCreate(it: RssItem) {
    setCreateForm({
      item_id: it.id,
      title: '',
      title_cn: '',
      year: '',
      season: '',
      cover: '',
      pattern: '',
      ep_capture: 1,
      auto_download: true,
      sourceTitle: it.title,
    })
    setCreateShow(true)
    setDraftLoading(true)
    try {
      const d = await adminApi.suggestRule(it.title)
      setCreateForm((prev) =>
        prev
          ? {
              ...prev,
              title: d.title_key || '',
              title_cn: d.title_key || '',
              pattern: d.pattern || '',
              ep_capture: 1,
            }
          : prev
      )
    } catch {
      /* 草稿失败不影响手填 */
    }
    setDraftLoading(false)
  }

  async function submitCreate() {
    const f = createForm
    if (!f) return
    if (!f.title_cn.trim() && !f.title.trim()) {
      toast('请填写番剧名', 'err')
      return
    }
    if (!f.pattern.trim()) {
      toast('请填写匹配正则', 'err')
      return
    }
    setCreating(true)
    try {
      const r = await adminApi.quickCreate({
        item_id: f.item_id,
        title: f.title.trim() || f.title_cn.trim(),
        title_cn: f.title_cn.trim(),
        year: f.year ? Number(f.year) : 0,
        season: f.season ? Number(f.season) : 0,
        cover: f.cover.trim(),
        pattern: f.pattern.trim(),
        ep_capture: Number(f.ep_capture),
        auto_download: !!f.auto_download,
      })
      const bits = [r.backfilled && r.backfilled > 0 ? `已建番并归类 ${r.backfilled} 条历史条目` : '已建番']
      if (r.download) {
        const s: string[] = []
        if (r.download.added) s.push(`加种 ${r.download.added} 条`)
        if (r.download.blocked) s.push(`跳过 ${r.download.blocked} 条`)
        if (r.download.failed) s.push(`失败 ${r.download.failed} 条`)
        bits.push(s.length ? s.join('，') : '没有待下载的条目')
      }
      toast(bits.join('，'))
      setCreateShow(false)
      await load()
    } catch (e) {
      toastErr(e)
    }
    setCreating(false)
  }

  // ---------------- 指派 ----------------
  const [assignShow, setAssignShow] = useState(false)
  const [assignTarget, setAssignTarget] = useState<RssItem | null>(null)
  const [assignKeyword, setAssignKeyword] = useState('')
  const [assignOptions, setAssignOptions] = useState<Anime[]>([])

  async function andAssignSearch() {
    try {
      const d = await adminApi.animes({ keyword: assignKeyword.trim(), per_page: 20 })
      setAssignOptions(d.list || [])
    } catch {
      /* 忽略 */
    }
  }

  async function openAssign(it: RssItem) {
    setAssignTarget(it)
    setAssignKeyword('')
    setAssignOptions([])
    setAssignShow(true)
    await andAssignSearch()
  }

  async function doAssign(a: Anime) {
    if (!assignTarget) return
    try {
      await adminApi.assignItem(assignTarget.id, a.id)
      toast(`已指派给「${a.title_cn || a.title}」`)
      setAssignShow(false)
      await load()
    } catch (e) {
      toastErr(e)
    }
  }

  return (
    <div>
      <PageHead
        title="条目池"
        desc="RSS 抓到的原始条目。命中规则会自动加种，没命中的可以手动建番或指派。"
        right={
          <Button size="sm" onClick={() => void load()}>
            刷新
          </Button>
        }
      />

      <div className="card card-tight mb-14">
        <div className="wrapflex">
          <select
            className="select input-sm"
            style={{ width: 130 }}
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value)
              setPage(1)
            }}
          >
            <option value="">全部状态</option>
            {Object.entries(STATUS_CN).map(([v, cn]) => (
              <option key={v} value={v}>
                {cn}
              </option>
            ))}
          </select>

          <label className="check">
            <input
              type="checkbox"
              checked={unmatched}
              onChange={(e) => {
                setUnmatched(e.target.checked)
                setPage(1)
              }}
            />
            只看未归类
          </label>

          <input
            className="input input-sm"
            style={{ width: 220 }}
            placeholder="搜索标题"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && search()}
          />
          <Button size="sm" onClick={search}>
            筛选
          </Button>
          <div className="spacer" />
          <span className="small muted-3">共 {total} 条</span>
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
                    <th style={{ width: 96 }}>字幕组</th>
                    <th style={{ width: 56 }}>集</th>
                    <th style={{ width: 66 }}>画质</th>
                    <th style={{ width: 76 }}>状态</th>
                    <th style={{ width: 130 }}>归属</th>
                    <th style={{ width: 96 }}>发布</th>
                    <th style={{ width: 190 }} />
                  </tr>
                </thead>
                <tbody>
                  {list.map((it) => (
                    <tr key={it.id}>
                      <td>
                        <div className="break" style={{ maxWidth: 460 }}>
                          {it.title}
                        </div>
                        {it.message && <div className="tiny muted-3">{it.message}</div>}
                      </td>
                      <td className="tiny muted nowrap">{it.subgroup || '—'}</td>
                      <td className="nowrap">
                        {it.ep_no ? formatEpisodeNo(it.ep_no) : '—'}
                      </td>
                      <td className="nowrap tiny">{it.resolution || '—'}</td>
                      <td>
                        <Tag kind={STATUS_KIND[it.status]}>{STATUS_CN[it.status]}</Tag>
                      </td>
                      <td className="tiny">
                        {it.anime_id ? (
                          <span className="ellip" style={{ maxWidth: 120, display: 'inline-block' }}>
                            {it.anime_title_cn || it.anime_title}
                          </span>
                        ) : (
                          <span className="muted-3">未归类</span>
                        )}
                      </td>
                      <td className="nowrap muted-3 tiny">{formatTime(it.pub_date)}</td>
                      <td className="right nowrap">
                        {it.has_magnet && it.status !== 1 && it.status !== 2 && (
                          <Button
                            size="sm"
                            disabled={!!busy}
                            onClick={() => void downloadItem(it)}
                          >
                            {busy === 'dl' + it.id ? '…' : '加种'}
                          </Button>
                        )}
                        {!it.anime_id ? (
                          <Button size="sm" variant="ghost" onClick={() => void openCreate(it)}>
                            建番
                          </Button>
                        ) : !it.anime_title_cn && it.status === 0 ? (
                          <Button size="sm" variant="ghost" onClick={() => void openAssign(it)}>
                            改派
                          </Button>
                        ) : null}
                        {it.status === 0 && (
                          <Button size="sm" variant="ghost" onClick={() => void ignoreItem(it)}>
                            忽略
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
              <div className="big">没有符合条件的条目</div>
            </div>
          )}
        </div>
      )}

      {pages > 1 && (
        <div className="pager">
          <button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            上一页
          </button>
          <span className="info">
            {page} / {pages}
          </span>
          <button className="btn btn-sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            下一页
          </button>
        </div>
      )}

      {/* 一键建番 */}
      {createShow && createForm && (
        <Modal
          title="从条目建番"
          wide
          onClose={() => setCreateShow(false)}
          footer={
            <>
              <Button onClick={() => setCreateShow(false)}>取消</Button>
              <Button variant="primary" disabled={creating} onClick={() => void submitCreate()}>
                {creating ? '创建中…' : '创建番剧并归类'}
              </Button>
            </>
          }
        >
          <div className="stack">
            <Alert>
              <div className="tiny muted-3">来源标题</div>
              <div className="break">{createForm.sourceTitle}</div>
            </Alert>

            <div className="form-grid">
              <Field label="中文名" required>
                <input
                  className="input"
                  value={createForm.title_cn}
                  onChange={(e) => setCreateForm({ ...createForm, title_cn: e.target.value })}
                />
              </Field>
              <Field label="原始名 / 主标题">
                <input
                  className="input"
                  value={createForm.title}
                  onChange={(e) => setCreateForm({ ...createForm, title: e.target.value })}
                />
              </Field>
              <Field label="年份">
                <input
                  className="input"
                  type="number"
                  placeholder="2026"
                  value={createForm.year}
                  onChange={(e) => setCreateForm({ ...createForm, year: e.target.value })}
                />
              </Field>
              <Field label="季度">
                <select
                  className="select"
                  value={createForm.season}
                  onChange={(e) => setCreateForm({ ...createForm, season: e.target.value })}
                >
                  <option value="">—</option>
                  {SEASON_OPTIONS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <Field label="封面地址（可选）">
              <input
                className="input"
                placeholder="https://..."
                value={createForm.cover}
                onChange={(e) => setCreateForm({ ...createForm, cover: e.target.value })}
              />
            </Field>

            <div className="divider" />

            <Field
              label={
                <>
                  匹配正则<span className="req">*</span>
                  {draftLoading && <span className="muted-3"> · 正在生成草稿…</span>}
                </>
              }
              hint="保存后会立刻归类条目池里所有未归类的条目，并按下面的开关决定是否立即加种"
            >
              <input
                className="input input-mono"
                value={createForm.pattern}
                onChange={(e) => setCreateForm({ ...createForm, pattern: e.target.value })}
              />
            </Field>

            <div className="field" style={{ maxWidth: 200 }}>
              <label className="label">集号所在捕获组</label>
              <select
                className="select"
                value={createForm.ep_capture}
                onChange={(e) =>
                  setCreateForm({ ...createForm, ep_capture: Number(e.target.value) })
                }
              >
                <option value={0}>自动猜</option>
                <option value={1}>捕获组 1</option>
                <option value={2}>捕获组 2</option>
                <option value={3}>捕获组 3</option>
              </select>
            </div>

            <label className="check mt-8">
              <input
                type="checkbox"
                checked={createForm.auto_download}
                onChange={(e) =>
                  setCreateForm({ ...createForm, auto_download: e.target.checked })
                }
              />
              建好后自动下载命中条目
            </label>
          </div>
        </Modal>
      )}

      {/* 指派 */}
      {assignShow && assignTarget && (
        <Modal title="指派到已有番剧" onClose={() => setAssignShow(false)}>
          <div className="row-gap mb-14">
            <input
              className="input"
              placeholder="搜索番剧"
              value={assignKeyword}
              onChange={(e) => setAssignKeyword(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void andAssignSearch()}
            />
            <Button onClick={() => void andAssignSearch()}>搜索</Button>
          </div>

          <div className="stack-s" style={{ maxHeight: 360, overflow: 'auto' }}>
            {assignOptions.length > 0 ? (
              assignOptions.map((a) => (
                <button
                  key={a.id}
                  className="btn btn-block"
                  style={{ justifyContent: 'flex-start' }}
                  onClick={() => void doAssign(a)}
                >
                  {a.title_cn || a.title}
                </button>
              ))
            ) : (
              <div className="empty">没有匹配的番剧</div>
            )}
          </div>
        </Modal>
      )}
    </div>
  )
}
