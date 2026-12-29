// 前端与本地 Node 服务的通信：XDFOJ 题面实时获取、题号登记、OJ 全量题目目录同步
// 接口全部由服务端按当前教师登录态鉴权，前端不再读写 API 配置。
// 重要：题面不落库，只缓存在 state.statements（内存），刷新页面即丢弃，下次打开重新从 OJ 取。
import { state, addProblem, stmtKey, setCatalog } from './store'
import { markOjExpired } from './teams'
import { apiFetch } from './http'
import { nowISO } from './utils'

async function jsonFetch(url, options = {}) {
  const res = await apiFetch(url, options)
  const text = await res.text()
  let data = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    throw new Error('本地服务返回异常，请确认已运行 npm start')
  }
  if (!data) throw new Error('本地服务没响应')
  if (res.status === 401 || data.code === 'NEED_LOGIN') {
    const msg = data.error || '登录已过期，请重新登录'
    markOjExpired(msg)
    const err = new Error(msg)
    err.code = 'NEED_LOGIN'
    throw err
  }
  return data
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

/**
 * 登记一道题：先实时拉一次题面确认题号有效（同时写入内存缓存用于展示），
 * 本地数据库只新增题号记录（id / ojId / 时间），不保存题面；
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

/* ---------------- 题目状态（个人做题状态） ---------------- */

export async function fetchProblemStatus({ refresh = false, gid = 0, ojIds = null } = {}) {
  const qs = new URLSearchParams()
  if (refresh) qs.set('refresh', '1')
  if (Number(gid) > 0) qs.set('gid', String(Number(gid)))
  if (Array.isArray(ojIds) && ojIds.length) qs.set('ojIds', ojIds.join(','))
  const q = qs.toString()
  const data = await jsonFetch('/api/oj/problem-status' + (q ? '?' + q : ''))
  if (!data?.ok) throw new Error(data?.error || '读取题目状态失败')
  return data
}