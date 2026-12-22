/**
 * 后台：下载任务（qBittorrent）。
 *
 * 5 秒静默轮询：任务进度在后台跑，页面只能靠拉。
 * 静默的含义是「失败不弹提示」——网络抖一下不该刷出一屏错误。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { adminApi } from '../../api/endpoints'
import type { TorrentItem, TorrentsResult } from '../../api/types'
import { Alert, Button, Loading, PageHead, Tag } from '../../components/ui'
import type { TagKind } from '../../components/ui'
import { formatDuration, formatSize, formatUnixTime } from '../../lib/format'
import { useToast } from '../../store/toast'

const POLL_MS = 5000
const PAUSED_STATES = ['pausedUP', 'stoppedUP']

type FilterKey = 'all' | 'downloading' | 'seeding' | 'done' | 'missing' | 'error'
const FILTERS: Array<{ k: FilterKey; cn: string }> = [
  { k: 'all', cn: '全部' },
  { k: 'downloading', cn: '下载中' },
  { k: 'seeding', cn: '做种中' },
  { k: 'done', cn: '已完成' },
  { k: 'missing', cn: '文件缺失' },
  { k: 'error', cn: '异常' },
]

// missingFiles 在本站是「上传到 S3 后本地已删」的正常状态，不算失败
function isMissing(t: TorrentItem): boolean {
  return t.state === 'missingFiles'
}

function isError(t: TorrentItem): boolean {
  return t.state === 'error' || t.state === 'unknown'
}

function isDownloading(t: TorrentItem): boolean {
  if (t.done || isError(t) || isMissing(t)) return false
  return t.progress < 100
}

function isSeeding(t: TorrentItem): boolean {
  return t.done && t.upspeed > 0 && !PAUSED_STATES.includes(t.state || '')
}

function statusKind(t: TorrentItem): TagKind {
  if (isError(t)) return 'danger'
  if (isMissing(t)) return 'warn'
  if (t.done) return PAUSED_STATES.includes(t.state || '') ? 'mute' : 'ok'
  if (PAUSED_STATES.includes(t.state || '') || t.state === 'stoppedDL') return 'warn'
  return 'brand'
}

function statusText(t: TorrentItem): string {
  if (isError(t)) return t.state_cn || '异常'
  if (isMissing(t)) return '文件缺失'
  return t.state_cn || (t.done ? '已完成' : '下载中')
}

function progressBarClass(t: TorrentItem): string {
  if (isError(t)) return 'bar bad'
  if (t.done) return 'bar done'
  return 'bar'
}

export default function Downloads() {
  const { toast, toastErr } = useToast()

  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<TorrentsResult | null>(null)
  const [busy, setBusy] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [filter, setFilter] = useState<FilterKey>('all')
  const [kw, setKw] = useState('')

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true)
      try {
        setData(await adminApi.torrents())
      } catch (e) {
        if (!silent) toastErr(e)
      }
      setLoading(false)
    },
    [toastErr]
  )

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load(true)
    }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [load])

  const all = data?.list || []

  const counts = useMemo(() => {
    let downloading = 0
    let seeding = 0
    let done = 0
    let missing = 0
    let error = 0
    for (const t of all) {
      if (isError(t)) error++
      else if (isMissing(t)) missing++
      else if (t.done) done++
      else downloading++
      if (isSeeding(t)) seeding++
    }
    return { all: all.length, downloading, seeding, done, missing, error }
  }, [all])

  const list = useMemo(() => {
    const k = kw.trim().toLowerCase()
    return all.filter((t) => {
      if (filter === 'downloading' && !isDownloading(t)) return false
      if (filter === 'seeding' && !isSeeding(t)) return false
      if (filter === 'done' && (!t.done || isMissing(t))) return false
      if (filter === 'missing' && !isMissing(t)) return false
      if (filter === 'error' && !isError(t)) return false
      if (k && !t.name.toLowerCase().includes(k)) return false
      return true
    })
  }, [all, filter, kw])

  // 筛选后「已选」里可能有不在当前列表的项，清理掉避免误操作
  useEffect(() => {
    setSelected((prev) => prev.filter((h) => list.some((t) => t.hash === h)))
  }, [list])

  function toggle(hash: string) {
    setSelected((prev) =>
      prev.includes(hash) ? prev.filter((h) => h !== hash) : [...prev, hash]
    )
  }

  function toggleAll() {
    setSelected((prev) =>
      prev.length === list.length && list.length > 0 ? [] : list.map((t) => t.hash)
    )
  }

  async function act(action: string, deleteFiles = false) {
    if (!selected.length) {
      toast('请先选择任务', 'err')
      return
    }
    if (
      action === 'delete' &&
      !window.confirm(`删除 ${selected.length} 个任务？${deleteFiles ? '\n文件也会一并删除，不可恢复。' : ''}`)
    )
      return

    setBusy(action)
    try {
      await adminApi.torrentAction(action, selected, deleteFiles)
      toast('操作完成')
      setSelected([])
      await load(true)
    } catch (e) {
      toastErr(e)
    }
    setBusy('')
  }

  async function saveNow() {
    setBusy('sync')
    try {
      const r = await adminApi.sync()
      toast(r?.msg || '同步完成')
      await load(true)
    } catch (e) {
      toastErr(e)
    }
    setBusy('')
  }

  async function pauseFinished() {
    setBusy('pause')
    try {
      const r = await adminApi.pauseFinished()
      toast(r?.msg || '已暂停')
      await load(true)
    } catch (e) {
      toastErr(e)
    }
    setBusy('')
  }

  const seeding = counts.seeding
  const allSelected = list.length > 0 && selected.length === list.length

  return (
    <div>
      <PageHead
        title="下载任务"
        desc="qBittorrent 中的任务。下载完成后点「同步入库」把文件登记进番剧库。"
        right={
          <>
            <Button size="sm" disabled={!!busy} onClick={() => void load()}>
              刷新
            </Button>
            <Button size="sm" variant="primary" disabled={!!busy} onClick={() => void saveNow()}>
              {busy === 'sync' ? '同步中…' : '同步入库'}
            </Button>
          </>
        }
      />

      {data && (
        <div className="stat-grid cols-4 mb-14">
          <div className="stat">
            <div className="k">任务数</div>
            <div className="v">{counts.all}</div>
          </div>
          <div className="stat">
            <div className="k">下载速率</div>
            <div className="v">
              {formatSize(data.transfer?.dl_info_speed || 0)}
              <small>/s</small>
            </div>
          </div>
          <div className="stat">
            <div className="k">上传速率</div>
            <div className="v">
              {formatSize(data.transfer?.up_info_speed || 0)}
              <small>/s</small>
            </div>
          </div>
          <div className="stat">
            <div className="k">引擎</div>
            <div className="v" style={{ fontSize: 15 }}>
              qBittorrent {data.version ? (data.version.startsWith('v') ? data.version : 'v' + data.version) : '—'}
            </div>
          </div>
        </div>
      )}

      {seeding > 0 && (
        <div className="mb-14">
          <Alert kind="brand">
            有 {seeding} 个已完成任务正在做种，持续占用服务器上行带宽。
            在「设置 → qBittorrent」开启「下载完成后暂停做种」就会自动停掉，也可以点下面的按钮立即暂停。
            <b>注意</b>：开关开着时，手动「继续所选」的任务会在 1 分钟内被再次暂停；
            想让它持续做种，请先关掉那个开关。
          </Alert>
        </div>
      )}

      <div className="dl-toolbar mb-14">
        <div className="seg">
          {FILTERS.map((f) => (
            <button
              key={f.k}
              className={`seg-item${filter === f.k ? ' on' : ''}`}
              onClick={() => setFilter(f.k)}
            >
              {f.cn}
              <span className="seg-n">{counts[f.k]}</span>
            </button>
          ))}
        </div>
        <input
          className="input input-sm dl-search"
          placeholder="按名称筛选…"
          value={kw}
          onChange={(e) => setKw(e.target.value)}
        />
      </div>

      <div className="row-gap mb-14" style={{ flexWrap: 'wrap' }}>
        <Button size="sm" disabled={!selected.length || !!busy} onClick={() => void act('pause')}>
          暂停所选
        </Button>
        <Button size="sm" disabled={!selected.length || !!busy} onClick={() => void act('resume')}>
          继续所选
        </Button>
        <Button
          size="sm"
          disabled={!!busy}
          title={
            seeding
              ? `把 ${seeding} 个正在做种的已完成任务暂停掉，省上行流量`
              : '当前没有正在做种的已完成任务'
          }
          onClick={() => void pauseFinished()}
        >
          {busy === 'pause' ? '暂停中…' : `暂停所有已完成做种${seeding ? `（${seeding}）` : ''}`}
        </Button>
        <span className="spacer" />
        <Button
          size="sm"
          variant="danger"
          disabled={!selected.length || !!busy}
          onClick={() => void act('delete', false)}
        >
          删除任务（留文件）
        </Button>
        <Button
          size="sm"
          variant="danger"
          disabled={!selected.length || !!busy}
          onClick={() => void act('delete', true)}
        >
          删除任务并删文件
        </Button>
        {selected.length > 0 && (
          <span className="small muted-3">已选 {selected.length} 个</span>
        )}
      </div>

      {loading ? (
        <Loading />
      ) : (
        <div className="card card-tight">
          {list.length > 0 ? (
            <div className="table-scroll">
              <table className="table tbl-fixed dl-table">
                <thead>
                  <tr>
                    <th style={{ width: 34 }}>
                      <input type="checkbox" checked={allSelected} onChange={toggleAll} />
                    </th>
                    <th>名称</th>
                    <th style={{ width: 140 }}>进度</th>
                    <th style={{ width: 88 }}>状态</th>
                    <th style={{ width: 78 }}>大小</th>
                    <th style={{ width: 86 }}>速度</th>
                    <th style={{ width: 86 }}>添加时间</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((t) => (
                    <tr key={t.hash}>
                      <td>
                        <input
                          type="checkbox"
                          checked={selected.includes(t.hash)}
                          onChange={() => toggle(t.hash)}
                        />
                      </td>
                      <td>
                        <div className="ellip dl-name" title={t.name}>
                          {t.name}
                        </div>
                        <div className="ellip tiny muted-3" title={t.save_path}>
                          {t.save_path}
                        </div>
                      </td>
                      <td>
                        <div className={progressBarClass(t)}>
                          <i style={{ width: Math.max(0, Math.min(100, t.progress)) + '%' }} />
                        </div>
                        <div className="tiny muted-3 nowrap dl-progress-meta">
                          {t.progress}%
                          {(t.eta ?? 0) > 0 && !t.done && Number.isFinite(t.eta) && (t.eta ?? 0) < 8640000 && (
                            <span> · 剩余 {formatDuration(t.eta)}</span>
                          )}
                        </div>
                      </td>
                      <td>
                        <Tag kind={statusKind(t)} title={t.state}>{statusText(t)}</Tag>
                      </td>
                      <td className="nowrap small">{formatSize(t.size)}</td>
                      <td className="nowrap tiny muted-3">
                        <div>↓ {formatSize(t.dlspeed)}/s</div>
                        <div>↑ {formatSize(t.upspeed)}/s</div>
                      </td>
                      <td className="nowrap tiny muted-3" title={formatUnixTime(t.added_on)}>
                        {formatUnixTime(t.added_on)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty">
              <div className="big">{all.length ? '没有符合筛选条件的任务' : '没有下载任务'}</div>
              <div>
                {all.length
                  ? '换一个筛选条件或清空搜索关键字'
                  : '在「条目池」里加种后，任务会出现在这里'}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
