// 题解工坊 · 本地服务
// 作用：① 托管前端静态文件（dist） ② 保存 API 配置到本机 ③ 代理 XDFOJ API（避免浏览器跨域）
// 只监听 127.0.0.1，不对外网开放；Token 只写入本机 server/data/config.json（已 gitignore）。

import http from 'node:http'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { demoProblems } from './demo-problems.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const DIST = path.join(ROOT, 'dist')
const DATA_DIR = path.join(__dirname, 'data')
const CONFIG_FILE = path.join(DATA_DIR, 'config.json')
const HOST = '127.0.0.1'
const PORT = Number(process.env.PORT || 3789)

const DEFAULT_CONFIG = {
  demoMode: true,
  apiBaseUrl: 'https://code.xdf.cn/oj/api',
  authType: 'bearer', // bearer | header | query | none
  token: '',
  tokenHeaderName: 'Authorization',
  tokenQueryName: 'token',
  problemPath: '/get-problem-detail',
  problemIdParam: 'problemId',
  listPath: '/get-problem-list',
  trainingPath: '',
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

/* ---------------- XDFOJ API helpers ---------------- */

function buildUrl(cfg, pathname, params = {}) {
  const base = String(cfg.apiBaseUrl || '').trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(base)) throw new Error('API 地址需以 http:// 或 https:// 开头')
  const p = String(pathname || '').startsWith('/') ? pathname : '/' + pathname
  const u = new URL(base + p)
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, v)
  }
  if (cfg.authType === 'query' && cfg.token) {
    u.searchParams.set(cfg.tokenQueryName || 'token', cfg.token)
  }
  return u.toString()
}

function authHeaders(cfg) {
  const headers = { Accept: 'application/json' }
  if (cfg.authType === 'bearer' && cfg.token) headers.Authorization = 'Bearer ' + cfg.token
  else if (cfg.authType === 'header' && cfg.token) headers[cfg.tokenHeaderName || 'Authorization'] = cfg.token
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

function asSamples(p) {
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
  let diff = field(p, 'difficultyName', 'difficultyLabel', 'difficulty')
  if (diff && typeof diff === 'object') diff = diff.name || diff.label || diff.title || ''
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
    hint: asText(field(p, 'hint', 'tip', 'hintContent', 'remark', 'note', 'sampleExplain')),
    listName: ''
  }
}

async function callRealProblem(cfg, ojId) {
  const url = buildUrl(cfg, cfg.problemPath || '/get-problem-detail', {
    [cfg.problemIdParam || 'problemId']: ojId
  })
  const res = await fetchWithTimeout(url, { headers: authHeaders(cfg) })
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    /* ignore */
  }
  if (!res.ok) {
    throw new Error(`OJ 接口返回 HTTP ${res.status}${json?.message || json?.msg ? '：' + (json.message || json.msg) : ''}`)
  }
  if (!json) throw new Error('OJ 接口返回的不是 JSON，请检查 API 地址与接口路径')
  if (json.code !== undefined && json.code !== 0 && json.code !== 200 && json.success !== true && json.ok !== true) {
    if (json.success === false || json.code) {
      const msg = json.message || json.msg || json.error
      if (msg) throw new Error('OJ 接口返回错误：' + msg)
    }
  }
  const problem = normalizeProblem(json, ojId)
  if (!problem.title && !problem.description) {
    throw new Error('未从 OJ 返回内容中识别到题面字段，请核对接口文档后调整解析')
  }
  return problem
}

/* ---------------- API routes ---------------- */

async function handleApi(req, res, url) {
  const pathname = url.pathname

  if (pathname === '/api/health' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, name: 'xdfoj-solution-studio', version: '1.0.0' })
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
      if (!cfg.token && cfg.authType !== 'none') throw new Error('请先填写 API Token')
      const sampleId = demoProblems[0].ojId
      const problem = await callRealProblem(cfg, sampleId)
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
      const problem = await callRealProblem(cfg, ojId)
      return sendJson(res, 200, { ok: true, demo: false, problem })
    } catch (err) {
      return sendJson(res, 502, { ok: false, error: err.message || String(err) })
    }
  }

  if (pathname === '/api/oj/training' && req.method === 'POST') {
    const body = await readBody(req)
    try {
      const cfg = await readConfig()
      if (cfg.demoMode) {
        return sendJson(res, 200, {
          ok: true,
          title: 'CSP-J 冲刺第 3 讲',
          items: demoProblems.map((p) => p.ojId)
        })
      }
      if (!cfg.trainingPath) throw new Error('尚未配置题单接口路径（设置 → 高级设置 → 题单接口路径）')
      let url
      if (/^https?:\/\//i.test(cfg.trainingPath)) url = cfg.trainingPath.replace('{id}', encodeURIComponent(body.id || ''))
      else url = buildUrl(cfg, cfg.trainingPath, { trainingId: body.id, id: body.id })
      const res0 = await fetchWithTimeout(url, { headers: authHeaders(cfg) })
      const json = await res0.json().catch(() => null)
      if (!res0.ok || !json) throw new Error(`题单接口返回 HTTP ${res0.status}`)
      const payload = json.data || json.result || json
      const arr = Array.isArray(payload) ? payload : payload.problemList || payload.problems || payload.items || payload.list || []
      const items = (Array.isArray(arr) ? arr : [])
        .map((x) => (typeof x === 'string' ? x : String(x.problemId || x.pid || x.id || x.problemCode || '')))
        .filter(Boolean)
      if (!items.length) throw new Error('题单接口返回中未找到题目编号列表')
      return sendJson(res, 200, { ok: true, title: payload.title || '', items })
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
      const type = res0.headers.get('content-type') || 'application/octet-stream'
      if (!type.startsWith('image/')) throw new Error('目标不是图片资源')
      const buf = Buffer.from(await res0.arrayBuffer())
      if (buf.length > 8 * 1024 * 1024) throw new Error('图片超过 8MB 限制')
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' })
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

const server = http.createServer(async (req, res) => {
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