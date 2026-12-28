// 全局响应式状态：题库、解法、预设、设置、资源 URL、选择状态与 Toast
import { reactive, computed } from 'vue'
import { db, dbTransaction } from './db'
import { seedData } from './seed'
import { uid, nowISO, readLS, writeLS } from './utils'

export const DEFAULT_SETTINGS = {
  demoMode: true,
  apiBaseUrl: 'https://code.xdf.cn/oj/api',
  authType: 'bearer',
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

export function allTags() {
  const counter = new Map()
  for (const p of state.problems) {
    for (const t of p.tags || []) counter.set(t, (counter.get(t) || 0) + 1)
  }
  return [...counter.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh'))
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
    state.problems = problems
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
  const problem = {
    id: uid('p'),
    ojId: data.ojId || '',
    ojUrl: data.ojUrl || (data.ojId ? `https://code.xdf.cn/oj/problem/${data.ojId}` : ''),
    title: data.title || '未命名题目',
    difficulty: data.difficulty || '语法入门',
    timeLimit: data.timeLimit || '1000 MS',
    memoryLimit: data.memoryLimit || '256 MB',
    tags: Array.isArray(data.tags) ? data.tags : [],
    listName: data.listName || '',
    description: data.description || '',
    inputDesc: data.inputDesc || '',
    outputDesc: data.outputDesc || '',
    samples: data.samples || [],
    hint: data.hint || '',
    snapshotAt: data.snapshotAt || now,
    createdAt: now,
    updatedAt: now
  }
  await db.problems.put(problem)
  state.problems.unshift(problem)
  if (!silent) toast(`已添加题目「${problem.title}」`)
  return problem
}

export async function updateProblem(id, patch, { silent = false, touch = true } = {}) {
  const p = state.problems.find((x) => x.id === id)
  if (!p) return null
  Object.assign(p, patch)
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