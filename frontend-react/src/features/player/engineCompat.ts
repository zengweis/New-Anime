/**
 * playsvideo 引擎接入。
 *
 * 这个文件只解决一件事：**怎么让引擎别去扫内嵌字幕**。
 *
 * 背景：playsvideo 没有提供真正关闭「内嵌字幕扫描」的开关。
 * EngineOptions.embeddedSubtitlePolicy 只决定要不要自动选中；真正的提取是
 * 无条件 fire-and-forget 的，而且分两条路径、两个不同的入口：
 *   - loadUrl（Worker 路径，我们走的就是这条）→ requestEmbeddedSubtitleTrack()
 *   - loadSource（主线程路径）              → extractEmbeddedSubtitlesFromDemux()
 * 实测那趟按约 1.26x 实时扫全片，一集 23 分钟要等约 19 分钟；同样的字幕
 * 服务端 0.5 秒就抽好了，所以这里在实例上把两个入口都短路掉。
 *
 * 库升级若改了方法名，这里会静默失效——只退化成「多等一会儿 + 多一份重复轨」，不影响播放。
 */

/** 引擎未导出的内部方法，这里只声明我们用到的那几个 */
interface EngineLike {
  requestEmbeddedSubtitleTrack?: () => void
  extractEmbeddedSubtitlesFromDemux?: (
    demux: unknown,
    options?: { releaseAfterComplete?: boolean }
  ) => Promise<void>
  dispatchSubtitleStatus?: (msg: string) => void
  _sourceDemux?: unknown
  _source?: unknown
}

/** 命中这些状态文案说明引擎在扫内嵌字幕，没必要让用户看到它卡在那里 */
const EMBEDDED_CHATTER = /^(Extracting \d+ subtitle track|No embedded subtitles|Subtitle track \d+:)/i

export function disableEmbeddedSubtitleScan(engine: EngineLike): void {
  // Worker 路径的闸门
  if (typeof engine.requestEmbeddedSubtitleTrack === 'function') {
    engine.requestEmbeddedSubtitleTrack = () => {}
  }

  if (typeof engine.extractEmbeddedSubtitlesFromDemux === 'function') {
    engine.extractEmbeddedSubtitlesFromDemux = (demux, options) => {
      // 保持库原本的释放语义，避免 passthrough 分支残留 demux
      if (options?.releaseAfterComplete && engine._sourceDemux === demux) {
        try {
          ;(demux as { dispose: () => void }).dispose()
          engine._sourceDemux = null
          engine._source = null
        } catch {
          /* 释放失败不影响播放 */
        }
      }
      return Promise.resolve()
    }
  }

  // 既然我们主动不扫了，就别再往外报「正在提取 N 条字幕轨」这种会卡住的状态文案
  const original = engine.dispatchSubtitleStatus?.bind(engine)
  if (original) {
    engine.dispatchSubtitleStatus = (msg: string) => {
      if (typeof msg === 'string' && EMBEDDED_CHATTER.test(msg)) return
      original(msg)
    }
  }
}

/** 浏览器是否具备 HEVC 硬解能力：Chrome / Edge 有，Firefox 与 Chromium 内核没有 */
export function isHevcCapable(): boolean {
  try {
    if (typeof MediaSource === 'undefined' || typeof MediaSource.isTypeSupported !== 'function') {
      return false
    }
    return (
      MediaSource.isTypeSupported('video/mp4;codecs="hvc1.2.4.L123.B0"') ||
      MediaSource.isTypeSupported('video/mp4;codecs="hev1.2.4.L123.B0"')
    )
  } catch {
    return false
  }
}
