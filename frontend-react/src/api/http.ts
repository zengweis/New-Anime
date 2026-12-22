/**
 * HTTP 客户端。
 *
 * 唯一出口：所有请求都经过 `request()`，令牌注入、错误归一、401 处理都在这一层，
 * 业务代码只关心「拿到 data 或抛 ApiError」。
 */
import type { ApiEnvelope } from './types'
import { getToken, setToken } from './token'

export class ApiError extends Error {
  code?: number
  data?: unknown

  constructor(message: string, code?: number, data?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.data = data
  }
}

/** 401 时的统一回调，由 auth store 注册 */
let unauthorizedHandler: (() => void) | null = null

export function onUnauthorized(handler: (() => void) | null): void {
  unauthorizedHandler = handler
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'
type Query = Record<string, string | number | boolean | undefined | null>

interface RequestOptions {
  body?: unknown
  query?: Query
  /** 覆盖 Authorization 令牌；为空字符串表示不带令牌 */
  token?: string
}

async function request<T>(method: Method, path: string, opts: RequestOptions = {}): Promise<T> {
  const { body, query } = opts

  const url = new URL(path, location.origin)
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v))
    }
  }

  const headers: Record<string, string> = {}
  const token = opts.token !== undefined ? opts.token : getToken()
  if (token) headers.Authorization = 'Bearer ' + token

  let payload: string | undefined
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }

  let res: Response
  try {
    res = await fetch(url.toString(), { method, headers, body: payload })
  } catch {
    throw new ApiError('网络请求失败，请检查网络连接')
  }

  if (res.status === 401) {
    setToken('')
    unauthorizedHandler?.()
    throw new ApiError('登录已过期，请重新登录', 401)
  }
  if (res.status === 403) {
    throw new ApiError('没有访问权限', 403)
  }

  let data: ApiEnvelope<T>
  try {
    data = (await res.json()) as ApiEnvelope<T>
  } catch {
    throw new ApiError(`服务器响应异常 (HTTP ${res.status})`)
  }

  if (data.code !== 0) {
    throw new ApiError(data.msg || '请求失败', data.code, data.data)
  }
  return data.data
}

export const http = {
  get: <T>(path: string, query?: Query, opts?: RequestOptions) =>
    request<T>('GET', path, { ...opts, query }),
  post: <T>(path: string, body?: unknown, query?: Query, opts?: RequestOptions) =>
    request<T>('POST', path, { ...opts, body: body ?? {}, query }),
  put: <T>(path: string, body?: unknown, opts?: RequestOptions) =>
    request<T>('PUT', path, { ...opts, body: body ?? {} }),
  del: <T>(path: string, query?: Query, opts?: RequestOptions) =>
    request<T>('DELETE', path, { ...opts, query }),
}
