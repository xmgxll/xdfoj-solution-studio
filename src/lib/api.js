// 前端与本地 Node 服务的通信：设置、XDFOJ 题面实时获取、题号登记、OJ 全量题目目录同步
// 重要：题面不落库，只缓存在 state.statements（内存），刷新页面即丢弃，下次打开重新从 OJ 取。
import { state, addProblem, stmtKey, setCatalog } from './store'
import { nowISO, readLS, writeLS } from './utils'

async function jsonFetch(url, options = {}) {
  const res = await fetch(url, options)
  const text = await res.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    throw new Error('本地服务返回了非 JSON 内容，请确认已通过 npm start 启动')
  }
  if (!data) throw new Error('本地服务无响应')
  return data
}

export async function loadServerSettings() {
  try {
    const data = await jsonFetch('/api/settings')
    state.settings = { ...state.settings, ...data }
    state.serverOnline = true
    const noAuthNeeded = data.demoMode || data.authType === 'none' || !!data.token
    state.connection = {
      ok: noAuthNeeded,
      checked: false,
      mode: data.demoMode ? 'demo' : 'real',
      latency: 0,
      message: data.demoMode
        ? '演示模式 · 使用内置示例题面'
        : (data.token ? '已配置 Token，待测试' : (data.authType === 'none' ? '真实 OJ 接口已就绪（公开可读，无需 Token），待测试' : '尚未配置 Token'))
    }
    return data
  } catch (e) {
    state.serverOnline = false
    state.connection = { ok: false, checked: true, mode: 'offline', latency: 0, message: '本地服务未启动（请运行 npm start）' }
    return null
  }
}

export async function persistSettings(patch) {
  const data = await jsonFetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch || {})
  })
  state.settings = { ...state.settings, ...data }
  state.serverOnline = true
  return state.settings
}

export async function testOjConnection(override = null) {
  try {
    const data = await jsonFetch('/api/oj/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(override ? { settings: override } : {})
    })
    const mode = data.mode || 'real'
    state.connection = {
      ok: !!data.ok,
      checked: true,
      mode,
      latency: data.latency || 0,
      message: data.message || (data.ok ? '连接正常' : '连接失败'),
      sampleTitle: data.sampleTitle || ''
    }
    return data
  } catch (e) {
    state.connection = { ok: false, checked: true, mode: 'offline', latency: 0, message: e.message || '无法访问本地服务' }
    return { ok: false, message: e.message }
  }
}

export async function fetchOjProblem(ojId) {
  const data = await jsonFetch('/api/oj/problem?id=' + encodeURIComponent(ojId))
  if (!data.ok) throw new Error(data.error || '拉取题目失败')
  return data
}

/** 搜索/浏览 OJ 题库列表（真实接口 /get-problem-list；演示模式返回内置题） */
export async function fetchOjProblemList({ keyword = '', page = 1, limit = 10 } = {}) {
  const qs = new URLSearchParams({ keyword: String(keyword || '').trim(), page: String(page), limit: String(limit) })
  const data = await jsonFetch('/api/oj/list?' + qs.toString())
  if (!data.ok) throw new Error(data.error || '获取题目列表失败')
  return data
}

/* ---------------- 题面实时加载（仅内存缓存，不落库） ---------------- */

const inflightStatements = new Map() // key -> Promise

/**
 * 按题号实时获取题面，写入内存缓存 state.statements[key]。
 * 同一个题号并发调用会复用同一个请求；force=true 强制重新请求（刷新题面）。
 */
export function loadStatement(ojId, { force = false } = {}) {
  const id = String(ojId || '').trim().toUpperCase()
  if (!id) return Promise.resolve(null)
  const key = stmtKey(id)
  const cur = state.statements[key]
  if (!force && cur?.data) return Promise.resolve(cur.data)
  if (inflightStatements.has(key)) return inflightStatements.get(key)

  const prevData = cur?.data || null
  const prevAt = cur?.fetchedAt || ''
  state.statements[key] = { loading: true, data: prevData, error: '', fetchedAt: prevAt }

  const task = (async () => {
    try {
      const data = await fetchOjProblem(id)
      if (!data.problem) throw new Error('OJ 返回中没有题面数据')
      const raw = data.problem
      // 服务端归一化后的题面用 input / output，前端页面统一用 inputDesc / outputDesc
      const statement = {
        ...raw,
        inputDesc: raw.inputDesc ?? raw.input ?? '',
        outputDesc: raw.outputDesc ?? raw.output ?? ''
      }
      state.statements[key] = { loading: false, data: statement, error: '', fetchedAt: nowISO(), demo: !!data.demo }
      return statement
    } catch (e) {
      const msg = e.message || String(e)
      const keep = state.statements[key]?.data || prevData
      state.statements[key] = { loading: false, data: keep, error: msg, fetchedAt: prevAt }
      if (!keep) throw new Error(msg)
      return keep
    } finally {
      inflightStatements.delete(key)
    }
  })()
  inflightStatements.set(key, task)
  return task
}

/** 强制刷新某题题面（重新请求 OJ） */
export function refreshStatement(ojId) {
  return loadStatement(ojId, { force: true })
}

/** 刷新本库全部题目的实时题面（仅更新内存缓存，不写数据库，也不影响题解） */
export async function refreshAllStatements(onProgress = null) {
  const targets = state.problems.filter((p) => p.ojId)
  const summary = { total: targets.length, ok: 0, failed: [] }
  for (let i = 0; i < targets.length; i++) {
    const p = targets[i]
    if (onProgress) onProgress({ index: i, total: targets.length, ojId: p.ojId })
    try {
      await refreshStatement(p.ojId)
      summary.ok++
    } catch (e) {
      summary.failed.push({ ojId: p.ojId, message: e.message || String(e) })
    }
  }
  if (onProgress) onProgress({ index: targets.length, total: targets.length, ojId: '' })
  return summary
}

export async function fetchTrainingList(trainingId) {
  const data = await jsonFetch('/api/oj/training', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: trainingId })
  })
  if (!data.ok) throw new Error(data.error || '拉取题单失败')
  return data
}

/**
 * 登记一道题：先实时拉一次题面确认题号有效（同时写入内存缓存用于展示），
 * 本地数据库只新增题号记录（id / ojId / listName / 时间），不保存题面；
 * 已存在的题号直接返回（题解按题号保留）。
 */
export async function importProblemFromOj(ojId) {
  const id = String(ojId || '').trim().toUpperCase()
  if (!id) throw new Error('缺少题号')
  const statement = await loadStatement(id, { force: true })
  const key = stmtKey(id)
  const demo = !!state.statements[key]?.demo
  const existing = state.problems.find((p) => stmtKey(p.ojId) === key)
  if (existing) {
    return { problem: existing, created: false, existed: true, statement, demo }
  }
  const problem = await addProblem({ ojId: id }, { silent: true })
  return { problem, created: true, existed: false, statement, demo }
}

/* ---------------- XDFOJ 全量题目目录同步（服务端多页拉取 → 本地硬盘 catalog + 题库题号登记） ---------------- */

/** 读取服务端本地缓存的 OJ 题目目录（约 4474 条：题号 / 标题 / 难度 / 知识点）写入 state.catalog */
export async function ensureCatalog() {
  const data = await jsonFetch('/api/catalog')
  if (data.ok === false) throw new Error(data.error || '读取 OJ 题目目录失败')
  setCatalog(data.items || [], data)
  return data
}

/** 触发服务端同步 OJ 全部题目：auto=true 时 6 小时内已同步过就只补登记缺失题号；返回当前同步状态 */
export async function syncCatalog({ auto = true } = {}) {
  const data = await jsonFetch('/api/catalog/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ auto })
  })
  if (data.ok === false) throw new Error(data.error || '同步 OJ 题目失败')
  return data
}

export async function getCatalogStatus() {
  return jsonFetch('/api/catalog/status')
}

export function pushRecentImport(entry) {
  const list = readLS('studio:recentImports', [])
  list.unshift({ at: nowISO(), ...entry })
  writeLS('studio:recentImports', list.slice(0, 12))
  return readLS('studio:recentImports', [])
}

export function getRecentImports() {
  return readLS('studio:recentImports', [])
}