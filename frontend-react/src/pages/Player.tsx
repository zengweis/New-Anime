/**
 * 播放页。
 *
 * 这个页面集合了项目里最复杂的三段逻辑，所以按职责拆开了：
 *   - 引擎解封装与错误提示  → 本文件
 *   - 字幕准备（服务端抽取）→ useSubtitles
 *   - 图片字幕坐标换算      → useImageSubtitle
 *   - 进度上报              → useProgressReporter
 *   - 弹幕绘制              → lib/danmaku/engine
 *
 * 页面只负责「串流程 + 渲染控件」，任何一段读不懂都不会影响其它段。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { PlaysVideoEngine } from 'playsvideo'
import { contentApi, watchApi } from '../api/endpoints'
import { streamUrl, subtitleUrl } from '../api/media'
import type { PlaybackData, PlaybackPlan, SubtitleTrack } from '../api/types'
import { DanmakuLayer } from '../components/DanmakuLayer'
import type { DanmakuLayerHandle } from '../components/DanmakuLayer'
import CommentSection from '../components/CommentSection'
import { Button, LinkButton, Tag } from '../components/ui'
import { disableEmbeddedSubtitleScan, isHevcCapable } from '../features/player/engineCompat'
import type { PipelineInfo } from '../features/player/types'
import { useCueStyles } from '../features/player/useCueStyles'
import { useImageSubtitle } from '../features/player/useImageSubtitle'
import { useProgressReporter } from '../features/player/useProgressReporter'
import {
  SUB_FONT_OPTIONS,
  SUB_SCALE_MAX,
  SUB_SCALE_MIN,
  SUB_WEIGHT_MAX,
  SUB_WEIGHT_MIN,
  SUB_WEIGHT_STEP,
  useSubtitlePrefs,
} from '../features/player/useSubtitlePrefs'
import { useSubtitles } from '../features/player/useSubtitles'
import { DanmakuSettings, useDanmakuPrefs } from '../features/player/DanmakuBar'
import { formatClock, formatEpisodeNo, formatSize } from '../lib/format'
import { copyText } from '../lib/utils'
import { useAuth } from '../store/auth'
import { useToast } from '../store/toast'

interface TrackItem {
  i: number
  label: string
  showing: boolean
}

function WatchCreateCard({ episodeId }: { episodeId: number }) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { toast, toastErr } = useToast()
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [creating, setCreating] = useState(false)

  async function handleCreate() {
    if (!user || creating) return
    setCreating(true)
    try {
      const room = await watchApi.create(episodeId, password.trim())
      sessionStorage.setItem(`watch_pwd_${room.id}`, password.trim())
      toast('房间已创建')
      navigate(`/watch/${room.id}?pwd=${encodeURIComponent(password.trim())}`)
    } catch (e) {
      toastErr(e)
    }
    setCreating(false)
  }

  return (
    <div className="watch-create">
      {!open ? (
        <Button size="sm" variant="primary" onClick={() => setOpen(true)}>
          创建一起看房间
        </Button>
      ) : (
        <div className="watch-create-body">
          <div className="tiny muted-3 mb-8">可选择设置房间密码（留空表示无需密码）</div>
          <div className="row-gap">
            <input
              className="input input-sm"
              type="password"
              maxLength={32}
              placeholder="房间密码（可选）"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void handleCreate()}
            />
            <Button size="sm" variant="primary" disabled={creating} onClick={() => void handleCreate()}>
              {creating ? '创建中…' : '创建'}
            </Button>
            <Button size="sm" onClick={() => setOpen(false)}>取消</Button>
          </div>
        </div>
      )}
    </div>
  )
}

export default function Player() {
  const { id } = useParams<{ id: string }>()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { toast, toastErr } = useToast()

  const versionParam = searchParams.get('version')
  const episodeId = Number(versionParam || id)

  // ---------------- 数据 ----------------
  const [data, setData] = useState<PlaybackData | null>(null)
  const [loading, setLoading] = useState(true)
  const [stage, setStage] = useState('')
  const [errorMsg, setErrorMsg] = useState('')
  const [hint, setHint] = useState('')
  const [pipeline, setPipeline] = useState<PipelineInfo | null>(null)

  const videoRef = useRef<HTMLVideoElement>(null)
  const getVideo = useCallback(() => videoRef.current, [])

  const ep = data?.episode ?? null
  const anime = data?.anime ?? null
  const plan = ep?.playback ?? null

  // ---------------- 字幕轨 ----------------
  const { tracks: serverTracks, note: subNote, preparing, prepare } = useSubtitles({
    episodeId: ep?.id,
    initialTracks: ep?.subtitles || [],
    extractedAt: ep?.subtitle_state?.extracted_at,
    embeddedCount: Number(ep?.subtitle_state?.embedded || 0),
    initialError: ep?.subtitle_state?.error,
  })

  const textTracks = useMemo(() => serverTracks.filter((t) => t.kind !== 'image'), [serverTracks])
  const imageTracks = useMemo(() => serverTracks.filter((t) => t.kind === 'image'), [serverTracks])

  const [videoTracks, setVideoTracks] = useState<TrackItem[]>([])
  const [activeTrack, setActiveTrack] = useState(-1)

  const imageSub = useImageSubtitle({ episodeId: ep?.id, getVideo })

  // 字幕显示偏好（字号倍率），纯客户端 localStorage
  const subPrefs = useSubtitlePrefs()

  // 把 VTT 里的 STYLE 块注入成 video::cue 规则（ASS 样式还原的关键一步）
  useCueStyles(getVideo, ep?.id, textTracks.length, subPrefs.scale, subPrefs.font, subPrefs.weight)

  // ---------------- 弹幕 ----------------
  const dmRef = useRef<DanmakuLayerHandle>(null)
  const dmPrefs = useDanmakuPrefs()
  const [dmCount, setDmCount] = useState(0)
  const [dmError, setDmError] = useState('')
  const [dmText, setDmText] = useState('')
  const [dmSending, setDmSending] = useState(false)
  const [dmCfgOpen, setDmCfgOpen] = useState(false)

  // ---------------- 进度 ----------------
  const { report } = useProgressReporter(ep?.id, getVideo)
  const resumeApplied = useRef(false)

  // ---------------- 播放方式判定 ----------------
  /** 只有容器本身浏览器认（mp4/webm）才把地址交给 <video>；mkv/avi/ts 交给引擎 */
  const useEngine = !!ep && plan?.mode !== 'direct'
  const nativeSrc = !useEngine && ep ? streamUrl(ep.id) : undefined
  const downloadHref = ep ? streamUrl(ep.id, true) : '#'

  // ---------------- 引擎生命周期 ----------------
  const engineRef = useRef<PlaysVideoEngine | null>(null)

  // 字幕轨同步（必须定义在引擎 effect 之前：ready 回调里要用）
  const boundTracks = useRef(new WeakSet<TextTrack>())

  const syncTracks = useCallback(() => {
    const tt = videoRef.current?.textTracks
    if (!tt) return
    const list = Array.from(tt).map((t, i) => ({
      i,
      label: t.label || t.language || `字幕 ${i + 1}`,
      showing: t.mode === 'showing',
    }))
    setVideoTracks(list)
    const cur = list.find((t) => t.showing)
    setActiveTrack(cur ? cur.i : -1)

    // 浏览器自带字幕菜单切轨不会经过 pickTrack，监听 change 把它同步回来
    Array.from(tt).forEach((t) => {
      if (boundTracks.current.has(t)) return
      boundTracks.current.add(t)
      t.addEventListener('change', () => syncTracks())
    })
  }, [])

  const teardown = useCallback(() => {
    if (engineRef.current) {
      try {
        engineRef.current.destroy()
      } catch {
        /* 已释放 */
      }
      engineRef.current = null
    }
    const el = videoRef.current
    if (el) {
      try {
        el.removeAttribute('src')
        el.load()
      } catch {
        /* 忽略 */
      }
    }
  }, [])

  /** 续播：上次看到 3 秒内或已到 95% 就不跳 */
  const applyResume = useCallback(() => {
    if (resumeApplied.current) return
    resumeApplied.current = true

    const el = videoRef.current
    const pos = Number(data?.progress?.position_sec) || 0
    if (!el || !pos) return
    if (pos <= 3) return

    const dur = Number(el.duration) || 0
    if (dur > 0 && pos >= dur * 0.95) return

    try {
      el.currentTime = pos
      toast(`已定位到 ${formatClock(pos)}`)
    } catch {
      /* 元数据未就绪，放弃这次定位 */
    }
  }, [data, toast])

  // ---------------- 加载 ----------------
  useEffect(() => {
    let cancelled = false

    async function load() {
      teardown()
      setLoading(true)
      setData(null)
      setErrorMsg('')
      setHint('')
      setStage('')
      setPipeline(null)
      setVideoTracks([])
      setActiveTrack(-1)
      setDmCount(0)
      setDmError('')
      setDmText('')
      resumeApplied.current = false

      try {
        const d = await contentApi.episode(episodeId)
        if (cancelled) return
        setData(d)
      } catch (e) {
        if (!cancelled) toastErr(e)
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void load()
    return () => {
      cancelled = true
      teardown()
    }
  }, [episodeId, teardown, toastErr])

  // 数据就绪后：字幕准备 + HEVC 提示
  // 依赖只留 ep?.id —— prepare 身份恒定，ep 对象整块变化会重复触发
  useEffect(() => {
    if (!ep) return

    const pl = ep.playback
    if (pl?.probed && pl.hevc && !isHevcCapable()) {
      setHint(
        `这个片源是 HEVC${pl.high_depth ? ' 10bit' : ''}，当前浏览器没有 HEVC 硬件解码能力，` +
          '多半只能出声或黑屏。Chrome / Edge（Windows、macOS）可硬解；Firefox 与 Chromium 内核不支持。'
      )
    }

    void prepare()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ep?.id, prepare])

  // 引擎启动（仅在需要解封装时）
  // 依赖写 ep?.id 而非 ep：后者每次 setData 都是新对象，会把引擎反复销毁重建
  useEffect(() => {
    if (!ep || !useEngine) return
    const el = videoRef.current
    if (!el) return

    setStage('正在解封装…')
    let engine: PlaysVideoEngine
    try {
      // 有服务端字幕就关掉引擎的前端内嵌扫描，否则会白等十几分钟
      const policy = serverTracks.length || ep.subtitle_state?.extracted_at ? 'off' : 'auto'
      engine = new PlaysVideoEngine(el, { embeddedSubtitlePolicy: policy })
      disableEmbeddedSubtitleScan(engine)
    } catch (e) {
      setErrorMsg(`播放引擎初始化失败：${e instanceof Error ? e.message : String(e)}`)
      setStage('')
      return
    }
    engineRef.current = engine

    engine.addEventListener('loading', () => setStage('正在解封装…'))

    engine.addEventListener('subtitle-status', (e) => {
      const msg = e.detail?.message
      if (msg) setStage(msg)
    })

    engine.addEventListener('ready', (e) => {
      const d = e.detail || {}
      const path = d.codecPath || {}
      setPipeline({
        mode: path.mode || 'pipeline',
        passthrough: !!d.passthrough,
        vcodec: path.outputVideo?.codec || path.sourceVideo?.codec || '',
        acodec: path.outputAudio?.codec || path.sourceAudio?.codec || '',
        segments: Number(d.totalSegments) || 0,
        duration: Number(d.durationSec) || 0,
      })
      setStage('')
      applyResume()
      syncTracks()
    })

    engine.addEventListener('error', (e) => {
      setStage('')
      const msg = e.detail?.message || ''
      const pl: PlaybackPlan = ep.playback || { mode: 'pipeline' }
      if (pl.hevc && !isHevcCapable()) {
        setErrorMsg(
          `播放失败：${msg || '当前浏览器不支持 HEVC 解码'}。` +
            `该片源是 HEVC${pl.high_depth ? ' 10bit' : ''}，需要 Chrome / Edge 且硬件支持解码；` +
            'Firefox 与 Chromium 内核不支持。也可点「复制直链」用 PotPlayer / VLC 打开。'
        )
        return
      }
      setErrorMsg(`播放失败：${msg || '解封装出错'}。可以点「复制直链」用本地播放器打开。`)
    })

    // 引擎在 worker 里对源文件发 Range 请求，必须用绝对地址
    engine.loadUrl(new URL(streamUrl(ep.id), location.origin).href)

    return () => {
      teardown()
    }
    // ep 的字段在 effect 体内捕获即可，身份变化由 ep?.id 代表
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ep?.id, useEngine, serverTracks.length, applyResume, teardown])

  // ---------------- 字幕轨同步：等浏览器异步加载完 <track> ----------------

  // <track> 是浏览器异步加载的，轮询到数量对上为止（最多 6 秒）
  useEffect(() => {
    if (!serverTracks.length) return
    let tries = 0
    let timer = 0

    const tick = () => {
      syncTracks()
      const n = videoRef.current?.textTracks?.length || 0
      if (n >= textTracks.length) {
        // 只有图片字幕（没有文本轨）时自动打开叠加层，否则用户会以为这集没字幕
        if (!n && imageTracks.length && imageSub.activeIndex === null) {
          // toggle 返回 Promise，失败时静默（用户可以手动点）
          imageSub.toggle(imageTracks[0].index).catch(() => {
            /* 自动打开失败就静默，用户可以手动点 */
          })
        }
        return
      }
      if (++tries < 12) timer = window.setTimeout(tick, 500)
    }

    tick()
    return () => window.clearTimeout(timer)
    // imageSub.toggle 是稳定引用（useCallback），不放进依赖避免循环
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [textTracks.length, imageTracks.length, syncTracks])

  function pickTrack(index: number) {
    const tt = videoRef.current?.textTracks
    if (!tt) return
    Array.from(tt).forEach((t, i) => {
      t.mode = i === index ? 'showing' : 'disabled'
    })
    setActiveTrack(index)
    imageSub.close() // 文本字幕与图片叠加层互斥
  }

  async function toggleImageTrack(track: SubtitleTrack) {
    try {
      await imageSub.toggle(track.index)
      // 与文本字幕互斥
      const tt = videoRef.current?.textTracks
      if (tt && imageSub.activeIndex !== track.index) {
        Array.from(tt).forEach((t) => {
          t.mode = 'disabled'
        })
        setActiveTrack(-1)
      }
    } catch (e) {
      toastErr(e)
    }
  }

  // ---------------- 弹幕发送 ----------------
  async function sendDanmaku() {
    const text = dmText.trim()
    if (!text || dmSending || !ep) return

    // 时间取「当前播放位置 - 1.5 秒」：用户是听到一句话之后才开始打字的，
    // 用点发送那一刻的时间会让弹幕出现在台词之后，看起来像错位。
    const tMs = Math.max(0, Math.round(((videoRef.current?.currentTime || 0) - 1.5) * 1000))

    setDmSending(true)
    try {
      const r = await contentApi.createDanmaku(ep.id, {
        t_ms: tMs,
        text,
        mode: dmPrefs.sendMode,
        color: parseInt(dmPrefs.sendColor.slice(1), 16),
        size: 1,
      })
      dmRef.current?.addLocal({
        t: r.t_ms,
        mode: r.mode,
        color: r.color,
        size: r.size,
        text: r.text ?? text,
      })
      setDmText('')
      setDmCount((c) => c + 1)
      toast('弹幕已发送')
    } catch (e) {
      toastErr(e)
    }
    setDmSending(false)
  }

  // ---------------- 播放器原生事件 ----------------
  function onLoadedMetadata() {
    if (useEngine) return
    applyResume()
    syncTracks()
  }

  function onEnded() {
    report(true)
    if (data?.next) navigate(`/play/${data.next.id}`)
  }

  function onVideoError() {
    if (useEngine) return // 引擎模式统一走引擎的 error 事件
    const code = videoRef.current?.error?.code
    setErrorMsg(
      code === 4
        ? '浏览器无法解码这个文件。用下面的「复制直链」丢给 PotPlayer / VLC 播放。'
        : '视频加载失败，可能是文件已删除或权限不足。'
    )
  }

  async function copyLink(withToken: boolean) {
    if (!ep) return
    const u = new URL(streamUrl(ep.id, true), location.origin)
    if (!withToken) u.searchParams.delete('token')
    try {
      await copyText(u.toString())
      toast(withToken ? '已复制带令牌直链（有效期 7 天）' : '已复制直链（需自行追加令牌）')
    } catch {
      window.prompt('复制下面的链接：', u.toString())
    }
  }

  // ---------------- 版本切换 ----------------
  const versionOptions = useMemo(() => {
    const versions = Array.isArray(data?.versions) ? data!.versions! : []
    const labeled = versions.map((v, index) => {
      const parts = [v.resolution, v.subgroup].filter(Boolean) as string[]
      if (!parts.length && v.title) parts.push(v.title)
      if (v.file_size) parts.push(formatSize(v.file_size))
      return { ...v, label: parts.join(' · ') || `版本 ${index + 1}` }
    })

    const counts = new Map<string, number>()
    for (const v of labeled) counts.set(v.label, (counts.get(v.label) || 0) + 1)

    return labeled.map((v, index) => ({
      ...v,
      label: (counts.get(v.label) || 0) > 1 ? `${v.label} · 版本 ${index + 1}` : v.label,
    }))
  }, [data])

  const pipelineLabel = useMemo(() => {
    if (!pipeline) return ''
    const parts = [pipeline.mode === 'passthrough' ? '原生直通' : '前端解封装']
    const v = String(pipeline.vcodec || '').toUpperCase()
    const a = String(pipeline.acodec || '').toUpperCase()
    if (v || a) parts.push([v, a].filter(Boolean).join(' / '))
    return parts.join(' · ')
  }, [pipeline])

  // ---------------- 渲染 ----------------
  if (loading) {
    return (
      <div className="wrap-wide page">
        <div className="loading">
          <span className="spin" /> 加载中
        </div>
      </div>
    )
  }

  if (!ep || !anime) {
    return (
      <div className="wrap-wide page">
        <div className="card empty">
          <div className="big">剧集不存在</div>
        </div>
      </div>
    )
  }

  return (
    <div className="wrap-wide page">
      {/* 标题栏 */}
      <div className="player-card">
        <div className="between" style={{ gap: 12, flexWrap: 'wrap' }}>
          <div className="grow" style={{ minWidth: 240 }}>
            <Link to={`/anime/${anime.id}`} className="small">
              ← {anime.title_cn || anime.title}
            </Link>
            <h1 className="mt-8">
              第 {formatEpisodeNo(ep.ep_no)} 集
              {ep.resolution && (
                <Tag kind="brand">
                  <span style={{ verticalAlign: 3 }}>{ep.resolution}</span>
                </Tag>
              )}
              {ep.remote && (
                <Tag kind="ok" title="本地已无副本，播放由对象存储直链提供">
                  远程
                </Tag>
              )}
            </h1>
            <div className="muted-3 tiny mt-8 break">{ep.title}</div>
          </div>

          <div className="row-gap">
            {data?.prev && (
              <Link to={`/play/${data.prev.id}`} className="btn btn-sm">
                上一集
              </Link>
            )}
            {data?.next && (
              <Link to={`/play/${data.next.id}`} className="btn btn-sm">
                下一集
              </Link>
            )}
          </div>
        </div>
      </div>

      <div className="row-gap" style={{ alignItems: 'flex-start', gap: 18, flexWrap: 'wrap' }}>
        <div className="grow" style={{ minWidth: 320 }}>
          {/* 播放器 */}
          <div className="player-shell">
            <video
              ref={videoRef}
              src={nativeSrc}
              controls
              playsInline
              preload="metadata"
              onLoadedMetadata={onLoadedMetadata}
              onEnded={onEnded}
              onError={onVideoError}
            >
              {textTracks.map((t, i) => (
                <track
                  key={t.index}
                  kind="subtitles"
                  src={subtitleUrl(ep.id, t.index)}
                  label={t.label || `字幕 ${t.index + 1}`}
                  srcLang={t.language || 'und'}
                  default={i === 0}
                />
              ))}
            </video>

            {/* 图片字幕叠加层 */}
            <div className="sub-overlay">
              {imageSub.src && imageSub.box && (
                <img src={imageSub.src} style={imageSub.box} alt="" />
              )}
            </div>

            {/* 弹幕层 */}
            <DanmakuLayer
              ref={dmRef}
              episodeId={ep.id}
              getVideo={getVideo}
              enabled={dmPrefs.enabled}
              opacity={dmPrefs.opacity}
              scale={dmPrefs.scale}
              blocked={dmPrefs.blocked}
              onLoaded={setDmCount}
              onFail={setDmError}
            />
          </div>

          {/* 弹幕工具条 */}
          <div className="player-card">
            <div className="dm-bar">
              <label className="dm-toggle">
                <input
                  type="checkbox"
                  checked={dmPrefs.enabled}
                  onChange={(e) => dmPrefs.setEnabled(e.target.checked)}
                />
                <span>弹幕</span>
              </label>
              <span className="tiny muted-3">{dmCount} 条</span>

              <input
                className="input dm-input"
                type="text"
                maxLength={120}
                placeholder="发一条弹幕…"
                value={dmText}
                onChange={(e) => setDmText(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void sendDanmaku()}
              />
              <Button
                size="sm"
                variant="primary"
                disabled={dmSending || !dmText.trim()}
                onClick={sendDanmaku}
              >
                {dmSending ? '发送中' : '发送'}
              </Button>
              <Button size="sm" onClick={() => setDmCfgOpen((v) => !v)}>
                {dmCfgOpen ? '收起设置' : '弹幕设置'}
              </Button>
            </div>

            {dmCfgOpen && <DanmakuSettings prefs={dmPrefs} />}

            {dmError && <div className="alert alert-warn mt-8">{dmError}</div>}
          </div>

          {(stage || preparing) && (
            <div className="row-gap mt-10 tiny muted-3">
              <span className="spin spin-sm" />
              <span>{stage || '正在准备字幕…'}</span>
            </div>
          )}

          {(pipelineLabel || ep.remuxed || serverTracks.length > 0) && (
            <div className="row-gap mt-8" style={{ flexWrap: 'wrap', gap: 10 }}>
              {pipelineLabel && <Tag>{pipelineLabel}</Tag>}
              {pipeline && pipeline.segments > 0 && <Tag>{pipeline.segments} 段</Tag>}
              {ep.remuxed && <Tag kind="brand">原生 MP4</Tag>}
              {serverTracks.length > 0 && <Tag kind="brand">{serverTracks.length} 条字幕</Tag>}
              {plan?.audio_remux && <Tag kind="warn">音频需前端转码</Tag>}
            </div>
          )}

          {(hint || errorMsg || subNote) && (
            <div className="alerts mt-14">
              {hint && <div className="alert alert-warn">{hint}</div>}
              {errorMsg && <div className="alert alert-err">{errorMsg}</div>}
              {subNote && <div className="alert alert-warn">{subNote}</div>}
            </div>
          )}

          {/* 版本切换 */}
          {versionOptions.length > 1 && (
            <div className="player-card">
              <div className="row-gap" style={{ gap: 10, flexWrap: 'wrap' }}>
                <span className="tiny muted-3">版本</span>
                {versionOptions.map((v) => (
                  <button
                    key={v.id}
                    className={`btn btn-sm${Number(v.id) === Number(ep.id) ? ' btn-primary' : ''}`}
                    title={v.title || ''}
                    onClick={() => {
                      navigate(
                        Number(v.id) === Number(id)
                          ? `/play/${id}`
                          : `/play/${id}?version=${v.id}`
                      )
                    }}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 字幕切换 */}
          {(videoTracks.length > 1 || imageTracks.length > 0) && (
            <div className="player-card">
              <div className="row-gap" style={{ gap: 10, flexWrap: 'wrap' }}>
                <span className="tiny muted-3">字幕</span>
                {videoTracks.map((t) => (
                  <button
                    key={t.i}
                    className={`btn btn-sm${t.i === activeTrack ? ' btn-primary' : ''}`}
                    onClick={() => pickTrack(t.i)}
                  >
                    {t.label}
                  </button>
                ))}
                {imageTracks.map((t) => (
                  <button
                    key={`img${t.index}`}
                    className={`btn btn-sm${imageSub.activeIndex === t.index ? ' btn-primary' : ''}`}
                    disabled={imageSub.loading}
                    onClick={() => void toggleImageTrack(t)}
                  >
                    {t.label || '原画字幕'}（图片）
                  </button>
                ))}
                {imageSub.activeIndex !== null && (
                  <Button size="sm" onClick={imageSub.close}>
                    关闭
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* 字幕样式（仅文本字幕有效；图片字幕是烧进画面的，无法缩放） */}
          {textTracks.length > 0 && (
            <div className="player-card" style={{ display: 'grid', gap: 8 }}>
              <div className="row-gap" style={{ gap: 10, flexWrap: 'wrap' }}>
                <span className="tiny muted-3">字幕字体</span>
                <select
                  className="select input-sm"
                  value={subPrefs.font}
                  onChange={(e) => subPrefs.setFont(e.target.value)}
                  aria-label="字幕字体"
                  style={{ width: 132 }}
                >
                  {SUB_FONT_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <span className="tiny muted-3">字重</span>
                <input
                  type="range"
                  min={SUB_WEIGHT_MIN}
                  max={SUB_WEIGHT_MAX}
                  step={SUB_WEIGHT_STEP}
                  value={subPrefs.weight ?? 400}
                  onChange={(e) => subPrefs.setWeight(Number(e.target.value))}
                  style={{ width: 110 }}
                  aria-label="字幕字重"
                />
                <span className="tiny" style={{ minWidth: 34 }}>
                  {subPrefs.weight === null ? '原片' : subPrefs.weight}
                </span>
                <label className="check" title="保留字幕组按每条字幕设计的粗细">
                  <input
                    type="checkbox"
                    checked={subPrefs.weight === null}
                    onChange={(e) => subPrefs.setWeight(e.target.checked ? null : 400)}
                    aria-label="字重跟随原片"
                  />
                  跟随原片
                </label>
              </div>
              <div className="row-gap" style={{ gap: 10, flexWrap: 'wrap' }}>
                <span className="tiny muted-3">字幕大小</span>
                <input
                  type="range"
                  min={SUB_SCALE_MIN}
                  max={SUB_SCALE_MAX}
                  step={0.05}
                  value={subPrefs.scale}
                  onChange={(e) => subPrefs.setScale(Number(e.target.value))}
                  style={{ width: 150 }}
                  aria-label="字幕大小"
                />
                <span className="tiny" style={{ minWidth: 42 }}>
                  {subPrefs.scale.toFixed(2)}×
                </span>
                {subPrefs.isDirty && (
                  <Button size="sm" onClick={subPrefs.reset}>
                    重置
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* 工具条 */}
          <div className="player-card">
            <div className="wrapflex">
              <Button size="sm" onClick={() => void copyLink(true)}>
                复制播放直链
              </Button>
              <LinkButton href={downloadHref}>下载本集</LinkButton>
              {textTracks.map((t) => (
                <LinkButton key={`dl${t.index}`} href={subtitleUrl(ep.id, t.index) + '&dl=1'}>
                  字幕 {t.label || t.index + 1}
                </LinkButton>
              ))}
              <span className="spacer" />
              <span className="tiny muted-3">
                {formatSize(ep.file_size)}
                {ep.subgroup && <> · {ep.subgroup}</>}
                {!!ep.views && <> · {ep.views} 次播放</>}
              </span>
            </div>
          </div>
        </div>

        {/* 选集侧栏 */}
        <div style={{ width: 244, flex: 'none', maxWidth: '100%' }}>
          <div className="card card-tight">
            <div className="between mb-8">
              <h3>选集</h3>
              <span className="tiny muted-3">{data?.siblings?.length || 0} 集</span>
            </div>
            <div style={{ maxHeight: '62vh', overflow: 'auto' }}>
              {(data?.siblings || []).map((s) => (
                <Link
                  key={s.id}
                  to={`/play/${s.id}`}
                  className={`ep${Number(s.ep_no) === Number(ep.ep_no) ? ' watched' : ''}`}
                  style={{ marginBottom: 5 }}
                >
                  <span className="dot" />
                  <span className="no">{formatEpisodeNo(s.ep_no)}</span>
                  <span className="grow ellip tiny muted-3">
                    {(s.version_count || 0) > 1 ? s.version_count + ' 个版本' : s.resolution || ''}
                  </span>
                </Link>
              ))}
            </div>
            <div className="divider" />
            <div className="watch-create-wrap">
              <div className="between mb-8">
                <h3>一起看</h3>
                <span className="tiny muted-3">房主控制进度</span>
              </div>
              <WatchCreateCard episodeId={ep.id} />
            </div>
          </div>
        </div>
      </div>

      {/* 每集的评论区 */}
      <CommentSection episodeId={ep.id} />
    </div>
  )
}
