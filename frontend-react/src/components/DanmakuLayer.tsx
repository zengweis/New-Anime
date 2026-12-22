/**
 * 弹幕层 React 组件。
 *
 * 只做三件事：挂 canvas、把 props 同步给引擎、把引擎的加载结果回调出去。
 * 所有渲染逻辑都在 `engine.ts` 里 —— 组件保持无状态，重渲染不会打断动画。
 */
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { contentApi } from '../api/endpoints'
import type { DanmakuItem, DanmakuTuple } from '../api/types'
import { DanmakuEngine } from '../lib/danmaku/engine'

export interface DanmakuLayerHandle {
  /** 乐观插入一条（自己刚发的） */
  addLocal: (item: DanmakuItem) => void
  reload: () => void
}

interface Props {
  episodeId: number
  /** 用函数取 video，避免父组件 ref 赋值时机问题 */
  getVideo: () => HTMLVideoElement | null
  enabled: boolean
  opacity: number
  scale: number
  blocked: string[]
  /** 底部留给字幕的比例 */
  reserveBottom?: number
  onLoaded?: (count: number) => void
  onFail?: (message: string) => void
}

export const DanmakuLayer = forwardRef<DanmakuLayerHandle, Props>(function DanmakuLayer(
  { episodeId, getVideo, enabled, opacity, scale, blocked, reserveBottom = 0.15, onLoaded, onFail },
  ref
) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const engineRef = useRef<DanmakuEngine | null>(null)

  // 回调放 ref 里：引擎重挂载不该因为父组件传了新函数就重建
  const cbRef = useRef({ onLoaded, onFail })
  cbRef.current = { onLoaded, onFail }

  // 只在挂载时建引擎；后续变更走 updateOptions
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const engine = new DanmakuEngine(canvas, {
      getVideo,
      opacity,
      scale,
      blocked,
      reserveBottom,
      enabled,
    })
    engineRef.current = engine

    return () => {
      engine.destroy()
      engineRef.current = null
    }
    // 依赖刻意只留 getVideo：其余参数变化通过下面的 effect 同步
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 参数同步
  useEffect(() => {
    engineRef.current?.updateOptions({ enabled, opacity, scale, blocked })
  }, [enabled, opacity, scale, blocked])

  // 数据加载：换集时重新拉
  const load = useRef<() => void>(() => {})
  load.current = () => {
    contentApi
      .danmaku(episodeId)
      .then((d) => {
        const items: DanmakuItem[] = (d?.items || []).map((a: DanmakuTuple) => ({
          t: Number(a[0]) || 0,
          mode: Number(a[1]) || 1,
          color: Number(a[2]) || 0xffffff,
          size: Number(a[3]) || 0,
          text: String(a[4] ?? ''),
        }))
        engineRef.current?.setItems(items)
        cbRef.current.onLoaded?.(items.length)
      })
      .catch((e: unknown) => {
        cbRef.current.onFail?.(e instanceof Error ? e.message : '弹幕加载失败')
      })
  }

  useEffect(() => {
    load.current()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodeId])

  useImperativeHandle(ref, () => ({
    addLocal: (item) => engineRef.current?.addLocal(item),
    reload: () => load.current(),
  }))

  return <canvas ref={canvasRef} className="dm-layer" />
})
