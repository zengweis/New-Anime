/**
 * 播放器公共类型与常量。
 */

import type { EpisodeDetail, PlaybackPlan, SubtitleTrack } from '../../api/types'

/** 引擎解封装后的管线信息（playsvideo 的 ready 事件里给） */
export interface PipelineInfo {
  mode: string
  passthrough: boolean
  vcodec: string
  acodec: string
  segments: number
  duration: number
}

/** 图片字幕清单里的一屏 */
export interface ImageCue {
  /** 开始秒 */
  s: number
  /** 结束秒 */
  e: number
  /** x / y / w / h：源画布坐标 */
  x: number
  y: number
  w: number
  h: number
  /** 图片文件名 */
  f: string
}

export interface ImageManifest {
  width: number
  height: number
  cues: ImageCue[]
}

export interface VersionOption {
  id: number
  label: string
  title?: string | null
}

export type { EpisodeDetail, PlaybackPlan, SubtitleTrack }
