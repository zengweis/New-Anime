/**
 * 媒体资源地址（视频流 / 字幕 / 图片字幕）。
 *
 * 这三类都由浏览器自发发起请求（<video src> / <track src> / <img> / fetch），
 * 带不上 Authorization 头，所以令牌只能走 query —— 这一点和 `http` 不同。
 */
import { getMediaToken } from './token'

/** 视频流地址；download=true 时让后端带上 attachment 语义 */
export function streamUrl(episodeId: number, download = false): string {
  const t = getMediaToken()
  return `/stream/${episodeId}?token=${encodeURIComponent(t)}${download ? '&dl=1' : ''}`
}

/** 文本字幕 WebVTT 地址 */
export function subtitleUrl(episodeId: number, trackIndex: number): string {
  const t = getMediaToken()
  return `/subtitle/${episodeId}/${trackIndex}.vtt?token=${encodeURIComponent(t)}`
}

/** 图片字幕资源（manifest.json 或某一屏图片） */
export function subtitleAssetUrl(episodeId: number, trackIndex: number, file: string): string {
  const t = getMediaToken()
  const q = new URLSearchParams({ token: t })
  return `/subtitle/${episodeId}/${trackIndex}/${encodeURIComponent(file)}?${q.toString()}`
}
