/**
 * 把 WebVTT 里的 STYLE 块注入成 `video::cue(...)` 规则。
 *
 * 为什么需要这一步：
 *   服务端把 ASS 的字体/颜色/描边/字号翻译成了 VTT 的 `STYLE` + `<c.sN>` 类，
 *   这是 WebVTT 规范内表达字幕样式的标准做法。但浏览器对 VTT 内部 STYLE 块的
 *   支持并不一致（Chrome 至今不应用），而 `::cue(.cls)` 是各浏览器都认的。
 *   所以把 VTT 里的 `.s0 { ... }` 改写成 `video::cue(.s0) { ... }` 注入文档即可。
 *
 * 字号的两层换算：
 *   1) 响应式：后端按 1080p 基准算出 px（如 72px）。::cue 的 px 是**绝对 CSS px**，
 *      不会随播放器变小而缩小 —— 窄窗口下字幕会顶满整屏。所以按
 *      `实际显示宽度 / 1920` 折算，在任何窗口尺寸下都保持原片比例。
 *   2) 用户倍率：在此基础上再乘用户设置的倍率（0.6x ~ 2x）。
 *
 * 生命周期：
 *   - <track> 是异步挂载/异步加载的，用有限轮询等它出现（最多 6 秒，与字幕同步一致）
 *   - 原始 CSS 按 src 缓存，倍率/窗口变化时只重算不重拉
 *   - 监听窗口 resize，重新换算（播放器宽度随之变化）
 *   - 卸载 / 切换剧集时移除注入的 <style>，避免不同集样式互相污染
 */
import { useEffect } from 'react'
import { SUB_FONT_STACKS } from './useSubtitlePrefs'
import type { SubFont, SubWeight } from './useSubtitlePrefs'

/** 后端把 ASS 字号折算到的基准画布宽度（见 SubtitleService::cssForStyle） */
const BASE_VIDEO_WIDTH = 1920

/** 从 VTT 文本里抽出 STYLE 块内的 CSS 规则原文 */
function extractCss(vtt: string): string {
  const lines = vtt.split(/\r?\n/)
  const out: string[] = []
  let inStyle = false
  for (const line of lines) {
    const t = line.trim()
    if (!inStyle) {
      if (t === 'STYLE') inStyle = true
      continue
    }
    if (t === '') {
      if (out.length) break
      continue
    }
    // 有些导出不留空行，遇到时间轴就说明 STYLE 块结束了
    if (t.includes('-->')) break
    out.push(line)
  }
  return out.join('\n').trim()
}

/** 把 `.s0 { ... }` 改写为 `video::cue(.s0) { ... }`（样式体原样保留） */
function toCueRules(css: string): string {
  const rules: string[] = []
  // ????? cue?VTT ? <c.sN> ??????? <rt>/<b>/<i> ????
  // ?? .sN ???????Safari ??????? ::cue(.sN) ???????
  rules.push(
    'video::cue, ::cue, video::cue(b), video::cue(i), video::cue(u), video::cue(rt) { ' +
      'background: transparent !important; background-color: transparent !important; background-image: none !important; }'
  )
  const re = /([^{}]+)\{([^{}]*)\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(css)) !== null) {
    const sel = m[1].trim()
    const body = m[2].trim()
    if (!sel || !body) continue
    // ?? VTT STYLE ???????????????? UA ?????????
    const safeBody = `${body}; background: transparent !important; background-color: transparent !important; background-image: none !important`
    if (/^\.[A-Za-z0-9_-]+$/.test(sel)) {
      rules.push(`video::cue(${sel}) { ${safeBody} }`)
    } else {
      rules.push(`video::cue { ${safeBody} }`)
    }
  }
  return rules.join('\n')
}

/**
 * 把 CSS 里所有 `font-size: Npx` 按 `k` 倍缩放。
 *
 * 只处理 px 单位：后端产出的一定是 px。其它单位（em/%）不动，
 * 避免把浏览器默认的字号基准也乘进去。
 */
export function scaleFontSizes(css: string, k: number): string {
  if (!Number.isFinite(k) || k === 1) return css
  return css.replace(/font-size:\s*([\d.]+)px/gi, (_all, num: string) => {
    const px = Math.round(Number(num) * k * 10) / 10
    return `font-size: ${px}px`
  })
}

/**
 * 用用户选定的字体覆盖 CSS 里所有 `font-family`。
 *
 * 为什么必须要有这个开关：ASS 里的字体名大多是字幕组的**混淆字体名**
 * （如 50YHBOTI / Y40E0S1W），本机几乎不可能装上，直接保留只会落到
 * 浏览器默认字体（观感很差）。
 *
 * 选「原片字体」时不整体替换，而是在原名后追加通用中文兜底栈：
 * 若用户碰巧装了原字体就用原字体，没装则落到一款可用的中文字体。
 */
export function overrideFontFamily(css: string, font: SubFont): string {
  const stack = SUB_FONT_STACKS[font] ?? ''
  return css.replace(/font-family:\s*([^;}\r\n]+)/gi, (_all, orig: string) => {
    const raw = orig.trim()
    if (font !== 'original' && stack) {
      return `font-family: ${stack}`
    }
    // 原片字体：保留原名 + 通用兜底
    return `font-family: ${raw}, ${SUB_FONT_STACKS.sans}`
  })
}

/** 对每条 `video::cue(.sN) { ... }` 的样式体做变换 */
function mapRuleBodies(css: string, fn: (body: string) => string): string {
  return css.replace(
    /(video::cue(?:\([^)]*\))?\s*\{)([^{}]*)(\})/g,
    (_all: string, head: string, body: string, tail: string) => head + fn(body) + tail
  )
}

/**
 * 覆盖所有 cue 的 font-weight。
 *
 * `null`（跟随原片）＝ 不覆盖，保留字幕组给每条 cue 设计的粗细；
 * 具体数值（100~900）＝ 用户显式的全局意愿，覆盖掉原片设计。
 *
 * 浏览器会把不可用的档位（比如某字体没有 300）就近落到最近的一档，
 * 所以这里不需要做可用性探测。
 */
export function overrideFontWeight(css: string, weight: SubWeight): string {
  if (weight === null) return css
  const value = weight
  return mapRuleBodies(css, (body) => {
    const stripped = body.replace(/font-weight:\s*[^;}]*;?\s*/gi, '').replace(/;+\s*$/, '').trim()
    return stripped ? `${stripped}; font-weight: ${value}` : `font-weight: ${value}`
  })
}


/**
 * @param getVideo 取当前 <video>（ref 首次渲染为 null，所以传函数而不是元素）
 * @param episodeId 剧集 id，变化时重注入
 * @param trackCount 已就绪的服务端文本轨数量，变化时重扫（<track> 是异步挂上的）
 * @param scale 用户设置的字号倍率
 * @param font 用户选择的字体
 * @param weight 用户设置的字重
 */
export function useCueStyles(
  getVideo: () => HTMLVideoElement | null,
  episodeId: number | undefined,
  trackCount: number,
  scale = 1,
  font: SubFont = 'sans',
  weight: SubWeight = null
) {
  useEffect(() => {
    if (!episodeId || trackCount <= 0) return

    const styleEl = document.createElement('style')
    styleEl.dataset.cueStyles = String(episodeId)
    document.head.appendChild(styleEl)

    // 缓存「未缩放」的原始规则，倍率/尺寸变化时只重算不重拉
    const cache = new Map<string, string>()
    let raw = ''
    let cancelled = false
    let tries = 0
    let timer = 0

    async function loadOne(src: string): Promise<string> {
      const hit = cache.get(src)
      if (hit !== undefined) return hit
      const res = await fetch(src, { credentials: 'same-origin' })
      if (!res.ok) return ''
      const text = await res.text()
      const css = toCueRules(extractCss(text))
      cache.set(src, css)
      return css
    }

    async function collect(): Promise<string> {
      const list = getVideo()?.querySelectorAll('track') ?? []
      const chunks: string[] = []
      for (const tr of Array.from(list)) {
        const src = tr.getAttribute('src')
        if (!src) continue
        try {
          const css = await loadOne(src)
          if (css) chunks.push(css)
        } catch {
          /* 取不到样式不影响字幕本身 */
        }
      }
      return chunks.join('\n')
    }

    /** 按当前播放器宽度 + 用户偏好重算并写入 */
    function apply() {
      if (!raw) return
      const w = getVideo()?.clientWidth || BASE_VIDEO_WIDTH
      // 视频宽度对基准宽度的比例；夹在合理区间，避免极端尺寸把字号推到离谱
      const fit = Math.min(1.4, Math.max(0.35, w / BASE_VIDEO_WIDTH))
      let css = scaleFontSizes(raw, fit * scale)
      css = overrideFontFamily(css, font)
      css = overrideFontWeight(css, weight)
      styleEl.textContent = css
    }

    async function tick() {
      if (cancelled) return
      const n = getVideo()?.querySelectorAll('track').length ?? 0
      if (n < trackCount && tries < 12) {
        tries++
        timer = window.setTimeout(tick, 500)
        return
      }
      raw = await collect()
      if (cancelled) return
      apply()
    }

    void tick()

    // 窗口尺寸变化 → 播放器宽度变化 → 重新换算
    window.addEventListener('resize', apply)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
      window.removeEventListener('resize', apply)
      styleEl.remove()
    }
  }, [episodeId, trackCount, getVideo, scale, font, weight])
}