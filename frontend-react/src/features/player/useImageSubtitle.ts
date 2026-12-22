/**
 * 图片字幕（位图字幕 PGS 渲成的透明图片）。
 *
 * 为什么不走 <track>：WebVTT 只能表达文字，表达不了图像。位图字幕做文本只能靠 OCR，
 * 而 OCR 一轨要十几分钟，片头曲/特效/画面标牌还会识别出错字。直接把原画渲成图片
 * 叠加，100% 保真，渲染一轨只要一分多钟。代价是要自己按时间切换图片、自己算位置。
 *
 * 抽成 hook 的价值：坐标换算有三个易错点（contain 黑边、DPR、窗口缩放），
 * 单独放一处比散在播放器里安全。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { subtitleAssetUrl } from '../../api/media'
import type { ImageCue, ImageManifest } from './types'

interface Args {
  episodeId: number | undefined
  getVideo: () => HTMLVideoElement | null
}

export interface ImageSubState {
  /** 当前激活的轨 index，null 表示未开启 */
  activeIndex: number | null
  /** 当前该显示的图片地址 */
  src: string
  /** 图片的绝对定位样式 */
  box: CSSProperties | null
  toggle: (trackIndex: number) => Promise<void>
  close: () => void
  loading: boolean
}

export function useImageSubtitle({ episodeId, getVideo }: Args): ImageSubState {
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const [manifest, setManifest] = useState<ImageManifest | null>(null)
  const [cue, setCue] = useState<ImageCue | null>(null)
  const [box, setBox] = useState<CSSProperties | null>(null)
  const [loading, setLoading] = useState(false)

  const rafId = useRef(0)
  const resizeObs = useRef<ResizeObserver | null>(null)
  // 放 ref 里：rAF 每帧都要读，放 state 会引入无谓的闭包重建
  const manifestRef = useRef<ImageManifest | null>(null)
  const indexRef = useRef<number | null>(null)
  const cueRef = useRef<ImageCue | null>(null)

  /** 二分找当前时刻该显示哪一屏 */
  const findCue = useCallback((cues: ImageCue[], t: number): ImageCue | null => {
    let lo = 0
    let hi = cues.length - 1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      const c = cues[mid]
      if (t < c.s) hi = mid - 1
      else if (t > c.e) lo = mid + 1
      else return c
    }
    return null
  }, [])

  /**
   * 把「源画布坐标」换算成屏幕坐标。
   * 视频是被 object-fit: contain 居中放进盒子的，所以要先算出画面实际占的矩形，
   * 再按源画布尺寸缩放 —— 直接按元素宽高算会在上下有黑边时错位。
   */
  const layout = useCallback(
    (c: ImageCue) => {
      const el = getVideo()
      const m = manifestRef.current
      if (!el || !m || !c) return

      const vw = el.videoWidth || m.width || 1920
      const vh = el.videoHeight || m.height || 1080
      const bw = el.clientWidth || 0
      const bh = el.clientHeight || 0
      if (!bw || !bh) return

      const scale = Math.min(bw / vw, bh / vh)
      const dw = vw * scale
      const dh = vh * scale
      const ox = (bw - dw) / 2
      const oy = (bh - dh) / 2
      const sx = dw / (m.width || vw)
      const sy = dh / (m.height || vh)

      setBox({
        left: Math.round(ox + c.x * sx),
        top: Math.round(oy + c.y * sy),
        width: Math.round(c.w * sx),
        height: Math.round(c.h * sy),
      })
    },
    [getVideo]
  )

  /** 预取接下来几屏：等到切屏那一刻才去下载会闪一下白 */
  const preloadAhead = useCallback(
    (cues: ImageCue[], i: number, n = 3) => {
      if (!episodeId || indexRef.current === null) return
      for (let k = i + 1; k <= Math.min(i + n, cues.length - 1); k++) {
        const img = new Image()
        img.src = subtitleAssetUrl(episodeId, indexRef.current, cues[k].f)
      }
    },
    [episodeId]
  )

  const stop = useCallback(() => {
    if (rafId.current) {
      cancelAnimationFrame(rafId.current)
      rafId.current = 0
    }
  }, [])

  const close = useCallback(() => {
    stop()
    indexRef.current = null
    cueRef.current = null
    manifestRef.current = null
    setActiveIndex(null)
    setManifest(null)
    setCue(null)
    setBox(null)
  }, [stop])

  // rAF 循环：只在有激活轨时跑
  useEffect(() => {
    if (activeIndex === null) return

    const tick = () => {
      rafId.current = requestAnimationFrame(tick)
      const el = getVideo()
      const m = manifestRef.current
      if (!el || !m) return

      const next = findCue(m.cues, el.currentTime)
      if (next === cueRef.current) return

      cueRef.current = next
      setCue(next)
      if (!next) {
        setBox(null)
        return
      }
      layout(next)
      const idx = m.cues.indexOf(next)
      preloadAhead(m.cues, idx)
    }

    rafId.current = requestAnimationFrame(tick)
    return stop
  }, [activeIndex, findCue, getVideo, layout, preloadAhead, stop])

  // 尺寸变化（窗口缩放、进全屏）会改变画面矩形，重新排版一次
  useEffect(() => {
    if (activeIndex === null) return
    const el = getVideo()
    if (!el) return

    resizeObs.current = new ResizeObserver(() => {
      if (cueRef.current) layout(cueRef.current)
    })
    resizeObs.current.observe(el)

    return () => {
      resizeObs.current?.disconnect()
      resizeObs.current = null
    }
  }, [activeIndex, getVideo, layout])

  const toggle = useCallback(
    async (trackIndex: number): Promise<void> => {
      if (!episodeId) return
      if (indexRef.current === trackIndex) {
        close()
        return
      }

      setLoading(true)
      try {
        const res = await fetch(subtitleAssetUrl(episodeId, trackIndex, 'manifest.json'))
        if (!res.ok) throw new Error('清单加载失败 ' + res.status)
        const man = (await res.json()) as ImageManifest
        if (!Array.isArray(man.cues) || !man.cues.length) throw new Error('清单里没有字幕')

        manifestRef.current = man
        indexRef.current = trackIndex
        cueRef.current = null
        setManifest(man)
        setCue(null)
        setBox(null)
        setActiveIndex(trackIndex)
      } catch (e) {
        close()
        throw e
      } finally {
        setLoading(false)
      }
    },
    [episodeId, close]
  )

  // 换集时清空
  useEffect(() => {
    close()
  }, [episodeId, close])

  return {
    activeIndex,
    src: activeIndex !== null && cue && manifest ? subtitleAssetUrl(episodeId!, activeIndex, cue.f) : '',
    box,
    toggle,
    close,
    loading,
  }
}
