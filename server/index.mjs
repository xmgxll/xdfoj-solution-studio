// 题解工坊 · 本地服务
// 作用：① 托管前端静态文件（dist） ② 保存 API 配置到本机 ③ 代理 XDFOJ API（避免浏览器跨域）
// 只监听 127.0.0.1，不对外网开放；Token 只写入本机 server/data/config.json（已 gitignore）。

import http from 'node:http'
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ClassicLevel } from 'classic-level'
import { demoProblems } from './demo-problems.mjs'
import { createStore } from './store.mjs'
import { createAiSettings } from './ai-settings.mjs'
import { createOjJudge } from './oj-judge.mjs'
import { createOjStatus } from './oj-status.mjs'
import { createOjCodeFinder } from './oj-code.mjs'
import { createAiBatch } from './ai-batch.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const DIST = path.join(ROOT, 'dist')
const DATA_DIR = process.env.STUDIO_DATA_DIR ? path.resolve(process.env.STUDIO_DATA_DIR) : path.join(__dirname, 'data')
const CONFIG_FILE = path.join(DATA_DIR, 'config.json')
// 新东方 OJ 教师登录态（Authorization 令牌 + 教师资料），只写本机、不提交 git、不返回给前端
const OJ_AUTH_FILE = path.join(DATA_DIR, 'oj-auth.json')
// 本地硬盘数据库（题目 / 题解 / 预设 / 图片 / OJ 题目目录），不依赖浏览器 IndexedDB
const store = createStore(path.join(DATA_DIR, 'studio'))
const HOST = '127.0.0.1'
const PORT = Number(process.env.PORT || 3789)
const CATALOG_TTL_MS = 6 * 3600 * 1000
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/* ---------------- 本地服务安全边界 ---------------- */

// 浏览器侧写请求必须携带的 CSRF 令牌（前端启动后从 GET /api/csrf 获取，不写入磁盘）
const CSRF_TOKEN = crypto.randomBytes(24).toString('hex')
const CSRF_HEADER = 'x-studio-csrf'
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
const ASSET_MIME = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/gif', 'gif'],
  ['image/webp', 'webp']
])

// 只接受本机回环地址访问，防 DNS rebinding
function isLoopbackHost(hostHeader) {
  const raw = String(hostHeader || '').trim().toLowerCase()
  if (!raw) return false
  let hostname = raw
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']')
    if (end === -1) return false
    hostname = raw.slice(0, end + 1)
  } else {
    hostname = raw.split(':')[0]
  }
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]'
}

function isSameOriginRequest(req) {
  const origin = String(req.headers.origin || '').trim()
  if (!origin) return true
  if (origin === 'null') return false
  try {
    const o = new URL(origin)
    if (o.protocol !== 'http:' && o.protocol !== 'https:') return false
    return o.host.toLowerCase() === String(req.headers.host || '').toLowerCase()
  } catch {
    return false
  }
}

function hasBrowserMarker(req) {
  // Node/curl 脚本不会带 Origin 或 Sec-Fetch-Site（undici 只会带 Sec-Fetch-Mode: cors）
  return !!(req.headers.origin || req.headers['sec-fetch-site'])
}

function safeTokenEqual(input) {
  const a = Buffer.from(String(input || ''))
  const b = Buffer.from(CSRF_TOKEN)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

// 返回 null 表示放行，否则返回 { status, code, error }
function checkApiRequest(req, url) {
  if (!isLoopbackHost(req.headers.host)) {
    return { status: 403, code: 'BAD_HOST', error: '仅允许通过本机地址访问服务' }
  }
  if (SAFE_METHODS.has(req.method || 'GET')) return null
  const sfs = String(req.headers['sec-fetch-site'] || '').toLowerCase()
  if (sfs && sfs !== 'same-origin' && sfs !== 'none') {
    return { status: 403, code: 'CSRF_BLOCKED', error: '已拒绝跨站请求' }
  }
  if (!isSameOriginRequest(req)) {
    return { status: 403, code: 'CSRF_BLOCKED', error: '已拒绝跨站请求' }
  }
  if (hasBrowserMarker(req) && !safeTokenEqual(req.headers[CSRF_HEADER])) {
    return { status: 403, code: 'CSRF_INVALID', error: '页面令牌已失效，请刷新页面后重试' }
  }
  // JSON 接口拒绝 text/plain、表单等可被跨站简单请求伪造的 Content-Type
  if (url.pathname !== '/api/db/asset') {
    const ct = String(req.headers['content-type'] || '').toLowerCase()
    const hasBody = Number(req.headers['content-length'] || 0) > 0 || !!req.headers['transfer-encoding']
    if (ct && !ct.startsWith('application/json')) {
      return { status: 415, code: 'BAD_CONTENT_TYPE', error: '请求头 Content-Type 需为 application/json' }
    }
    if (hasBody && !ct.startsWith('application/json')) {
      return { status: 415, code: 'BAD_CONTENT_TYPE', error: '请求头 Content-Type 需为 application/json' }
    }
  }
  return null
}

function sniffImageType(buf) {
  if (!buf || buf.length < 4) return ''
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return 'image/png'
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.length >= 6) {
    const head6 = buf.subarray(0, 6).toString('ascii')
    if (head6 === 'GIF87a' || head6 === 'GIF89a') return 'image/gif'
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp'
  return ''
}

function normalizeImageMime(type) {
  const t = String(type || '').split(';')[0].trim().toLowerCase()
  if (t === 'image/jpg' || t === 'image/pjpeg') return 'image/jpeg'
  return t
}

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'SAMEORIGIN')
  res.setHeader('Referrer-Policy', 'same-origin')
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https: http:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "frame-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'"
  ].join('; '))
}

// 真实接口约定（见 XDFOJ_API接口清单.md）：
//   Base：https://code.xdf.cn/api/oj；响应 { status: 200, data, msg }；
//   题面接口 GET /get-problem-detail?problemId=P1010 公开可读，无需 Token；
//   如需登录态：请求头 Authorization: <token>（原始 token，不加 Bearer 前缀，对应 authType: 'header'）。
const DEFAULT_CONFIG = {
  demoMode: false,
  apiBaseUrl: 'https://code.xdf.cn/api/oj',
  authType: 'none', // none（公开接口）| header（Authorization: 原始 token）| bearer | query
  token: '',
  tokenHeaderName: 'Authorization',
  tokenQueryName: 'token',
  problemPath: '/get-problem-detail',
  problemIdParam: 'problemId',
  listPath: '/get-problem-list',
  autoSync: true,
  syncImages: true,
  teacherName: '方老师',
  lastSyncAt: '',
  lastTest: null
}

async function readConfig() {
  try {
    const raw = await fsp.readFile(CONFIG_FILE, 'utf8')
    return { ...DEFAULT_CONFIG, ...JSON.parse(raw) }
  } catch {
    return { ...DEFAULT_CONFIG }
  }
}

let writeChain = Promise.resolve()
function writeConfig(cfg) {
  writeChain = writeChain.then(async () => {
    await fsp.mkdir(DATA_DIR, { recursive: true })
    const tmp = CONFIG_FILE + '.tmp'
    await fsp.writeFile(tmp, JSON.stringify(cfg, null, 2), 'utf8')
    await fsp.rename(tmp, CONFIG_FILE)
  })
  return writeChain
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  })
  res.end(body)
}

function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > limit) {
        reject(new Error('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => {
      if (!chunks.length) return resolve({})
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new Error('请求体不是合法 JSON'))
      }
    })
    req.on('error', reject)
  })
}

function readRawBody(req, limit = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (c) => {
      size += c.length
      if (size > limit) {
        reject(new Error('请求体过大（图片上限 25MB）'))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

/* ---------------- XDFOJ API helpers ---------------- */

function buildUrl(cfg, pathname, params = {}) {
  const base = String(cfg.apiBaseUrl || '').trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(base)) throw new Error('API 地址需以 http:// 或 https:// 开头')
  const p = String(pathname || '').startsWith('/') ? pathname : '/' + pathname
  const u = new URL(base + p)
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, v)
  }
  return u.toString()
}

// 题目接口统一使用当前教师账号登录态调用，不再读取配置文件里的 API Token
function teacherHeaders(token) {
  const headers = { Accept: 'application/json' }
  if (token) headers.Authorization = token
  return headers
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 9000) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    return await fetch(url, { ...options, signal: ctrl.signal })
  } finally {
    clearTimeout(timer)
  }
}

function pickPayload(json) {
  let p = json
  const keys = ['data', 'result', 'problem', 'problemDetail', 'problemVo', 'problemInfo', 'record']
  for (let depth = 0; depth < 5; depth++) {
    if (!p || typeof p !== 'object' || Array.isArray(p)) break
    let moved = false
    for (const k of keys) {
      if (p[k] !== undefined && p[k] !== null && typeof p[k] === 'object' && !Array.isArray(p[k])) {
        p = p[k]
        moved = true
        break
      }
    }
    if (!moved) break
  }
  return p && typeof p === 'object' ? p : {}
}

function field(p, ...keys) {
  for (const k of keys) {
    if (p[k] !== undefined && p[k] !== null && p[k] !== '') return p[k]
  }
  return ''
}

function asText(v) {
  if (v === undefined || v === null) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'number') return String(v)
  if (typeof v === 'object') return v.text || v.content || v.value || JSON.stringify(v)
  return String(v)
}

function asTags(v) {
  if (!v) return []
  if (Array.isArray(v)) {
    return v
      .map((t) => (typeof t === 'string' ? t : t?.name || t?.label || t?.tagName || ''))
      .filter(Boolean)
  }
  if (typeof v === 'string') return v.split(/[,，\s]+/).filter(Boolean)
  return []
}

// 真实接口的样例是字符串：<input>...</input><output>...</output>（可重复多组）
function decodeEntities(s) {
  return String(s)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
}
function parseExamplesHtml(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return []
  const out = []
  const re = /<input>([\s\S]*?)<\/input>\s*<output>([\s\S]*?)<\/output>/gi
  let m
  while ((m = re.exec(raw))) {
    out.push({
      input: decodeEntities(m[1]).replace(/^\n+|\n+$/g, ''),
      output: decodeEntities(m[2]).replace(/^\n+|\n+$/g, '')
    })
  }
  return out
}

// 真实接口 difficulty 为数字（取自 XDFOJ 前端难度定义）：0 语法入门 / 1 CSP-J- / 2 CSP-J/CSP-S- / 3 CSP-J+/CSP-S / 4 CSP-S+/省选- / 5 省选/NOI / 6 NOI/NOI+/CTSC
const DIFF_MAP = { 0: '语法入门', 1: 'CSP-J-', 2: 'CSP-J', 3: 'CSP-J+', 4: 'CSP-S', 5: '省选', 6: '省选' }
function mapDifficulty(v) {
  if (v === undefined || v === null || v === '') return ''
  if (typeof v === 'object') return String(v.name || v.label || v.title || '')
  const s = String(v).trim()
  if (/^\d+$/.test(s)) return DIFF_MAP[s] || ''
  return s
}

function asSamples(p) {
  if (typeof p.examples === 'string' && p.examples.trim()) {
    const parsed = parseExamplesHtml(p.examples)
    if (parsed.length) return parsed
  }
  let list = p.sampleList || p.samples || p.sample || p.problemSampleList || p.caseList || p.testCases
  if (p.sampleInput !== undefined || p.sampleOutput !== undefined) {
    list = [{ input: p.sampleInput, output: p.sampleOutput }]
  }
  if (!Array.isArray(list)) return []
  return list
    .map((s) => ({
      input: asText(s?.input ?? s?.in ?? s?.stdin ?? s?.sampleInput ?? ''),
      output: asText(s?.output ?? s?.out ?? s?.stdout ?? s?.sampleOutput ?? '')
    }))
    .filter((s) => s.input || s.output)
}

function normLimit(v, unit) {
  if (v === undefined || v === null || v === '') return ''
  const s = String(v).trim()
  if (/[a-zA-Z\u4e00-\u9fa5]/.test(s)) return s
  return s + ' ' + unit
}

function normalizeProblem(raw, fallbackId) {
  const p = pickPayload(raw)
  const diff = mapDifficulty(field(p, 'difficultyName', 'difficultyLabel', 'difficulty'))
  const ojId = String(field(p, 'problemId', 'pid', 'problemCode', 'code', 'id') || fallbackId || '')
  const tags = asTags(p.tags || p.tagList || p.labels || p.tagNames || p.classification)
  return {
    ojId,
    title: asText(field(p, 'title', 'problemTitle', 'name')),
    difficulty: String(diff || ''),
    timeLimit: normLimit(field(p, 'timeLimit', 'time_limit', 'time'), 'MS'),
    memoryLimit: normLimit(field(p, 'memoryLimit', 'memory_limit', 'memory'), 'MB'),
    tags,
    description: asText(field(p, 'description', 'problemDescription', 'content', 'statement', 'desc')),
    input: asText(field(p, 'input', 'inputDescription', 'inputDesc', 'inputFormat')),
    output: asText(field(p, 'output', 'outputDescription', 'outputDesc', 'outputFormat')),
    samples: asSamples(p),
    hint: asText(field(p, 'hint', 'tip', 'hintContent', 'remark', 'note', 'sampleExplain'))
  }
}

async function callRealProblem(cfg, ojId, token) {
  const url = buildUrl(cfg, cfg.problemPath || '/get-problem-detail', {
    [cfg.problemIdParam || 'problemId']: ojId
  })
  const res = await fetchWithTimeout(url, { headers: teacherHeaders(token) })
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    /* ignore */
  }
  if (!res.ok) {
    const m = json?.msg || json?.message || ''
    if (res.status === 401 || res.status === 403) {
      throw new Error(`OJ 接口鉴权失败 HTTP ${res.status}${m ? '：' + m : ''}，请重新登录教师账号`)
    }
    throw new Error(`OJ 接口返回 HTTP ${res.status}${m ? '：' + m : ''}`)
  }
  if (!json) throw new Error('OJ 接口返回的不是 JSON，请检查 API 地址与接口路径')
  if (json.status !== undefined && Number(json.status) !== 200) {
    throw new Error('OJ 接口返回错误：' + (json.msg || json.message || 'status ' + json.status))
  }
  if (json.code !== undefined && json.code !== 0 && json.code !== 200 && json.success !== true && json.ok !== true) {
    if (json.success === false || json.code) {
      const msg = json.message || json.msg || json.error
      if (msg) throw new Error('OJ 接口返回错误：' + msg)
    }
  }
  const problem = normalizeProblem(json, ojId)
  // 真实接口把标签放在 data.tags（与 data.problem 平级），单独补上
  const dataNode = json && typeof json.data === 'object' && json.data ? json.data : null
  if (dataNode && Array.isArray(dataNode.tags)) {
    const names = asTags(dataNode.tags)
    if (names.length) problem.tags = names
  }
  if (!problem.title && !problem.description) {
    throw new Error('未从 OJ 返回内容中识别到题面字段，请核对接口文档后调整解析')
  }
  return problem
}

// 题目列表：GET /get-problem-list?currentPage&limit&keyword&difficulty&tagId
// 返回 data.records[]: { pid（内部数字 id）, problemId（题号）, title, difficulty, tags[], ac, ... }
async function callRealProblemList(cfg, { keyword = '', page = 1, limit = 10, difficulty = '', tagId = '' } = {}, token) {
  const url = buildUrl(cfg, cfg.listPath || '/get-problem-list', {
    currentPage: page, limit, keyword, difficulty, tagId
  })
  const res = await fetchWithTimeout(url, { headers: teacherHeaders(token) }, 12000)
  const text = await res.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* ignore */ }
  if (!res.ok) throw new Error(`OJ 题目列表接口返回 HTTP ${res.status}${json?.msg ? '：' + json.msg : ''}`)
  if (!json) throw new Error('OJ 题目列表接口返回的不是 JSON')
  if (json.status !== undefined && Number(json.status) !== 200) {
    throw new Error('OJ 题目列表接口返回错误：' + (json.msg || json.message || 'status ' + json.status))
  }
  const d = json.data || {}
  const records = Array.isArray(d.records) ? d.records : (Array.isArray(d.list) ? d.list : (Array.isArray(d.rows) ? d.rows : []))
  return {
    total: Number(d.total ?? records.length),
    current: Number(d.current ?? page),
    pages: Math.max(1, Number(d.pages ?? 1)),
    size: Number(d.size ?? limit),
    records: records.map((r) => ({
      pid: Number(r.pid ?? r.id) || null,
      problemId: String(r.problemId || r.pid || ''),
      title: asText(r.title || r.name || ''),
      difficulty: mapDifficulty(r.difficulty),
      tags: asTags(r.tags),
      ac: r.ac ?? null,
      submitCount: (typeof r.total === 'number' ? r.total : null)
    })).filter((r) => r.problemId)
  }
}

/* ---------------- XDFOJ 题目目录同步（全量多页 → 本地 catalog + 题库题号登记） ---------------- */

const catalogStatus = {
  syncing: false,
  error: '',
  progress: { page: 0, totalPages: 0, fetched: 0, total: 0 },
  lastAdded: 0,
  upToDate: false,
  startedAt: '',
  finishedAt: ''
}

function publicCatalogStatus() {
  const cat = store.getCatalog()
  return {
    ok: true,
    syncing: !!catalogStatus.syncing,
    error: catalogStatus.error,
    progress: { ...catalogStatus.progress },
    lastAdded: catalogStatus.lastAdded,
    upToDate: !!catalogStatus.upToDate,
    startedAt: catalogStatus.startedAt,
    finishedAt: catalogStatus.finishedAt,
    syncedAt: cat.syncedAt,
    mode: cat.mode,
    count: cat.items.length,
    total: Number(cat.total) || cat.items.length
  }
}

function normalizeCatalogRows(records) {
  const out = []
  const seen = new Set()
  for (const r of records || []) {
    const ojId = String(r.problemId || '').trim().toUpperCase()
    if (!ojId || seen.has(ojId)) continue
    seen.add(ojId)
    out.push({ ojId, pid: Number(r.pid) || null, title: r.title || '', difficulty: r.difficulty || '', tags: r.tags || [], ac: r.ac ?? null, submitCount: r.submitCount ?? null })
  }
  return out
}

async function runCatalogSync(cfg, token) {
  const startedAt = new Date().toISOString()
  Object.assign(catalogStatus, {
    syncing: true, error: '', lastAdded: 0, upToDate: false, startedAt, finishedAt: '',
    progress: { page: 0, totalPages: 0, fetched: 0, total: 0 }
  })
  try {
    let items = []
    let total = 0
    if (cfg.demoMode) {
      items = normalizeCatalogRows(demoProblems.map((p) => ({ problemId: p.ojId, title: p.title, difficulty: p.difficulty || '', tags: p.tags || [] })))
      total = items.length
      catalogStatus.progress = { page: 1, totalPages: 1, fetched: items.length, total }
      await sleep(260)
    } else {
      const LIMIT = 500
      const first = await callRealProblemList(cfg, { page: 1, limit: LIMIT }, token)
      total = first.total
      let pages = Math.max(1, first.pages, Math.ceil((total || first.records.length) / LIMIT))
      const pageMap = new Map([[1, first.records]])
      let fetched = first.records.length
      let pagesDone = 1
      catalogStatus.progress = { page: pagesDone, totalPages: pages, fetched, total }
      let nextPage = 2
      const worker = async () => {
        while (true) {
          const p = nextPage++
          if (p > pages) return
          let lastErr = null
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              const r = await callRealProblemList(cfg, { page: p, limit: LIMIT }, token)
              pageMap.set(p, r.records)
              fetched += r.records.length
              pagesDone++
              catalogStatus.progress = { page: pagesDone, totalPages: pages, fetched, total }
              if (p === 1 && r.pages > pages) pages = r.pages
              lastErr = null
              break
            } catch (e) {
              lastErr = e
              await sleep(350 * (attempt + 1))
            }
          }
          if (lastErr) throw lastErr
        }
      }
      await Promise.all(Array.from({ length: Math.min(3, Math.max(1, pages - 1)) }, () => worker()))
      const seen = new Set()
      for (let p = 1; p <= pages; p++) {
        for (const it of normalizeCatalogRows(pageMap.get(p) || [])) {
          if (seen.has(it.ojId)) continue
          seen.add(it.ojId)
          items.push(it)
        }
      }
      total = items.length
    }
    const syncedAt = new Date().toISOString()
    await store.saveCatalog({ mode: cfg.demoMode ? 'demo' : 'real', syncedAt, total, items })
    const merged = await store.mergeCatalog(items)
    Object.assign(catalogStatus, {
      syncing: false, lastAdded: merged.added, finishedAt: syncedAt,
      progress: { page: catalogStatus.progress.totalPages || 1, totalPages: catalogStatus.progress.totalPages || 1, fetched: items.length, total: items.length }
    })
    console.log(`[catalog] synced ${items.length} problems (added ${merged.added}) mode=${cfg.demoMode ? 'demo' : 'real'}`)
  } catch (err) {
    Object.assign(catalogStatus, { syncing: false, error: err.message || String(err), finishedAt: new Date().toISOString() })
    console.error('[catalog] sync failed:', err.message || err)
  }
}

async function triggerCatalogSync(auto, token) {
  if (catalogStatus.syncing) return publicCatalogStatus()
  const cfg = await readConfig()
  const mode = cfg.demoMode ? 'demo' : 'real'
  const cat = store.getCatalog()
  const fresh = cat.items.length > 0 && cat.mode === mode && cat.syncedAt && (Date.now() - new Date(cat.syncedAt).getTime() < CATALOG_TTL_MS)
  if (auto && fresh) {
    // 目录还在有效期内：不重复拉取，只把可能缺失的题号补登记进本地题库
    const merged = await store.mergeCatalog(cat.items)
    Object.assign(catalogStatus, { syncing: false, error: '', lastAdded: merged.added, upToDate: true })
    return publicCatalogStatus()
  }
  Object.assign(catalogStatus, {
    syncing: true, error: '', lastAdded: 0, upToDate: false, startedAt: new Date().toISOString(), finishedAt: '',
    progress: { page: 0, totalPages: 0, fetched: 0, total: 0 }
  })
  runCatalogSync(cfg, token).catch((e) => Object.assign(catalogStatus, { syncing: false, error: e.message || String(e) }))
  return publicCatalogStatus()
}

/* ---------------- 新东方 OJ 教师登录 & 团队信息 ---------------- */

function jwtExpMs(token) {
  try {
    const part = String(token || '').split('.')[1]
    if (!part) return 0
    const payload = JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'))
    return payload.exp ? Number(payload.exp) * 1000 : 0
  } catch {
    return 0
  }
}

function slimOjUser(u) {
  if (!u || typeof u !== 'object') return null
  return {
    uid: String(u.uid || ''),
    username: String(u.username || ''),
    nickname: String(u.nickname || ''),
    realname: String(u.realname || ''),
    avatar: String(u.avatar || ''),
    email: String(u.email || ''),
    school: String(u.school || ''),
    isTeacher: String(u.isTeacher ?? ''),
    titleName: String(u.titleName || ''),
    titleColor: String(u.titleColor || '')
  }
}

async function readOjSession() {
  try {
    const raw = await fsp.readFile(OJ_AUTH_FILE, 'utf8')
    const s = JSON.parse(raw)
    if (!s || typeof s.token !== 'string' || !s.token) return null
    return s
  } catch {
    return null
  }
}

let ojAuthWriteChain = Promise.resolve()
async function writeOjSession(session) {
  ojAuthWriteChain = ojAuthWriteChain.then(async () => {
    await fsp.mkdir(DATA_DIR, { recursive: true })
    const tmp = OJ_AUTH_FILE + '.tmp'
    await fsp.writeFile(tmp, JSON.stringify(session, null, 2), 'utf8')
    await fsp.rename(tmp, OJ_AUTH_FILE)
  }).catch(async () => {
    await fsp.mkdir(DATA_DIR, { recursive: true })
    await fsp.writeFile(OJ_AUTH_FILE, JSON.stringify(session, null, 2), 'utf8')
  })
  return ojAuthWriteChain
}

async function publicOjAuthState() {
  const s = await readOjSession()
  if (!s?.token) return { ok: true, loggedIn: false, expired: false }
  const exp = jwtExpMs(s.token)
  const expired = !!exp && exp < Date.now()
  const nonTeacher = !!s.user && String(s.user.isTeacher ?? '1') !== '1'
  return {
    ok: true,
    loggedIn: !expired && !nonTeacher,
    expired,
    error: nonTeacher ? '仅教师账号可用' : '',
    user: slimOjUser(s.user) || { uid: '', username: '', nickname: '新东方 OJ 教师', avatar: '', school: '', isTeacher: '1', email: '', realname: '', titleName: '', titleColor: '' },
    loginAt: s.loginAt || '',
    method: s.method || 'browser',
    source: s.browser ? `${s.browser}${s.profile ? ' · ' + s.profile : ''}` : '',
    expiresAt: exp ? new Date(exp).toISOString() : ''
  }
}

/** 校验本机教师登录态：未登录 / 已过期 / 非教师账号一律不可访问系统接口 */
async function requireTeacherSession() {
  const s = await readOjSession()
  if (!s?.token) return { ok: false, error: '请先登录新东方 OJ 教师账号' }
  const exp = jwtExpMs(s.token)
  if (exp && exp < Date.now()) return { ok: false, error: '教师登录已过期，请重新登录' }
  if (s.user && String(s.user.isTeacher ?? '1') !== '1') return { ok: false, error: '仅教师账号可用' }
  return { ok: true, session: s }
}

/** 调用新东方 OJ 开放接口（带教师 Authorization 令牌），统一处理 { status, data, msg } 结构 */
async function ojApi(cfg, token, pathname, { method = 'GET', params = {}, body = null } = {}, timeoutMs = 12000) {
  const base = String(cfg.apiBaseUrl || DEFAULT_CONFIG.apiBaseUrl).trim().replace(/\/+$/, '')
  const origin = new URL(base).origin
  const u = new URL(base + (String(pathname).startsWith('/') ? pathname : '/' + pathname))
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, v)
  }
  const headers = { Accept: 'application/json', Origin: origin, Referer: origin + '/oj/' }
  if (token) headers.Authorization = token
  if (body !== null) headers['Content-Type'] = 'application/json'
  const r = await fetchWithTimeout(u.toString(), {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined
  }, timeoutMs)
  const text = await r.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* 非 JSON 响应按状态码处理 */ }
  if (r.status === 401 || (json && Number(json.status) === 401)) {
    const err = new Error('新东方 OJ 登录已失效，请重新进行教师登录')
    err.code = 'OJ_AUTH'
    throw err
  }
  if (!r.ok) {
    const err = new Error(json?.msg || json?.message || `新东方 OJ 接口返回 HTTP ${r.status}`)
    err.code = 'OJ_HTTP'
    throw err
  }
  if (json && json.status !== undefined && Number(json.status) !== 200) {
    const err = new Error(json.msg || `新东方 OJ 接口错误（${json.status}）`)
    err.code = Number(json.status) === 403 ? 'OJ_FORBIDDEN' : 'OJ_ERROR'
    throw err
  }
  if (!json) throw new Error('新东方 OJ 返回了非 JSON 内容')
  return json.data !== undefined ? json.data : json
}

/* ---------------- AI 批量题解服务 ---------------- */

const aiSettings = createAiSettings({ dataDir: DATA_DIR, rootDir: ROOT })

async function serviceOjRequest(pathname, opts = {}, timeoutMs = 12000) {
  const cfg = await readConfig()
  const sess = await readOjSession()
  if (!sess?.token) throw Object.assign(new Error('请先登录新东方 OJ 教师账号'), { code: 'OJ_AUTH' })
  try {
    return await ojApi(cfg, sess.token, pathname, opts, timeoutMs)
  } catch (err) {
    if (/fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|socket/i.test(String(err?.message || ''))) {
      throw new Error('无法连接新东方 OJ，请检查网络后重试')
    }
    throw err
  }
}

const ojJudge = createOjJudge({ ojRequest: serviceOjRequest })
const ojStatus = createOjStatus({ store, ojRequest: serviceOjRequest })
const ojCode = createOjCodeFinder({ ojRequest: serviceOjRequest })
const aiBatch = createAiBatch({ dataDir: DATA_DIR, settings: aiSettings, judge: ojJudge, store, codeFinder: ojCode })

/* -------- 读取本机 Edge / Chrome 中已登录的新东方 OJ 教师会话 -------- */

function browserUserDataDirs() {
  const home = os.homedir()
  const list = []
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    list.push({ browser: 'Chrome', dir: path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'User Data') })
    list.push({ browser: 'Chrome Beta', dir: path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome Beta', 'User Data') })
    list.push({ browser: 'Chrome SxS', dir: path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome SxS', 'User Data') })
    list.push({ browser: 'Chromium', dir: path.join(process.env.LOCALAPPDATA, 'Chromium', 'User Data') })
    list.push({ browser: 'Edge', dir: path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Edge', 'User Data') })
  } else if (process.platform === 'darwin') {
    list.push({ browser: 'Chrome', dir: path.join(home, 'Library', 'Application Support', 'Google', 'Chrome') })
    list.push({ browser: 'Edge', dir: path.join(home, 'Library', 'Application Support', 'Microsoft Edge') })
  } else {
    list.push({ browser: 'Chrome', dir: path.join(home, '.config', 'google-chrome') })
    list.push({ browser: 'Chromium', dir: path.join(home, '.config', 'chromium') })
  }
  return list
}

async function listBrowserProfiles() {
  const out = []
  for (const { browser, dir } of browserUserDataDirs()) {
    let entries = []
    try { entries = await fsp.readdir(dir, { withFileTypes: true }) } catch { continue }
    for (const e of entries) {
      if (!e.isDirectory()) continue
      const lsDir = path.join(dir, e.name, 'Local Storage', 'leveldb')
      let files = []
      try { files = await fsp.readdir(lsDir) } catch { continue }
      let mtime = 0
      for (const f of files) {
        if (f === 'LOCK' || f === 'LOG' || f === 'LOG.old') continue
        try { const st = await fsp.stat(path.join(lsDir, f)); if (st.isFile() && st.mtimeMs > mtime) mtime = st.mtimeMs } catch { /* 忽略正在轮转的文件 */ }
      }
      out.push({ browser, profile: e.name, dir: lsDir, mtime })
    }
  }
  // 最新写入的配置排在前面：Chrome / Edge 同时登录时优先用最近登录的那个
  out.sort((a, b) => b.mtime - a.mtime)
  return out
}

/** 复制一份 localStorage 快照再读（浏览器运行时原文件被占用；只读取 code.xdf.cn 的 token / userInfo） */
async function readXdfBrowserStorage(lsDir) {
  let lastErr = null
  for (let attempt = 0; attempt < 3; attempt++) {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'studio-oj-ls-'))
    let db = null
    try {
      const files = await fsp.readdir(lsDir)
      for (const f of files) {
        if (f === 'LOCK' || f === 'LOG' || f === 'LOG.old') continue
        await fsp.copyFile(path.join(lsDir, f), path.join(tmp, f))
      }
      db = new ClassicLevel(tmp, { keyEncoding: 'buffer', valueEncoding: 'buffer', createIfMissing: false })
      await db.open()
      const out = {}
      for await (const [k, v] of db.iterator()) {
        const ks = k.toString('utf8')
        if (!ks.startsWith('_https://code.xdf.cn') && !ks.startsWith('_http://code.xdf.cn')) continue
        const name = ks.replace(/^_https?:\/\/code\.xdf\.cn[\x00-\x03]+/, '')
        if (!['token', 'userInfo', 'userData'].includes(name)) continue
        let val = ''
        if (v.length) {
          const prefix = v[0]
          val = prefix === 0 ? v.subarray(1).toString('utf16le') : v.subarray(1).toString('utf8')
        }
        out[name] = val
      }
      return out
    } catch (e) {
      lastErr = e
      await sleep(80)
    } finally {
      try { if (db) await db.close() } catch { /* ignore */ }
      await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {})
    }
  }
  throw lastErr || new Error('读取浏览器本地存储失败')
}

/**
 * 一键读取本机浏览器中新东方 OJ 的教师登录态，校验令牌有效后保存到本机。
 * Chrome / Edge 的 localStorage 是延迟批量落盘的：刚在浏览器里登录完马上点读取，
 * 磁盘快照里可能还没有 token。这里会在 6 秒内等待浏览器把数据写下来再重读。
 */
async function importTeacherSessionFromBrowser(cfg) {
  const WAIT_MS = 6000
  const started = Date.now()
  let tried = []
  let sawDataDir = false
  for (const { dir } of browserUserDataDirs()) {
    try { const st = await fsp.stat(dir); if (st.isDirectory()) { sawDataDir = true; break } } catch { /* ignore */ }
  }
  let lastFp = null
  while (true) {
    const profiles = await listBrowserProfiles()
    if (profiles.length) sawDataDir = true
    const fp = profiles.map((p) => `${p.browser}:${p.profile}:${p.mtime}`).join('|')
    if (fp !== lastFp) {
      lastFp = fp
      const roundTried = []
      let sawToken = false
      for (const p of profiles) {
        let data = null
        try { data = await readXdfBrowserStorage(p.dir) } catch (e) {
          roundTried.push(`${p.browser} ${p.profile}: ${e.message || '读取失败'}`)
          continue
        }
        const token = String(data.token || '').trim()
        if (!token) continue
        sawToken = true
        let user = null
        try { user = data.userInfo ? JSON.parse(data.userInfo) : null } catch { /* ignore */ }
        if (user && String(user.isTeacher ?? '') !== '1') {
          roundTried.push(`${p.browser} 里是学员账号，请改用教师账号登录`)
          continue
        }
        const exp = jwtExpMs(token)
        if (exp && exp < Date.now()) {
          roundTried.push(`${p.browser} 的新东方 OJ 登录已过期，请重新登录`)
          continue
        }
        try {
          await ojApi(cfg, token, '/get-group-list', { params: { currentPage: 1, limit: 1, onlyMine: 'true' } })
        } catch (e) {
          roundTried.push(`${p.browser} 的新东方 OJ 登录已失效，请重新登录`)
          continue
        }
        const session = {
          token,
          user: slimOjUser(user) || { uid: '', username: '', nickname: '新东方 OJ 教师', isTeacher: '1' },
          loginAt: new Date().toISOString(),
          method: 'browser',
          browser: p.browser,
          profile: p.profile
        }
        await writeOjSession(session)
        return { session, browser: p.browser, profile: p.profile }
      }
      tried = roundTried
      if (sawToken) break
    }
    if (!sawDataDir || Date.now() - started >= WAIT_MS) break
    await sleep(200)
  }
  if (!sawDataDir) throw new Error('没找到 Chrome / Edge 浏览器数据，请先打开 Chrome 或 Edge 登录新东方 OJ，或改用令牌登录')
  if (tried.length) throw new Error([...new Set(tried)].slice(0, 3).join('；'))
  throw new Error('浏览器里没检测到新东方 OJ 教师登录态：请确认已在 Chrome / Edge 登录教师账号；刚登录的话稍等几秒再点一次，或改用令牌登录')
}

/** 手动粘贴 OJ 登录令牌（localStorage.token）的兜底登录，校验可用后保存 */
async function importTeacherSessionByToken(cfg, rawToken) {
  const token = String(rawToken || '').trim().replace(/^Authorization\s*[:=]\s*/i, '').replace(/^Bearer\s+/i, '')
  if (!token || token.length < 20) throw new Error('请粘贴新东方 OJ 登录令牌（localStorage.token）')
  const exp = jwtExpMs(token)
  if (exp && exp < Date.now()) throw new Error('令牌已过期，请重新登录新东方 OJ 后再复制')
  try {
    await ojApi(cfg, token, '/get-group-list', { params: { currentPage: 1, limit: 1, onlyMine: 'true' } })
  } catch (e) {
    throw new Error('令牌校验失败：' + (e.message || '无法访问新东方 OJ'))
  }
  const prev = await readOjSession()
  const user = prev && prev.token === token && prev.user ? prev.user : { uid: '', username: '', nickname: '新东方 OJ 教师', isTeacher: '1', realname: '', avatar: '', school: '', email: '', titleName: '', titleColor: '' }
  const session = { token, user, loginAt: new Date().toISOString(), method: 'token' }
  await writeOjSession(session)
  return session
}

function pickTeamListRecord(g) {
  return {
    id: g.id, name: g.name || '', shortName: g.shortName || '', brief: g.brief || '',
    auth: Number(g.auth) || 0, visible: g.visible !== false,
    memberCount: Number(g.memberCount) || 0, gmtCreate: g.gmtCreate || '',
    avatar: g.avatar || '', owner: g.owner || '', username: g.username || '', nickname: g.nickname || ''
  }
}

function clipText(v, max = 260) {
  const s = String(v ?? '').replace(/\r/g, '')
  return s.length > max ? s.slice(0, max) + '…' : s
}

/** 团队代理：所有 /api/oj/teams* 请求都自动带上本机保存的教师令牌转发到新东方 OJ */
async function handleTeamProxy(req, res, url, pathname) {
  if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: '仅支持 GET' })
  const session = await readOjSession()
  if (!session?.token) return sendJson(res, 401, { ok: false, code: 'NEED_LOGIN', error: '请先使用新东方 OJ 教师登录' })
  const exp = jwtExpMs(session.token)
  if (exp && exp < Date.now()) return sendJson(res, 401, { ok: false, code: 'NEED_LOGIN', error: '新东方 OJ 教师登录已过期，请重新登录' })
  const cfg = await readConfig()
  const page = Math.max(1, Number(url.searchParams.get('page') || 1) || 1)
  const limitOf = (def, max = 50) => Math.min(max, Math.max(1, Number(url.searchParams.get('limit') || def) || def))
  const m = pathname.match(/^\/api\/oj\/teams(?:\/(\d+))?(?:\/(members|announcements|problems|trainings|contests))?$/)
  if (!m) return sendJson(res, 404, { ok: false, error: '接口不存在' })
  const gid = m[1] ? Number(m[1]) : 0
  const section = m[2] || ''
  try {
    if (!gid) {
      const keyword = String(url.searchParams.get('keyword') || '').trim()
      const auth = String(url.searchParams.get('auth') || '').trim()
      const onlyMine = url.searchParams.get('onlyMine') !== '0'
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 100) || 100))
      const data = await ojApi(cfg, session.token, '/get-group-list', {
        params: { currentPage: page, limit, onlyMine: onlyMine ? 'true' : 'false', auth: auth && auth !== '0' ? auth : '', keyword }
      })
      const records = (data?.records || []).map(pickTeamListRecord)
      return sendJson(res, 200, { ok: true, total: Number(data?.total) || 0, page, limit, records })
    }
    if (!section) {
      const [detail, access, userAuth, members] = await Promise.all([
        ojApi(cfg, session.token, '/get-group-detail', { params: { gid } }),
        ojApi(cfg, session.token, '/get-group-access', { params: { gid } }).catch(() => null),
        ojApi(cfg, session.token, '/get-group-auth', { params: { gid } }).catch(() => null),
        ojApi(cfg, session.token, '/group/get-member-list', { params: { currentPage: 1, limit: 1, gid } }).catch(() => null)
      ])
      if (!detail || typeof detail !== 'object') return sendJson(res, 404, { ok: false, error: '团队不存在或无权查看' })
      const team = {
        ...pickTeamListRecord(detail),
        description: detail.description || '',
        memberCount: Number(members?.total ?? detail.memberCount) || 0
      }
      return sendJson(res, 200, {
        ok: true,
        team,
        access: access && typeof access === 'object' ? access.access !== false : true,
        userAuth: typeof userAuth === 'number' ? userAuth : Number(userAuth?.auth) || 0
      })
    }
    if (section === 'members') {
      const limit = limitOf(12, 50)
      const data = await ojApi(cfg, session.token, '/group/get-member-list', { params: { currentPage: page, limit, gid } })
      const records = (data?.records || []).map((x) => ({
        id: x.id, uid: x.uid || '', username: x.username || '', nickname: x.nickname || '',
        auth: Number(x.auth) || 0, gmtCreate: x.gmtCreate || '', gmtModify: x.gmtModify || ''
      }))
      return sendJson(res, 200, { ok: true, total: Number(data?.total) || 0, page, limit, records })
    }
    if (section === 'announcements') {
      const limit = limitOf(5, 20)
      const data = await ojApi(cfg, session.token, '/group/get-announcement-list', { params: { currentPage: page, limit, gid } })
      const records = (data?.records || []).map((x) => ({
        id: x.id, title: x.title || '', content: x.content || '', username: x.username || '',
        gmtCreate: x.gmtCreate || '', status: x.status
      }))
      return sendJson(res, 200, { ok: true, total: Number(data?.total) || 0, page, limit, records })
    }
    if (section === 'problems') {
      let data = await ojApi(cfg, session.token, '/group/get-problem-list', { params: { currentPage: page, limit: limitOf(20, 50), gid } })
      if (!data?.total) {
        // 团队题库对普通成员可能为空，队长/管理员走管理端列表兜底
        try {
          const admin = await ojApi(cfg, session.token, '/group/get-admin-problem-list', { params: { currentPage: page, limit: limitOf(20, 50), gid } })
          if (Number(admin?.total) > 0) data = admin
        } catch { /* 无管理权限时忽略 */ }
      }
      const records = (data?.records || []).map((x) => ({
        id: x.id ?? x.pid, pid: x.pid ?? x.id, problemId: x.problemId ?? x.displayId ?? x.pid ?? '',
        title: x.title || '', difficulty: x.difficulty ?? '', tags: Array.isArray(x.tags) ? x.tags : [],
        auth: x.auth, ac: x.ac ?? null, submitCount: x.submitCount ?? null, author: x.author || ''
      }))
      return sendJson(res, 200, { ok: true, total: Number(data?.total) || 0, page, limit: limitOf(20, 50), records })
    }
    if (section === 'trainings') {
      const limit = limitOf(10, 30)
      const data = await ojApi(cfg, session.token, '/group/get-training-list', { params: { currentPage: page, limit, gid } })
      const records = (data?.records || []).map((x) => ({
        id: x.id, title: x.title || '', description: clipText(x.description || '', 300),
        categoryName: x.categoryName || '', categoryColor: x.categoryColor || '',
        auth: x.auth || '', problemCount: Number(x.problemCount) || 0, acCount: Number(x.acCount) || 0,
        author: x.author || '', nickname: x.nickname || '', username: x.username || '',
        gmtModified: x.gmtModified || x.gmtCreate || '', rank: x.rank ?? null
      }))
      return sendJson(res, 200, { ok: true, total: Number(data?.total) || 0, page, limit, records })
    }
    if (section === 'contests') {
      const limit = limitOf(10, 30)
      const data = await ojApi(cfg, session.token, '/group/get-contest-list', { params: { currentPage: page, limit, gid } })
      const records = (data?.records || []).map((x) => ({
        id: x.id, title: x.title || '', description: clipText(x.description || '', 220),
        type: Number(x.type) || 0, status: Number(x.status) || 0, auth: Number(x.auth) || 0,
        startTime: x.startTime || '', endTime: x.endTime || '', duration: Number(x.duration) || 0,
        author: x.author || '', nickname: x.nickname || '', username: x.username || ''
      }))
      return sendJson(res, 200, { ok: true, total: Number(data?.total) || 0, page, limit, records })
    }
    return sendJson(res, 404, { ok: false, error: '接口不存在' })
  } catch (err) {
    const code = err.code === 'OJ_AUTH' ? 401 : 502
    return sendJson(res, code, { ok: false, code: err.code === 'OJ_AUTH' ? 'NEED_LOGIN' : (err.code || 'OJ_ERROR'), error: err.message || String(err) })
  }
}

/* -------- 团队训练：详情、训练密码验证（报名）与训练题目 -------- */

function normalizeTrainingDetail(d, tid) {
  return {
    id: Number(d?.id) || tid,
    title: d?.title || '',
    description: d?.description || '',
    author: d?.author || '',
    username: d?.username || '',
    nickname: d?.nickname || '',
    auth: d?.auth || 'Public',
    categoryName: d?.categoryName || '',
    categoryColor: d?.categoryColor || '',
    rank: d?.rank ?? null,
    problemCount: Number(d?.problemCount) || 0,
    acCount: Number(d?.acCount) || 0,
    gid: Number(d?.gid) || 0,
    gmtModified: d?.gmtModified || d?.gmtCreate || ''
  }
}

function isPrivateTraining(training) {
  return String(training?.auth || '').toLowerCase() === 'private'
}

function normOjIdentity(v) {
  return String(v || '').trim().toLowerCase()
}

/** 资源创建者（训练 / 比赛）：作者或账号与当前登录教师的用户名 / 邮箱 / uid 一致 */
function isResourceCreator(item, user) {
  if (!item || !user) return false
  const mine = new Set(['username', 'email', 'uid'].map((k) => normOjIdentity(user[k])).filter(Boolean))
  if (!mine.size) return false
  return ['author', 'username'].some((k) => mine.has(normOjIdentity(item[k])))
}

/** 当前教师是否为资源所属团队的队长（5）；管理员（4）OJ 仍要求密码，不放行 */
async function isTeamOwner(cfg, token, gid) {
  const teamId = Number(gid) || 0
  if (!teamId) return false
  try {
    const role = await ojApi(cfg, token, '/get-group-auth', { params: { gid: teamId } })
    const auth = typeof role === 'number' ? role : Number(role?.auth ?? role?.userAuth) || 0
    return auth === 5
  } catch {
    return false
  }
}

/** 私有训练访问权限：OJ 已放行，或当前教师是创建者 / 所属团队队长 */
async function canAccessTraining(cfg, token, session, training, access) {
  if (!isPrivateTraining(training)) return true
  if (access?.access === true) return true
  if (isResourceCreator(training, session?.user)) return true
  return isTeamOwner(cfg, token, training?.gid)
}

/** 比赛访问权限：OJ 已放行，或当前教师是创建者 / 所属团队队长 */
async function canAccessContest(cfg, token, session, contest, access) {
  if (access?.access === true) return true
  if (isResourceCreator(contest, session?.user)) return true
  return isTeamOwner(cfg, token, contest?.gid)
}

/** 团队训练代理：GET 详情 / GET 题目（需已通过密码验证） / POST register（提交训练密码） */
async function handleTrainingProxy(req, res, url, pathname) {
  const session = await readOjSession()
  if (!session?.token) return sendJson(res, 401, { ok: false, code: 'NEED_LOGIN', error: '请先使用新东方 OJ 教师登录' })
  const exp = jwtExpMs(session.token)
  if (exp && exp < Date.now()) return sendJson(res, 401, { ok: false, code: 'NEED_LOGIN', error: '新东方 OJ 教师登录已过期，请重新登录' })
  const cfg = await readConfig()
  const m = pathname.match(/^\/api\/oj\/trainings\/(\d+)(?:\/(register|problems))?$/)
  if (!m) return sendJson(res, 404, { ok: false, error: '接口不存在' })
  const tid = Number(m[1])
  const action = m[2] || ''
  try {
    if (!action && req.method === 'GET') {
      const [detail, access] = await Promise.all([
        ojApi(cfg, session.token, '/get-training-detail', { params: { tid } }),
        ojApi(cfg, session.token, '/get-training-access', { params: { tid } }).catch(() => null)
      ])
      if (!detail || typeof detail !== 'object') return sendJson(res, 404, { ok: false, error: '训练不存在或无权查看' })
      const training = normalizeTrainingDetail(detail, tid)
      const accessOk = await canAccessTraining(cfg, session.token, session, training, access)
      return sendJson(res, 200, { ok: true, training, access: accessOk })
    }
    if (action === 'register' && req.method === 'POST') {
      const body = await readBody(req)
      const password = String(body.password ?? '')
      if (!password.trim()) return sendJson(res, 400, { ok: false, code: 'TRAINING_PASSWORD', error: '请输入团队训练密码' })
      try {
        await ojApi(cfg, session.token, '/register-training', { method: 'POST', body: { tid: String(tid), password } })
      } catch (err) {
        if (err.code === 'OJ_AUTH') throw err
        return sendJson(res, 400, { ok: false, code: 'TRAINING_PASSWORD', error: err.message || '训练密码验证失败' })
      }
      return sendJson(res, 200, { ok: true, access: true })
    }
    if (action === 'problems' && req.method === 'GET') {
      const [detail, access] = await Promise.all([
        ojApi(cfg, session.token, '/get-training-detail', { params: { tid } }),
        ojApi(cfg, session.token, '/get-training-access', { params: { tid } }).catch(() => null)
      ])
      if (!detail || typeof detail !== 'object') return sendJson(res, 404, { ok: false, error: '训练不存在或无权查看' })
      const training = normalizeTrainingDetail(detail, tid)
      if (isPrivateTraining(training) && !(await canAccessTraining(cfg, session.token, session, training, access))) {
        return sendJson(res, 403, { ok: false, code: 'TRAINING_LOCKED', error: '该训练已加密，请输入团队训练密码后查看题目' })
      }
      const data = await ojApi(cfg, session.token, '/get-training-problem-list', { params: { tid } })
      const rawList = Array.isArray(data) ? data
        : (Array.isArray(data?.records) ? data.records : (Array.isArray(data?.problemList?.records) ? data.problemList.records : []))
      const records = rawList.map((x, i) => ({
        order: i + 1,
        pid: x.pid ?? x.id ?? i + 1,
        problemId: String(x.problemId || x.displayId || '').trim(),
        title: x.title || '',
        difficulty: mapDifficulty(x.difficulty),
        tags: (Array.isArray(x.tags) ? x.tags : []).map((t) => (typeof t === 'string' ? t : (t?.name || ''))).filter(Boolean),
        ac: Number(x.ac) || 0,
        total: Number(x.total) || 0
      })).filter((p) => p.problemId)
      return sendJson(res, 200, { ok: true, total: records.length, training, records })
    }
    return sendJson(res, 405, { ok: false, error: '不支持的请求方法' })
  } catch (err) {
    const code = err.code === 'OJ_AUTH' ? 401 : 502
    return sendJson(res, code, { ok: false, code: err.code === 'OJ_AUTH' ? 'NEED_LOGIN' : (err.code || 'OJ_ERROR'), error: err.message || String(err) })
  }
}

/* -------- 团队比赛：详情、比赛密码验证（报名）、题目与排行榜 -------- */

function normalizeContestDetail(d, cid) {
  return {
    id: Number(d?.id) || cid,
    title: d?.title || '',
    description: d?.description || '',
    author: d?.author || '',
    username: d?.username || '',
    nickname: d?.nickname || '',
    type: Number(d?.type) || 0,
    status: Number(d?.status) || 0,
    auth: Number(d?.auth) || 0,
    source: Number(d?.source) || 0,
    startTime: d?.startTime || '',
    endTime: d?.endTime || '',
    duration: Number(d?.duration) || 0,
    count: d?.count == null ? null : (Number(d.count) || 0),
    sealRank: !!d?.sealRank,
    sealRankTime: d?.sealRankTime || '',
    openRank: !!d?.openRank,
    openPrint: !!d?.openPrint,
    rankShowName: d?.rankShowName || 'nickname',
    oiRankScoreType: d?.oiRankScoreType || '',
    gid: Number(d?.gid) || 0,
    gmtCreate: d?.gmtCreate || '',
    gmtModified: d?.gmtModified || ''
  }
}

function isContestLockedError(err) {
  if (!err) return false
  if (err.code === 'OJ_FORBIDDEN') return true
  return /权限|无权|密码|未报名|未参加|未解锁|access|private|forbidden/i.test(String(err.message || ''))
}

/** 团队比赛代理：GET 详情 / GET 题目 / GET 排行榜 / POST register（提交比赛密码） */
async function handleContestProxy(req, res, url, pathname) {
  const session = await readOjSession()
  if (!session?.token) return sendJson(res, 401, { ok: false, code: 'NEED_LOGIN', error: '请先使用新东方 OJ 教师登录' })
  const exp = jwtExpMs(session.token)
  if (exp && exp < Date.now()) return sendJson(res, 401, { ok: false, code: 'NEED_LOGIN', error: '新东方 OJ 教师登录已过期，请重新登录' })
  const cfg = await readConfig()
  const m = pathname.match(/^\/api\/oj\/contests\/(\d+)(?:\/(register|problems|rank))?$/)
  if (!m) return sendJson(res, 404, { ok: false, error: '接口不存在' })
  const cid = Number(m[1])
  const action = m[2] || ''
  try {
    if (!action && req.method === 'GET') {
      const [detail, access, rankSummary] = await Promise.all([
        ojApi(cfg, session.token, '/get-contest-info', { params: { cid } }),
        ojApi(cfg, session.token, '/get-contest-access', { params: { cid } }).catch(() => null),
        ojApi(cfg, session.token, '/get-contest-rank', { method: 'POST', body: { cid, currentPage: 1, limit: 1 } }).catch(() => null)
      ])
      if (!detail || typeof detail !== 'object') return sendJson(res, 404, { ok: false, error: '比赛不存在或无权查看' })
      const contest = normalizeContestDetail(detail, cid)
      const participantCount = Number(contest.count ?? rankSummary?.total ?? 0) || 0
      const accessOk = await canAccessContest(cfg, session.token, session, contest, access)
      return sendJson(res, 200, {
        ok: true,
        contest: { ...contest, participantCount },
        access: accessOk
      })
    }
    if (action === 'register' && req.method === 'POST') {
      const body = await readBody(req)
      const password = String(body.password ?? '')
      if (!password.trim()) return sendJson(res, 400, { ok: false, code: 'CONTEST_PASSWORD', error: '请输入比赛密码' })
      try {
        await ojApi(cfg, session.token, '/register-contest', { method: 'POST', body: { cid, password } })
      } catch (err) {
        if (err.code === 'OJ_AUTH') throw err
        return sendJson(res, 400, { ok: false, code: 'CONTEST_PASSWORD', error: err.message || '比赛密码验证失败' })
      }
      return sendJson(res, 200, { ok: true, access: true })
    }
    if (action === 'problems' && req.method === 'GET') {
      const detail = await ojApi(cfg, session.token, '/get-contest-info', { params: { cid } })
      if (!detail || typeof detail !== 'object') return sendJson(res, 404, { ok: false, error: '比赛不存在或无权查看' })
      let data
      try {
        data = await ojApi(cfg, session.token, '/get-contest-problem', { params: { cid } })
      } catch (err) {
        if (err.code === 'OJ_AUTH') throw err
        if (isContestLockedError(err)) {
          return sendJson(res, 403, { ok: false, code: 'CONTEST_LOCKED', error: '该比赛需要输入比赛密码后查看题目' })
        }
        throw err
      }
      const rawList = Array.isArray(data) ? data
        : (Array.isArray(data?.records) ? data.records : (Array.isArray(data?.data) ? data.data : []))
      const cat = store.getCatalog()
      const catItems = Array.isArray(cat?.items) ? cat.items : []
      const byPid = new Map(catItems.map((it) => [Number(it.pid), it]).filter(([pid]) => pid))
      let fallbackByPid = new Map()
      if (rawList.some((x) => !byPid.has(Number(x.pid ?? x.id)))) {
        try {
          const extra = await ojApi(cfg, session.token, '/group/get-contest-problem-list', { params: { currentPage: 1, limit: 200, cid } })
          const recs = extra?.problemList?.records || []
          fallbackByPid = new Map(recs.map((r) => [Number(r.id), r]).filter(([pid]) => pid))
        } catch { /* 无法补全时退回 OJ 原始标题 */ }
      }
      const records = rawList.map((x, i) => {
        const pid = Number(x.pid ?? x.id ?? 0)
        const catItem = byPid.get(pid) || null
        const extra = fallbackByPid.get(pid) || null
        const ojId = String(catItem?.ojId || extra?.problemId || x.problemId || '').trim()
        return {
          order: i + 1,
          displayId: String(x.displayId || x.label || ('T' + (i + 1))).trim(),
          pid,
          ojId,
          problemId: ojId,
          title: catItem?.title || extra?.title || x.displayTitle || x.title || '',
          difficulty: catItem?.difficulty || mapDifficulty(extra?.difficulty ?? x.difficulty),
          tags: Array.isArray(catItem?.tags) ? catItem.tags : [],
          ac: Number(x.ac) || 0,
          total: Number(x.total) || 0
        }
      }).filter((p) => p.ojId || p.displayId)
      return sendJson(res, 200, { ok: true, total: records.length, contest: normalizeContestDetail(detail, cid), records })
    }
    if (action === 'rank' && req.method === 'GET') {
      const page = Math.max(1, Number(url.searchParams.get('page') || 1) || 1)
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 50) || 50))
      const data = await ojApi(cfg, session.token, '/get-contest-rank', {
        method: 'POST',
        body: { cid, currentPage: page, limit }
      })
      const rawRecords = Array.isArray(data?.records) ? data.records : []
      const records = rawRecords.map((x) => ({
        rank: Number(x.rank) || 0,
        awardName: x.awardName || '',
        awardColor: x.awardColor || '',
        awardBackground: x.awardBackground || '',
        uid: x.uid || '',
        username: x.username || '',
        nickname: x.nickname || '',
        realname: x.realname || '',
        school: x.school || '',
        avatar: x.avatar || '',
        totalScore: Number(x.totalScore) || 0,
        totalTime: Number(x.totalTime) || 0,
        scores: x.submissionInfo && typeof x.submissionInfo === 'object' ? x.submissionInfo : {},
        times: x.timeInfo && typeof x.timeInfo === 'object' ? x.timeInfo : {}
      }))
      return sendJson(res, 200, { ok: true, total: Number(data?.total) || 0, page, limit, records })
    }
    return sendJson(res, 405, { ok: false, error: '不支持的请求方法' })
  } catch (err) {
    if (err.code === 'OJ_AUTH') return sendJson(res, 401, { ok: false, code: 'NEED_LOGIN', error: err.message || '教师登录已过期，请重新登录' })
    if (isContestLockedError(err)) return sendJson(res, 403, { ok: false, code: 'CONTEST_LOCKED', error: err.message || '该比赛需要输入比赛密码后查看' })
    return sendJson(res, 502, { ok: false, code: err.code || 'OJ_ERROR', error: err.message || String(err) })
  }
}

/* ---------------- API routes ---------------- */

async function handleApi(req, res, url) {
  const pathname = url.pathname

  const blocked = checkApiRequest(req, url)
  if (blocked) return sendJson(res, blocked.status, { ok: false, code: blocked.code, error: blocked.error })

  if (pathname === '/api/csrf' && req.method === 'GET') {
    if (!isSameOriginRequest(req)) return sendJson(res, 403, { ok: false, code: 'CSRF_BLOCKED', error: '已拒绝跨站请求' })
    return sendJson(res, 200, { ok: true, token: CSRF_TOKEN })
  }

  if (pathname === '/api/health' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, name: 'xdfoj-solution-studio', version: '1.3.2' })
  }

  /* ---------------- 新东方 OJ 教师登录 ---------------- */

  if (pathname === '/api/oj/auth' && req.method === 'GET') {
    return sendJson(res, 200, await publicOjAuthState())
  }

  if (pathname === '/api/oj/auth/browser' && req.method === 'POST') {
    try {
      const cfg = await readConfig()
      const r = await importTeacherSessionFromBrowser(cfg)
      return sendJson(res, 200, { ...(await publicOjAuthState()), browser: r.browser, profile: r.profile })
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message || String(err) })
    }
  }

  if (pathname === '/api/oj/auth/token' && req.method === 'POST') {
    try {
      const cfg = await readConfig()
      const body = await readBody(req)
      await importTeacherSessionByToken(cfg, body.token)
      return sendJson(res, 200, await publicOjAuthState())
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message || String(err) })
    }
  }

  if (pathname === '/api/oj/auth/logout' && req.method === 'POST') {
    await fsp.rm(OJ_AUTH_FILE, { force: true }).catch(() => {})
    return sendJson(res, 200, { ok: true, loggedIn: false, expired: false })
  }

  // 除健康检查与登录相关接口外，其余 API 全部要求有效的新东方 OJ 教师账号登录态
  const gate = await requireTeacherSession()
  if (!gate.ok) return sendJson(res, 401, { ok: false, code: 'NEED_LOGIN', error: gate.error })
  const teacherToken = gate.session.token

  if (pathname === '/api/oj/teams' || pathname.startsWith('/api/oj/teams/')) {
    return handleTeamProxy(req, res, url, pathname)
  }

  if (pathname === '/api/oj/trainings' || pathname.startsWith('/api/oj/trainings/')) {
    return handleTrainingProxy(req, res, url, pathname)
  }

  if (pathname === '/api/oj/contests' || pathname.startsWith('/api/oj/contests/')) {
    return handleContestProxy(req, res, url, pathname)
  }

  if (pathname === '/api/oj/problem-status' && req.method === 'GET') {
    try {
      const gid = Number(url.searchParams.get('gid')) || 0
      const ojIds = String(url.searchParams.get('ojIds') || '').split(',').map((x) => x.trim()).filter(Boolean)
      const data = await ojStatus.getProblemStatus({
        refresh: url.searchParams.get('refresh') === '1',
        gid,
        ojIds: ojIds.length ? ojIds : null
      })
      return sendJson(res, 200, data)
    } catch (err) {
      const code = err.code === 'OJ_AUTH' ? 401 : 502
      return sendJson(res, code, { ok: false, code: err.code === 'OJ_AUTH' ? 'NEED_LOGIN' : (err.code || 'OJ_ERROR'), error: err.message || String(err) })
    }
  }

  /* ---------------- 本地硬盘数据库 /api/db/* ---------------- */

  if (pathname === '/api/db/state' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, ...store.getState() })
  }

  if (pathname === '/api/db/info' && req.method === 'GET') {
    try {
      return sendJson(res, 200, { ok: true, ...(await store.stats()) })
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message || String(err) })
    }
  }

  if (pathname === '/api/db/batch' && req.method === 'POST') {
    try {
      const payload = await readBody(req, 40 * 1024 * 1024)
      const result = await store.batch(payload)
      return sendJson(res, 200, { ok: true, result })
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message || String(err) })
    }
  }

  if (pathname === '/api/db/asset' && req.method === 'POST') {
    try {
      const id = String(url.searchParams.get('id') || '')
      const declaredType = normalizeImageMime(url.searchParams.get('type') || '')
      const name = String(url.searchParams.get('name') || '')
      const buf = await readRawBody(req)
      if (!buf.length) return sendJson(res, 400, { ok: false, error: '图片内容为空' })
      const actualType = sniffImageType(buf)
      if (!actualType || !ASSET_MIME.has(actualType)) {
        return sendJson(res, 400, { ok: false, error: '仅支持 PNG / JPG / GIF / WebP 图片' })
      }
      if (declaredType && declaredType !== 'application/octet-stream' && declaredType !== actualType) {
        return sendJson(res, 400, { ok: false, error: '图片类型与文件内容不一致' })
      }
      const asset = await store.putAsset(id, buf, actualType, name)
      return sendJson(res, 200, { ok: true, asset })
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message || String(err) })
    }
  }

  const assetMatch = pathname.match(/^\/api\/db\/assets?\/([^/]+)$/)
  if (assetMatch && req.method === 'GET') {
    const id = decodeURIComponent(assetMatch[1])
    const found = await store.getAsset(id)
    if (!found) return sendJson(res, 404, { ok: false, error: '图片不存在' })
    const storedType = normalizeImageMime(found.meta.type || '')
    const safeType = ASSET_MIME.has(storedType) ? storedType : 'application/octet-stream'
    const headers = {
      'Content-Type': safeType,
      'Content-Length': found.buffer.length,
      'Cache-Control': 'private, max-age=31536000, immutable',
      'Content-Security-Policy': "default-src 'none'; sandbox"
    }
    if (!ASSET_MIME.has(storedType)) headers['Content-Disposition'] = 'attachment'
    res.writeHead(200, headers)
    return res.end(found.buffer)
  }

  /* ---------------- OJ 题目目录（全量多页） ---------------- */

  if (pathname === '/api/catalog' && req.method === 'GET') {
    const cat = store.getCatalog()
    return sendJson(res, 200, { ...publicCatalogStatus(), items: cat.items })
  }

  if (pathname === '/api/catalog/status' && req.method === 'GET') {
    return sendJson(res, 200, publicCatalogStatus())
  }

  if (pathname === '/api/catalog/sync' && req.method === 'POST') {
    try {
      const body = await readBody(req)
      return sendJson(res, 200, await triggerCatalogSync(!!body.auto, teacherToken))
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message || String(err) })
    }
  }

  /* ---------------- AI 通道 / 风格模板 / 批量生成 ---------------- */

  if (pathname === '/api/ai/settings' && req.method === 'GET') {
    try {
      return sendJson(res, 200, { ok: true, ...(await aiSettings.getPublic()) })
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message || String(err) })
    }
  }

  if (pathname === '/api/ai/settings' && req.method === 'POST') {
    try {
      const body = await readBody(req, 4 * 1024 * 1024)
      const saved = await aiSettings.saveSettings(body)
      return sendJson(res, 200, { ok: true, ...saved })
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message || String(err) })
    }
  }

  if (pathname === '/api/ai/settings/test' && req.method === 'POST') {
    try {
      const body = await readBody(req)
      const result = await aiSettings.testProvider(body.provider || body)
      return sendJson(res, 200, { ok: true, ...result })
    } catch (err) {
      return sendJson(res, 200, { ok: false, error: err.message || String(err) })
    }
  }

  if (pathname === '/api/ai/settings/models' && req.method === 'POST') {
    try {
      const body = await readBody(req)
      const result = await aiSettings.listModels(body.provider || body)
      return sendJson(res, 200, { ok: true, models: result.models })
    } catch (err) {
      return sendJson(res, 200, { ok: false, error: err.message || String(err) })
    }
  }

  if (pathname === '/api/ai/tasks' && req.method === 'GET') {
    try {
      return sendJson(res, 200, { ok: true, tasks: await aiBatch.listTasks() })
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message || String(err) })
    }
  }

  if (pathname === '/api/ai/tasks' && req.method === 'POST') {
    try {
      const body = await readBody(req)
      const task = await aiBatch.createTask(body)
      return sendJson(res, 200, { ok: true, task })
    } catch (err) {
      return sendJson(res, err.statusCode || 400, { ok: false, error: err.message || String(err) })
    }
  }

  const aiItemMatch = pathname.match(/^\/api\/ai\/tasks\/([^/]+)\/items\/([^/]+)\/(retry|adopt)$/)
  if (aiItemMatch && req.method === 'POST') {
    try {
      const taskId = decodeURIComponent(aiItemMatch[1])
      const itemId = decodeURIComponent(aiItemMatch[2])
      const action = aiItemMatch[3]
      const task = action === 'retry'
        ? await aiBatch.retryItem(taskId, itemId)
        : await aiBatch.adoptManual(taskId, itemId)
      return sendJson(res, 200, { ok: true, task })
    } catch (err) {
      return sendJson(res, err.statusCode || 400, { ok: false, error: err.message || String(err) })
    }
  }

  const aiTaskActionMatch = pathname.match(/^\/api\/ai\/tasks\/([^/]+)\/(pause|resume|cancel)$/)
  if (aiTaskActionMatch && req.method === 'POST') {
    try {
      const taskId = decodeURIComponent(aiTaskActionMatch[1])
      const action = aiTaskActionMatch[2]
      const task = action === 'pause' ? await aiBatch.pauseTask(taskId)
        : action === 'resume' ? await aiBatch.resumeTask(taskId)
          : await aiBatch.cancelTask(taskId)
      return sendJson(res, 200, { ok: true, task })
    } catch (err) {
      return sendJson(res, err.statusCode || 400, { ok: false, error: err.message || String(err) })
    }
  }

  const aiTaskMatch = pathname.match(/^\/api\/ai\/tasks\/([^/]+)$/)
  if (aiTaskMatch) {
    const taskId = decodeURIComponent(aiTaskMatch[1])
    if (req.method === 'GET') {
      try {
        return sendJson(res, 200, { ok: true, task: await aiBatch.getTask(taskId) })
      } catch (err) {
        return sendJson(res, err.statusCode || 404, { ok: false, error: err.message || String(err) })
      }
    }
    if (req.method === 'DELETE') {
      try {
        return sendJson(res, 200, { ok: true, ...(await aiBatch.deleteTask(taskId)) })
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { ok: false, error: err.message || String(err) })
      }
    }
  }

  if (pathname === '/api/settings' && req.method === 'GET') {
    return sendJson(res, 200, await readConfig())
  }

  if (pathname === '/api/settings' && req.method === 'POST') {
    const patch = await readBody(req)
    const cfg = { ...(await readConfig()) }
    const allowed = Object.keys(DEFAULT_CONFIG)
    for (const k of allowed) if (k in patch) cfg[k] = patch[k]
    cfg.port = undefined
    await writeConfig(cfg)
    return sendJson(res, 200, cfg)
  }

  if (pathname === '/api/oj/test' && req.method === 'POST') {
    const body = await readBody(req)
    const saved = await readConfig()
    const cfg = { ...saved, ...(body.settings || {}) }
    const started = Date.now()
    try {
      if (cfg.demoMode) {
        await new Promise((r) => setTimeout(r, 120))
        const sample = demoProblems[0]
        return sendJson(res, 200, {
          ok: true,
          mode: 'demo',
          latency: Date.now() - started + 46,
          message: '演示模式连接正常（使用内置示例题面，不请求真实 OJ）',
          sampleTitle: sample.title
        })
      }
      const sampleId = demoProblems[0].ojId
      const problem = await callRealProblem(cfg, sampleId, teacherToken)
      const latency = Date.now() - started
      if (!body.settings) {
        await writeConfig({ ...saved, lastTest: { ok: true, latency, at: new Date().toISOString(), message: '连接正常' } })
      }
      return sendJson(res, 200, {
        ok: true,
        mode: 'real',
        latency,
        message: '连接正常，已成功解析题面',
        sampleTitle: problem.title
      })
    } catch (err) {
      const latency = Date.now() - started
      if (!body.settings) {
        await writeConfig({ ...saved, lastTest: { ok: false, latency, at: new Date().toISOString(), message: err.message } })
      }
      return sendJson(res, 200, { ok: false, mode: cfg.demoMode ? 'demo' : 'real', latency, message: err.message || String(err) })
    }
  }

  if (pathname === '/api/oj/problem' && (req.method === 'GET' || req.method === 'POST')) {
    const body = req.method === 'POST' ? await readBody(req) : {}
    const ojId = String(body.id || url.searchParams.get('id') || '').trim()
    if (!ojId) return sendJson(res, 400, { ok: false, error: '缺少题目 ID' })
    try {
      const cfg = await readConfig()
      if (cfg.demoMode) {
        const found = demoProblems.find((p) => p.ojId.toLowerCase() === ojId.toLowerCase())
        if (!found) return sendJson(res, 404, { ok: false, error: `演示题库中没有 ${ojId}（演示模式仅内置 ${demoProblems.map((p) => p.ojId).join('、')}）` })
        await new Promise((r) => setTimeout(r, 160))
        return sendJson(res, 200, { ok: true, demo: true, problem: { ...found, samples: found.samples.map((s) => ({ ...s })), tags: [...found.tags] } })
      }
      const problem = await callRealProblem(cfg, ojId, teacherToken)
      return sendJson(res, 200, { ok: true, demo: false, problem })
    } catch (err) {
      return sendJson(res, 502, { ok: false, error: err.message || String(err) })
    }
  }

  // 题目列表（供「浏览 OJ 题库」搜索选题）；真实接口 GET /get-problem-list
  if (pathname === '/api/oj/list' && (req.method === 'GET' || req.method === 'POST')) {
    const body = req.method === 'POST' ? await readBody(req) : {}
    const pick = (k, d) => (body[k] !== undefined ? body[k] : (url.searchParams.get(k) ?? d))
    const keyword = String(pick('keyword', '')).trim()
    const page = Math.max(1, Number(pick('page', 1)) || 1)
    const limit = Math.min(50, Math.max(1, Number(pick('limit', 10)) || 10))
    try {
      const cfg = await readConfig()
      if (cfg.demoMode) {
        const kw = keyword.toLowerCase()
        const all = demoProblems
          .filter((p) => !kw || p.ojId.toLowerCase().includes(kw) || String(p.title || '').toLowerCase().includes(kw))
          .map((p) => ({ problemId: p.ojId, title: p.title, difficulty: p.difficulty || '', tags: p.tags || [], ac: null, submitCount: null }))
        const start = (page - 1) * limit
        return sendJson(res, 200, {
          ok: true, demo: true, total: all.length, current: page, pages: Math.max(1, Math.ceil(all.length / limit)), size: limit,
          records: all.slice(start, start + limit)
        })
      }
      const data = await callRealProblemList(cfg, {
        keyword, page, limit,
        difficulty: String(pick('difficulty', '')),
        tagId: String(pick('tagId', ''))
      }, teacherToken)
      return sendJson(res, 200, { ok: true, demo: false, ...data })
    } catch (err) {
      return sendJson(res, 502, { ok: false, error: err.message || String(err) })
    }
  }

  if (pathname === '/api/proxy-image' && req.method === 'GET') {
    const target = url.searchParams.get('url') || ''
    try {
      if (!/^https?:\/\//i.test(target)) throw new Error('仅支持 http(s) 图片地址')
      const res0 = await fetchWithTimeout(target, {
        headers: { Referer: new URL(target).origin + '/', 'User-Agent': 'Mozilla/5.0 SolutionStudio' }
      }, 12000)
      if (!res0.ok) throw new Error(`图片下载失败 HTTP ${res0.status}`)
      const remoteType = normalizeImageMime(res0.headers.get('content-type') || '')
      if (!ASSET_MIME.has(remoteType)) throw new Error('仅支持 PNG / JPG / GIF / WebP 图片')
      const buf = Buffer.from(await res0.arrayBuffer())
      if (buf.length > 8 * 1024 * 1024) throw new Error('图片超过 8MB 限制')
      const actualType = sniffImageType(buf)
      if (!actualType || !ASSET_MIME.has(actualType)) throw new Error('目标文件不是受支持的图片')
      if (actualType !== remoteType) throw new Error('图片类型与文件内容不一致')
      res.writeHead(200, {
        'Content-Type': actualType,
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; sandbox"
      })
      return res.end(buf)
    } catch (err) {
      return sendJson(res, 502, { ok: false, error: err.message || String(err) })
    }
  }

  return sendJson(res, 404, { ok: false, error: '接口不存在' })
}

/* ---------------- static files ---------------- */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json'
}

async function serveStatic(req, res, url) {
  if (!fs.existsSync(DIST)) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    return res.end(
      '<meta charset="utf-8"><body style="font-family:sans-serif;padding:40px"><h2>前端尚未构建</h2><p>请先在项目目录执行 <code>npm run build</code>，再重新运行 <code>npm start</code>；开发调试可执行 <code>npm run dev:all</code>。</p></body>'
    )
  }
  let pathname = decodeURIComponent(url.pathname)
  if (pathname === '/') pathname = '/index.html'
  const safePath = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '')
  let filePath = path.join(DIST, safePath)
  if (!filePath.startsWith(DIST)) {
    res.writeHead(403)
    return res.end('forbidden')
  }
  try {
    const stat = await fsp.stat(filePath)
    if (stat.isDirectory()) filePath = path.join(filePath, 'index.html')
  } catch {
    // SPA 路由回退：没有扩展名的路径都返回 index.html
    if (!path.extname(pathname)) filePath = path.join(DIST, 'index.html')
  }
  try {
    const data = await fsp.readFile(filePath)
    const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream'
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' })
    res.end(data)
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Not Found')
  }
}

await store.load()
await aiBatch.load()

const server = http.createServer(async (req, res) => {
  applySecurityHeaders(res)
  if (!isLoopbackHost(req.headers.host)) {
    return sendJson(res, 403, { ok: false, code: 'BAD_HOST', error: '仅允许通过本机地址访问服务' })
  }
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || HOST + ':' + PORT}`)
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url)
    return await serveStatic(req, res, url)
  } catch (err) {
    console.error('[server error]', err)
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: err.message || '服务器内部错误' })
    else res.end()
  }
})

server.listen(PORT, HOST, () => {
  console.log(`\n  题解工坊本地服务已启动： http://${HOST}:${PORT}\n  数据与配置目录：${DATA_DIR}\n`)
})