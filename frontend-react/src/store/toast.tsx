/**
 * 全局提示（Toast）。
 *
 * 原 Vue 版把 toast 放在 `store/ui.js` 的 reactive 数组里，这里改成 Context +
 * useReducer：提示是纯 UI 副作用，不该混进业务状态。
 */
import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'

export type ToastKind = 'ok' | 'err'

export interface ToastItem {
  id: number
  msg: string
  kind: ToastKind
}

interface ToastContextValue {
  toasts: ToastItem[]
  toast: (msg: string, kind?: ToastKind, ms?: number) => void
  toastErr: (e: unknown, ms?: number) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

function errMessage(e: unknown): string {
  if (e instanceof Error) return e.message
  if (typeof e === 'string') return e
  return '操作失败'
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const seq = useRef(0)

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const toast = useCallback(
    (msg: string, kind: ToastKind = 'ok', ms = 2600) => {
      const id = ++seq.current
      setToasts((prev) => [...prev, { id, msg, kind }])
      window.setTimeout(() => dismiss(id), ms)
    },
    [dismiss]
  )

  const toastErr = useCallback(
    (e: unknown, ms = 3600) => toast(errMessage(e), 'err', ms),
    [toast]
  )

  const value = useMemo(() => ({ toasts, toast, toastErr }), [toasts, toast, toastErr])
  return <ToastContext.Provider value={value}>{children}</ToastContext.Provider>
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast 必须在 <ToastProvider> 内使用')
  return ctx
}
