/**
 * 字幕准备。
 *
 * 字幕只有服务端一条路。原因：让前端解封装引擎自己去扫 mkv 里的内嵌字幕轨
 * 实测约 1.26x 实时，一集 23 分钟的片要等约 19 分钟——等于看完才出字幕。
 * 服务端 ffmpeg 只解封装不解视频码，实测 0.48 秒，抽完缓存下来，
 * 之后每次播放都是直接拉一个几十 KB 的 VTT。
 *
 * 设计要点：入参全部走 ref，`prepare` 用 useCallback([]) 保持恒定引用。
 * 否则调用方每次渲染传进来的新数组会让 effect 反复触发，进而 setState → 再渲染 → 死循环。
 */
import { useCallback, useRef, useState } from 'react'
import { contentApi } from '../../api/endpoints'
import type { SubtitleTrack } from '../../api/types'

interface Args {
  episodeId: number | undefined
  /** 服务端已有的字幕轨（来自 /api/episodes/{id}） */
  initialTracks: SubtitleTrack[]
  /** 服务端记录的最后一次抽取时间 */
  extractedAt?: string | null
  /** 内嵌字幕轨数量 */
  embeddedCount: number
  /** 服务端记录的抽取错误 */
  initialError?: string | null
  /** 是否允许触发服务端抽取（游客 false） */
  canExtract?: boolean
}

export function useSubtitles(args: Args) {
  const [tracks, setTracks] = useState<SubtitleTrack[]>(args.initialTracks)
  const [note, setNote] = useState<string>(args.initialError || '')
  const [preparing, setPreparing] = useState(false)

  // 每次渲染刷新，但不会引起 prepare 的身份变化
  const latest = useRef(args)
  latest.current = args

  /** 记录「这一集是否已经判断过」，避免重复触发抽取 */
  const checkedFor = useRef<number | null>(null)

  const prepare = useCallback(async () => {
    const { episodeId, initialTracks, extractedAt, embeddedCount, initialError, canExtract } = latest.current
    if (!episodeId) return

    setTracks(initialTracks)
    setNote(initialError || '')

    if (checkedFor.current === episodeId) return

    // 游客不触发服务端字幕抽取（接口要求登录）
    if (canExtract === false) {
      checkedFor.current = episodeId
      return
    }

    // 已有轨，或服务端明确尝试过（含「确认无字幕」「位图字幕不可转」）——都不用再抽
    if (initialTracks.length || extractedAt) {
      checkedFor.current = episodeId
      return
    }
    // 连内嵌字幕轨都没有，抽也抽不出东西
    if (embeddedCount <= 0) {
      checkedFor.current = episodeId
      return
    }

    checkedFor.current = episodeId
    setPreparing(true)
    try {
      const r = await contentApi.extractSubtitles(episodeId)
      if (Array.isArray(r?.tracks) && r.tracks.length) setTracks(r.tracks)
      if (r?.error) setNote(r.error)
    } catch {
      /* 抽取失败不该挡住看片，静默降级 */
    }
    setPreparing(false)
  }, [])

  return { tracks, note, preparing, prepare }
}
