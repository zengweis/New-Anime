/**
 * playsvideo 没有自带类型声明，这里只声明本项目实际用到的成员。
 * 保持最小：字段名与库源码一致，改动时这里会先报错。
 */
declare module 'playsvideo' {
  export interface EngineOptions {
    embeddedSubtitlePolicy?: 'off' | 'auto' | 'always'
  }

  export interface CodecPath {
    mode?: string
    sourceVideo?: { codec?: string }
    sourceAudio?: { codec?: string }
    outputVideo?: { codec?: string }
    outputAudio?: { codec?: string }
  }

  export interface ReadyDetail {
    codecPath?: CodecPath
    passthrough?: boolean
    totalSegments?: number
    durationSec?: number
  }

  export interface EngineErrorDetail {
    message?: string
  }

  export interface SubtitleStatusDetail {
    message?: string
  }

  export class PlaysVideoEngine extends EventTarget {
    constructor(video: HTMLVideoElement, options?: EngineOptions)
    loadUrl(url: string): void
    loadSource(source: unknown): void
    destroy(): void

    // 内部方法：用于短路内嵌字幕扫描，见 features/player/engineCompat.ts
    requestEmbeddedSubtitleTrack?: () => void
    extractEmbeddedSubtitlesFromDemux?: (
      demux: unknown,
      options?: { releaseAfterComplete?: boolean }
    ) => Promise<void>
    dispatchSubtitleStatus?: (msg: string) => void
    _sourceDemux?: unknown
    _source?: unknown

    addEventListener(
      type: 'ready',
      listener: (e: CustomEvent<ReadyDetail>) => void
    ): void
    addEventListener(
      type: 'error',
      listener: (e: CustomEvent<EngineErrorDetail>) => void
    ): void
    addEventListener(
      type: 'loading' | 'subtitle-status',
      listener: (e: CustomEvent<SubtitleStatusDetail>) => void
    ): void
    addEventListener(type: string, listener: (e: Event) => void): void
  }
}
