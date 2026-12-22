/**
 * 令牌存取。
 *
 * 单独一个模块，避免 `http` 与 `auth` 互相 import 形成环。
 */

const TOKEN_KEY = 'anime_token'
const GUEST_TOKEN_PREFIX = 'watch_guest_token_'
const GUEST_ACTIVE_KEY = 'watch_guest_active'

export function getToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) || ''
  } catch {
    // 隐私模式下 localStorage 会抛异常
    return ''
  }
}

export function setToken(token: string): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    /* 隐私模式下忽略 */
  }
}

/** 一起看分享房间游客令牌（按房间保存，关闭标签页失效） */
export function getWatchGuestToken(roomId: number): string {
  try {
    return sessionStorage.getItem(GUEST_TOKEN_PREFIX + roomId) || ''
  } catch {
    return ''
  }
}

export function setWatchGuestToken(roomId: number, token: string): void {
  try {
    if (token) sessionStorage.setItem(GUEST_TOKEN_PREFIX + roomId, token)
    else sessionStorage.removeItem(GUEST_TOKEN_PREFIX + roomId)
  } catch {
    /* 隐私模式下忽略 */
  }
}

export function getActiveWatchGuestToken(): string {
  try {
    return sessionStorage.getItem(GUEST_ACTIVE_KEY) || ''
  } catch {
    return ''
  }
}

export function setActiveWatchGuestToken(token: string): void {
  try {
    if (token) sessionStorage.setItem(GUEST_ACTIVE_KEY, token)
    else sessionStorage.removeItem(GUEST_ACTIVE_KEY)
  } catch {
    /* 隐私模式下忽略 */
  }
}

/** 媒体地址使用的令牌：登录用户优先，其次当前房间游客令牌 */
export function getMediaToken(): string {
  return getToken() || getActiveWatchGuestToken()
}

/** localStorage 的安全包装（弹幕偏好等本地设置共用） */
export const safeStore = {
  get(key: string, fallback = ''): string {
    try {
      return localStorage.getItem(key) ?? fallback
    } catch {
      return fallback
    }
  },
  set(key: string, value: string): void {
    try {
      localStorage.setItem(key, value)
    } catch {
      /* 忽略 */
    }
  },
}
