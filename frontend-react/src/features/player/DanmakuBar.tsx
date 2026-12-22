/**
 * 弹幕偏好与设置面板。
 *
 * 所有这些开关都是纯客户端的（弹幕本身不参与服务端任何决策），
 * 所以只存 localStorage，不上报后端 —— 与原实现保持一致。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { safeStore } from '../../api/token'
import { Button, Field } from '../../components/ui'

const LS_ON = 'anime_dm_on'
const LS_OPACITY = 'anime_dm_opacity'
const LS_SCALE = 'anime_dm_scale'
const LS_COLOR = 'anime_dm_send_color'
const LS_MODE = 'anime_dm_send_mode'
const LS_BLOCKED = 'anime_dm_blocked'

export const SEND_MODES = [
  { mode: 1, label: '滚动' },
  { mode: 5, label: '居中上方' },
  { mode: 4, label: '居中下方' },
]

export interface DanmakuPrefs {
  enabled: boolean
  opacity: number
  scale: number
  sendColor: string
  sendMode: number
  blocked: string[]
  blockedText: string

  setEnabled: (v: boolean) => void
  setOpacity: (v: number) => void
  setScale: (v: number) => void
  setSendColor: (v: string) => void
  setSendMode: (v: number) => void
  setBlockedText: (v: string) => void
  /** 把 blockedText 解析成 blocked 并落盘 */
  applyBlocked: () => number
}

export function useDanmakuPrefs(): DanmakuPrefs {
  const [enabled, setEnabledState] = useState(() => safeStore.get(LS_ON, '1') !== '0')
  const [opacity, setOpacityState] = useState(() => {
    const n = Number(safeStore.get(LS_OPACITY, '0.9'))
    return Number.isFinite(n) && n > 0 ? Math.min(1, Math.max(0.2, n)) : 0.9
  })
  const [scale, setScaleState] = useState(() => {
    const n = Number(safeStore.get(LS_SCALE, '1'))
    return Number.isFinite(n) && n > 0 ? Math.min(1.6, Math.max(0.7, n)) : 1
  })
  const [sendColor, setSendColorState] = useState(() => {
    const v = safeStore.get(LS_COLOR, '#ffffff')
    return /^#[0-9a-f]{6}$/i.test(v) ? v : '#ffffff'
  })
  const [sendMode, setSendModeState] = useState(() => {
    const n = Number(safeStore.get(LS_MODE, '1'))
    return [1, 5, 4].includes(n) ? n : 1
  })

  const [blockedText, setBlockedTextState] = useState(() => safeStore.get(LS_BLOCKED, ''))
  const [blocked, setBlocked] = useState<string[]>(() =>
    safeStore
      .get(LS_BLOCKED, '')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
  )

  // 每项变化就落盘，不用调用方操心
  useEffect(() => safeStore.set(LS_ON, enabled ? '1' : '0'), [enabled])
  useEffect(() => safeStore.set(LS_OPACITY, String(opacity)), [opacity])
  useEffect(() => safeStore.set(LS_SCALE, String(scale)), [scale])
  useEffect(() => safeStore.set(LS_COLOR, sendColor), [sendColor])
  useEffect(() => safeStore.set(LS_MODE, String(sendMode)), [sendMode])

  const applyBlocked = useCallback(() => {
    const list = blockedText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
    setBlocked(list)
    safeStore.set(LS_BLOCKED, blockedText)
    return list.length
  }, [blockedText])

  return useMemo(
    () => ({
      enabled,
      opacity,
      scale,
      sendColor,
      sendMode,
      blocked,
      blockedText,
      setEnabled: setEnabledState,
      setOpacity: setOpacityState,
      setScale: setScaleState,
      setSendColor: setSendColorState,
      setSendMode: setSendModeState,
      setBlockedText: setBlockedTextState,
      applyBlocked,
    }),
    [enabled, opacity, scale, sendColor, sendMode, blocked, blockedText, applyBlocked]
  )
}

export function DanmakuSettings({ prefs }: { prefs: DanmakuPrefs }) {
  const [applied, setApplied] = useState<number | null>(null)

  return (
    <div className="dm-cfg mt-8">
      <div className="dm-send-style">
        <div className="dm-send-field">
          <label className="label" htmlFor="dm-send-color">
            字体颜色
          </label>
          <div className="dm-send-color-row">
            <input
              id="dm-send-color"
              type="color"
              value={prefs.sendColor}
              onChange={(e) => prefs.setSendColor(e.target.value)}
            />
            <span className="tiny muted-3">{prefs.sendColor.toUpperCase()}</span>
          </div>
        </div>

        <div className="dm-send-field">
          <label className="label">发送位置</label>
          <div className="dm-mode-options">
            {SEND_MODES.map((o) => (
              <button
                key={o.mode}
                type="button"
                className={`btn btn-sm${prefs.sendMode === o.mode ? ' btn-primary' : ''}`}
                aria-pressed={prefs.sendMode === o.mode}
                onClick={() => prefs.setSendMode(o.mode)}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>

        <div className="tiny muted-3">只影响你之后发送的弹幕，保存在本机。</div>
      </div>

      <div className="dm-rng">
        <label className="label">不透明度 {Math.round(prefs.opacity * 100)}%</label>
        <input
          type="range"
          min={0.2}
          max={1}
          step={0.05}
          value={prefs.opacity}
          onChange={(e) => prefs.setOpacity(Number(e.target.value))}
        />
      </div>

      <div className="dm-rng">
        <label className="label">字号 {prefs.scale.toFixed(1)}×</label>
        <input
          type="range"
          min={0.7}
          max={1.6}
          step={0.1}
          value={prefs.scale}
          onChange={(e) => prefs.setScale(Number(e.target.value))}
        />
      </div>

      <div className="dm-block">
        <Field label="屏蔽词（每行一个，只在本机生效）">
          <textarea
            className="input"
            rows={3}
            placeholder={'剧透\n刷屏关键词'}
            value={prefs.blockedText}
            onChange={(e) => {
              prefs.setBlockedText(e.target.value)
              setApplied(null)
            }}
          />
        </Field>
        <div className="row-gap mt-8">
          <Button
            size="sm"
            onClick={() => {
              const n = prefs.applyBlocked()
              setApplied(n)
            }}
          >
            应用
          </Button>
          <span className="tiny muted-3">
            {applied ?? prefs.blocked.length} 条生效中
          </span>
        </div>
      </div>
    </div>
  )
}
