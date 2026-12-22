/**
 * 接口端点集合，按业务域分组。
 *
 * 刻意不逐个封装成函数 —— 端点就是「路径 + 方法」的字面量集合，
 * 调用方看得到完整的 URL 反而更好排查问题；返回类型在泛型里显式写出。
 */
import { http } from './http'
import type {
  AdminOverview,
  Anime,
  AnimeMeta,
  CommentList,
  CommentReply,
  ContinueItem,
  DanmakuCreateResult,
  DanmakuTuple,
  HistoryItem,
  HomeData,
  LoginResult,
  MatchRule,
  MeStats,
  MessageAdminBatch,
  MessageList,
  PageResult,
  PlaybackData,
  RegisterResult,
  RssFeed,
  RssItem,
  RulePreview,
  SasTask,
  SiteConfig,
  TorrentsResult,
  User,
  UserProfile,
  WatchRoomInfo,
  Wish,
} from './types'

// ---------------------------------------------------------------- 认证
export const authApi = {
  config: () => http.get<SiteConfig>('/api/auth/config'),
  me: () => http.get<User>('/api/auth/me'),
  login: (account: string, password: string) =>
    http.post<LoginResult>('/api/auth/login', { account, password }),
  register: (body: {
    username: string
    email: string
    password: string
    invite_code?: string
  }) => http.post<RegisterResult>('/api/auth/register', body),
  changePassword: (old_password: string, new_password: string) =>
    http.post<void>('/api/auth/change-password', { old_password, new_password }),
  forgotPassword: (email: string) =>
    http.post<{ msg?: string }>('/api/auth/forgot-password', { email }),
  resetPassword: (token: string, password: string) =>
    http.post<void>('/api/auth/reset-password', { token, password }),
  verifyEmail: (token: string) => http.post<void>('/api/auth/verify-email', { token }),
  resendVerify: (email: string) =>
    http.post<{ msg?: string }>('/api/auth/resend-verify', { email }),
}

// ---------------------------------------------------------------- 内容
export const contentApi = {
  home: () => http.get<HomeData>('/api/home'),
  animes: (query: {
    keyword?: string
    year?: string | number
    season?: string | number
    order?: string
    fav?: number | string
    page?: number
    per_page?: number
  }) => http.get<PageResult<Anime>>('/api/animes', query),
  meta: () => http.get<AnimeMeta>('/api/animes/meta'),
  anime: (id: number | string) =>
    http.get<{ anime: Anime; episodes: import('./types').EpisodeBrief[] }>(`/api/animes/${id}`),
  episode: (id: number | string) => http.get<PlaybackData>(`/api/episodes/${id}`),
  subtitles: (id: number | string) =>
    http.get<{ tracks: import('./types').SubtitleTrack[]; error?: string | null }>(
      `/api/episodes/${id}/subtitles`
    ),
  extractSubtitles: (id: number | string) =>
    http.post<{ tracks?: import('./types').SubtitleTrack[]; error?: string | null }>(
      `/api/episodes/${id}/subtitles/extract`
    ),
  danmaku: (episodeId: number | string) =>
    http.get<{ items: DanmakuTuple[] }>(`/api/episodes/${episodeId}/danmaku`),
  createDanmaku: (
    episodeId: number | string,
    body: { t_ms: number; text: string; mode: number; color: number; size: number }
  ) => http.post<DanmakuCreateResult>(`/api/episodes/${episodeId}/danmaku`, body),

  // 评论（读公开，写要登录）；挂在「剧集」上，不是番剧
  comments: (episodeId: number | string, query?: { page?: number; per_page?: number }) =>
    http.get<CommentList>(`/api/episodes/${episodeId}/comments`, query),
  replies: (commentId: number | string) =>
    http.get<{ list: CommentReply[] }>(`/api/comments/${commentId}/replies`),
  createComment: (
    episodeId: number | string,
    body: { content: string; parent_id?: number | null }
  ) => http.post<{ id: number; parent_id: number | null }>(`/api/episodes/${episodeId}/comments`, body),
  deleteComment: (commentId: number | string) =>
    http.del<void>(`/api/comments/${commentId}`),
  likeComment: (commentId: number | string) =>
    http.post<{ liked: boolean; like_count: number }>(`/api/comments/${commentId}/like`),
}

// ---------------------------------------------------------------- 个人
export const meApi = {
  favorites: () => http.get<{ list: Anime[] }>('/api/me/favorites'),
  addFavorite: (animeId: number) =>
    http.post<{ is_fav: boolean }>(`/api/me/favorites/${animeId}`),
  removeFavorite: (animeId: number) =>
    http.del<{ is_fav: boolean }>(`/api/me/favorites/${animeId}`),
  history: (per_page = 50) => http.get<PageResult<HistoryItem>>('/api/me/history', { per_page }),
  continueWatching: () => http.get<{ list: ContinueItem[] }>('/api/me/continue'),
  stats: () => http.get<MeStats>('/api/me/stats'),
  reportProgress: (episode_id: number, position_sec: number, duration_sec: number) =>
    http.post<void>('/api/me/progress', { episode_id, position_sec, duration_sec }),
  wishes: () => http.get<{ list: Wish[] }>('/api/wishes'),
  createWish: (anime_name: string, note: string) =>
    http.post<void>('/api/wishes', { anime_name, note }),
  /** 公开个人主页 */
  userProfile: (id: number | string) => http.get<UserProfile>(`/api/users/${id}`),
  /** 改自己的昵称 / 头像 / 签名 / 主页封面；任一字段传空串表示清空 */
  updateProfile: (body: {
    nickname?: string
    avatar?: string
    signature?: string | null
    banner?: string
  }) => http.put<User>('/api/me/profile', body),

  // 站内信
  messages: (query?: { page?: number; per_page?: number }) =>
    http.get<MessageList>('/api/me/messages', query),
  unreadMessageCount: () => http.get<{ count: number }>('/api/me/messages/unread-count'),
  readMessage: (id: number) => http.post<void>(`/api/me/messages/${id}/read`),
  readAllMessages: () => http.post<{ updated: number }>('/api/me/messages/read-all'),
  deleteMessage: (id: number) => http.del<void>(`/api/me/messages/${id}`),
}

// ---------------------------------------------------------------- 一起看（微服务独立域名）
const WATCH_API_BASE = String(import.meta.env.VITE_WATCH_API_BASE || '').replace(/\/$/, '')
const watchPath = (path: string): string => (WATCH_API_BASE ? `${WATCH_API_BASE}${path}` : path)

export const watchApi = {
  create: (episode_id: number, password = '') =>
    http.post<WatchRoomInfo>(watchPath('/api/watch/rooms'), { episode_id, password }),
  info: (roomId: number) => http.get<WatchRoomInfo>(watchPath(`/api/watch/rooms/${roomId}/info`)),
  join: (roomId: number, password = '') =>
    http.post<WatchRoomInfo>(watchPath(`/api/watch/rooms/${roomId}/join`), { password }),
  infoGuest: (roomId: number, shareToken: string) =>
    http.get<WatchRoomInfo>(watchPath(`/api/watch/rooms/${roomId}/info`), { share_token: shareToken }),
  infoWithToken: (roomId: number, token: string) =>
    http.get<WatchRoomInfo>(watchPath(`/api/watch/rooms/${roomId}/info`), undefined, { token }),
  joinGuest: (roomId: number, shareToken: string, password = '') =>
    http.post<WatchRoomInfo>(watchPath(`/api/watch/rooms/${roomId}/join`), { password, share_token: shareToken }),
}

// ---------------------------------------------------------------- 后台
export const adminApi = {
  overview: () => http.get<AdminOverview>('/api/admin/overview'),
  logs: (query?: { page?: number; per_page?: number }) =>
    http.get<PageResult<Record<string, unknown>>>('/api/admin/logs', query),

  // 番剧
  animes: (query: { page?: number; per_page?: number; keyword?: string }) =>
    http.get<PageResult<Anime>>('/api/admin/animes', query),
  createAnime: (body: Partial<Anime>) => http.post<Anime>('/api/admin/animes', body),
  updateAnime: (id: number, body: Partial<Anime>) =>
    http.put<Anime>(`/api/admin/animes/${id}`, body),
  deleteAnime: (id: number) => http.del<void>(`/api/admin/animes/${id}`),
  animeEpisodes: (id: number) =>
    http.get<{ list: EpisodeAdminItem[]; s3_enabled: boolean }>(`/api/admin/animes/${id}/episodes`),
  backfillAnime: (id: number, body: { magnet: string; title?: string }) =>
    http.post<{ ep_no?: number }>(`/api/admin/animes/${id}/backfill`, body),
  backfillRemote: (id: number, body: { keys: string[]; title?: string; ep_no?: string }) =>
    http.post<{ msg?: string; failed?: Array<{ key: string; error: string }> }>(
      `/api/admin/animes/${id}/backfill-remote`,
      body
    ),
  remoteCandidates: (id: number, query: { prefix?: string; limit?: number }) =>
    http.get<{ list: RemoteObject[]; cursor?: string | null; truncated?: boolean }>(
      `/api/admin/animes/${id}/remote-candidates`,
      query
    ),

  // 许愿墙
  wishes: () => http.get<{ list: WishAdminItem[]; daily_limit: number }>('/api/admin/wishes'),
  setWishLimit: (limit: number) =>
    http.post<{ msg?: string; daily_limit: number }>('/api/admin/wishes/limit', { limit }),
  resolveWish: (id: number, status: number, result_note: string | null) =>
    http.post<void>(`/api/admin/wishes/${id}/resolve`, { status, result_note }),
  deleteWish: (id: number) => http.del<void>(`/api/admin/wishes/${id}`),

  // 弹幕
  danmakuEpisodes: () => http.get<{ list: DanmakuEpisodeOption[] }>('/api/admin/danmaku/episodes'),
  danmaku: (query: {
    episode_id?: number
    status?: string | number
    kw?: string
    page?: number
    per?: number
  }) => http.get<PageResult<DanmakuAdminItem>>('/api/admin/danmaku', query),
  danmakuDelete: (ids: number[]) =>
    http.post<{ deleted: number }>('/api/admin/danmaku/delete', { ids }),
  danmakuRestore: (ids: number[]) =>
    http.post<{ restored: number }>('/api/admin/danmaku/restore', { ids }),
  danmakuImport: (episode_id: number, text: string) =>
    http.post<{ inserted: number }>('/api/admin/danmaku/import', { episode_id, text }),

  // 规则
  rules: (query?: { anime_id?: number }) => http.get<{ list: MatchRule[] }>('/api/admin/rules', query),
  createRule: (body: Partial<MatchRule>) =>
    http.post<{
      backfilled?: number
      auto_download?: number
      download?: { added?: number; blocked?: number; failed?: number }
    }>('/api/admin/rules', body),
  updateRule: (id: number, body: Partial<MatchRule>) =>
    http.put<{
      backfilled?: number
      auto_download?: number
      download?: { added?: number; blocked?: number; failed?: number }
    }>(`/api/admin/rules/${id}`, body),
  deleteRule: (id: number) => http.del<void>(`/api/admin/rules/${id}`),
  previewRule: (body: { pattern: string; flags: string; ep_capture: number; limit: number }) =>
    http.post<RulePreview>('/api/admin/rules/preview', body),
  suggestRule: (title: string) =>
    http.post<{ pattern: string; title_key?: string; preview?: RulePreview }>(
      '/api/admin/rules/suggest',
      { title }
    ),
  downloadRule: (id: number) =>
    http.post<{ added?: number; blocked?: number; failed?: number }>(`/api/admin/rules/${id}/download`),

  // RSS 源
  feeds: () => http.get<{ list: RssFeed[] }>('/api/admin/feeds'),
  createFeed: (body: Partial<RssFeed>) => http.post<void>('/api/admin/feeds', body),
  updateFeed: (id: number, body: Partial<RssFeed>) => http.put<void>(`/api/admin/feeds/${id}`, body),
  deleteFeed: (id: number) => http.del<void>(`/api/admin/feeds/${id}`),
  fetchFeed: (feed_id?: number) =>
    http.post<{
      msg?: string
      fetch: { fetched: number; new: number }
      auto?: { added?: number }
    }>('/api/admin/feeds/fetch', feed_id ? { feed_id } : {}),

  // 条目
  items: (query: {
    page?: number
    per_page?: number
    status?: number | string
    unmatched?: number | string
    keyword?: string
  }) => http.get<PageResult<RssItem>>('/api/admin/items', query),
  downloadItem: (id: number) => http.post<{ msg?: string }>(`/api/admin/items/${id}/download`),
  ignoreItem: (id: number) => http.post<void>(`/api/admin/items/${id}/ignore`),
  assignItem: (id: number, anime_id: number) =>
    http.post<void>(`/api/admin/items/${id}/assign`, { anime_id }),
  quickCreate: (body: Record<string, unknown>) =>
    http.post<{
      backfilled?: number
      download?: { added?: number; blocked?: number; failed?: number }
    }>('/api/admin/items/quick-create', body),

  // 下载
  torrents: () => http.get<TorrentsResult>('/api/admin/torrents'),
  torrentAction: (action: string, hashes: string[], delete_files = false) =>
    http.post<void>('/api/admin/torrents/action', { action, hashes, delete_files }),
  pauseFinished: () => http.post<{ msg?: string }>('/api/admin/torrents/pause-finished'),
  sync: () => http.post<{ msg?: string }>('/api/admin/sync'),
  refreshAll: () => http.post<{ msg?: string }>('/api/admin/sync/refresh'),

  // 设置
  settings: () => http.get<{ settings: Record<string, string> }>('/api/admin/settings'),
  saveSettings: (body: Record<string, string>) =>
    http.put<{ saved?: string[] }>('/api/admin/settings', body),
  smtpTest: (email: string) =>
    http.post<{ trace?: string[] }>('/api/admin/settings/smtp-test', { email }),
  s3Test: (write = true) =>
    http.post<{ msg?: string; detail?: unknown; public_base?: string }>(
      '/api/admin/settings/s3-test',
      { write }
    ),
  s3Stats: () => http.get<Record<string, number | string | null>>('/api/admin/settings/s3-stats'),

  // 对象存储
  s3Tasks: (query: { status?: number; page?: number; per_page?: number }) =>
    http.get<{ list: SasTask[]; total: number; stats: S3StatsBundle }>('/api/admin/s3/tasks', query),
  s3Retry: (id: number) => http.post<{ msg?: string }>(`/api/admin/s3/tasks/retry/${id}`),
  s3Clear: (days = 7) => http.post<{ msg?: string }>('/api/admin/s3/tasks/clear', { days }),
  s3UploadBatch: (limit = 2) => http.post<{ msg?: string }>('/api/admin/s3/upload-batch', { limit }),
  s3Upload: (episodeId: number, force = false) =>
    http.post<{ reason?: string; purged?: boolean }>(`/api/admin/s3/upload/${episodeId}`, { force }),
  s3Unlink: (episodeId: number) => http.post<void>(`/api/admin/s3/unlink/${episodeId}`),
  /** 删除单集（可同时删远端对象 / 本地文件 / 字幕缓存） */
  deleteEpisode: (
    episodeId: number,
    opts: { delete_remote?: boolean; delete_local?: boolean; delete_subtitles?: boolean }
  ) =>
    http.del<{ episode_id: number; anime_id: number; notes: string[]; errors: string[] }>(
      `/api/admin/episodes/${episodeId}`,
      opts as unknown as Record<string, string | number | boolean>
    ),

  // 用户
  users: (query: { page?: number; per_page?: number; status?: number; keyword?: string }) =>
    http.get<PageResult<User>>('/api/admin/users', query),
  createUser: (body: {
    username: string
    email: string
    password: string
    nickname: string
    role: string
  }) => http.post<void>('/api/admin/users', body),
  setUserStatus: (id: number, status: number) =>
    http.post<{ msg?: string }>(`/api/admin/users/${id}/status`, { status }),
  setUserRole: (id: number, role: string) =>
    http.post<void>(`/api/admin/users/${id}/role`, { role }),
  deleteUser: (id: number) => http.del<void>(`/api/admin/users/${id}`),

  // 邀请码
  invites: () => http.get<{ list: InviteItem[] }>('/api/admin/invites'),
  createInvites: (body: { count: number; max_uses: number; expire_days: number; note: string }) =>
    http.post<{ count: number; codes: string[] }>('/api/admin/invites/batch', body),
  toggleInvite: (id: number) =>
    http.post<{ status: number }>(`/api/admin/invites/${id}/toggle`),
  deleteInvite: (id: number) => http.del<void>(`/api/admin/invites/${id}`),

  // 邮件
  mails: () =>
    http.get<{ list: MailItem[]; todo: number; failed: number }>('/api/admin/mails'),
  retryMails: () => http.post<{ msg?: string }>('/api/admin/mails/retry'),

  // 站内信
  messages: (query?: { page?: number; per_page?: number }) =>
    http.get<{
      list: MessageAdminBatch[]
      total: number
      page: number
      per_page: number
      stats: { sent: number; read: number }
    }>('/api/admin/messages', query),
  sendMessage: (body: { title: string; content: string; target: 'all' | 'users'; usernames: string[] }) =>
    http.post<{ batch_id: string; recipient_count: number }>('/api/admin/messages', body),
}

// ---------------------------------------------------------------- 后台专用子类型

export interface EpisodeAdminItem {
  id: number
  ep_no: number
  title?: string | null
  resolution?: string | null
  subgroup?: string | null
  file_size?: number
  storage?: 'local' | 'both' | 'remote' | 'missing'
  s3_status?: number
  s3_key?: string | null
  remux_path?: string | null
}

export interface RemoteObject {
  key: string
  size?: number
  used?: boolean
}

export interface WishAdminItem {
  id: number
  anime_name: string
  note?: string | null
  status: number
  status_cn: string
  result_note?: string | null
  nickname?: string | null
  username?: string | null
  created_at: string
}

export interface DanmakuEpisodeOption {
  id: number
  ep_no: number
  title_cn?: string | null
  anime_title?: string | null
  alive: number
}

export interface DanmakuAdminItem {
  id: number
  t_ms: number
  text: string
  nickname?: string | null
  username?: string | null
  user_id: number
  source?: string
  status: number
  created_at: string
}

export interface InviteItem {
  id: number
  code: string
  status: number
  max_uses: number
  used_real: number
  expired?: boolean
  expires_at?: string | null
  note?: string | null
  created_at: string
}

export interface MailItem {
  id: number
  to_email: string
  subject: string
  status: number
  retry?: number
  error?: string | null
  created_at: string
  sent_at?: string | null
}

export interface S3StatsBundle {
  running?: number
  ready?: number
  blocked?: number
  ok_today?: number
  fail_today?: number
  bytes_today?: number
  stale?: number
  enabled?: boolean
  auto_upload?: boolean
  delete_local?: boolean
  config_hint?: string
  daemon?: { log_fresh_seconds: number | null }
  remux?: RemuxStatus
  usage?: Record<string, number>
  locks?: Array<{ name: string; ok: boolean }>
}

export interface RemuxStatus {
  active?: RemuxRow | null
  queue?: RemuxRow[]
  queue_total?: number
  queue_remaining?: number
  recent?: RemuxRow | null
}

export interface RemuxRow {
  episode_id: number
  ep_no?: number | null
  anime_title?: string | null
  title?: string | null
  status: 'running' | 'stale' | 'queued' | 'retry' | 'done'
  percent?: number | null
  out_time_sec?: number
  duration_sec?: number
  error?: string | null
}
