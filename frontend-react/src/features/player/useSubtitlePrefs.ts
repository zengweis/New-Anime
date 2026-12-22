/**
 * 字幕显示偏好（纯客户端）。
 *
 * 独立成模块而不是塞进弹幕偏好里：两者是完全不同的观感对象
 * （弹幕画在 canvas，字幕由浏览器画在 <video> 上），混在一起会让依赖关系变乱。
 *
 * 为什么字号是「倍率」而不是「px」：
 *   后端已经把 ASS 的字号翻译成了 VTT 样式（比如 72px），每部番的原始字号不同，
 *   直接给绝对值会破坏字幕组的设计意图。倍率只做等比缩放，保留原始比例关系。
 *
 * 为什么必须有「字体」选项：
 *   ASS 里的字体名大多是字幕组的**混淆字体名**（如 50YHBOTI / Y40E0S1W），
 *   本机几乎不可能装上，浏览器只能 fallback 到系统默认字体（很丑）。
 *   所以让用户自己选一套可用的中文字体，比还原一个不存在的字体名有意义得多。
 *
 * 字重是「全局覆盖」而不是逐条样式：
 *   字幕组对每一条 cue 的设计意图各不相同（正文常规、注释细体等），但用户想
 *   统一调粗细时，逐条保留反而不符合预期。这个滑块是显式的全局意愿。
 *   （描边不做开关：始终按原片保留，去掉全局覆盖的复杂度。）
 */
import { useEffect, useMemo, useState } from 'react'
import { safeStore } from '../../api/token'

const LS_SCALE = 'anime_sub_scale'
const LS_FONT = 'anime_sub_font'
const LS_WEIGHT = 'anime_sub_weight'

/** 倍率范围：0.6x ~ 2.0x。低于 0.6 在手机上看不清，高于 2 会挡住大半个画面 */
export const SUB_SCALE_MIN = 0.6
export const SUB_SCALE_MAX = 2.0

/** 字体下拉的选项顺序 */
export const SUB_FONT_OPTIONS = [
  { value: 'sans', label: '黑体（推荐）' },
  { value: 'serif', label: '宋体' },
  { value: 'kai', label: '楷体' },
  { value: 'fangsong', label: '仿宋' },
  { value: 'yuan', label: '圆体' },
  { value: 'lisu', label: '隶书' },
  { value: 'dengxian', label: '等线' },
  { value: 'system', label: '系统默认' },
  { value: 'original', label: '原片字体' },
] as const

export type SubFont = (typeof SUB_FONT_OPTIONS)[number]['value']

export const DEFAULT_SUB_FONT: SubFont = 'sans'

/** 字重滑块：100（极细）~ 900（极粗），步进 100（与 CSS 的 9 档字重对齐） */
export const SUB_WEIGHT_MIN = 100
export const SUB_WEIGHT_MAX = 900
export const SUB_WEIGHT_STEP = 100

/**
 * 字重值。`null` 表示「跟随原片」——不向 cue 注入 font-weight，
 * 保留字幕组按每条 cue 设计的粗细（ASS 的 \b1 等）。
 */
export type SubWeight = number | null
export const DEFAULT_SUB_WEIGHT: SubWeight = null


/**
 * 每种字体选项对应的 CSS font-family 栈。
 *
 * 顺序按「macOS → Windows → Linux → 兜底」排：同一个值在不同系统上都能落到
 * 一款像样的字体，不会因为首选字体缺失就直接掉到浏览器默认（那正是当前难看的原因）。
 */
export const SUB_FONT_STACKS: Record<SubFont, string> = {
  sans:
    '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", "Hiragino Sans GB", "WenQuanYi Micro Hei", sans-serif',
  serif: '"Songti SC", "SimSun", "Noto Serif CJK SC", "Source Han Serif SC", serif',
  kai: '"Kaiti SC", "KaiTi", "STKaiti", "AR PL UKai CN", serif',
  fangsong:
    '"FangSong", "STFangsong", "FangSong_GB2312", "Noto Serif CJK SC", "Source Han Serif SC", serif',
  yuan: '"Yuanti SC", "YouYuan", "Microsoft YaHei", "PingFang SC", sans-serif',
  lisu: '"LiSu", "STLiti", "Baoli SC", "Kaiti SC", "STKaiti", serif',
  dengxian: '"DengXian", "等线", "Microsoft YaHei Light", "Microsoft YaHei", "PingFang SC", sans-serif',
  system: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  // 原片字体：由 useCueStyles 在原始 font-family 后面追加兜底栈，这里留空表示「不替换」
  original: '',
}

function isSubFont(v: string): v is SubFont {
  return SUB_FONT_OPTIONS.some((o) => o.value === v)
}

/** 兼容旧版 localStorage（'normal' / 'light' / 'bold'）与空串（= 跟随原片） */
function parseSubWeight(raw: string): SubWeight {
  if (raw === '' || raw === 'normal' || raw === 'original') return null
  if (raw === 'light') return 300
  if (raw === 'bold') return 700
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? clampWeight(n) : null
}

function clampWeight(n: number): number {
  const v = Math.round(n / SUB_WEIGHT_STEP) * SUB_WEIGHT_STEP
  return Math.min(SUB_WEIGHT_MAX, Math.max(SUB_WEIGHT_MIN, v))
}


export interface SubtitlePrefs {
  scale: number
  font: SubFont
  weight: SubWeight
  setScale: (v: number) => void
  setFont: (v: string) => void
  setWeight: (v: SubWeight) => void
  reset: () => void
  /** 是否有任何一项偏离默认值（用于决定是否显示「重置」按钮） */
  isDirty: boolean
}

function clampScale(n: number): number {
  if (!Number.isFinite(n)) return 1
  return Math.min(SUB_SCALE_MAX, Math.max(SUB_SCALE_MIN, n))
}

export function useSubtitlePrefs(): SubtitlePrefs {
  const [scale, setScaleState] = useState(() => {
    const raw = safeStore.get(LS_SCALE, '1')
    const n = Number(raw)
    return raw !== '' && Number.isFinite(n) ? clampScale(n) : 1
  })
  const [font, setFontState] = useState<SubFont>(() => {
    const raw = safeStore.get(LS_FONT, DEFAULT_SUB_FONT)
    return isSubFont(raw) ? raw : DEFAULT_SUB_FONT
  })
  const [weight, setWeightState] = useState<SubWeight>(() =>
    parseSubWeight(safeStore.get(LS_WEIGHT, ''))
  )

  // 每项变化就落盘，调用方不用管
  useEffect(() => safeStore.set(LS_SCALE, String(scale)), [scale])
  useEffect(() => safeStore.set(LS_FONT, font), [font])
  useEffect(() => safeStore.set(LS_WEIGHT, weight === null ? '' : String(weight)), [weight])


  const isDirty =
    scale !== 1 ||
    font !== DEFAULT_SUB_FONT ||
    weight !== DEFAULT_SUB_WEIGHT

  return useMemo(
    () => ({
      scale,
      font,
      weight,
      isDirty,
      setScale: (v: number) => setScaleState(clampScale(v)),
      setFont: (v: string) => {
        if (isSubFont(v)) setFontState(v)
      },
      setWeight: (v: SubWeight) => setWeightState(v === null ? null : clampWeight(v)),
      reset: () => {
        setScaleState(1)
        setFontState(DEFAULT_SUB_FONT)
        setWeightState(DEFAULT_SUB_WEIGHT)
      },
    }),
    [scale, font, weight, isDirty]
  )
}