/**
 * 格式化与时序工具。
 *
 * 全部是纯函数，不依赖任何框架，可单独测试。
 */

/** 字节数 → 人类可读（1.2 MB） */
export function formatSize(bytes: number | null | undefined): string {
  const b = Number(bytes) || 0
  if (b <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(units.length - 1, Math.floor(Math.log(b) / Math.log(1024)))
  const v = b / Math.pow(1024, i)
  return (v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)) + ' ' + units[i]
}

/** 秒 → 1:23:45 / 3:45 */
export function formatDuration(sec: number | null | undefined): string {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = s % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(ss)}` : `${m}:${pad(ss)}`
}

/** 秒 → 00:00（播放器控制条用的纯分秒格式） */
export function formatClock(sec: number | null | undefined): string {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  const m = Math.floor(s / 60)
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/** 毫秒 → 00:00（弹幕时间轴） */
export function formatDanmakuClock(ms: number | null | undefined): string {
  const s = Math.max(0, Math.floor(Number(ms) / 1000))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

function formatAgo(ms: number): string {
  const diff = (Date.now() - ms) / 1000
  if (diff < 60) return '刚刚'
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)} 天前`

  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 数据库时间字符串 → 相对时间 / 绝对日期 */
export function formatTime(value: string | null | undefined): string {
  if (!value) return '-'
  const d = new Date(String(value).replace(' ', 'T'))
  if (Number.isNaN(d.getTime())) return String(value)
  return formatAgo(d.getTime())
}

/**
 * Unix 秒 → 相对时间。
 * 与 formatTime 同一套展示规则，但直接基于时间戳计算，避免把 UTC 字符串
 * 当本地时间解析造成 8 小时偏移（qBittorrent 的 added_on 是 epoch 秒）。
 */
export function formatUnixTime(unixSec: number | null | undefined): string {
  const n = Number(unixSec)
  if (!Number.isFinite(n) || n <= 0) return '-'
  return formatAgo(n * 1000)
}

/**
 * 数据库时间字符串 → 绝对日期（YYYY-MM-DD）。
 *
 * 为什么单独一个：`formatTime` 把 7 天内的时间转成「8 小时前」这类相对说法，
 * 用在「注册于」这种一次性的事实上很怪 —— 用户想知道的是哪一天注册的。
 */
export function formatDate(value: string | null | undefined): string {
  if (!value) return '-'
  const d = new Date(String(value).replace(' ', 'T'))
  if (Number.isNaN(d.getTime())) return String(value)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 集号显示：3 → 03，3.5 → 3.5，0 → 合集 */
export function formatEpisodeNo(epNo: number | null | undefined): string {
  const n = Number(epNo)
  if (!n || n <= 0) return '合集'
  return Number.isInteger(n) ? String(n).padStart(2, '0') : n.toFixed(1)
}

/** 季度编号 → 中文 */
export const SEASON_CN: Record<number, string> = {
  0: '冬',
  1: '春',
  2: '夏',
  3: '秋',
  4: '冬',
}

/**
 * 未填写个性签名时显示的默认文案。
 *
 * 抽成常量而不是各处写死：主页展示与设置页提示都要用到它，
 * 写两遍就容易改一处漏一处。
 */
export const DEFAULT_SIGNATURE = '你所热爱的，就是你的生活'

export const SEASON_OPTIONS = [
  { value: 1, label: '春' },
  { value: 2, label: '夏' },
  { value: 3, label: '秋' },
  { value: 4, label: '冬' },
]
