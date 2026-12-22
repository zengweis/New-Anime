/**
 * 一起看房间页。
 *
 * 与播放页功能对齐：播放器、弹幕（发送/设置/层）、文本与图片字幕切换、字幕样式、
 * 版本切换、选集、复制直链/下载、评论区；额外提供房间分享链接、成员列表、房间聊天。
 * 同步由 /watch-ws（watch-gateway）驱动：房主控制播放与切集，成员自动追随进度。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { contentApi, watchApi } from '../api/endpoints'
import { streamUrl, subtitleUrl } from '../api/media'
import type { PlaybackData, SubtitleTrack, WatchMember, WatchRoomInfo } from '../api/types'
import { DanmakuLayer } from '../components/DanmakuLayer'
import type { DanmakuLayerHandle } from '../components/DanmakuLayer'
import CommentSection from '../components/CommentSection'
import { Button, LinkButton, Tag } from '../components/ui'
import { DanmakuSettings, useDanmakuPrefs } from '../features/player/DanmakuBar'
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
import { formatClock, formatEpisodeNo, formatSize } from '../lib/format'
import { copyText } from '../lib/utils'
import {
  getToken,
  getWatchGuestToken,
  setActiveWatchGuestToken,
  setWatchGuestToken,
} from '../api/token'
import { useAuth } from '../store/auth'
import { useToast } from '../store/toast'

interface RoomSnapshot {
  id: number
  owner_id: number
  episode_id: number
  position_sec: number
  playing: boolean
  rate: number
  state_seq: number
  state_at: number
  closed: boolean
  server_time?: number
}

interface ChatItem {
  id: number
  kind: number
  content: string
  created_at: string
  user: { id: number; username: string; nickname: string }
}

interface TrackItem {
  i: number
  label: string
  showing: boolean
}

export default function WatchRoom() {
  const { roomId: ridParam } = useParams<{ roomId: string }>()
  const roomId = Number(ridParam)
  const location = useLocation()
  const { user } = useAuth()
  const { toast, toastErr } = useToast()

  const [info, setInfo] = useState<WatchRoomInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [password, setPassword] = useState('')
  const [needPwd, setNeedPwd] = useState(false)
  const [joining, setJoining] = useState(false)
  const [pwdForJoin, setPwdForJoin] = useState('')

  const [data, setData] = useState<PlaybackData | null>(null)
  const [epLoading, setEpLoading] = useState(false)
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null)
  const [members, setMembers] = useState<WatchMember[]>([])
  const [messages, setMessages] = useState<ChatItem[]>([])
  const [chatText, setChatText] = useState('')
  const [wsConnected, setWsConnected] = useState(false)
  const [syncNote, setSyncNote] = useState('')
  const [errorMsg, setErrorMsg] = useState('')
  const [videoErr, setVideoErr] = useState('')
  const [stage, setStage] = useState('')

  // 弹幕
  const dmRef = useRef<DanmakuLayerHandle>(null)
  const dmPrefs = useDanmakuPrefs()
  const [dmCount, setDmCount] = useState(0)
  const [dmError, setDmError] = useState('')
  const [dmText, setDmText] = useState('')
  const [dmSending, setDmSending] = useState(false)
  const [dmCfgOpen, setDmCfgOpen] = useState(false)

  // 字幕
  const subPrefs = useSubtitlePrefs()
  const [videoTracks, setVideoTracks] = useState<TrackItem[]>([])
  const [activeTrack, setActiveTrack] = useState(-1)
  const boundTracks = useRef(new WeakSet<TextTrack>())

  const videoRef = useRef<HTMLVideoElement>(null)
  const getVideo = useCallback(() => videoRef.current, [])
  const wsRef = useRef<WebSocket | null>(null)
  const snapshotRef = useRef<RoomSnapshot | null>(null)
  const pendingEpisodeSync = useRef(false)
  const clockOffsetRef = useRef(0)
  const applyingRemoteRef = useRef(false)
  const lastLockToast = useRef(0)
  const infoRef = useRef<WatchRoomInfo | null>(null)
  infoRef.current = info
  const curEpIdRef = useRef(0)
  const guestTokenRef = useRef('')
  const shareTokenRef = useRef('')
  // 延迟补偿相关：ping/pong 测时、忽略程序触发的媒体事件、节流硬 seek
  const pingSamplesRef = useRef<Array<{ rtt: number; offset: number }>>([])
  const lastRemoteApplyAtRef = useRef(0)
  const lastRemoteSeekAtRef = useRef(0)
  const lastAutoRateAtRef = useRef(0)
  const lastHostControlAtRef = useRef(0)
  const lastHardSeekAtRef = useRef(0)
  // 每个标签页独立会话 id：用于区分「自己操作的回声」与其他连接（多开）
  const clientIdRef = useRef(`c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`)
  const remoteSeekTargetRef = useRef<number | null>(null)

  const ep = data?.episode ?? null
  const anime = data?.anime ?? null
  const plan = ep?.playback ?? null
  curEpIdRef.current = ep?.id || 0

  const loggedIn = !!getToken()
  const { report } = useProgressReporter(ep?.id, getVideo, loggedIn)

  const { tracks: serverTracks, note: subNote, preparing, prepare } = useSubtitles({
    episodeId: ep?.id,
    initialTracks: ep?.subtitles || [],
    extractedAt: ep?.subtitle_state?.extracted_at,
    embeddedCount: Number(ep?.subtitle_state?.embedded || 0),
    initialError: ep?.subtitle_state?.error,
    canExtract: loggedIn,
  })
  const textTracks = useMemo(() => serverTracks.filter((t) => t.kind !== 'image'), [serverTracks])
  const imageTracks = useMemo(() => serverTracks.filter((t) => t.kind === 'image'), [serverTracks])

  const imageSub = useImageSubtitle({ episodeId: ep?.id, getVideo })
  useCueStyles(getVideo, ep?.id, textTracks.length, subPrefs.scale, subPrefs.font, subPrefs.weight)

  /** 原生播放走 streamUrl；非 direct 片源提示不支持 */
  const useEngine = !!ep && plan?.mode !== 'direct'
  const nativeSrc = !useEngine && ep ? streamUrl(ep.id) : undefined
  const downloadHref = ep ? streamUrl(ep.id, true) : '#'

  const isHost = !!user && !!info && Number(info.owner_id) === Number(user.id)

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

  // ---------------- 字幕轨同步 ----------------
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

    Array.from(tt).forEach((t) => {
      if (boundTracks.current.has(t)) return
      boundTracks.current.add(t)
      t.addEventListener('change', () => syncTracks())
    })
  }, [])

  useEffect(() => {
    if (!serverTracks.length) return
    let tries = 0
    let timer = 0
    const tick = () => {
      syncTracks()
      const n = videoRef.current?.textTracks?.length || 0
      if (n >= textTracks.length) {
        if (!n && imageTracks.length && imageSub.activeIndex === null) {
          imageSub.toggle(imageTracks[0].index).catch(() => {})
        }
        return
      }
      if (++tries < 12) timer = window.setTimeout(tick, 500)
    }
    tick()
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [textTracks.length, imageTracks.length, syncTracks])

  function pickTrack(index: number) {
    const tt = videoRef.current?.textTracks
    if (!tt) return
    Array.from(tt).forEach((t, i) => {
      t.mode = i === index ? 'showing' : 'disabled'
    })
    setActiveTrack(index)
    imageSub.close()
  }

  async function toggleImageTrack(track: SubtitleTrack) {
    try {
      await imageSub.toggle(track.index)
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

  // ---------------- 剧集加载 ----------------
  const applySnapshotRef = useRef<(s: RoomSnapshot, opts?: { gentle?: boolean }) => void>(() => {})

  const loadEpisode = useCallback(async (episodeId: number) => {
    setEpLoading(true)
    setDmCount(0)
    setDmError('')
    setDmText('')
    setVideoTracks([])
    setActiveTrack(-1)
    setStage('')
    setVideoErr('')
    try {
      const d = await contentApi.episode(episodeId)
      setData(d)
      setErrorMsg('')
      return d
    } catch (e) {
      toastErr(e)
      return null
    } finally {
      setEpLoading(false)
    }
  }, [toastErr])

  // ---------------- 首次加载 ----------------
  useEffect(() => {
    let cancelled = false
    async function load() {
      setLoading(true)
      setErrorMsg('')
      try {
        const qs = new URLSearchParams(location.search)
        const st = location.state as { password?: string; share_token?: string } | null
        const savedPwd =
          (st?.password || '') ||
          qs.get('pwd') ||
          sessionStorage.getItem(`watch_pwd_${roomId}`) ||
          ''
        const normalToken = getToken()
        const shareFromState = String(st?.share_token || qs.get('share') || '')
        let roomInfo: WatchRoomInfo | null = null

        if (normalToken) {
          setActiveWatchGuestToken('')
          guestTokenRef.current = ''
          shareTokenRef.current = ''
          roomInfo = await watchApi.info(roomId)
          if (cancelled) return
          if (roomInfo.has_password) {
            if (savedPwd) {
              try {
                const ok = await watchApi.join(roomId, savedPwd)
                if (cancelled) return
                sessionStorage.setItem(`watch_pwd_${roomId}`, savedPwd)
                setPwdForJoin(savedPwd)
                setPassword(savedPwd)
                roomInfo = ok
              } catch {
                sessionStorage.removeItem(`watch_pwd_${roomId}`)
                setInfo(roomInfo)
                setNeedPwd(true)
                setLoading(false)
                return
              }
            } else {
              setInfo(roomInfo)
              setNeedPwd(true)
              setLoading(false)
              return
            }
          }
        } else {
          shareTokenRef.current = shareFromState
          let guest = getWatchGuestToken(roomId)
          if (guest) {
            try {
              roomInfo = await watchApi.infoWithToken(roomId, guest)
              guestTokenRef.current = guest
              setActiveWatchGuestToken(guest)
            } catch {
              setWatchGuestToken(roomId, '')
              setActiveWatchGuestToken('')
              guest = ''
              guestTokenRef.current = ''
            }
          }
          if (!roomInfo) {
            if (!shareFromState) {
              setErrorMsg('请通过房间分享链接进入房间')
              setLoading(false)
              return
            }
            roomInfo = await watchApi.infoGuest(roomId, shareFromState)
            if (cancelled) return
            if (roomInfo.has_password) {
              if (savedPwd) {
                try {
                  const ok = await watchApi.joinGuest(roomId, shareFromState, savedPwd)
                  if (cancelled) return
                  const issued = String(ok.guest_token || '')
                  if (issued) {
                    setWatchGuestToken(roomId, issued)
                    setActiveWatchGuestToken(issued)
                    guestTokenRef.current = issued
                  }
                  sessionStorage.setItem(`watch_pwd_${roomId}`, savedPwd)
                  setPwdForJoin(savedPwd)
                  setPassword(savedPwd)
                  roomInfo = ok
                } catch {
                  sessionStorage.removeItem(`watch_pwd_${roomId}`)
                  setInfo(roomInfo)
                  setNeedPwd(true)
                  setLoading(false)
                  return
                }
              } else {
                setInfo(roomInfo)
                setNeedPwd(true)
                setLoading(false)
                return
              }
            } else {
              const ok = await watchApi.joinGuest(roomId, shareFromState, '')
              if (cancelled) return
              const issued = String(ok.guest_token || '')
              if (issued) {
                setWatchGuestToken(roomId, issued)
                setActiveWatchGuestToken(issued)
                guestTokenRef.current = issued
              }
              roomInfo = ok
            }
          }
        }

        if (!roomInfo) {
          setErrorMsg('房间不存在或已关闭')
          setLoading(false)
          return
        }
        if (cancelled) return
        setInfo(roomInfo)
        const d = await contentApi.episode(roomInfo.episode_id)
        if (cancelled) return
        setData(d)
      } catch (e) {
        if (!cancelled) setErrorMsg(e instanceof Error ? e.message : String(e))
      }
      if (!cancelled) setLoading(false)
    }
    void load()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId])

  // 数据就绪后准备字幕
  useEffect(() => {
    if (!ep) return
    void prepare()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ep?.id, prepare])

  async function submitPassword() {
    if (!password.trim() || joining) return
    setJoining(true)
    try {
      let r: WatchRoomInfo
      if (getToken()) {
        r = await watchApi.join(roomId, password.trim())
      } else {
        const share = shareTokenRef.current || ''
        if (!share) throw new Error('分享链接无效，请重新打开房间链接')
        r = await watchApi.joinGuest(roomId, share, password.trim())
        const guest = String(r.guest_token || '')
        if (guest) {
          setWatchGuestToken(roomId, guest)
          setActiveWatchGuestToken(guest)
          guestTokenRef.current = guest
        }
      }
      setInfo(r)
      sessionStorage.setItem(`watch_pwd_${roomId}`, password.trim())
      setPwdForJoin(password.trim())
      setNeedPwd(false)
    } catch (e) {
      toastErr(e)
    }
    setJoining(false)
  }

  // ---------------- 漂移纠正 / 快照应用 ----------------
  const applySnapshot = useCallback((s: RoomSnapshot, opts?: { gentle?: boolean }) => {
    const v = videoRef.current
    if (!v) return
    const now = Date.now()
    if (v.readyState < 1) {
      pendingEpisodeSync.current = true
      return
    }
    const gentle = !!opts?.gentle
    const vDur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0
    const serverNow = now + clockOffsetRef.current
    const expected = s.playing
      ? s.position_sec + Math.max(0, (serverNow - s.state_at) / 1000) * s.rate
      : s.position_sec
    const target = vDur > 0 ? Math.min(expected, Math.max(0, vDur - 0.2)) : expected
    // 播放中的小偏差交给平滑追进度，不做硬 seek（高延迟下硬 seek 会打断缓冲）
    const seekThreshold = s.playing ? 1.5 : 0.4
    const needSeek = !gentle && Number.isFinite(target) && Math.abs(v.currentTime - target) > seekThreshold

    try {
      applyingRemoteRef.current = true
      lastRemoteApplyAtRef.current = now
      if (!gentle && Math.abs(v.playbackRate - s.rate) > 0.01) {
        lastAutoRateAtRef.current = now
        v.playbackRate = s.rate
      }
      if (needSeek) {
        remoteSeekTargetRef.current = Math.max(0, target)
        lastRemoteSeekAtRef.current = now
        lastAutoRateAtRef.current = now
        v.currentTime = Math.max(0, target)
      }
      if (s.playing && v.paused) {
        void v.play().catch(() => {})
      } else if (!s.playing && !v.paused) {
        v.pause()
      }
    } catch {
      /* ignore */
    }
    window.setTimeout(() => {
      applyingRemoteRef.current = false
    }, 300)
    setSyncNote(s.playing ? '同步播放中' : '已暂停')
  }, [])
  applySnapshotRef.current = applySnapshot

  // ---------------- WebSocket ----------------
  const sendPing = useCallback((ws: WebSocket | null) => {
    if (!ws || ws.readyState !== 1) return
    ws.send(JSON.stringify({ type: 'ping', t: Date.now() }))
  }, [])

  const connect = useCallback(() => {
    if (!info || needPwd) return
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws'
    const watchWsUrl = String(import.meta.env.VITE_WATCH_WS_URL || '').trim()
    const ws = new WebSocket(watchWsUrl || `${proto}://${window.location.host}/watch-ws`)
    wsRef.current = ws

    ws.onopen = () => {
      setWsConnected(true)
      pingSamplesRef.current = []
      // 只先发认证；等 auth_ok 后再 join，避免网关异步校验令牌时的消息乱序
      const authToken = getToken() || guestTokenRef.current || getWatchGuestToken(roomId) || ''
      ws.send(JSON.stringify({ type: 'auth', token: authToken }))
    }
    ws.onclose = () => {
      setWsConnected(false)
    }
    ws.onerror = () => {
      setWsConnected(false)
    }
    ws.onmessage = (ev) => {
      let m: Record<string, unknown>
      try {
        m = JSON.parse(String(ev.data))
      } catch {
        return
      }
      const type = String(m.type || '')
      if (type === 'pong') {
        const t0 = Number(m.t)
        const serverTime = Number(m.server_time)
        if (Number.isFinite(t0) && Number.isFinite(serverTime)) {
          const t3 = Date.now()
          const rtt = Math.max(0, t3 - t0)
          if (rtt < 10000) {
            // NTP 公式：offset = server_clock - client_clock = server_time - (t0 + t3) / 2
            const offset = serverTime - Math.round((t0 + t3) / 2)
            const samples = pingSamplesRef.current
            samples.push({ rtt, offset })
            if (samples.length > 12) samples.shift()
            // 取窗口内 RTT 最小的样本，降低高延迟/抖动下的钟差误差
            let best = samples[0]
            for (const s of samples) if (s.rtt <= best.rtt) best = s
            clockOffsetRef.current = best.offset
          }
        }
        return
      }
      if (type === 'auth_ok') {
        if (!pingSamplesRef.current.length) {
          clockOffsetRef.current = Number(m.server_time || Date.now()) - Date.now()
        }
        const jp = pwdForJoin || sessionStorage.getItem(`watch_pwd_${roomId}`) || ''
        ws.send(JSON.stringify({ type: 'join', roomId: info.id, password: jp }))
        return
      }
      if (type === 'error') {
        const msg = String(m.msg || '出错')
        if (msg.includes('密码')) {
          setNeedPwd(true)
          sessionStorage.removeItem(`watch_pwd_${roomId}`)
        } else {
          toast(msg, 'err')
        }
        return
      }
      if (type === 'room') {
        const snap = m.snapshot as RoomSnapshot
        snapshotRef.current = snap
        setSnapshot(snap)
        setMembers((m.members as WatchMember[]) || [])
        setMessages((m.messages as ChatItem[]) || [])
        if (!pingSamplesRef.current.length) {
          clockOffsetRef.current = Number(m.server_time || Date.now()) - Date.now()
        }
        setSyncNote('已加入房间')
        if (snap.episode_id && snap.episode_id !== curEpIdRef.current) {
          pendingEpisodeSync.current = true
          void loadEpisode(snap.episode_id)
        } else {
          applySnapshotRef.current(snap)
        }
        return
      }
      if (type === 'members') {
        setMembers((m.members as WatchMember[]) || [])
        return
      }
      if (type === 'state') {
        const roomOwner = infoRef.current?.owner_id || 0
        const snap: RoomSnapshot = {
          id: roomId,
          owner_id: roomOwner,
          episode_id: Number(m.episode_id || 0),
          position_sec: Number(m.position_sec || 0),
          playing: !!m.playing,
          rate: Number(m.rate || 1),
          state_seq: Number(m.state_seq || 0),
          state_at: Number(m.state_at || Date.now()),
          closed: false,
        }
        if (snapshotRef.current && snap.state_seq < snapshotRef.current.state_seq) return
        snapshotRef.current = snap
        setSnapshot(snap)
        if (snap.episode_id && snap.episode_id !== curEpIdRef.current) {
          if (!pendingEpisodeSync.current) {
            pendingEpisodeSync.current = true
            void loadEpisode(snap.episode_id)
          }
          return
        }
        // 自己的控制回声不再二次应用（当前视频已经是权威状态）；多开标签页的 cid 不同，仍会应用
        const fromSelf = !!(m.cid && String(m.cid) === clientIdRef.current)
        if (fromSelf) return
        // 周期性 sync 校准只做平滑追赶，不触发硬 seek / 强制播放
        if (String(m.action || '') === 'sync') {
          applySnapshotRef.current(snap, { gentle: true })
        } else {
          applySnapshotRef.current(snap)
        }
        return
      }
      if (type === 'chat') {
        const row = m.message as ChatItem
        if (row) setMessages((prev) => [...prev.slice(-80), row])
        return
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info, needPwd, pwdForJoin, roomId, loadEpisode, toast])

  useEffect(() => {
    if (!info || needPwd) return
    connect()
    // 连上后连发 3 个 ping 尽快拿到低延迟钟差样本
    const burst = window.setTimeout(() => {
      const ws = wsRef.current
      for (let i = 0; i < 3; i++) {
        window.setTimeout(() => sendPing(ws), i * 150)
      }
    }, 250)
    const pingTimer = window.setInterval(() => {
      sendPing(wsRef.current)
    }, 5000)
    return () => {
      window.clearTimeout(burst)
      window.clearInterval(pingTimer)
      const ws = wsRef.current
      wsRef.current = null
      if (ws) {
        try {
          ws.close()
        } catch {
          /* ignore */
        }
      }
    }
  }, [info, needPwd, connect, sendPing])

  // 房主播放中定期校准服务端基准位置（高延迟/抖动环境下也能持续对齐）
  // 用 PlaybackData 的 video 节点直接上报当前时间
  useEffect(() => {
    if (!isHost || !wsConnected) return
    const timer = window.setInterval(() => {
      const v = videoRef.current
      const ws = wsRef.current
      if (!v || !ws || ws.readyState !== 1 || v.paused) return
      ws.send(
        JSON.stringify({
          type: 'control',
          action: 'sync',
          position: v.currentTime,
          host_ts: Date.now() + clockOffsetRef.current,
          cid: clientIdRef.current,
        })
      )
    }, 8000)
    return () => window.clearInterval(timer)
  }, [isHost, wsConnected])

  // 定期漂移纠正（非房主）：平滑追进度，避免高延迟下反复硬 seek / 4% 刻拍
  useEffect(() => {
    if (!wsConnected) return
    const timer = window.setInterval(() => {
      const s = snapshotRef.current
      const v = videoRef.current
      if (!s || !v || isHost) return
      if (pendingEpisodeSync.current) return
      if (v.seeking) return
      const now = Date.now()
      if (now - lastRemoteApplyAtRef.current < 300) return

      if (s.playing) {
        if (v.paused) {
          if (v.readyState >= 2) {
            applyingRemoteRef.current = true
            lastRemoteApplyAtRef.current = now
            void v.play().catch(() => {})
            window.setTimeout(() => (applyingRemoteRef.current = false), 250)
          }
          return
        }
        // 缓冲时不要反复 seek，否则会不断打断加载；等缓冲完成再追
        if (v.readyState < 3) return
        const serverNow = now + clockOffsetRef.current
        const expected = s.position_sec + Math.max(0, (serverNow - s.state_at) / 1000) * s.rate
        const drift = expected - v.currentTime
        const ad = Math.abs(drift)
        if (ad > 4) {
          // 大偏差（休眠恢复/严重卡顿）才硬对齐，且节流
          if (now - lastHardSeekAtRef.current > 8000) {
            lastHardSeekAtRef.current = now
            lastRemoteSeekAtRef.current = now
            lastAutoRateAtRef.current = now
            lastRemoteApplyAtRef.current = now
            applyingRemoteRef.current = true
            try {
              v.currentTime = Math.max(0, expected)
              v.playbackRate = s.rate
            } catch {
              /* ignore */
            }
            window.setTimeout(() => (applyingRemoteRef.current = false), 300)
          }
          return
        }
        // 小偏差：连续 proportional 微调（最多 ±4%），不做每秒 ±4% 的开关式摆动
        let desired = s.rate
        if (ad > 0.3) {
          const factor = Math.max(0.96, Math.min(1.04, 1 + drift * 0.02))
          desired = s.rate * factor
        }
        if (Math.abs(v.playbackRate - desired) > 0.0015) {
          applyingRemoteRef.current = true
          lastAutoRateAtRef.current = now
          lastRemoteApplyAtRef.current = now
          v.playbackRate = desired
          window.setTimeout(() => (applyingRemoteRef.current = false), 200)
        }
      } else if (!v.paused) {
        applyingRemoteRef.current = true
        lastRemoteApplyAtRef.current = now
        v.pause()
        window.setTimeout(() => (applyingRemoteRef.current = false), 250)
      }
    }, 500)
    return () => window.clearInterval(timer)
  }, [wsConnected, isHost])

  // ---------------- 控制（仅房主上报） ----------------
  function sendControl(action: string, extra: Record<string, unknown> = {}) {
    const ws = wsRef.current
    if (!ws || ws.readyState !== 1) return
    if (!isHost) return
    const now = Date.now()
    lastHostControlAtRef.current = now
    // host_ts：把房主本地时刻换算成服务端时钟，网关据此回推真实播放位置，抵消上传延迟
    ws.send(
      JSON.stringify({
        type: 'control',
        action,
        host_ts: now + clockOffsetRef.current,
        cid: clientIdRef.current,
        ...extra,
      })
    )
  }

  function lockNotice() {
    const now = Date.now()
    if (now - lastLockToast.current > 2500) {
      lastLockToast.current = now
      toast('仅房主可以控制播放', 'err')
    }
  }

  function onPlay() {
    if (applyingRemoteRef.current) return
    const v = videoRef.current
    if (!v) return
    if (!isHost) {
      const s = snapshotRef.current
      if (s && !s.playing) {
        lockNotice()
        applySnapshot(s)
      }
      // 房主正在播放时，成员端由程序触发的 play 不应当当作越权提示
      return
    }
    sendControl('play', { position: v.currentTime })
  }

  function onPause() {
    if (applyingRemoteRef.current) return
    const v = videoRef.current
    if (!v) return
    if (!isHost) {
      const s = snapshotRef.current
      if (s && s.playing) {
        lockNotice()
        applySnapshot(s)
      }
      return
    }
    if (v.ended) {
      report(true)
      sendControl('sync-end', { position: v.currentTime })
    } else {
      sendControl('pause', { position: v.currentTime })
    }
  }

  function onSeeked() {
    const v = videoRef.current
    if (!v) return
    // 远程 seek 完成事件：位置吻合即视为程序触发，避免误报越权
    if (remoteSeekTargetRef.current !== null) {
      const matched = Math.abs(v.currentTime - remoteSeekTargetRef.current) < 1.5
      remoteSeekTargetRef.current = null
      if (matched) return
    }
    if (applyingRemoteRef.current) return
    // 刚由程序触发的远程 seek 或房主刚操作完，忽略回声
    if (Date.now() - lastRemoteSeekAtRef.current < 350) return
    if (isHost && Date.now() - lastHostControlAtRef.current < 1500) return
    if (!isHost) {
      const s = snapshotRef.current
      if (!s) return
      const serverNow = Date.now() + clockOffsetRef.current
      const expected = s.playing
        ? s.position_sec + Math.max(0, (serverNow - s.state_at) / 1000) * s.rate
        : s.position_sec
      // 成员端远程视频的 seeked 事件可能晚于 applyingRemoteRef 复位才到达；
      // 只有明显偏离期望位置（用户手动拖进度条）才算越权操作
      if (Math.abs(v.currentTime - expected) > 2) {
        lockNotice()
        applySnapshot(s)
      }
      return
    }
    sendControl('seek', { position: v.currentTime })
  }

  function onRateChange() {
    if (applyingRemoteRef.current) return
    const v = videoRef.current
    if (!v) return
    // 程序为追进度做的微调倍速，不是用户意图，不要上报
    if (Date.now() - lastAutoRateAtRef.current < 1500) return
    if (!isHost) {
      const s = snapshotRef.current
      if (s && Math.abs(v.playbackRate - s.rate) > 0.01) {
        applyingRemoteRef.current = true
        lastRemoteApplyAtRef.current = Date.now()
        v.playbackRate = s.rate
        window.setTimeout(() => (applyingRemoteRef.current = false), 200)
      }
      return
    }
    sendControl('rate', { rate: v.playbackRate })
  }

  function onLoadedMetadata() {
    syncTracks()
    if (pendingEpisodeSync.current) {
      pendingEpisodeSync.current = false
      const s = snapshotRef.current
      if (s) applySnapshot(s)
    }
  }

  function onEnded() {
    report(true)
    if (!isHost) return
    const next = data?.next
    if (next) {
      sendControl('episode', { episode_id: next.id })
    } else {
      sendControl('sync-end', { position: videoRef.current?.currentTime || 0 })
    }
  }

  function onVideoError() {
    if (useEngine) return
    const code = videoRef.current?.error?.code
    setVideoErr(
      code === 4
        ? '浏览器无法解码这个文件，请刷新或换一集。'
        : '视频加载失败，可能是文件已删除或权限不足。'
    )
  }

  /** 房主切换集数（同一番剧的剧集列表） */
  function switchEpisode(episodeId: number) {
    if (!episodeId) return
    if (!isHost) {
      toast('仅房主可以切换集数', 'err')
      return
    }
    if (episodeId === ep?.id) return
    sendControl('episode', { episode_id: episodeId })
    pendingEpisodeSync.current = true
    void loadEpisode(episodeId)
  }

  // ---------------- 弹幕发送 ----------------
  async function sendDanmaku() {
    const text = dmText.trim()
    if (!text || dmSending || !ep) return
    if (!getToken()) {
      toast('登录后才能发送弹幕', 'err')
      return
    }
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

  // ---------------- 聊天 ----------------
  function sendChat() {
    const t = chatText.trim()
    const ws = wsRef.current
    if (!t || !ws || ws.readyState !== 1) return
    ws.send(JSON.stringify({ type: 'chat', text: t }))
    setChatText('')
  }

  async function copyLink(withToken: boolean) {
    if (!ep) return
    const u = new URL(streamUrl(ep.id, true), window.location.origin)
    if (!withToken) u.searchParams.delete('token')
    try {
      await copyText(u.toString())
      toast(withToken ? '已复制带令牌直链（有效期 7 天）' : '已复制直链（需自行追加令牌）')
    } catch {
      window.prompt('复制下面的链接：', u.toString())
    }
  }

  const shareUrl = useMemo(() => {
    if (!info) return ''
    return `${window.location.origin}/share/watchroom/${info.share_token}`
  }, [info])

  async function copyShare() {
    if (!shareUrl) return
    try {
      await copyText(shareUrl)
      toast('已复制房间分享链接')
    } catch {
      window.prompt('复制房间分享链接：', shareUrl)
    }
  }

  async function copyPasswordLink() {
    if (!shareUrl) return
    const url = password ? `${shareUrl}?pwd=${encodeURIComponent(password)}` : shareUrl
    try {
      await copyText(url)
      toast('已复制链接')
    } catch {
      window.prompt('复制链接：', url)
    }
  }

  // ---------------- 渲染 ----------------
  if (loading) {
    return (
      <div className="wrap-wide page">
        <div className="loading">
          <span className="spin" /> 加载房间…
        </div>
      </div>
    )
  }

  if (errorMsg || !info) {
    return (
      <div className="wrap-wide page">
        <div className="card empty">
          <div className="big">房间不存在或已关闭</div>
          <div>{errorMsg}</div>
          <div className="mt-14">
            <Link to="/" className="btn btn-sm">
              返回首页
            </Link>
          </div>
        </div>
      </div>
    )
  }

  if (needPwd) {
    return (
      <div className="wrap-wide page">
        <div className="card" style={{ maxWidth: 420, margin: '40px auto' }}>
          <h2>输入房间密码</h2>
          <div className="small muted-3 mt-8">该房间开启了密码保护，请输入房间密码后加入。</div>
          <div className="row-gap mt-14">
            <input
              className="input"
              type="password"
              placeholder="房间密码"
              value={password}
              maxLength={32}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void submitPassword()}
            />
            <Button variant="primary" disabled={joining || !password.trim()} onClick={() => void submitPassword()}>
              {joining ? '验证中…' : '进入房间'}
            </Button>
          </div>
        </div>
      </div>
    )
  }

  if (!ep || !anime) {
    return (
      <div className="wrap-wide page">
        <div className="card empty">
          <div className="big">{epLoading ? '正在加载剧集…' : '剧集不存在'}</div>
        </div>
      </div>
    )
  }

  return (
    <div className="wrap-wide page">
      {/* 顶部：房间信息与分享链接 */}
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
              {info.has_password && <Tag kind="warn">密码房</Tag>}
              {isHost && <Tag kind="brand">房主</Tag>}
            </h1>
            <div className="muted-3 tiny mt-8 break">{ep.title}</div>
            {snapshot && (
              <div className="tiny muted-3 mt-8">
                房间进度：{formatClock(snapshot.position_sec)}
                {snapshot.playing ? ' · 播放中' : ' · 已暂停'} · {snapshot.rate.toFixed(2)}×
              </div>
            )}
            <div className="row-gap mt-8" style={{ gap: 8, flexWrap: 'wrap' }}>
              <span className="tiny muted-3">房间分享链接</span>
              <code className="watch-share-url">{shareUrl}</code>
              <Button size="sm" variant="primary" onClick={() => void copyShare()}>
                复制链接
              </Button>
              {info.has_password && password && (
                <Button size="sm" onClick={() => void copyPasswordLink()}>
                  复制带密码链接
                </Button>
              )}
            </div>
          </div>
          <div className="row-gap">
            <span className={`watch-status${wsConnected ? ' on' : ''}`}>
              <span className="watch-status-dot" />
              {wsConnected ? syncNote || '已连接' : '重连中…'}
            </span>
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
              onPlay={onPlay}
              onPause={onPause}
              onSeeked={onSeeked}
              onRateChange={onRateChange}
              onEnded={onEnded}
              onError={onVideoError}
              onContextMenu={(e) => {
                if (!isHost) e.preventDefault()
              }}
            >
              {textTracks.map((t, i) => (
                <track
                  key={`${ep.id}-${t.index}`}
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
                disabled={dmSending || !dmText.trim() || !loggedIn}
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

          {(!isHost || ep.remuxed || serverTracks.length > 0) && (
            <div className="row-gap mt-8" style={{ flexWrap: 'wrap', gap: 10 }}>
              {!isHost && <Tag>仅房主可控制播放</Tag>}
              {ep.remuxed && <Tag kind="brand">原生 MP4</Tag>}
              {serverTracks.length > 0 && <Tag kind="brand">{serverTracks.length} 条字幕</Tag>}
              {plan?.audio_remux && <Tag kind="warn">音频需前端转码</Tag>}
            </div>
          )}

          {subNote && (
            <div className="alerts mt-14">
              <div className="alert alert-warn">{subNote}</div>
            </div>
          )}

          {videoErr && (
            <div className="alerts mt-14">
              <div className="alert alert-err">{videoErr}</div>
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
                    disabled={!isHost}
                    onClick={() => switchEpisode(Number(v.id))}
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

          {/* 字幕样式 */}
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

        {/* 右侧：成员 + 选集 + 聊天 */}
        <div style={{ width: 290, flex: 'none', maxWidth: '100%' }} className="watch-side">
          <div className="card card-tight mb-14">
            <div className="between mb-8">
              <h3>房间成员</h3>
              <span className="tiny muted-3">{members.length} 人</span>
            </div>
            <div className="watch-members">
              {members.map((m) => (
                <div key={m.id} className="watch-member">
                  <span className="watch-member-avatar">
                    {(m.nickname || m.username || '?').slice(0, 1).toUpperCase()}
                  </span>
                  <span className="grow ellip small">{m.nickname || m.username}</span>
                  {m.role === 'host' && <Tag kind="brand">房主</Tag>}
                </div>
              ))}
              {members.length === 0 && <div className="tiny muted-3">暂无成员</div>}
            </div>
          </div>

          {/* 选集（同番剧切换集数，仅房主） */}
          <div className="card card-tight mb-14">
            <div className="between mb-8">
              <h3>选集</h3>
              <span className="tiny muted-3">{data?.siblings?.length || 0} 集</span>
            </div>
            <div style={{ maxHeight: '34vh', overflow: 'auto' }}>
              {(data?.siblings || []).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`ep${Number(s.id) === Number(ep.id) ? ' watched' : ''}`}
                  title={isHost ? `切换到第 ${formatEpisodeNo(s.ep_no)} 集` : '仅房主可以切换集数'}
                  style={{ marginBottom: 5, width: '100%' }}
                  onClick={() => switchEpisode(s.id)}
                >
                  <span className="dot" />
                  <span className="no">{formatEpisodeNo(s.ep_no)}</span>
                  <span className="grow ellip tiny muted-3">
                    {(s.version_count || 0) > 1 ? s.version_count + ' 个版本' : s.resolution || ''}
                  </span>
                </button>
              ))}
            </div>
            {data?.prev || data?.next ? (
              <div className="row-gap mt-8" style={{ gap: 8 }}>
                <Button
                  size="sm"
                  disabled={!isHost || !data?.prev}
                  onClick={() => data?.prev && switchEpisode(data.prev.id)}
                >
                  上一集
                </Button>
                <Button
                  size="sm"
                  disabled={!isHost || !data?.next}
                  onClick={() => data?.next && switchEpisode(data.next.id)}
                >
                  下一集
                </Button>
              </div>
            ) : null}
          </div>

          <div className="card card-tight">
            <div className="between mb-8">
              <h3>房间聊天</h3>
              <span className="tiny muted-3">{messages.length} 条</span>
            </div>
            <div className="watch-chat">
              {messages.map((m) => (
                <div key={m.id} className="watch-chat-line">
                  <span className="watch-chat-name">{m.user.nickname || m.user.username}：</span>
                  <span>{m.content}</span>
                </div>
              ))}
              {messages.length === 0 && <div className="tiny muted-3">还没有人发言</div>}
            </div>
            <div className="row-gap mt-8">
              <input
                className="input input-sm"
                type="text"
                maxLength={500}
                placeholder="说点什么…"
                value={chatText}
                onChange={(e) => setChatText(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && sendChat()}
              />
              <Button size="sm" variant="primary" disabled={!chatText.trim() || !wsConnected} onClick={sendChat}>
                发送
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* 评论区 */}
      <CommentSection episodeId={ep.id} />
    </div>
  )
}
