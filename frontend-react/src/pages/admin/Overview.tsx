/**
 * 后台总览：统计 / qB 状态 / 磁盘 / 任务日志。
 */
import { useCallback, useEffect, useState } from 'react'
import { adminApi } from '../../api/endpoints'
import type { AdminOverview } from '../../api/types'
import { Alert, Button, Loading, PageHead, Tag } from '../../components/ui'
import { formatSize, formatTime } from '../../lib/format'
import { useToast } from '../../store/toast'

/** 本机 / 远程 在合计里各占多少（用于对比条宽度，最小 2% 保证可见） */
function share(bytes: number, total: number): string {
  if (!total || !bytes) return '0'
  return Math.max(2, Math.min(100, (bytes / total) * 100)).toFixed(1)
}

export default function Overview() {
  const { toast, toastErr } = useToast()
  const [data, setData] = useState<AdminOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    try {
      setData(await adminApi.overview())
    } catch (e) {
      toastErr(e)
    }
    setLoading(false)
  }, [toastErr])

  useEffect(() => {
    void load()
  }, [load])

  async function act(kind: 'fetch' | 'sync' | 'refresh') {
    setBusy(kind)
    try {
      const r =
        kind === 'fetch'
          ? await adminApi.fetchFeed()
          : kind === 'sync'
            ? await adminApi.sync()
            : await adminApi.refreshAll()
      toast(r?.msg || '完成')
      await load()
    } catch (e) {
      toastErr(e)
    }
    setBusy('')
  }

  if (loading && !data) {
    return (
      <div>
        <PageHead title="总览" />
        <Loading />
      </div>
    )
  }

  if (!data) return null

  const diskUsedPct = (
    ((data.disk.total - data.disk.free) / Math.max(1, data.disk.total)) *
    100
  ).toFixed(1)

  return (
    <div>
      <PageHead
        title="总览"
        right={
          <Button size="sm" disabled={loading} onClick={() => void load()}>
            刷新
          </Button>
        }
      />

      <div className="stat-grid mb-14">
        <div className="stat">
          <div className="k">番剧</div>
          <div className="v">{data.stats.anime}</div>
        </div>
        <div className="stat">
          <div className="k">集数</div>
          <div className="v">{data.stats.episode}</div>
        </div>
        <div className="stat">
          <div className="k">本机占用</div>
          <div className="v">{formatSize(data.storage.local.bytes)}</div>
          <div className="tiny muted-3">
            视频 {formatSize(data.storage.local.video)} · 字幕 {formatSize(data.storage.local.subs)}
          </div>
        </div>
        <div className="stat">
          <div className="k">
            远程占用
            {!data.storage.remote.enabled && (
              <Tag kind="warn">未启用</Tag>
            )}
          </div>
          <div className="v">
            {data.storage.remote.enabled ? formatSize(data.storage.remote.bytes) : '—'}
          </div>
          <div className="tiny muted-3">
            {data.storage.remote.enabled
              ? `${data.storage.remote.objects} 个对象 · ${data.storage.remote.prefix || ''}`
              : '对象存储未开启'}
          </div>
        </div>
        <div className="stat">
          <div className="k">用户</div>
          <div className="v">
            {data.stats.users}
            {data.stats.users_pend ? <small>+{data.stats.users_pend}待处理</small> : null}
          </div>
        </div>
        <div className="stat">
          <div className="k">待处理条目</div>
          <div className="v">{data.stats.items_todo}</div>
        </div>
        <div className="stat">
          <div className="k">启用规则</div>
          <div className="v">{data.stats.rules}</div>
        </div>
      </div>

      <div className="row-gap mb-14" style={{ flexWrap: 'wrap' }}>
        <Button variant="primary" size="sm" disabled={!!busy} onClick={() => void act('fetch')}>
          {busy === 'fetch' ? '抓取中…' : '立即抓取 RSS'}
        </Button>
        <Button size="sm" disabled={!!busy} onClick={() => void act('sync')}>
          {busy === 'sync' ? '同步中…' : '同步下载完成'}
        </Button>
        <Button size="sm" disabled={!!busy} onClick={() => void act('refresh')}>
          重算集数统计
        </Button>
      </div>

      <div className="row-gap mb-14" style={{ alignItems: 'flex-start', gap: 14, flexWrap: 'wrap' }}>
        {/* qB 状态 */}
        <div className="card grow" style={{ minWidth: 280 }}>
          <div className="card-head">
            <div>
              <h3>qBittorrent</h3>
              <div className="sub">下载引擎</div>
            </div>
            <Tag kind={data.qb.online ? 'ok' : 'danger'}>{data.qb.online ? '在线' : '离线'}</Tag>
          </div>

          {data.qb.online ? (
            <>
              <div className="small muted mb-8">
                版本 {data.qb.version} · 分类内 {data.qb.count} 个任务
              </div>
              <div className="table-scroll">
                <table className="table table-tight">
                  <tbody>
                    <tr>
                      <td className="muted-3">连接</td>
                      <td className="right">{data.qb.transfer?.connection_status || '-'}</td>
                    </tr>
                    <tr>
                      <td className="muted-3">下载速率</td>
                      <td className="right">{formatSize(data.qb.transfer?.dl_info_speed || 0)}/s</td>
                    </tr>
                    <tr>
                      <td className="muted-3">上传速率</td>
                      <td className="right">{formatSize(data.qb.transfer?.up_info_speed || 0)}/s</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <Alert kind="danger">{data.qb.error}</Alert>
          )}
        </div>

        {/* 磁盘与存储 */}
        <div className="card grow" style={{ minWidth: 320 }}>
          <div className="card-head">
            <div>
              <h3>存储</h3>
              <div className="sub break">本机磁盘 {data.disk.path}</div>
            </div>
            <Tag kind={data.disk.readable ? 'ok' : 'danger'}>
              {data.disk.readable ? '可读' : '不可读'}
            </Tag>
          </div>

          <div className="small">
            剩余 <b>{formatSize(data.disk.free)}</b> / 共 {formatSize(data.disk.total)}
          </div>

          <div
            style={{
              height: 7,
              background: 'var(--surface-2)',
              borderRadius: 4,
              marginTop: 10,
              overflow: 'hidden',
              border: '1px solid var(--line)',
            }}
          >
            <div style={{ height: '100%', background: 'var(--brand)', width: diskUsedPct + '%' }} />
          </div>

          <div className="tiny muted-3 mt-8">
            全盘已用 {diskUsedPct}%
            {data.disk.free < 5 * 1073741824 && (
              <>
                {' · '}
                <span style={{ color: 'var(--danger)' }}>空间偏紧，建议清理旧番</span>
              </>
            )}
          </div>

          {/* 占用构成：本机 vs 远程，互不重叠 */}
          <div className="usage-split mt-14">
            <div className="usage-item">
              <div className="usage-head">
                <span className="usage-dot" style={{ background: 'var(--brand)' }} />
                <b>本机</b>
                <span className="grow" />
                <span>{formatSize(data.storage.local.bytes)}</span>
              </div>
              <div className="usage-bar">
                <div
                  style={{
                    background: 'var(--brand)',
                    width: share(data.storage.local.bytes, data.storage.total) + '%',
                  }}
                />
              </div>
              <div className="tiny muted-3 mt-6">
                视频 {formatSize(data.storage.local.video)} · 字幕{' '}
                {formatSize(data.storage.local.subs)}
                {data.storage.local.other > 0 && <> · 其他 {formatSize(data.storage.local.other)}</>}
                {' '}· 共 {data.storage.local.count} 个文件
              </div>
              <div className="tiny muted-3 break">
                {data.storage.local.roots.download}
                <br />
                {data.storage.local.roots.subtitle}
              </div>
            </div>

            <div className="usage-item">
              <div className="usage-head">
                <span className="usage-dot" style={{ background: '#7c5cff' }} />
                <b>远程</b>
                <span className="tiny muted-3">S3 / R2</span>
                <span className="grow" />
                <span>
                  {data.storage.remote.enabled ? formatSize(data.storage.remote.bytes) : '未启用'}
                </span>
              </div>
              <div className="usage-bar">
                <div
                  style={{
                    background: '#7c5cff',
                    width: data.storage.remote.enabled
                      ? share(data.storage.remote.bytes, data.storage.total) + '%'
                      : '0%',
                  }}
                />
              </div>
              {data.storage.remote.enabled && (
                <div className="tiny muted-3 mt-6">
                  {data.storage.remote.objects} 个对象 · 前缀 {data.storage.remote.prefix}
                </div>
              )}
              {data.storage.remote.public_base && (
                <div className="tiny muted-3 break">{data.storage.remote.public_base}</div>
              )}
            </div>
          </div>

          <div className="tiny muted-3 mt-10">
            合计 <b>{formatSize(data.storage.total)}</b>
            {data.storage.local.cached && <> · 本机数字 60 秒内缓存</>}
          </div>

          {!data.disk.readable && (
            <Alert kind="danger">
              服务进程读不到该目录，播放会失败。检查目录权限是否为 755 且属主可被 www-data 读取。
            </Alert>
          )}
        </div>
      </div>

      {/* 任务日志 */}
      <div className="card">
        <div className="card-head">
          <h3>最近任务</h3>
          <span className="sub">抓取 / 同步 / 发信</span>
        </div>

        {data.jobs && data.jobs.length > 0 ? (
          <div className="table-scroll">
            <table className="table table-tight">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>任务</th>
                  <th>结果</th>
                  <th>新增</th>
                  <th>耗时</th>
                  <th>说明</th>
                </tr>
              </thead>
              <tbody>
                {data.jobs.map((j, i) => (
                  <tr key={i}>
                    <td className="nowrap muted-3">{formatTime(j.created_at)}</td>
                    <td className="nowrap">{j.job}</td>
                    <td>
                      <Tag kind={j.ok ? 'ok' : 'danger'}>{j.ok ? '成功' : '失败'}</Tag>
                    </td>
                    <td className="nowrap">{j.new_count}</td>
                    <td className="nowrap muted-3">{j.cost_ms} ms</td>
                    <td className="muted break">{j.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty">还没有任务记录</div>
        )}
      </div>
    </div>
  )
}
