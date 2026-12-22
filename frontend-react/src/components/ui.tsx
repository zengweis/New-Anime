/**
 * UI 原子组件。
 *
 * 这些是「反复出现、结构固定」的碎块。抽出来的目的不是抽象成设计系统，
 * 而是保证同一个视觉元素在 20 多个页面里长得一模一样。
 */
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { cx } from '../lib/utils'

// ---------------------------------------------------------------- 加载 / 空态

export function Loading({ text = '加载中' }: { text?: string }) {
  return (
    <div className="loading">
      <span className="spin" /> {text}
    </div>
  )
}

export function Empty({
  title,
  desc,
  action,
}: {
  title: string
  desc?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="card empty">
      <div className="big">{title}</div>
      {desc && <div>{desc}</div>}
      {action}
    </div>
  )
}

// ---------------------------------------------------------------- 页面标题

export function PageHead({
  title,
  desc,
  right,
}: {
  title: string
  desc?: ReactNode
  right?: ReactNode
}) {
  return (
    <div className="between mb-14" style={{ flexWrap: 'wrap', gap: 12 }}>
      <div>
        <h1>{title}</h1>
        {desc && <div className="small muted-3 mt-8">{desc}</div>}
      </div>
      {right && <div className="row-gap">{right}</div>}
    </div>
  )
}

// ---------------------------------------------------------------- 标签

export type TagKind = 'brand' | 'ok' | 'warn' | 'danger' | 'err' | 'mute'

export function Tag({ kind, children, title }: { kind?: TagKind; children: ReactNode; title?: string }) {
  return (
    <span className={cx('tag', kind && `tag-${kind}`)} title={title}>
      {children}
    </span>
  )
}

// ---------------------------------------------------------------- 按钮

type BtnVariant = 'default' | 'primary' | 'danger' | 'ghost'

interface BtnProps {
  children: ReactNode
  variant?: BtnVariant
  size?: 'sm' | 'md' | 'lg'
  block?: boolean
  disabled?: boolean
  type?: 'button' | 'submit'
  title?: string
  onClick?: () => void
  className?: string
}

export function Button({
  children,
  variant = 'default',
  size = 'md',
  block,
  disabled,
  type = 'button',
  title,
  onClick,
  className,
}: BtnProps) {
  const cls = cx(
    'btn',
    variant !== 'default' && `btn-${variant}`,
    size !== 'md' && `btn-${size}`,
    block && 'btn-block',
    className
  )
  return (
    <button type={type} className={cls} disabled={disabled} title={title} onClick={onClick}>
      {children}
    </button>
  )
}

/** 长得像按钮的链接（外链下载用，必须是 <a> 才能走浏览器原生下载） */
export function LinkButton({
  href,
  children,
  size = 'sm',
  variant = 'default',
}: {
  href: string
  children: ReactNode
  size?: 'sm' | 'md'
  variant?: BtnVariant
}) {
  return (
    <a
      className={cx('btn', variant !== 'default' && `btn-${variant}`, size !== 'md' && `btn-${size}`)}
      href={href}
    >
      {children}
    </a>
  )
}

// ---------------------------------------------------------------- 弹窗

export function Modal({
  title,
  children,
  footer,
  wide,
  onClose,
}: {
  title: string
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
  onClose: () => void
}) {
  return (
    <div className="mask" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cx('modal', wide && 'modal-wide')}>
        <div className="modal-head">
          <h3>{title}</h3>
          <Button size="sm" variant="ghost" onClick={onClose}>
            关闭
          </Button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- 表单域

export function Field({
  label,
  required,
  hint,
  children,
}: {
  label: ReactNode
  required?: boolean
  hint?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="field">
      <label className="label">
        {label}
        {required && <span className="req">*</span>}
      </label>
      {children}
      {hint && <span className="tiny muted-3">{hint}</span>}
    </div>
  )
}

export function Switch({
  checked,
  onChange,
  disabled,
  title,
}: {
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
  title?: string
}) {
  return (
    <label className="switch" title={title}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="track" />
    </label>
  )
}

export function SwitchRow({
  title,
  desc,
  checked,
  onChange,
  disabled,
}: {
  title: string
  desc?: ReactNode
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
}) {
  return (
    <div className="switch-row">
      <div>
        <div className="bold">{title}</div>
        {desc && <div className="small muted-3">{desc}</div>}
      </div>
      <Switch checked={checked} onChange={onChange} disabled={disabled} />
    </div>
  )
}

// ---------------------------------------------------------------- 分页

export function Pager({
  page,
  pages,
  onChange,
}: {
  page: number
  pages: number
  onChange: (next: number) => void
}) {
  if (pages <= 1) return null
  return (
    <div className="pager">
      <button className="btn btn-sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        上一页
      </button>
      <span className="info">
        {page} / {pages}
      </span>
      <button className="btn btn-sm" disabled={page >= pages} onClick={() => onChange(page + 1)}>
        下一页
      </button>
    </div>
  )
}

// ---------------------------------------------------------------- 提示条

export type AlertKind = 'info' | 'ok' | 'warn' | 'danger' | 'brand'

export function Alert({ kind = 'info', children }: { kind?: AlertKind; children: ReactNode }) {
  const map: Record<AlertKind, string> = {
    info: '',
    ok: 'alert-ok',
    warn: 'alert-warn',
    danger: 'alert-danger',
    brand: 'alert-brand',
  }
  return <div className={cx('alert', map[kind])}>{children}</div>
}

// ---------------------------------------------------------------- 返回链接

export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="small">
      ← {children}
    </Link>
  )
}
