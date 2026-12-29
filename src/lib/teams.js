// 新东方 OJ 教师登录态 + 团队接口（全部走本机 127.0.0.1:3789 的薄服务代理，令牌不落浏览器）
import { reactive } from 'vue'
import { apiFetch } from './http'

export const ojAuth = reactive({
  loaded: false,
  loading: false,
  loggedIn: false,
  expired: false,
  user: null,
  loginAt: '',
  method: '',
  source: '',
  expiresAt: '',
  error: ''
})

function applyAuth(data) {
  ojAuth.loaded = true
  ojAuth.loggedIn = !!data?.loggedIn
  ojAuth.expired = !!data?.expired
  ojAuth.user = data?.user || null
  ojAuth.loginAt = data?.loginAt || ''
  ojAuth.method = data?.method || ''
  ojAuth.source = data?.source || ''
  ojAuth.expiresAt = data?.expiresAt || ''
  ojAuth.error = data?.error || ''
}

async function readJson(res) {
  let data = null
  try { data = await res.json() } catch { /* ignore */ }
  return data
}

export async function loadOjAuth() {
  ojAuth.loading = true
  try {
    let res
    try {
      res = await fetch('/api/oj/auth', { cache: 'no-store' })
    } catch {
      throw new Error('本地服务未启动，请先运行 npm start')
    }
    const data = await readJson(res)
    if (!data) throw new Error('本地服务没响应')
    applyAuth(data)
    return data
  } catch (e) {
    ojAuth.loaded = true
    ojAuth.loggedIn = false
    ojAuth.expired = false
    ojAuth.error = e.message || '读取登录态失败'
    return null
  } finally {
    ojAuth.loading = false
  }
}

/** 业务接口返回 401 时调用：立刻退回全站登录门 */
export function markOjExpired(message) {
  ojAuth.loaded = true
  ojAuth.loggedIn = false
  ojAuth.expired = true
  if (message) ojAuth.error = message
}

async function postAuth(path, body) {
  let res
  try {
    res = await apiFetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    })
  } catch {
    throw new Error('本地服务未启动，请先运行 npm start')
  }
  const data = await readJson(res)
  if (!res.ok || !data || data.ok === false) throw new Error(data?.error || `请求失败（HTTP ${res.status}）`)
  return data
}

/** 一键读取本机 Edge / Chrome 中新东方 OJ 的教师登录态 */
export async function loginOjFromBrowser() {
  const data = await postAuth('/api/oj/auth/browser')
  applyAuth(data)
  return data
}

/** 兜底：粘贴 OJ 登录令牌（localStorage.token） */
export async function loginOjByToken(token) {
  const data = await postAuth('/api/oj/auth/token', { token })
  applyAuth(data)
  return data
}

export async function logoutOj() {
  try { await postAuth('/api/oj/auth/logout') } catch { /* ignore */ }
  applyAuth({ loggedIn: false, expired: false })
}

function markExpired(message) {
  markOjExpired(message)
}

async function teamGet(path, { method = 'GET', body } = {}) {
  let res
  try {
    res = await apiFetch(path, {
      method,
      cache: 'no-store',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined
    })
  } catch {
    throw new Error('本地服务未启动，请先运行 npm start')
  }
  const data = await readJson(res)
  if (!data) throw new Error(`读取团队失败（HTTP ${res.status}）`)
  if (res.status === 401 || data.code === 'NEED_LOGIN') {
    markExpired(data.error)
    const err = new Error(data.error || '教师登录已过期，请重新登录')
    err.code = 'NEED_LOGIN'
    throw err
  }
  if (!data.ok) {
    const err = new Error(data.error || '读取团队信息失败')
    err.code = data.code || ''
    err.status = res.status
    throw err
  }
  return data
}

export const fetchTeams = () => teamGet('/api/oj/teams?limit=100')
export const fetchTeam = (gid) => teamGet(`/api/oj/teams/${encodeURIComponent(gid)}`)
export const fetchTeamMembers = (gid, page = 1, limit = 12) => teamGet(`/api/oj/teams/${encodeURIComponent(gid)}/members?page=${page}&limit=${limit}`)
export const fetchTeamAnnouncements = (gid, page = 1, limit = 5) => teamGet(`/api/oj/teams/${encodeURIComponent(gid)}/announcements?page=${page}&limit=${limit}`)
export const fetchTeamProblems = (gid, page = 1, limit = 20) => teamGet(`/api/oj/teams/${encodeURIComponent(gid)}/problems?page=${page}&limit=${limit}`)
export const fetchTeamTrainings = (gid, page = 1, limit = 10) => teamGet(`/api/oj/teams/${encodeURIComponent(gid)}/trainings?page=${page}&limit=${limit}`)
export const fetchTeamContests = (gid, page = 1, limit = 10) => teamGet(`/api/oj/teams/${encodeURIComponent(gid)}/contests?page=${page}&limit=${limit}`)

/* -------- 团队训练：详情 / 训练密码验证 / 训练题目 -------- */
export const fetchTraining = (tid) => teamGet(`/api/oj/trainings/${encodeURIComponent(tid)}`)
export const registerTraining = (tid, password) => teamGet(`/api/oj/trainings/${encodeURIComponent(tid)}/register`, {
  method: 'POST',
  body: { password: String(password ?? '') }
})
export const fetchTrainingProblems = (tid) => teamGet(`/api/oj/trainings/${encodeURIComponent(tid)}/problems`)

/* -------- 团队比赛：详情 / 比赛密码验证 / 比赛题目 / 排行榜 -------- */
export const fetchContest = (cid) => teamGet(`/api/oj/contests/${encodeURIComponent(cid)}`)
export const registerContest = (cid, password) => teamGet(`/api/oj/contests/${encodeURIComponent(cid)}/register`, {
  method: 'POST',
  body: { password: String(password ?? '') }
})
export const fetchContestProblems = (cid) => teamGet(`/api/oj/contests/${encodeURIComponent(cid)}/problems`)
export const fetchContestRank = (cid, page = 1, limit = 50) => teamGet(`/api/oj/contests/${encodeURIComponent(cid)}/rank?page=${page}&limit=${limit}`)

/** 比赛权限中文名（OJ 返回 0 公开 / 1 私有 / 2 保护） */
export function contestAuthInfo(auth) {
  const n = Number(auth)
  if (n === 1) return { label: '私有比赛', cls: 't-private' }
  if (n === 2) return { label: '保护比赛', cls: 't-protected' }
  return { label: '公开比赛', cls: 't-public' }
}

/** 比赛赛制（0 ACM / 1 OI） */
export function contestRuleInfo(type) {
  return Number(type) === 0 ? { label: 'ACM 赛制', short: 'ACM' } : { label: 'OI 赛制', short: 'OI' }
}

/** 按开始/结束时间计算比赛状态（与团队比赛列表保持一致） */
export function contestStatusInfo(startTime, endTime, now = Date.now()) {
  const s = parseOjDate(startTime)?.getTime() || 0
  const e = parseOjDate(endTime)?.getTime() || 0
  if (s && now < s) return { label: '未开始', cls: 'pending' }
  if (e && now > e) return { label: '已结束', cls: 'ended' }
  return { label: '进行中', cls: 'running' }
}

/** 训练权限中文名（OJ 返回 Public / Protected / Private） */
export function trainingAuthInfo(auth) {
  const s = String(auth || '').toLowerCase()
  if (s === 'private') return { label: '私有训练', cls: 't-private' }
  if (s === 'protected') return { label: '保护训练', cls: 't-protected' }
  return { label: '公开训练', cls: 't-public' }
}

export const TEAM_TYPES = {
  1: { label: '公开团队', short: '公开' },
  2: { label: '保护团队', short: '保护' },
  3: { label: '私有团队', short: '私有' }
}

export const MEMBER_ROLES = {
  1: '申请中',
  2: '已拒绝',
  3: '正式成员',
  4: '团队管理员',
  5: '队长'
}

export function teamType(auth) {
  return TEAM_TYPES[Number(auth)] || { label: '团队', short: '团队' }
}

export function memberRole(auth) {
  return MEMBER_ROLES[Number(auth)] || '成员'
}

export function isOwnTeam(team, user) {
  if (!team || !user) return false
  const owner = String(team.owner || '')
  if (!owner) return false
  if (user.username && owner === user.username) return true
  if (user.uid && owner === user.uid) return true
  return false
}

/** 解析 OJ 返回的时间：兼容 2026/12/5 10:10:00、带时区的 ISO、时间戳 */
export function parseOjDate(value) {
  if (!value) return null
  if (typeof value === 'number') return new Date(value)
  const str = String(value).trim()
  if (/^\d{4}-\d{2}-\d{2}T/.test(str) && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(str)) {
    const d = new Date(str)
    return Number.isNaN(d.getTime()) ? null : d
  }
  const m = str.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/)
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0))
  const d = new Date(str)
  return Number.isNaN(d.getTime()) ? null : d
}

const pad2 = (n) => String(n).padStart(2, '0')

export function fmtDate(value) {
  const d = parseOjDate(value)
  if (!d) return value ? String(value).slice(0, 10) : ''
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

export function fmtDateTime(value) {
  const d = parseOjDate(value)
  if (!d) return value ? String(value) : ''
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

export function fmtFullDateTime(value) {
  const d = parseOjDate(value)
  if (!d) return value ? String(value) : ''
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

export function fmtDuration(seconds) {
  const s = Number(seconds) || 0
  if (!s) return ''
  if (s % 3600 === 0) return `${s / 3600} 小时`
  if (s >= 3600) return `${Math.floor(s / 3600)} 小时 ${Math.round((s % 3600) / 60)} 分钟`
  return `${Math.round(s / 60)} 分钟`
}

export function plainText(value, max = 160) {
  const s = String(value || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/```[\s\S]*$/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~|-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return s.length > max ? s.slice(0, max) + '…' : s
}

export function initialOf(name) {
  const s = String(name || '').trim()
  return s ? s.slice(0, 1).toUpperCase() : '?'
}