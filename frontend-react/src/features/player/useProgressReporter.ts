/**
 * 播放进度上报。
 *
 * 三道保险（与原实现一致，缺一不可）：
 *   ① 每 10 秒定时上报一次（用于「继续观看」的实时性）
 *   ② 页面隐藏 / 关闭时用 sendBeacon 补一枪（浏览器不保证 await 能完成）
 *   ③ 卸载时同步上报一次（路由跳转的情况）
 */
import { useCallback, useEffect, useRef } from 'react'
import { meApi } from '../../api/endpoints'
import { getToken } from '../../api/token'

const REPORT_INTERVAL_MS = 10_000

export function useProgressReporter(
  episodeId: number | undefined,
  getVideo: () => HTMLVideoElement | null,
  enabled = true
) {
  const lastPosition = useRef(0)

  const report = useCallback(
    (force = false) => {
      if (!enabled) return
      const v = getVideo()
      if (!v || !episodeId) return

      const pos = Math.floor(v.currentTime || 0)
      const dur = Math.floor(v.duration || 0)
      if (!Number.isFinite(dur)) return
      if (!force && pos < 3) return
      // 位置没动就不必发（暂停时定时器仍在跑）
      if (!force && pos === lastPosition.current) return
      lastPosition.current = pos

      meApi.reportProgress(episodeId, pos, dur).catch(() => {
        /* 上报失败绝不影响播放 */
      })
    },
    [episodeId, getVideo, enabled]
  )

  const beacon = useCallback(() => {
    if (!enabled) return
    const v = getVideo()
    if (!v || !episodeId) return

    const dur = Math.floor(v.duration || 0)
    if (!Number.isFinite(dur) || dur <= 0) return

    const payload = JSON.stringify({
      episode_id: episodeId,
      position_sec: Math.floor(v.currentTime || 0),
      duration_sec: dur,
    })
    navigator.sendBeacon(
      `/api/me/progress?token=${encodeURIComponent(getToken())}`,
      new Blob([payload], { type: 'application/json' })
    )
  }, [episodeId, getVideo, enabled])

  useEffect(() => {
    const timer = window.setInterval(() => report(false), REPORT_INTERVAL_MS)

    const onHide = () => {
      if (document.visibilityState === 'hidden') beacon()
    }

    window.addEventListener('beforeunload', beacon)
    document.addEventListener('visibilitychange', onHide)

    return () => {
      window.clearInterval(timer)
      window.removeEventListener('beforeunload', beacon)
      document.removeEventListener('visibilitychange', onHide)
      report(true)
    }
  }, [report, beacon])

  return { report, beacon }
}
