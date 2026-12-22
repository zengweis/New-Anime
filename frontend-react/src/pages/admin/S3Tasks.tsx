/**
 * 后台：上传任务（S3）。
 *
 * 这页的信息密度最高，因为它要在一个屏幕里回答「为什么任务不动」。
 * 所以把「环境提醒」（banners）放在最前面 —— 那几条都是静默失败的典型原因。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { adminApi } from '../../api/endpoints'
import type { RemuxRow, RemuxStatus, S3StatsBundle } from '../../api/endpoints'
import type { SasTask } from '../../api/types'
import { Alert, Button, Loading, PageHead, Tag } from '../../components/ui'
import type { TagKind } from '../../components/ui'
import { formatDuration, formatSize, formatTime } from '../../lib/format'
import { useToast } from '../../store/toast'

const POLL_MS = 2000
const PER_PAGE = 30

const TABS = [
  { k: -1, cn: '全部' },
  { k: 0, cn: '进行中' },
  { k: 1, cn: '成功' },
  { k: 2, cn: '失败' },
] as const

const STATUS: Record<number, [string, TagKind]> = {
  0: ['进行中', 'brand'],
  1: ['成功', 'ok'],
  2: ['失败', 'danger'],
}

const ACTION_CN: Record<string, string> = {
  upload: '上传',
  import_remote: '远程引用',
  purge: '清理本地',
  delete_remote: '删除远端',
}

const REMUX_STATUS: Record<string, [string, TagKind]> = {
  running: ['处理中', 'brand'],
  stale: ['进度停滞', 'warn'],
  queued: ['排队中', 'mute'],
  retry: ['等待重试', 'warn'],
  done: ['刚刚完成', 'ok'],
}

/** 百分比：完成就是 100%，否则按字节算 */
function percent(r: SasTask): number {
  if (r.status === 1) return 100
  if (r.bytes_total > 0) return Math.min(100, Math.round((r.bytes_done * 100) / r.bytes_total))
  return 0
}

function elapsed(r: SasTask): string {
  const ms = r.status === 0 ? r.elapsed_ms : r.duration_ms
  if (!ms) return '—'
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s < 10 ? (ms / 1000).toFixed(1) : s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`
}

/** 该行是否需要提醒（失败 / 疑似中断 / 上传成功但本地没删掉） */
function warnOf(r: SasTask): string {
  if (r.status === 2) return r.error || '失败'
  if (r.stale) return `任务已中断（${Math.round((r.elapsed_ms || 0) / 60000)} 分钟无进展，可能进程被重启）`
  if (r.status === 1 && r.purge_error) return r.purge_error
  return ''
}

function remuxPercent(r: RemuxRow): number | null {
  const n = Number(r.percent)
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : null
}

function remuxTime(r: RemuxRow): string {
  const out = Number(r.out_time_sec) || 0
  const dur = Number(r.duration_sec) || 0
  return dur > 0 ? `${formatDuration(out)} / ${formatDuration(dur)}` : '读取时长中'
}

export default function S3Tasks() {
  const { toast, toastErr } = useToast()

  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [list, setList] = useState<SasTask[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [filter, setFilter] = useState(-1)
  const [stats, setStats] = useState<S3StatsBundle | null>(null)
  const [auto, setAuto] = useState(true)

  const lastLoad = useRef(0)
  const refreshingRef = useRef(false)

  const load = useCallback(
    async (quiet = false) => {
      if (refreshingRef.current) return
      refreshingRef.current = true
      setRefreshing(true)
      if (!quiet) setLoading(true)
      try {
        const d = await adminApi.s3Tasks({ status: filter, page, per_page: PER_PAGE })
        setList(d.list || [])
        setTotal(d.total || 0)
        setStats(d.stats || null)
        lastLoad.current = Date.now()
      } catch (e) {
        if (!quiet) toastErr(e)
        // 轮询失败不打断：网络抖一下不该弹一堆提示
        else setAuto(false)
      }
      refreshingRef.current = false
      setRefreshing(false)
      setLoading(false)
    },
    [filter, page, toastErr]
  )

  useEffect(() => {
    void load()
  }, [load])

  // 2 秒轮询：任务由常驻进程执行，前端只能靠拉
  useEffect(() => {
    if (!auto) return
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return
      if (Date.now() - lastLoad.current < POLL_MS - 200) return
      void load(true)
    }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [auto, load])

  function switchFilter(k: number) {
    setFilter(k)
    setPage(1)
  }

  async function retry(r: SasTask) {
    try {
      const d = await adminApi.s3Retry(r.id)
      toast(d?.msg || '已重新排队')
      await load(true)
    } catch (e) {
      toastErr(e)
    }
  }

  async function clearDone() {
    if (!window.confirm('清理 7 天前的成功记录？（进行中与失败的会保留）')) return
    try {
      const d = await adminApi.s3Clear(7)
      toast(d?.msg || '已清理')
      await load()
    } catch (e) {
      toastErr(e)
    }
  }

  async function pushQueue() {
    try {
      const d = await adminApi.s3UploadBatch(2)
      toast(d?.msg || '已处理')
      await load(true)
    } catch (e) {
      toastErr(e)
    }
  }

  const usage = stats?.usage || {}
  const badLocks = (stats?.locks || []).filter((l) => !l.ok)

  /** 环境提醒：这些都是「任务明明该跑却不动」的原因，必须显式说出来 */
  const banners = useMemo(() => {
    const out: Array<{ level: 'warn' | 'err'; text: string }> = []
    const s = stats
    if (!s) return out

    if (!s.enabled) {
      out.push({
        level: 'warn',
        text: `对象存储未启用或配置不完整：${s.config_hint || '请到设置页填写'}`,
      })
    }
    if (s.enabled && !s.auto_upload) {
      out.push({
        level: 'warn',
        text: '「自动上传」已关闭，下载完的集不会自动上传，只能手动点上传',
      })
    }
    if (badLocks.length) {
      out.push({
        level: 'err',
        text: `有 ${badLocks.length} 个任务锁文件当前用户不可用，对应任务会静默不执行：${badLocks
          .map((l) => l.name)
          .join('、')}`,
      })
    }
    const fresh = s.daemon?.log_fresh_seconds
    if (fresh !== null && fresh !== undefined && fresh > 600) {
      out.push({
        level: 'warn',
        text: `常驻进程已 ${Math.round(fresh / 60)} 分钟没有输出日志，可能已停止运行（systemctl status anime-daemon）`,
      })
    }
    if (Number(s.stale || 0) > 0) {
      out.push({
        level: 'warn',
        text: `有 ${s.stale} 条任务长时间没有进展，疑似进程被重启中断`,
      })
    }
    return out
  }, [stats, badLocks])

  const remux: RemuxStatus | undefined = stats?.remux
  const remuxRows = useMemo<RemuxRow[]>(() => {
    if (!remux) return []
    return [remux.active, ...(remux.queue || []), remux.recent].filter(Boolean) as RemuxRow[]
  }, [remux])

  const totalPages = Math.ceil(total / PER_PAGE)

  return (
    <div>
      <PageHead
        title="上传任务"
        desc="Remux 与对象存储的队列、实时进度与历史。任务由常驻进程执行，本页每 2 秒自动刷新。"
        right={
          <>
            <label className="s3-auto" title="自动刷新">
              <span className="switch">
                <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
                <span className="track" />
              </span>
              <span className="small muted-3">自动刷新</span>
            </label>
            <Button size="sm" variant="ghost" disabled={refreshing} onClick={() => void load()}>
              刷新
            </Button>
            <Button size="sm" disabled={!stats?.enabled} onClick={() => void pushQueue()}>
              处理待传队列
            </Button>
          </>
        }
      />

      {banners.map((b, i) => (
        <div key={i} className="mb-14">
          <Alert kind={b.level === 'err' ? 'danger' : 'brand'}>{b.text}</Alert>
        </div>
      ))}

      {/* 概况 */}
      {stats && (
        <div className="stat-grid cols-4 mb-14">
          <div className="stat">
            <div className="k">进行中</div>
            <div className="v">{stats.running || 0}</div>
          </div>
          <div className="stat">
            <div className="k">待上传（就绪 / 等前置）</div>
            <div className="v">
              {stats.ready || 0}
              {stats.blocked ? <small> / {stats.blocked} 等前置</small> : null}
            </div>
          </div>
          <div className="stat">
            <div className="k">今日成功</div>
            <div className="v">{stats.ok_today || 0}</div>
          </div>
          <div className="stat">
            <div className="k">今日失败</div>
            <div className="v" style={stats.fail_today ? { color: 'var(--danger)' } : undefined}>
              {stats.fail_today || 0}
            </div>
          </div>
          <div className="stat">
            <div className="k">今日上传量</div>
            <div className="v">{formatSize(stats.bytes_today || 0)}</div>
          </div>
          <div className="stat">
            <div className="k">远端占用</div>
            <div className="v">{formatSize(Number(usage.remote_bytes) || 0)}</div>
          </div>
          <div className="stat">
            <div className="k">本地剩余空间</div>
            <div className="v">
              {usage.disk_free !== null && usage.disk_free !== undefined
                ? formatSize(Number(usage.disk_free))
                : '—'}
            </div>
          </div>
          <div className="stat">
            <div className="k">对象存储</div>
            <div className="v" style={{ fontSize: 15 }}>
              <Tag kind={stats.enabled ? 'ok' : 'warn'}>{stats.enabled ? '已启用' : '未启用'}</Tag>
            </div>
          </div>
        </div>
      )}

      {/* Remux 队列 */}
      {remux && (
        <div className="card card-tight mb-14">
          <div className="between mb-10" style={{ gap: 10, flexWrap: 'wrap' }}>
            <div>
              <h3>Remux 进度</h3>
              <div className="tiny muted-3 mt-6">
                {remux.active?.status === 'stale' ? (
                  <span>当前进度超过 60 秒未更新</span>
                ) : remux.active ? (
                  <span>正在处理 1 集</span>
                ) : (
                  <span>当前没有正在处理的剧集</span>
                )}
                {' '}· 排队 {remux.queue_total || 0} 集
                {remux.queue_remaining ? ` · 另有 ${remux.queue_remaining} 集未显示` : ''}
              </div>
            </div>
            {remux.active && (
              <Tag kind={(REMUX_STATUS[remux.active.status] || REMUX_STATUS.running)[1]}>
                {(REMUX_STATUS[remux.active.status] || REMUX_STATUS.running)[0]}
              </Tag>
            )}
          </div>

          {remuxRows.length > 0 ? (
            <div className="table-scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th style={{ width: 96 }}>状态</th>
                    <th>番剧 / 集</th>
                    <th style={{ width: 240 }}>进度</th>
                    <th>详情</th>
                  </tr>
                </thead>
                <tbody>
                  {remuxRows.map((r) => {
                    const pct = remuxPercent(r)
                    return (
                      <tr key={r.episode_id}>
                        <td>
                          <Tag kind={(REMUX_STATUS[r.status] || REMUX_STATUS.queued)[1]}>
                            {(REMUX_STATUS[r.status] || REMUX_STATUS.queued)[0]}
                          </Tag>
                        </td>
                        <td>
                          <div className="ellip" style={{ maxWidth: 260 }} title={r.anime_title || ''}>
                            {r.anime_title || '（番剧已删除）'}
                          </div>
                          <div className="tiny muted-3">
                            第 {r.ep_no ?? '?'} 集 · #{r.episode_id}
                          </div>
                        </td>
                        <td>
                          <div className={`bar${r.status === 'done' ? ' done' : r.status === 'stale' ? ' bad' : ''}`}>
                            <i
                              className={pct === null && r.status === 'running' ? 'indeterminate' : undefined}
                              style={{ width: pct === null ? '30%' : pct + '%' }}
                            />
                          </div>
                          <div className="tiny muted-3 nowrap">
                            {r.status === 'running' || r.status === 'stale' ? (
                              <>
                                {pct === null ? '处理中' : pct + '%'} · {remuxTime(r)}
                              </>
                            ) : r.status === 'done' ? (
                              '100% · 完成'
                            ) : (
                              '等待开始'
                            )}
                          </div>
                        </td>
                        <td className="tiny muted-3 break">
                          {r.error ||
                            r.title ||
                            (r.status === 'done' ? 'MP4 已生成' : '等待 remux 队列处理')}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="tiny muted-3">当前没有正在处理或排队中的 remux。</div>
          )}
        </div>
      )}

      {/* 存储分布 */}
      {usage.total !== undefined && (
        <div className="card card-tight mb-14 s3-usage">
          <div className="s3-usage-tags">
            <span className="small muted-3">剧集存储分布</span>
            <Tag kind="ok">已上传 {usage.uploaded || 0}</Tag>
            <Tag kind="mute">已省本地 {usage.purged || 0}</Tag>
            <Tag kind="brand">仅远程（补档） {usage.remote_only || 0}</Tag>
            <Tag kind="mute">保留本地 {usage.local_kept || 0}</Tag>
            {!!usage.failed && <Tag kind="danger">上传失败 {usage.failed}</Tag>}
            <Tag kind="warn">待处理 {usage.queued || 0}</Tag>
          </div>
          <div className="tiny muted-3 s3-usage-flags">
            <span>上传后删本地：<b>{stats?.delete_local ? '开' : '关'}</b></span>
            <span>自动上传：<b>{stats?.auto_upload ? '开' : '关'}</b></span>
          </div>
        </div>
      )}

      {/* 任务列表 */}
      <div className="between mb-14" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div className="seg">
          {TABS.map((t) => (
            <button
              key={t.k}
              className={`seg-item${filter === t.k ? ' on' : ''}`}
              onClick={() => switchFilter(t.k)}
            >
              {t.cn}
            </button>
          ))}
        </div>
        <Button size="sm" variant="ghost" onClick={() => void clearDone()}>
          清理旧记录
        </Button>
      </div>

      {loading ? (
        <Loading />
      ) : (
        <div className="card card-tight">
          {list.length > 0 ? (
            <>
              <div className="table-scroll">
                <table className="table tbl-fixed s3-table">
                  <thead>
                    <tr>
                      <th style={{ width: 72 }}>状态</th>
                      <th style={{ width: 56 }}>任务</th>
                      <th>番剧 · 来源</th>
                      <th style={{ width: 152 }}>进度</th>
                      <th style={{ width: 62 }}>耗时</th>
                      <th style={{ width: 72 }}>触发</th>
                      <th style={{ width: 86 }}>时间</th>
                      <th style={{ width: 52 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((r) => {
                      const st = STATUS[r.status] || STATUS[0]
                      return (
                        <tr key={r.id}>
                          <td>
                            <Tag kind={r.stale ? 'warn' : st[1]}>{r.stale ? '已中断' : st[0]}</Tag>
                          </td>
                          <td className="muted-3 tiny nowrap">{ACTION_CN[r.action] || r.action}</td>
                          <td>
                            <div className="ellip" title={r.anime_title || ''}>
                              {r.anime_title || '（番剧已删除）'}
                              <span className="muted-3"> · 第 {r.ep_no ?? '?'} 集</span>
                            </div>
                            <div className="ellip tiny muted-3" title={r.source || r.s3_key || ''}>
                              {r.episode_id ? `#${r.episode_id} · ` : ''}
                              {r.source || r.s3_key || '—'}
                            </div>
                          </td>
                          <td>
                            <div className={`bar${r.status === 1 ? ' done' : r.status === 2 ? ' bad' : r.stale ? ' warn' : ''}`}>
                              <i style={{ width: percent(r) + '%' }} />
                            </div>
                            <div className="tiny muted-3 nowrap ellip" title={
                              r.status === 0
                                ? `${percent(r)}% · ${formatSize(r.bytes_done)} / ${formatSize(r.bytes_total)}${r.multipart && r.parts_total ? ` · 分片 ${r.parts_done}/${r.parts_total}` : ''}`
                                : `${formatSize(r.bytes_total || r.bytes_done)}${r.purged ? ' · 已删本地' : ''}`
                            }>
                              {r.status === 0 ? (
                                <>
                                  {percent(r)}%
                                  {r.multipart && r.parts_total ? (
                                    <> · {r.parts_done}/{r.parts_total} 片</>
                                  ) : null}
                                  {' '}· {formatSize(r.bytes_done)} / {formatSize(r.bytes_total)}
                                </>
                              ) : (
                                <>
                                  {formatSize(r.bytes_total || r.bytes_done)}
                                  {r.purged && <> · 已删本地</>}
                                </>
                              )}
                            </div>
                          </td>
                          <td className="nowrap muted-3 small">{elapsed(r)}</td>
                          <td className="nowrap tiny muted-3 ellip" title={r.actor || ''}>
                            {r.trigger === 'manual' ? `手动${r.actor ? '·' + r.actor : ''}` : '自动'}
                          </td>
                          <td className="nowrap muted-3 small" title={r.started_at || ''}>{formatTime(r.started_at)}</td>
                          <td className="right nowrap">
                            {(r.status === 2 || r.stale) && (
                              <Button size="sm" variant="ghost" onClick={() => void retry(r)}>
                                重试
                              </Button>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              {/* 失败/告警明细：单独列出，避免把表格撑得很宽 */}
              {list.map((r) =>
                warnOf(r) ? (
                  <div key={'e' + r.id} className="warn-line">
                    <Tag kind={r.status === 2 || r.stale ? 'danger' : 'warn'}>#{r.id}</Tag>
                    <span className="break">{warnOf(r)}</span>
                  </div>
                ) : null
              )}
            </>
          ) : (
            <div className="empty">
              <div className="big">还没有上传任务</div>
              <div>剧集下载完成并 remux 好之后会自动出现在这里；也可以在番剧管理页手动上传</div>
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

      {stats && (
        <div className="tiny muted-3 mt-14">
          提示：「待上传」里未就绪的部分在等前置条件（探测 / remux / 字幕抽取）。
          前置没做完就先删本地文件会丢编码信息与内嵌字幕，所以上传队列会等它们收尾。
        </div>
      )}
    </div>
  )
}
