/**
 * 后端接口的数据契约。
 *
 * 这些类型直接对应 `backend/src/Controller/*.php` 里 `Response::ok()` 的返回体。
 * 字段名保持与后端一致（snake_case），不做驼峰转换 —— 少一层映射就少一处出错。
 */

// ---------------------------------------------------------------- 通用

/** 后端统一响应包装：{ code, msg, data } */
export interface ApiEnvelope<T> {
  code: number
  msg: string
  data: T
}

export interface PageResult<T> {
  list: T[]
  total: number
  pages?: number
}

// ---------------------------------------------------------------- 认证

export type UserRole = 'admin' | 'user'

export interface User {
  id: number
  username: string
  email: string
  nickname?: string | null
  avatar?: string | null
  signature?: string | null
  /** 个人主页封面（横幅）图片地址 */
  banner?: string | null
  role: UserRole
  status?: number
  status_cn?: string
  created_at?: string
  last_login?: string | null
}

export interface LoginResult {
  token: string
  user: User
}

export interface SiteConfig {
  site_name?: string
  enabled?: boolean
  need_invite?: boolean
  need_verify?: boolean
  need_approve?: boolean
  /** 全站背景图地址 */
  site_bg_url?: string
  /** 背景遮罩不透明度（0.3~1） */
  site_bg_opacity?: string
}

export interface RegisterResult {
  msg?: string
  need_verify?: boolean
  need_approve?: boolean
}

// ---------------------------------------------------------------- 番剧

export interface AnimeProgress {
  position_sec: number
  finished?: boolean
}

export interface Anime {
  id: number
  title: string
  title_cn?: string | null
  alias?: string | null
  cover?: string | null
  year?: number | null
  season?: number | null
  summary?: string | null
  status: number
  ep_count: number
  last_ep?: number | null
  updated_at?: string | null
  created_at?: string | null
  // 列表接口附带的派生字段
  has_new?: boolean
  watched_ep?: number
  is_fav?: boolean
  real_eps?: number
  rule_count?: number
}

export interface AnimeMeta {
  years: Array<{ year: number; count: number }>
}

export interface HomeData {
  recent: Anime[]
  fav_updates: Anime[]
  stats: { anime: number; episode: number }
}

export interface ContinueItem {
  episode_id: number
  anime_id: number
  title: string
  title_cn?: string | null
  ep_no: number
  position_sec: number
}

/** 集数（列表态） */
export interface EpisodeBrief {
  id: number
  ep_no: number
  title?: string | null
  resolution?: string | null
  progress?: AnimeProgress | null
  versions?: EpisodeVersion[]
  version_count?: number
  selected_version_id?: number
}

/** 可选版本（同一集的不同片源） */
export interface EpisodeVersion {
  id: number
  title?: string | null
  resolution?: string | null
  subgroup?: string | null
  file_size?: number
}

// ---------------------------------------------------------------- 剧集详情 / 播放

export interface SubtitleTrack {
  index: number
  label?: string | null
  language?: string | null
  kind: 'text' | 'image'
  codec?: string
  cues?: number
}

export interface SubtitleState {
  embedded?: number
  extracted_at?: string | null
  error?: string | null
}

/** 播放计划：决定用原生 <video> 还是前端解封装引擎 */
export interface PlaybackPlan {
  mode: 'direct' | 'pipeline' | 'passthrough'
  probed?: boolean
  hevc?: boolean
  high_depth?: boolean
  audio_remux?: boolean
  vcodec?: string
  acodec?: string
}

export interface EpisodeDetail {
  id: number
  anime_id: number
  ep_no: number
  title?: string | null
  file_size?: number
  resolution?: string | null
  subgroup?: string | null
  views?: number
  remuxed?: boolean
  remote?: boolean
  playback?: PlaybackPlan | null
  subtitles?: SubtitleTrack[]
  subtitle_state?: SubtitleState
}

export interface PlaybackData {
  episode: EpisodeDetail
  anime: Anime
  versions?: EpisodeVersion[]
  siblings: EpisodeBrief[]
  prev?: { id: number } | null
  next?: { id: number } | null
  progress?: { position_sec: number } | null
}

// ---------------------------------------------------------------- 个人

export interface HistoryItem {
  episode_id: number
  anime_id: number
  title: string
  title_cn?: string | null
  ep_no: number
  position_sec: number
  duration_sec: number
  percent: number
  finished: boolean
  updated_at: string
}

export interface MeStats {
  favorites: number
  watched: number
  finished: number
  danmaku?: number
}

/** 公开个人主页数据（GET /api/users/{id}）；email 仅 is_self 时返回 */
export interface UserProfile {
  user: Pick<
    User,
    'id' | 'username' | 'nickname' | 'avatar' | 'signature' | 'banner' | 'role' | 'created_at'
  > & { email?: string }
  stats: MeStats
  favorites: Anime[]
  history: HistoryItem[]
  is_self: boolean
}

// ---------------------------------------------------------------- 弹幕

/** 后端为省体积用数组：[t_ms, mode, color, size, text] */
export type DanmakuTuple = [number, number, number, number, string]

export interface DanmakuItem {
  t: number
  mode: number
  color: number
  size: number
  text: string
}

export interface DanmakuCreateResult {
  id?: number
  t_ms: number
  mode: number
  color: number
  size: number
  text: string
}

// ---------------------------------------------------------------- 评论

/** 评论作者的精简信息（只用于展示，不含邮箱等隐私字段） */
export interface CommentUser {
  id: number
  username: string
  nickname: string
  avatar: string | null
}

/** 一条回复 */
export interface CommentReply {
  id: number
  content: string
  like_count: number
  created_at: string
  user: CommentUser
  is_mine?: boolean
  liked?: boolean
}

/** 一条一级评论（内含回复预览） */
export interface CommentItem extends CommentReply {
  reply_count: number
  replies: CommentReply[]
}

export interface CommentList {
  list: CommentItem[]
  total: number
  page: number
  per_page: number
}

// ---------------------------------------------------------------- 站内信

export interface MessageItem {
  id: number
  kind: 'like' | 'admin' | 'system' | string
  title: string
  content: string
  link?: string | null
  is_read: boolean
  read_at?: string | null
  created_at: string
  sender?: { id: number; username: string; nickname: string } | null
}

export interface MessageList {
  list: MessageItem[]
  total: number
  page: number
  per_page: number
  unread: number
}

export interface MessageAdminBatch {
  batch_id: string
  title: string
  content: string
  sender_id: number
  sender_name: string
  recipient_count: number
  read_count: number
  created_at: string
}

// ---------------------------------------------------------------- 许愿墙

export interface Wish {
  id: number
  anime_name: string
  note?: string | null
  status: number
  status_cn: string
  result_note?: string | null
  is_mine?: boolean
  user: { nickname?: string | null }
  created_at: string
}

// ---------------------------------------------------------------- 后台

export interface AdminStats {
  anime: number
  episode: number
  users: number
  users_pend?: number
  items_todo: number
  rules: number
}

export interface AdminOverview {
  stats: AdminStats
  storage: {
    total: number
    local: {
      bytes: number
      video: number
      subs: number
      other: number
      count: number
      roots: { download: string; subtitle: string }
      cached?: boolean
    }
    remote: {
      enabled: boolean
      bytes: number
      objects: number
      prefix?: string
      public_base?: string
    }
  }
  qb: {
    online: boolean
    version?: string
    count?: number
    error?: string
    transfer?: {
      connection_status?: string
      dl_info_speed?: number
      up_info_speed?: number
    }
  }
  disk: {
    path: string
    readable: boolean
    free: number
    total: number
  }
  jobs?: Array<{
    job: string
    ok: boolean
    new_count: number
    cost_ms: number
    message: string
    created_at: string
  }>
}

export interface TorrentItem {
  hash: string
  name: string
  save_path: string
  progress: number
  done: boolean
  state?: string
  state_cn: string
  size: number
  eta?: number
  dlspeed: number
  upspeed: number
  added_on?: number
}

export interface TorrentsResult {
  list: TorrentItem[]
  version?: string
  transfer?: {
    dl_info_speed?: number
    up_info_speed?: number
  }
}

export interface RssItem {
  id: number
  title: string
  subgroup?: string | null
  ep_no?: number | null
  resolution?: string | null
  status: number
  message?: string | null
  anime_id?: number | null
  anime_title?: string | null
  anime_title_cn?: string | null
  has_magnet?: boolean
  pub_date?: string | null
}

export interface RssFeed {
  id: number
  name: string
  url: string
  enabled: number | boolean
  auto_down: number | boolean
  filter_re?: string | null
  exclude_re?: string | null
  min_res?: string | null
  last_fetch?: string | null
  last_count?: number
}

export interface MatchRule {
  id: number
  anime_id: number
  pattern: string
  flags: string
  ep_capture: number
  priority: number
  enabled: number
  auto_download: number
  hits?: number
}

export interface RulePreviewItem {
  id: number
  title: string
  matched: boolean
  ep_no?: number | null
  captures: string[]
}

export interface RulePreview {
  hit: number
  total: number
  hint?: string
  items: RulePreviewItem[]
}

export interface SasTask {
  id: number
  action: string
  status: number
  stale?: boolean
  anime_title?: string | null
  ep_no?: number | null
  episode_id?: number | null
  source?: string | null
  s3_key?: string | null
  bytes_total: number
  bytes_done: number
  parts_total?: number
  parts_done?: number
  multipart?: boolean
  purged?: boolean
  purge_error?: string | null
  error?: string | null
  duration_ms?: number
  elapsed_ms?: number
  trigger?: string
  actor?: string | null
  started_at?: string
}

// ---------------------------------------------------------------- 一起看

export interface WatchRoomInfo {
  id: number
  owner_id: number
  episode_id: number
  has_password: boolean
  position_sec: number
  playing: boolean
  rate: number
  state_seq: number
  state_at: string
  closed: boolean
  share_token: string
  share_path: string
  guest_token?: string
  created_at: string
  ep_no?: number | null
  ep_title?: string | null
  anime_id?: number | null
  anime_title?: string | null
}

export interface WatchMember {
  id: number
  username: string
  nickname: string
  role: 'host' | 'member'
  guest?: boolean
}
