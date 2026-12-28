// 全局响应式状态：题库（只有题号/题单）、题解、预设、设置、Toast
// 注意：题面（标题、描述、样例等）不落库，state.statements 只是本次会话的内存缓存，刷新页面即丢弃。
import { reactive, computed } from 'vue'
import { db, dbTransaction, PROBLEM_LOCAL_FIELDS } from './db'
import { seedData } from './seed'
import { uid, nowISO, readLS, writeLS } from './utils'

export const DEFAULT_SETTINGS = {
  demoMode: false,
  apiBaseUrl: 'https://code.xdf.cn/api/oj',
  authType: 'none',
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

export const state = reactive({
  ready: false,
  problems: [],
  solutions: [],
  presets: [],
  selectedIds: readLS('studio:selected', []),
  settings: { ...DEFAULT_SETTINGS },
  // 题面实时缓存（仅内存）：key = 题号大写 → { loading, data, error, fetchedAt }
  statements: {},
  assetUrls: {},
  serverOnline: false,
  connection: { ok: false, checked: false, mode: 'demo', latency: 0, message: '' },
  toasts: []
})

const assetBlobs = new Map() // id -> { blob, type, name, createdAt }

// state 里的对象是 Vue 响应式 Proxy，直接写 IndexedDB 会因嵌套数组/对象仍为 Proxy 而报 DataCloneError；
// 所有写入前先深拷贝成纯对象。
const toPlain = (v) => JSON.parse(JSON.stringify(v))

/* ---------------- Toast ---------------- */

let toastSeed = 0
export function toast(message, type = 'success', ms = 2600) {
  const id = ++toastSeed
  state.toasts.push({ id, message, type })
  setTimeout(() => {
    const idx = state.toasts.findIndex((t) => t.id === id)
    if (idx >= 0) state.toasts.splice(idx, 1)
  }, ms)
}

/* ---------------- 派生数据 ---------------- */

export const solutionsByProblem = computed(() => {
  const map = new Map()
  for (const s of state.solutions) {
    if (!map.has(s.problemId)) map.set(s.problemId, [])
    map.get(s.problemId).push(s)
  }
  for (const arr of map.values()) arr.sort((a, b) => (a.orderIdx ?? 0) - (b.orderIdx ?? 0))
  return map
})

export function solutionsOf(problemId) {
  return state.solutions
    .filter((s) => s.problemId === problemId)
    .sort((a, b) => (a.orderIdx ?? 0) - (b.orderIdx ?? 0))
}

export function problemById(id) {
  return state.problems.find((p) => p.id === id)
}

/* ---------------- 题面（实时，不落库） ---------------- */

export function stmtKey(ojId) {
  return String(ojId || '').trim().toUpperCase()
}

export function ojUrlOf(p) {
  return p?.ojId ? `https://code.xdf.cn/oj/problem/${p.ojId}` : ''
}

/** 题面缓存条目：{ loading, data, error, fetchedAt } | null */
export function statementEntryOf(p) {
  const k = stmtKey(p?.ojId)
  return k ? (state.statements[k] || null) : null
}

/** 已取到的题面（未加载/失败时为 null） */
export function statementOf(p) {
  return statementEntryOf(p)?.data || null
}

/** 把本地题目（id/ojId/listName）与实时题面合并成页面展示用的视图对象 */
export function statementView(p) {
  const s = statementOf(p)
  const base = { ...(p || {}), ojUrl: ojUrlOf(p) }
  return s ? { ...s, ...base } : base
}

export function allLists() {
  return [...new Set(state.problems.map((p) => p.listName).filter(Boolean))]
}

/* ---------------- 加载 ---------------- */

export async function loadAll() {
  const [problems, solutions, presets, assets] = await Promise.all([
    db.problems.toArray(),
    db.solutions.toArray(),
    db.presets.toArray(),
    db.assets.toArray()
  ])

  const seeded = localStorage.getItem('studio:seeded')
  if (!problems.length && !solutions.length && !seeded) {
    await seedDatabase()
    localStorage.setItem('studio:seeded', '1')
    const [ps, ss] = await Promise.all([db.problems.toArray(), db.solutions.toArray()])
    state.problems = ps
    state.solutions = ss
  } else {
    // 兜底：即使旧库还没被 v2 迁移清理，也只把本地字段读进内存
    const pick = (p) => Object.fromEntries(PROBLEM_LOCAL_FIELDS.map((k) => [k, p[k]]))
    state.problems = problems.map(pick)
    state.solutions = solutions
  }
  state.presets = presets

  // 资源 blob URL
  for (const a of assets) {
    if (a?.blob) {
      assetBlobs.set(a.id, { blob: a.blob, type: a.type, name: a.name, createdAt: a.createdAt })
      if (!state.assetUrls[a.id]) state.assetUrls[a.id] = URL.createObjectURL(a.blob)
    }
  }

  // 清理已经不存在题目的选中项
  const ids = new Set(state.problems.map((p) => p.id))
  state.selectedIds = state.selectedIds.filter((id) => ids.has(id))

  state.ready = true
}

async function seedDatabase() {
  const problems = []
  const solutions = []
  for (const item of seedData) {
    const { solutions: sols = [], ...rest } = item
    problems.push({ ...rest })
    sols.forEach((s, idx) => solutions.push({ ...s, problemId: item.id, orderIdx: idx }))
  }
  await dbTransaction(async () => {
    await db.problems.bulkPut(problems)
    await db.solutions.bulkPut(solutions)
  })
}

/* ---------------- 题目 CRUD ---------------- */

function touchProblem(problemId) {
  const p = state.problems.find((x) => x.id === problemId)
  if (p) {
    p.updatedAt = nowISO()
    db.problems.put(toPlain(p)).catch(() => {})
  }
}

export async function addProblem(data, { silent = false } = {}) {
  const now = nowISO()
  const ojId = stmtKey(data.ojId)
  // 本地只保存：题号、题单、时间戳；题面实时从 OJ 获取
  const problem = {
    id: uid('p'),
    ojId,
    listName: data.listName || '',
    createdAt: now,
    updatedAt: now
  }
  await db.problems.put(toPlain(problem))
  state.problems.unshift(problem)
  if (!silent) toast(ojId ? `已添加题号 ${ojId}` : '已添加题目')
  return problem
}

export async function updateProblem(id, patch, { silent = false, touch = true } = {}) {
  const p = state.problems.find((x) => x.id === id)
  if (!p) return null
  const allowed = {}
  if ('ojId' in patch) allowed.ojId = stmtKey(patch.ojId)
  if ('listName' in patch) allowed.listName = patch.listName || ''
  Object.assign(p, allowed)
  if (touch) p.updatedAt = nowISO()
  await db.problems.put(toPlain(p))
  if (!silent) toast('题目已保存')
  return p
}

export async function deleteProblem(id) {
  const sols = state.solutions.filter((s) => s.problemId === id)
  await dbTransaction(async () => {
    await db.solutions.bulkDelete(sols.map((s) => s.id))
    await db.problems.delete(id)
  })
  state.problems = state.problems.filter((p) => p.id !== id)
  state.solutions = state.solutions.filter((s) => s.problemId !== id)
  state.selectedIds = state.selectedIds.filter((x) => x !== id)
  persistSelection()
  toast('题目已删除', 'info')
}

/* ---------------- 解法 CRUD ---------------- */

export function blankSolution(problemId, orderIdx = 0) {
  const now = nowISO()
  return {
    id: uid('s'),
    problemId,
    orderIdx,
    title: `解法 ${orderIdx + 1}`,
    tags: [],
    ideaMd: '',
    timeComplexity: '',
    spaceComplexity: '',
    codes: [{ id: uid('code'), lang: 'cpp', code: '' }],
    notes: '',
    includeNotesInPdf: false,
    createdAt: now,
    updatedAt: now
  }
}

export async function addSolution(problemId, partial = {}) {
  const existing = solutionsOf(problemId)
  const orderIdx = existing.length ? Math.max(...existing.map((s) => s.orderIdx ?? 0)) + 1 : 0
  const sol = { ...blankSolution(problemId, orderIdx), ...partial, orderIdx }
  await db.solutions.put(sol)
  state.solutions.push(sol)
  touchProblem(problemId)
  return sol
}

export async function updateSolution(id, patch, { touch = true } = {}) {
  const s = state.solutions.find((x) => x.id === id)
  if (!s) return null
  Object.assign(s, patch)
  s.updatedAt = nowISO()
  await db.solutions.put(toPlain(s))
  if (touch) touchProblem(s.problemId)
  return s
}

export async function deleteSolution(id) {
  const s = state.solutions.find((x) => x.id === id)
  if (!s) return
  await db.solutions.delete(id)
  state.solutions = state.solutions.filter((x) => x.id !== id)
  const rest = solutionsOf(s.problemId)
  rest.forEach((x, i) => { x.orderIdx = i })
  await db.solutions.bulkPut(rest.map((x) => toPlain(x)))
  touchProblem(s.problemId)
}

export async function duplicateSolution(id) {
  const s = state.solutions.find((x) => x.id === id)
  if (!s) return null
  const copy = JSON.parse(JSON.stringify(s))
  copy.id = uid('s')
  copy.createdAt = nowISO()
  copy.updatedAt = copy.createdAt
  copy.title = s.title + '（副本）'
  copy.codes = (copy.codes || []).map((c) => ({ ...c, id: uid('code') }))
  const existing = solutionsOf(s.problemId)
  copy.orderIdx = existing.length ? Math.max(...existing.map((x) => x.orderIdx ?? 0)) + 1 : 0
  await db.solutions.put(copy)
  state.solutions.push(copy)
  touchProblem(s.problemId)
  toast('已复制解法')
  return copy
}

/* ---------------- 选中状态 ---------------- */

function persistSelection() {
  writeLS('studio:selected', state.selectedIds)
}

export function isSelected(id) {
  return state.selectedIds.includes(id)
}

export function setSelected(ids) {
  state.selectedIds = [...new Set(ids)]
  persistSelection()
}

export function toggleSelected(id) {
  if (isSelected(id)) state.selectedIds = state.selectedIds.filter((x) => x !== id)
  else state.selectedIds = [...state.selectedIds, id]
  persistSelection()
}

export function clearSelection() {
  state.selectedIds = []
  persistSelection()
}

/* ---------------- 预设 ---------------- */

export async function savePreset(name, job) {
  const existing = state.presets.find((p) => p.name === name)
  const preset = {
    id: existing ? existing.id : uid('preset'),
    name,
    blocks: JSON.parse(JSON.stringify(job.blocks || {})),
    layout: JSON.parse(JSON.stringify(job.layout || {})),
    problemIds: job.problemIds ? [...job.problemIds] : undefined,
    updatedAt: nowISO()
  }
  await db.presets.put(preset)
  if (existing) Object.assign(existing, preset)
  else state.presets.push(preset)
  return preset
}

export async function deletePreset(id) {
  await db.presets.delete(id)
  state.presets = state.presets.filter((p) => p.id !== id)
}

/* ---------------- 资源（图片） ---------------- */

export async function addAssetFromBlob(blob, name = '') {
  const id = uid('a')
  const type = blob.type || 'image/png'
  const ext = (type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '').slice(0, 5) || 'png'
  const rec = { id, blob, type, name: name || `${id}.${ext}`, createdAt: nowISO() }
  await db.assets.put(rec)
  assetBlobs.set(id, { blob, type, name: rec.name, createdAt: rec.createdAt })
  state.assetUrls[id] = URL.createObjectURL(blob)
  return id
}

export async function addAssetFromUrl(url, name = '') {
  const res = await fetch(url)
  if (!res.ok) throw new Error('图片下载失败 HTTP ' + res.status)
  const blob = await res.blob()
  return addAssetFromBlob(blob, name)
}

export async function addAssetFromDataUrl(dataUrl, name = '') {
  const res = await fetch(dataUrl)
  return addAssetFromBlob(await res.blob(), name)
}

export function getAssetBlob(id) {
  return assetBlobs.get(id) || null
}