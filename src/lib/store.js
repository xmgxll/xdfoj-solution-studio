// 全局响应式状态：题库（只存题号/时间戳）、题解、预设、设置、Toast
// 数据持久化在本地硬盘（由本地 Node 服务写入 server/data/studio/），不依赖浏览器 IndexedDB；
// 题面（标题正文、描述、样例等）不落库：state.statements 只是本次会话的内存缓存；OJ 题目目录 metadata 单独缓存在 state.catalog。
import { reactive, computed } from 'vue'
import { seedData } from './seed'
import { uid, nowISO, readLS, writeLS } from './utils'
import {
  loadState, batch, putProblem, putSolution, putPreset, deletePreset,
  uploadAsset, fetchAssetBlob, assetUrl
} from './remotedb'
import { migrateLegacyIndexedDbIfNeeded } from './legacy'

export const PROBLEM_LOCAL_FIELDS = ['id', 'ojId', 'createdAt', 'updatedAt']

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
  // OJ 题目目录（列表接口的轻量元数据，非题面正文）：key = 题号大写 → { title, difficulty, tags, ac, submitCount }
  catalog: {},
  catalogMeta: { loaded: false, syncedAt: '', total: 0, count: 0, mode: '' },
  assetUrls: {},
  serverOnline: false,
  connection: { ok: false, checked: false, mode: 'demo', latency: 0, message: '' },
  toasts: []
})

const assetBlobs = new Map() // id -> Blob（本次会话新上传的图片，导出数据包时可直接取）

// state 里的对象是 Vue 响应式 Proxy，直接作为 JSON 发给本地服务没问题，但服务端会再存一份纯对象；
// 写入前统一深拷贝成纯对象，避免意外共享引用。
const toPlain = (v) => JSON.parse(JSON.stringify(v))

/* ---------------- Toast ---------------- */

let toastSeed = 0
export function dismissToast(id) {
  const idx = state.toasts.findIndex((t) => t.id === id)
  if (idx >= 0) state.toasts.splice(idx, 1)
}
export function runToastAction(id) {
  const t = state.toasts.find((x) => x.id === id)
  if (!t?.action) return
  const act = t.action
  dismissToast(id)
  if (typeof act.onClick === 'function') act.onClick()
}
export function toast(message, type = 'success', ms = 2600, action = null) {
  const id = ++toastSeed
  state.toasts.push({ id, message, type, action: action?.label ? action : null })
  setTimeout(() => dismissToast(id), ms)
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

/** OJ 题目目录里的元数据（标题 / 难度 / 知识点；来自列表接口，不含题面正文） */
export function catalogOf(p) {
  const k = stmtKey(p?.ojId)
  return k ? (state.catalog[k] || null) : null
}

/** 写入 OJ 题目目录（覆盖式） */
export function setCatalog(items = [], meta = {}) {
  const map = {}
  for (const it of items) {
    const k = stmtKey(it?.ojId)
    if (k) map[k] = it
  }
  state.catalog = map
  state.catalogMeta = {
    loaded: true,
    syncedAt: meta.syncedAt || '',
    total: Number(meta.total) || items.length,
    count: Number(meta.count) || items.length,
    mode: meta.mode || ''
  }
}

/** 把本地题目（id/ojId）与实时题面 / 目录元数据合并成页面展示用的视图对象 */
export function statementView(p) {
  const s = statementOf(p)
  const base = { ...(p || {}), ojUrl: ojUrlOf(p) }
  return s ? { ...s, ...base } : base
}

/* ---------------- 加载 ---------------- */

function applyAssets(assets) {
  for (const a of assets) {
    if (a?.id) state.assetUrls[a.id] = assetUrl(a.id)
  }
}

/** 从本地硬盘数据库重新载入全部数据（目录同步 / 数据包导入后调用） */
export async function reloadState() {
  const data = await loadState()
  const pick = (p) => Object.fromEntries(PROBLEM_LOCAL_FIELDS.map((k) => [k, p[k]]))
  state.problems = data.problems.map(pick)
  state.solutions = data.solutions
  state.presets = data.presets
  applyAssets(data.assets)
  const ids = new Set(state.problems.map((p) => p.id))
  state.selectedIds = state.selectedIds.filter((id) => ids.has(id))
  writeLS('studio:selected', state.selectedIds)
  state.ready = true
  return data
}

export async function loadAll() {
  try {
    // 旧版数据在浏览器 IndexedDB 里：第一次运行新版本时自动迁移到硬盘（仅当硬盘库为空）
    await migrateLegacyIndexedDbIfNeeded()
    let data = await loadState()

    const seeded = localStorage.getItem('studio:seeded')
    if (!data.problems.length && !data.solutions.length && !seeded) {
      await seedDatabase()
      localStorage.setItem('studio:seeded', '1')
      data = await loadState()
    }

    const pick = (p) => Object.fromEntries(PROBLEM_LOCAL_FIELDS.map((k) => [k, p[k]]))
    state.problems = data.problems.map(pick)
    state.solutions = data.solutions
    state.presets = data.presets
    applyAssets(data.assets)

    const ids = new Set(state.problems.map((p) => p.id))
    state.selectedIds = state.selectedIds.filter((id) => ids.has(id))
    state.serverOnline = true
    state.ready = true
  } catch (e) {
    console.error('[store] 本地数据库加载失败', e)
    state.ready = true
    toast('本地数据加载失败：' + (e.message || e), 'error', 5000)
  }
}

async function seedDatabase() {
  const problems = []
  const solutions = []
  for (const item of seedData) {
    const { solutions: sols = [], ...rest } = item
    problems.push({ ...rest })
    sols.forEach((s, idx) => solutions.push({ ...s, problemId: item.id, orderIdx: idx }))
  }
  await batch({ problemsPut: problems, solutionsPut: solutions })
}

/* ---------------- 题目 CRUD ---------------- */

function touchProblem(problemId) {
  const p = state.problems.find((x) => x.id === problemId)
  if (p) {
    p.updatedAt = nowISO()
    putProblem(toPlain(p)).catch(() => {})
  }
}

export async function addProblem(data, { silent = false } = {}) {
  const now = nowISO()
  const ojId = stmtKey(data.ojId)
  // 本地只保存：题号、时间戳；题面实时从 OJ 获取
  const problem = {
    id: uid('p'),
    ojId,
    createdAt: now,
    updatedAt: now
  }
  await putProblem(toPlain(problem))
  state.problems.unshift(problem)
  if (!silent) toast(ojId ? `已添加题号 ${ojId}` : '已添加题目')
  return problem
}

export async function updateProblem(id, patch, { silent = false, touch = true } = {}) {
  const p = state.problems.find((x) => x.id === id)
  if (!p) return null
  const allowed = {}
  if ('ojId' in patch) allowed.ojId = stmtKey(patch.ojId)
  Object.assign(p, allowed)
  if (touch) p.updatedAt = nowISO()
  await putProblem(toPlain(p))
  if (!silent) toast('题目已保存')
  return p
}

export async function deleteProblem(id) {
  const sols = state.solutions.filter((s) => s.problemId === id)
  await batch({ problemsDel: [id], solutionsDel: sols.map((s) => s.id) })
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

export async function addSolution(problemId, partial = {}, options = {}) {
  const existing = solutionsOf(problemId)
  const orderIdx = existing.length ? Math.max(...existing.map((s) => s.orderIdx ?? 0)) + 1 : 0
  const sol = { ...blankSolution(problemId, orderIdx), ...partial, orderIdx }
  await putSolution(toPlain(sol), options)
  state.solutions.push(sol)
  touchProblem(problemId)
  return sol
}

export async function updateSolution(id, patch, { touch = true, keepalive = false } = {}) {
  const s = state.solutions.find((x) => x.id === id)
  if (!s) return null
  Object.assign(s, patch)
  s.updatedAt = nowISO()
  await putSolution(toPlain(s), { keepalive })
  if (touch) touchProblem(s.problemId)
  return s
}

export async function deleteSolution(id) {
  const s = state.solutions.find((x) => x.id === id)
  if (!s) return
  state.solutions = state.solutions.filter((x) => x.id !== id)
  const rest = solutionsOf(s.problemId)
  rest.forEach((x, i) => { x.orderIdx = i })
  await batch({ solutionsDel: [id], solutionsPut: rest.map((x) => toPlain(x)) })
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
  await putSolution(toPlain(copy))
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
    codeLang: job.codeLang || 'all',
    updatedAt: nowISO()
  }
  await putPreset(toPlain(preset))
  if (existing) Object.assign(existing, preset)
  else state.presets.push(preset)
  return preset
}

export async function deletePresetById(id) {
  await deletePreset(id)
  state.presets = state.presets.filter((p) => p.id !== id)
}

/* ---------------- 资源（图片，存硬盘 assets/ 目录） ---------------- */

export async function addAssetFromBlob(blob, name = '') {
  const id = uid('a')
  const type = blob.type || 'image/png'
  const ext = (type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '').slice(0, 5) || 'png'
  const rec = { id, type, name: name || `${id}.${ext}` }
  await uploadAsset(id, blob, type, rec.name)
  assetBlobs.set(id, blob)
  state.assetUrls[id] = assetUrl(id)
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

export async function getAssetBlob(id) {
  if (assetBlobs.has(id)) return assetBlobs.get(id)
  try {
    const blob = await fetchAssetBlob(id)
    assetBlobs.set(id, blob)
    return blob
  } catch {
    return null
  }
}