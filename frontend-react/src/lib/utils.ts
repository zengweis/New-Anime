import type { CSSProperties } from 'react'

/** 类名拼接：过滤假值后 join */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

/** 剪辑板写入，带降级 */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    document.body.removeChild(ta)
  }
}

/** 稳定的伪随机样式（许愿墙星星用，避免每次渲染跳动） */
export function stableStarStyle(index: number): CSSProperties {
  const seed = (index * 2654435761) % 1000
  return {
    left: (seed % 100) + '%',
    top: ((index * 73) % 100) + '%',
    width: 1 + (seed % 3) + 'px',
    height: 1 + (seed % 3) + 'px',
    animationDelay: (seed % 40) / 10 + 's',
    animationDuration: 2 + (seed % 30) / 10 + 's',
  }
}
