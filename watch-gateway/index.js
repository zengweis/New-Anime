/**
 * 一起看实时同步网关。
 *
 * 部署：/opt/watch-gateway，systemd 常驻，只监听 127.0.0.1:18791，
 * 由 nginx 的 /watch-ws 反代升级连接。
 *
 * 职责：
 *   · 房间状态热数据保存在内存（position/playing/rate/state_seq/state_at），
 *     节流回写到 PHP（POST /api/watch/rooms/{id}/state，X-Watch-Key 校验）
 *   · 校验登录令牌与房间密码都复用现有 PHP 接口，不复制鉴权逻辑
 *   · 控制指令只允许房主（owner_id）发起，其他人收到 error
 *   · 聊天落库到 watch_room_message 后广播
 *
 * 协议（JSON）：
 *   上行：{type:"auth",token} / {type:"join",roomId,password} /
 *         {type:"control",action,position?,rate?,episode_id?} /
 *         {type:"chat",text} / {type:"ping",t} / {type:"leave"}
 *   下行：{type:"auth_ok",user,server_time} / {type:"room",snapshot,members,me,messages,server_time} /
 *         {type:"state",...} / {type:"members",members,server_time} /
 *         {type:"chat",message,server_time} / {type:"pong",t,server_time} / {type:"error",msg}
 */
'use strict'

const fs = require('fs')
const http = require('http')
const https = require('https')
const path = require('path')
const { WebSocketServer } = require('ws')

const CFG_PATH = process.env.WATCH_GW_CONFIG || path.join(__dirname, 'config.prod.json')
const cfg = JSON.parse(fs.readFileSync(CFG_PATH, 'utf8'))

const PORT = Number(cfg.port || 18791)
const HOST_NAME = String(cfg.host_name || 'acgn.help')
const WATCH_KEY = String(cfg.watch_key || '')
const PHP_API = cfg.php_api || {}
const PHP_PROTOCOL = String(PHP_API.protocol || 'https').toLowerCase()
const PHP_HOST = String(PHP_API.host || '127.0.0.1')
const PHP_PORT = Number(PHP_API.port || (PHP_PROTOCOL === 'http' ? 80 : 443))
const PHP_SERVERNAME = String(PHP_API.servername || HOST_NAME)
const PHP_HOST_HEADER = String(PHP_API.host_header || PHP_SERVERNAME)
const PHP_REJECT_UNAUTHORIZED = PHP_API.reject_unauthorized !== undefined ? !!PHP_API.reject_unauthorized : false
const PHP_PATH_PREFIX = String(PHP_API.path_prefix || '').replace(/\/$/, '')
const PHP_ORIGIN_HEADER = String(PHP_API.origin_header || '')
const EMPTY_TTL_MS = Number(cfg.empty_ttl_sec || 600) * 1000
const MAX_MEMBERS = Number(cfg.max_members || 24)
const PERSIST_DELAY_MS = 1500

// ------------------------------------------------------------ PHP API

function phpRequest(method, apiPath, { token = '', body = null, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== null ? JSON.stringify(body) : null
    const reqHeaders = {
      Host: PHP_HOST_HEADER,
      'X-Forwarded-Proto': 'https',
      ...headers,
    }
    if (PHP_ORIGIN_HEADER) reqHeaders.Origin = PHP_ORIGIN_HEADER
    if (token) reqHeaders.Authorization = 'Bearer ' + token
    if (payload !== null) {
      reqHeaders['Content-Type'] = 'application/json'
      reqHeaders['Content-Length'] = Buffer.byteLength(payload)
    }
    const reqOpts = {
      host: PHP_HOST,
      port: PHP_PORT,
      path: PHP_PATH_PREFIX + apiPath,
      method,
      headers: reqHeaders,
      timeout: 10000,
    }
    if (PHP_PROTOCOL === 'https') {
      reqOpts.rejectUnauthorized = PHP_REJECT_UNAUTHORIZED
      reqOpts.servername = PHP_SERVERNAME
    }
    const req = (PHP_PROTOCOL === 'http' ? http : https).request(
      reqOpts,
      (res) => {
        let buf = ''
        res.setEncoding('utf8')
        res.on('data', (c) => (buf += c))
        res.on('end', () => {
          let json
          try {
            json = JSON.parse(buf)
          } catch {
            return reject(new Error('bad json: ' + buf.slice(0, 120)))
          }
          resolve(json)
        })
      }
    )
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', reject)
    if (payload !== null) req.write(payload)
    req.end()
  })
}

function unwrap(res) {
  if (!res || res.code !== 0) {
    const e = new Error((res && res.msg) || '请求失败')
    e.code = res && res.code
    throw e
  }
  return res.data
}

// ------------------------------------------------------------ 房间状态

const rooms = new Map()

function parseDbTime(str) {
  if (!str) return Date.now()
  const s = String(str).replace(' ', 'T') + '+08:00'
  const t = new Date(s).getTime()
  return Number.isFinite(t) ? t : Date.now()
}

function ensureRoom(info) {
  let room = rooms.get(Number(info.id))
  if (room) return room
  room = {
    id: Number(info.id),
    owner_id: Number(info.owner_id),
    anime_id: Number(info.anime_id || 0),
    episode_id: Number(info.episode_id),
    position_sec: Number(info.position_sec) || 0,
    playing: !!info.playing,
    rate: Number(info.rate) || 1,
    state_seq: Number(info.state_seq) || 0,
    state_at: parseDbTime(info.state_at),
    closed: false,
    members: new Map(),
    persistTimer: null,
    emptyTimer: null,
  }
  rooms.set(room.id, room)
  return room
}

function schedulePersist(room) {
  if (room.persistTimer) return
  room.persistTimer = setTimeout(() => {
    room.persistTimer = null
    persistRoom(room).catch((e) => console.error('[persist]', room.id, e.message))
  }, PERSIST_DELAY_MS)
}

async function persistRoom(room) {
  if (!WATCH_KEY) return
  await phpRequest('POST', `/api/watch/rooms/${room.id}/state`, {
    headers: { 'X-Watch-Key': WATCH_KEY },
    body: {
      position_sec: room.position_sec,
      playing: room.playing,
      rate: room.rate,
      state_seq: room.state_seq,
      state_at_ms: room.state_at,
      episode_id: room.episode_id,
      owner_id: room.owner_id,
      closed: room.closed,
    },
  })
}

function snapshotOf(room) {
  return {
    id: room.id,
    owner_id: room.owner_id,
    episode_id: room.episode_id,
    position_sec: room.position_sec,
    playing: room.playing,
    rate: room.rate,
    state_seq: room.state_seq,
    state_at: room.state_at,
    closed: room.closed,
    server_time: Date.now(),
  }
}

function dedupeMembers(room) {
  const seen = new Map()
  for (const m of room.members.values()) {
    if (!seen.has(m.user.id)) {
      seen.set(m.user.id, {
        id: m.user.id,
        username: m.user.username,
        nickname: m.user.nickname || m.user.username,
        guest: !!m.user.guest,
        role: m.user.id === room.owner_id ? 'host' : 'member',
      })
    }
  }
  return Array.from(seen.values())
}

function briefUser(u) {
  return {
    id: Number(u.id),
    username: String(u.username || ''),
    nickname: String(u.nickname || u.username || ''),
    guest: !!u.guest,
  }
}

function memberList(room) {
  return Array.from(room.members.values()).map((m) => ({
    id: m.user.id,
    username: m.user.username,
    nickname: m.user.nickname || m.user.username,
    guest: !!m.user.guest,
    role: m.user.id === room.owner_id ? 'host' : 'member',
  }))
}

function send(ws, obj) {
  if (ws.readyState === ws.OPEN) {
    try {
      ws.send(JSON.stringify(obj))
    } catch {
      /* ignore */
    }
  }
}

function broadcastRoom(room, obj, exceptWs = null) {
  for (const ws of room.members.keys()) {
    if (ws === exceptWs) continue
    send(ws, obj)
  }
}

function removeMember(room, ws) {
  const m = room.members.get(ws)
  if (!m) return false
  room.members.delete(ws)
  ws._roomId = null

  if (room.members.size === 0) {
    schedulePersist(room)
    if (!room.emptyTimer) {
      room.emptyTimer = setTimeout(() => {
        if (room.members.size === 0) {
          room.closed = true
          persistRoom(room)
            .catch(() => {})
            .finally(() => rooms.delete(room.id))
        }
      }, EMPTY_TTL_MS)
    }
    return true
  }

  if (m.user.id === room.owner_id) {
    // 房主离开后绝不把控制权转交给其他成员/游客；保留原房主身份，等待房主重新连接。
    schedulePersist(room)
  }

  broadcastRoom(room, { type: 'members', members: dedupeMembers(room), server_time: Date.now() })
  return true
}

// ------------------------------------------------------------ WebSocket

const wss = new WebSocketServer({ host: '127.0.0.1', port: PORT })

wss.on('connection', (ws) => {
  ws._user = null
  ws._token = ''
  ws._roomId = null
  ws._alive = true

  const authTimer = setTimeout(() => {
    if (!ws._user) {
      send(ws, { type: 'error', msg: '认证超时' })
      ws.close()
    }
  }, 5000)

  ws.on('message', async (raw) => {
    let msg
    try {
      msg = JSON.parse(String(raw))
    } catch {
      return send(ws, { type: 'error', msg: '非法消息' })
    }
    if (!msg || typeof msg.type !== 'string') return

    try {
      await handle(ws, msg, authTimer)
    } catch (e) {
      send(ws, { type: 'error', msg: String(e && e.message ? e.message : e) })
    }
  })

  ws.on('pong', () => {
    ws._alive = true
  })

  ws.on('close', () => {
    clearTimeout(authTimer)
    if (ws._roomId) {
      const room = rooms.get(ws._roomId)
      if (room) removeMember(room, ws)
    }
  })
})

const aliveTimer = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws._alive === false) {
      ws.terminate()
      continue
    }
    ws._alive = false
    try {
      ws.ping()
    } catch {
      /* ignore */
    }
  }
}, 30000)
wss.on('close', () => clearInterval(aliveTimer))

async function handle(ws, msg, authTimer) {
  switch (msg.type) {
    case 'auth': {
      if (ws._user) return send(ws, { type: 'error', msg: '已认证' })
      const token = String(msg.token || '')
      if (!token) return send(ws, { type: 'error', msg: '缺少登录令牌' })
      let user = null
      let guestRoomId = 0
      try {
        const d = await phpRequest('GET', '/api/auth/me', { token })
        user = unwrap(d)
      } catch {
        try {
          const g = await phpRequest('GET', '/api/watch/guest-session', { token })
          const gd = unwrap(g)
          user = gd && gd.user ? gd.user : null
          guestRoomId = Number(gd && gd.room_id ? gd.room_id : 0)
          if (!user || !guestRoomId) return send(ws, { type: 'error', msg: '登录已过期，请重新登录' })
        } catch {
          return send(ws, { type: 'error', msg: '登录已过期，请重新登录' })
        }
      }
      clearTimeout(authTimer)
      ws._user = user
      ws._token = token
      ws._guestRoomId = guestRoomId || 0
      send(ws, { type: 'auth_ok', user: briefUser(user), server_time: Date.now() })
      return
    }
    case 'ping': {
      send(ws, { type: 'pong', t: msg.t ?? null, server_time: Date.now() })
      return
    }
  }

  if (!ws._user) {
    return send(ws, { type: 'error', msg: '请先认证' })
  }

  if (msg.type === 'join') {
    return joinRoom(ws, msg)
  }
  if (msg.type === 'leave') {
    if (ws._roomId) {
      const room = rooms.get(ws._roomId)
      if (room) removeMember(room, ws)
    }
    return
  }

  const room = ws._roomId ? rooms.get(ws._roomId) : null
  if (!room) return send(ws, { type: 'error', msg: '尚未加入房间' })

  if (msg.type === 'control') {
    return applyControl(ws, room, msg)
  }
  if (msg.type === 'chat') {
    return appendChat(ws, room, msg)
  }
  send(ws, { type: 'error', msg: '未知消息类型' })
}

async function joinRoom(ws, msg) {
  if (ws._roomId) {
    const old = rooms.get(ws._roomId)
    if (old) removeMember(old, ws)
  }
  const roomId = Number(msg.roomId || 0)
  if (!roomId) return send(ws, { type: 'error', msg: '缺少房间号' })
  if (ws._user.guest && Number(ws._guestRoomId || 0) !== roomId) {
    return send(ws, { type: 'error', msg: '游客会话仅可访问分享的房间' })
  }

  let info
  try {
    const res = await phpRequest('POST', `/api/watch/rooms/${roomId}/join`, {
      token: ws._token,
      body: { password: String(msg.password || '') },
    })
    info = unwrap(res)
  } catch (e) {
    return send(ws, { type: 'error', msg: e.message || '无法加入房间' })
  }

  const room = ensureRoom(info)
  if (room.emptyTimer) {
    clearTimeout(room.emptyTimer)
    room.emptyTimer = null
  }
  if (room.members.size >= MAX_MEMBERS && !room.members.has(ws)) {
    return send(ws, { type: 'error', msg: '房间人数已满' })
  }

  room.members.set(ws, {
    user: briefUser(ws._user),
    guest: !!ws._user.guest,
    joinedAt: Date.now(),
    chatTimes: [],
  })
  ws._roomId = room.id

  let history = []
  try {
    const h = await phpRequest('GET', `/api/watch/rooms/${room.id}/messages`, { token: ws._token })
    history = unwrap(h).list || []
  } catch {
    history = []
  }

  send(ws, {
    type: 'room',
    snapshot: snapshotOf(room),
    members: dedupeMembers(room),
    me: briefUser(ws._user),
    messages: history,
    server_time: Date.now(),
  })
  broadcastRoom(room, { type: 'members', members: dedupeMembers(room), server_time: Date.now() }, ws)
}

function currentPosition(room, now) {
  if (!room.playing) return room.position_sec
  return room.position_sec + ((now - room.state_at) / 1000) * room.rate
}

async function applyControl(ws, room, msg) {
  if (ws._user.guest || ws._user.id !== room.owner_id || room.closed) {
    return send(ws, { type: 'error', msg: '仅房主可以控制播放' })
  }
  const action = String(msg.action || '')
  if (!['play', 'pause', 'seek', 'rate', 'episode', 'sync-end', 'sync'].includes(action)) {
    return send(ws, { type: 'error', msg: '不支持的操作' })
  }
  const now = Date.now()
  // 房主本地捕获时刻（换算到服务端时钟）；扣除上行链路延迟，避免高延迟下状态滞后
  const rawHostTs = Number(msg.host_ts)
  const hostTs = Number.isFinite(rawHostTs) && rawHostTs > 0
    ? Math.max(now - 2000, Math.min(now, Math.round(rawHostTs)))
    : now

  if (action === 'sync') {
    // 周期校准：不改状态，只把房主当前位置换算到服务端时钟后广播给其他成员
    const pos = Math.max(0, Number(msg.position) || 0)
    const at = room.playing ? hostTs : now
    const adjusted = room.playing
      ? pos + Math.max(0, (now - at) / 1000) * room.rate
      : pos
    const syncState = {
      type: 'state',
      action: 'sync',
      episode_id: room.episode_id,
      position_sec: adjusted,
      playing: room.playing,
      rate: room.rate,
      state_seq: room.state_seq,
      state_at: now,
      cid: msg.cid ? String(msg.cid) : null,
      by: briefUser(ws._user),
      server_time: now,
    }
    // 回发给房主自己用于校准锚点，同时给其他成员（接收端按 cid 忽略自己的回声）
    broadcastRoom(room, syncState)
    return
  }

  if (action === 'play') {
    if (msg.position !== undefined && msg.position !== null) {
      room.position_sec = Math.max(0, Number(msg.position) || 0)
    }
    room.playing = true
    room.state_at = hostTs
  } else if (action === 'pause' || action === 'sync-end') {
    if (msg.position !== undefined && msg.position !== null) {
      room.position_sec = Math.max(0, Number(msg.position) || 0)
    }
    room.playing = false
    room.state_at = now
  } else if (action === 'seek') {
    room.position_sec = Math.max(0, Number(msg.position) || 0)
    room.state_at = hostTs
  } else if (action === 'rate') {
    const r = Number(msg.rate)
    if (!Number.isFinite(r) || r <= 0 || r > 4) {
      return send(ws, { type: 'error', msg: '倍速不合法' })
    }
    if (room.playing) room.position_sec = currentPosition(room, now)
    room.rate = r
    room.state_at = now
  } else if (action === 'episode') {
    const epId = Number(msg.episode_id || 0)
    if (!epId) return send(ws, { type: 'error', msg: '缺少剧集' })
    if (room.episode_id === epId) return
    // 校验：只能切换到同一部番剧下的剧集（复用 PHP 的剧集接口）
    let epData
    try {
      const res = await phpRequest('GET', `/api/episodes/${epId}`, { token: ws._token })
      epData = unwrap(res)
    } catch {
      return send(ws, { type: 'error', msg: '剧集不存在或无法加载' })
    }
    const epAnimeId = Number(
      epData?.episode?.anime_id || epData?.anime?.id || 0
    )
    if (room.anime_id > 0 && epAnimeId > 0 && epAnimeId !== room.anime_id) {
      return send(ws, { type: 'error', msg: '只能切换当前番剧的集数' })
    }
    if (room.anime_id === 0 && epAnimeId > 0) room.anime_id = epAnimeId
    room.episode_id = epId
    room.position_sec = 0
    room.playing = false
    room.state_at = now
  }

  room.state_seq += 1
  schedulePersist(room)

  const state = {
    type: 'state',
    action,
    episode_id: room.episode_id,
    position_sec: room.position_sec,
    playing: room.playing,
    rate: room.rate,
    state_seq: room.state_seq,
    state_at: room.state_at,
    cid: msg.cid ? String(msg.cid) : null,
    by: briefUser(ws._user),
    server_time: now,
  }
  broadcastRoom(room, state)
}

async function appendChat(ws, room, msg) {
  if (room.closed) return send(ws, { type: 'error', msg: '房间已关闭' })
  const text = String(msg.text || '').trim()
  if (!text) return
  if (text.length > 500) {
    return send(ws, { type: 'error', msg: '消息最长 500 字' })
  }
  const m = room.members.get(ws)
  const now = Date.now()
  if (m) {
    m.chatTimes = (m.chatTimes || []).filter((t) => now - t < 2000)
    if (m.chatTimes.length >= 4) {
      return send(ws, { type: 'error', msg: '发送太快了，稍后再说' })
    }
    m.chatTimes.push(now)
  }

  let row
  try {
    const res = await phpRequest('POST', `/api/watch/rooms/${room.id}/chat`, {
      headers: { 'X-Watch-Key': WATCH_KEY },
      body: { user_id: ws._user.id, content: text, kind: 0 },
    })
    row = unwrap(res)
  } catch (e) {
    return send(ws, { type: 'error', msg: e.message || '发送失败' })
  }

  broadcastRoom(room, { type: 'chat', message: row, server_time: Date.now() })
}

console.log(`[watch-gateway] listening ws://127.0.0.1:${PORT} php=${PHP_PROTOCOL}://${PHP_HOST}:${PHP_PORT} host=${PHP_HOST_HEADER}`)
