/**
 * 弹幕渲染引擎（框架无关）。
 *
 * 为什么从组件里抽出来：
 *   原实现把「数据、轨道分配、绘制」全塞在一个组件里，React 的 state 与逐帧
 *   渲染混在一起，既不好测试也不会被其它播放器复用。这里引擎只做纯运算 + canvas
 *   绘制，React 只负责把 props 喂进来，接口边界非常清晰。
 *
 * 定位：与视频字节流完全无关的旁路数据 —— 直接叠在画面上的 canvas，不碰解码。
 * 与 PGS 图片字幕层是兄弟节点，靠 z-index 分层，互不干扰。
 *
 * 坐标系：画面是 object-fit: contain 放进盒子里的，所以弹幕的坐标系必须与
 * PGS 那套一致 —— 先算画面实际占的矩形，再在矩形内部分轨道。否则上下有黑边时
 * 弹幕会跑出画面。
 */
import type { DanmakuItem } from '../../api/types'

/** 滚动弹幕走完全程的秒数（业界通用值） */
const SCROLL_SEC = 8
/** 固定弹幕停留秒数 */
const FIXED_HOLD = 4
/** 小 / 中 / 大 三档基础字号，再乘用户缩放 */
const SIZE_PX = [14, 18, 22]
/** 同屏上限，超出直接丢新条（降速会让人感觉卡） */
const MAX_ONSCREEN = 200
/** 相同文本在该窗口内只显示一次 */
const DEDUP_MS = 3000

export interface EngineOptions {
  /** 取当前 video 元素（用函数而不是元素，避免挂载时机问题） */
  getVideo: () => HTMLVideoElement | null
  /** 弹幕不透明度 0.2 ~ 1 */
  opacity: number
  /** 字号缩放 0.7 ~ 1.6 */
  scale: number
  /** 屏蔽词（普通字符串，内部会转义） */
  blocked: string[]
  /** 底部留给字幕的比例 */
  reserveBottom: number
  enabled: boolean
}

interface FlightItem extends DanmakuItem {
  sizePx: number
  w: number
  x: number
  y: number
  speed: number
  track: number
}
interface ScrollTrack {
  t: number
  w: number
  speed: number
  right: number
}

interface FixedTrack {
  freeAt: number
}

export class DanmakuEngine {
  private canvas: HTMLCanvasElement
  private opts: EngineOptions

  private ctx: CanvasRenderingContext2D | null = null
  private cssW = 0
  private cssH = 0
  private dpr = 1
  private lineH = 0
  private usableH = 0

  private items: DanmakuItem[] = []
  private cursor = 0
  private active: FlightItem[] = []
  private scrollTracks: ScrollTrack[] = []
  private topTracks: FixedTrack[] = []
  private bottomTracks: FixedTrack[] = []

  private widthCache = new Map<string, number>()
  private lastSeen = new Map<string, number>()
  private blockedRe: RegExp | null = null

  private rafId = 0
  private lastT = -1
  private disposed = false

  constructor(canvas: HTMLCanvasElement, opts: EngineOptions) {
    this.canvas = canvas
    this.opts = opts
    this.rebuildBlocked()
    this.resize()
    this.rafId = requestAnimationFrame(this.frame)
  }

  // ---------------------------------------------------------------- 外部接口

  /** 整体替换数据（首次加载 / 重新拉取） */
  setItems(items: DanmakuItem[]): void {
    this.items = items
    this.resetFlight()
  }

  /** 追加一条（乐观更新：自己发的弹幕立刻可见） */
  addLocal(item: DanmakuItem): void {
    if (!item.text) return
    const at = lowerBound(this.items, item.t)
    this.items.splice(at, 0, item)
    if (at < this.cursor) this.cursor++ // 游标要跟着后移，否则会漏掉一条
    this.enqueue(item, this.nowMs())
  }

  updateOptions(patch: Partial<EngineOptions>): void {
    const scaleChanged = patch.scale !== undefined && patch.scale !== this.opts.scale
    const blockedChanged = patch.blocked !== undefined
    this.opts = { ...this.opts, ...patch }

    if (blockedChanged) this.rebuildBlocked()

    if (scaleChanged) {
      this.widthCache.clear()
      this.buildTracks()
      this.resetFlight()
    }

    if (patch.enabled === false) {
      this.active = []
      this.clear()
    } else if (patch.enabled === true) {
      this.resetFlight()
    }
  }

  /** 播放位置跳变（seek / 换集）后清空重排 */
  reset(): void {
    this.resetFlight()
  }

  destroy(): void {
    this.disposed = true
    if (this.rafId) cancelAnimationFrame(this.rafId)
    this.rafId = 0
    this.active = []
  }

  // ---------------------------------------------------------------- 内部：尺寸与轨道

  private get video(): HTMLVideoElement | null {
    return this.opts.getVideo()
  }

  private nowMs(): number {
    return (this.video?.currentTime || 0) * 1000
  }

  private resize(): void {
    const v = this.video
    if (!v) return

    const w = v.clientWidth || 0
    const h = v.clientHeight || 0
    if (!w || !h) return

    const ratio = Math.min(2, window.devicePixelRatio || 1)
    if (w === this.cssW && h === this.cssH && ratio === this.dpr) return

    this.cssW = w
    this.cssH = h
    this.dpr = ratio

    // canvas 的物理尺寸要乘 DPR，否则高清屏上字是糊的
    this.canvas.width = Math.round(w * ratio)
    this.canvas.height = Math.round(h * ratio)
    this.canvas.style.width = w + 'px'
    this.canvas.style.height = h + 'px'

    this.ctx = this.canvas.getContext('2d')
    if (!this.ctx) return
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    this.ctx.textBaseline = 'top'

    this.buildTracks()
    this.widthCache.clear()
    this.resetFlight()
  }

  private buildTracks(): void {
    this.lineH = SIZE_PX[1] * this.opts.scale * 1.35
    this.usableH = Math.max(this.lineH, this.cssH * (1 - this.opts.reserveBottom))
    const n = Math.max(1, Math.floor(this.usableH / this.lineH))

    this.scrollTracks = Array.from({ length: n }, () => ({ t: -1e9, w: 0, speed: 0, right: 0 }))
    this.topTracks = Array.from({ length: n }, () => ({ freeAt: 0 }))
    this.bottomTracks = Array.from({ length: n }, () => ({ freeAt: 0 }))
  }

  // ---------------------------------------------------------------- 内部：屏蔽词

  private rebuildBlocked(): void {
    const list = (this.opts.blocked || []).map((s) => String(s).trim()).filter(Boolean)
    if (!list.length) {
      this.blockedRe = null
      return
    }
    // 用户输入的是普通字符串，必须转义 —— 否则一个 "(" 就能让整条规则失配
    const safe = list.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    try {
      this.blockedRe = new RegExp(safe.join('|'), 'i')
    } catch {
      this.blockedRe = null
    }
  }

  // ---------------------------------------------------------------- 内部：入列与分轨

  private resetFlight(): void {
    this.active = []
    for (const t of this.scrollTracks) {
      t.t = -1e9
      t.w = 0
      t.speed = 0
      t.right = 0
    }
    for (const t of this.topTracks) t.freeAt = 0
    for (const t of this.bottomTracks) t.freeAt = 0
    this.lastSeen.clear()

    // 回看 300ms：刚飘进来的弹幕接上，更早的不补（补出来会挤成一团）
    this.cursor = lowerBound(this.items, this.nowMs() - 300)
    this.lastT = this.video?.currentTime ?? -1
  }

  private measure(text: string, sizePx: number): number {
    if (!this.ctx) return 0
    const key = sizePx + '|' + text
    const hit = this.widthCache.get(key)
    if (hit !== undefined) return hit

    this.ctx.font = `bold ${sizePx}px sans-serif`
    const w = this.ctx.measureText(text).width
    if (this.widthCache.size > 5000) this.widthCache.clear()
    this.widthCache.set(key, w)
    return w
  }

  /**
   * 滚动弹幕找轨道。
   *
   * 关键不是「有没有空位」，而是**新的会不会追上旧的**：速度 = (画布宽 + 文本宽) / 时长，
   * 所以长文本更快，后发的长弹幕会吃掉前面的短弹幕。判定用两条：
   *   ① 旧条右边缘已经离开右边界（不重叠的起点条件）
   *   ② 新条更慢，或者两者的时间差已经够旧条走完（追不上的条件）
   */
  private placeScroll(w: number, nowMs: number): number {
    const speed = (this.cssW + w) / SCROLL_SEC

    for (let i = 0; i < this.scrollTracks.length; i++) {
      const tr = this.scrollTracks[i]
      if (tr.t < -1e8) {
        this.assignScroll(tr, w, speed, nowMs)
        return i
      }

      const dt = (nowMs - tr.t) / 1000
      const rightNow = tr.right - tr.speed * dt
      if (rightNow > this.cssW) continue // ① 还没让出右边的位置

      if (tr.speed >= speed) {
        this.assignScroll(tr, w, speed, nowMs)
        return i
      }

      // ② 旧条离场时新条是否已经追上
      const need = (SCROLL_SEC * w) / (this.cssW + w)
      if (dt >= need) {
        this.assignScroll(tr, w, speed, nowMs)
        return i
      }
    }
    return -1
  }

  private assignScroll(tr: ScrollTrack, w: number, speed: number, nowMs: number): void {
    tr.t = nowMs
    tr.w = w
    tr.speed = speed
    tr.right = this.cssW + w // 入场瞬间的左边缘在 cssW，所以右边缘是 cssW + w
  }

  private enqueue(it: DanmakuItem, nowMs: number): void {
    if (this.active.length >= MAX_ONSCREEN) return
    if (this.blockedRe && this.blockedRe.test(it.text)) return

    // 同屏去重：同一句话在 3 秒内只出现一次（刷屏时画面会干净很多）
    const seen = this.lastSeen.get(it.text)
    if (seen !== undefined && nowMs - seen < DEDUP_MS) return
    this.lastSeen.set(it.text, nowMs)

    const sizePx = SIZE_PX[it.size] * this.opts.scale
    const w = this.measure(it.text, sizePx)
    const a: FlightItem = { ...it, sizePx, w, x: 0, y: 0, speed: 0, track: 0 }

    if (it.mode === 1) {
      const i = this.placeScroll(w, nowMs)
      if (i < 0) return // 轨道全满，丢掉这一条（不排队，避免延迟显示）
      a.track = i
      a.speed = (this.cssW + w) / SCROLL_SEC
    } else if (it.mode === 5) {
      const i = this.topTracks.findIndex((t) => t.freeAt <= nowMs)
      if (i < 0) return
      this.topTracks[i].freeAt = nowMs + FIXED_HOLD * 1000
      a.track = i
      a.y = i * this.lineH
    } else {
      const i = this.bottomTracks.findIndex((t) => t.freeAt <= nowMs)
      if (i < 0) return
      this.bottomTracks[i].freeAt = nowMs + FIXED_HOLD * 1000
      a.track = i
      a.y = this.usableH - (i + 1) * this.lineH
    }

    this.active.push(a)
  }

  /** 把到点的弹幕放进画面 */
  private collect(nowMs: number): void {
    while (this.cursor < this.items.length && this.items[this.cursor].t <= nowMs) {
      const it = this.items[this.cursor++]
      if (nowMs - it.t > 1200) continue // 早该飘走了，不补
      this.enqueue(it, nowMs)
    }
  }

  // ---------------------------------------------------------------- 内部：绘制

  private clear(): void {
    if (this.ctx) this.ctx.clearRect(0, 0, this.cssW, this.cssH)
  }

  private draw(a: FlightItem, x: number, y: number): void {
    const ctx = this.ctx
    if (!ctx) return
    ctx.font = `bold ${a.sizePx}px sans-serif`
    ctx.lineWidth = Math.max(2, a.sizePx / 7)
    ctx.strokeStyle = 'rgba(0,0,0,0.72)'
    ctx.strokeText(a.text, x, y)
    ctx.fillStyle = '#' + a.color.toString(16).padStart(6, '0')
    ctx.fillText(a.text, x, y)
  }

  private render(nowMs: number): void {
    if (!this.ctx) return
    this.clear()

    if (!this.opts.enabled) {
      this.active = []
      return
    }

    this.ctx.globalAlpha = Math.max(0.15, Math.min(1, this.opts.opacity))
    this.ctx.lineJoin = 'round'

    const keep: FlightItem[] = []
    for (const a of this.active) {
      const elapsed = (nowMs - a.t) / 1000
      let x: number
      let y: number

      if (a.mode === 1) {
        x = this.cssW - a.speed * elapsed
        if (x + a.w < 0) continue // 完全出屏
        y = a.track * this.lineH
      } else {
        if (elapsed > FIXED_HOLD) continue
        x = (this.cssW - a.w) / 2
        y = a.y
      }

      this.draw(a, x, y)
      keep.push(a)
    }
    this.active = keep
    this.ctx.globalAlpha = 1
  }

  private frame = (): void => {
    if (this.disposed) return
    this.rafId = requestAnimationFrame(this.frame)

    const v = this.video
    if (!v) return

    this.resize()
    if (!this.ctx || !this.cssW) return

    const t = v.currentTime || 0
    // seek 检测：时间不是小幅前进就当作跳转，清屏重排
    if (this.lastT >= 0 && (t < this.lastT - 0.5 || t > this.lastT + 2.5)) {
      this.resetFlight()
    }
    this.lastT = t

    const nowMs = t * 1000
    if (this.opts.enabled) this.collect(nowMs)
    this.render(nowMs)
  }
}

/** 二分：第一个 t >= target 的下标 */
function lowerBound(arr: DanmakuItem[], target: number): number {
  let lo = 0
  let hi = arr.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (arr[mid].t < target) lo = mid + 1
    else hi = mid
  }
  return lo
}
