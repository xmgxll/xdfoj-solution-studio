// 前端与本地 Node 服务的通信：设置、XDFOJ 导入、图片转存
import {
  state, addProblem, updateProblem, addAssetFromBlob, toast
} from './store'
import { htmlToMarkdown } from './markdown'
import { nowISO, readLS, writeLS, looksLikeHtml } from './utils'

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

/**
 * 同步本库全部带题号的题目：逐题按题号（ojId）重新拉取题面快照。
 * 已存在的题目沿用本地 id，只更新题面字段，题解（solutions.problemId）保持不变。
 */
export async function syncAllProblemsFromOj(onProgress = null) {
  const targets = state.problems.filter((p) => p.ojId)
  const summary = { total: targets.length, updated: 0, created: 0, failed: [], solutionsKept: 0 }
  for (let i = 0; i < targets.length; i++) {
    const p = targets[i]
    if (onProgress) onProgress({ index: i, total: targets.length, ojId: p.ojId })
    try {
      const before = state.solutions.filter((s) => s.problemId === p.id).length
      const r = await importProblemFromOj(p.ojId)
      if (r.created) summary.created++
      else summary.updated++
      const after = state.solutions.filter((s) => s.problemId === r.problem.id).length
      summary.solutionsKept += Math.max(before, after)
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

async function proxyImageBlob(url) {
  const res = await fetch('/api/proxy-image?url=' + encodeURIComponent(url))
  if (!res.ok) {
    let msg = 'HTTP ' + res.status
    try {
      const j = await res.json()
      msg = j.error || msg
    } catch { /* ignore */ }
    throw new Error(msg)
  }
  const type = res.headers.get('content-type') || 'image/png'
  if (!type.startsWith('image/')) throw new Error('返回内容不是图片')
  return res.blob()
}

/** 把一段文本（HTML 或 Markdown）里的外链图片下载并转存为本地资源，返回处理后的 Markdown */
async function localizeImages(text) {
  let md = text || ''
  if (!state.settings.syncImages) return md
  // 收集 markdown 图片地址与 html img
  const urls = new Set()
  const re = /!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g
  let m
  while ((m = re.exec(md))) urls.add(m[1])
  const imgRe = /<img[^>]+src=["'](https?:\/\/[^"']+)["']/gi
  while ((m = imgRe.exec(md))) urls.add(m[1])
  for (const u of urls) {
    try {
      const blob = await proxyImageBlob(u)
      const id = await addAssetFromBlob(blob, u.split('/').pop()?.split('?')[0] || '')
      md = md.split(u).join('asset://' + id)
    } catch (e) {
      console.warn('[图片转存失败]', u, e.message)
    }
  }
  if (looksLikeHtml(md)) md = htmlToMarkdown(md, { assetUrls: state.assetUrls })
  return md
}

function toMarkdownField(v) {
  const s = String(v || '')
  if (!s) return ''
  return looksLikeHtml(s) ? htmlToMarkdown(s, { assetUrls: state.assetUrls }) : s
}

/**
 * 从 XDFOJ 拉取一道题并写入本地（按 ojId 幂等：已存在则更新题面快照，不覆盖题解）
 */
export async function importProblemFromOj(ojId) {
  const data = await fetchOjProblem(ojId)
  const raw = data.problem || {}
  const now = nowISO()

  let description = toMarkdownField(raw.description)
  let inputDesc = toMarkdownField(raw.input)
  let outputDesc = toMarkdownField(raw.output)
  let hint = toMarkdownField(raw.hint)
  const parts = await Promise.all([localizeImages(description), localizeImages(inputDesc), localizeImages(outputDesc), localizeImages(hint)])
  ;[description, inputDesc, outputDesc, hint] = parts

  const patch = {
    ojId: raw.ojId || ojId,
    ojUrl: `https://code.xdf.cn/oj/problem/${raw.ojId || ojId}`,
    title: raw.title || ojId,
    difficulty: raw.difficulty || '',
    timeLimit: raw.timeLimit || '1000 MS',
    memoryLimit: raw.memoryLimit || '256 MB',
    tags: raw.tags || [],
    description,
    inputDesc,
    outputDesc,
    samples: (raw.samples || []).map((s) => ({ input: String(s.input ?? ''), output: String(s.output ?? '') })),
    hint,
    snapshotAt: now
  }

  const existing = state.problems.find((p) => (p.ojId || '').toLowerCase() === String(patch.ojId).toLowerCase())
  let problem
  if (existing) {
    problem = await updateProblem(existing.id, patch, { silent: true, touch: false })
  } else {
    problem = await addProblem(patch, { silent: true })
  }
  return { problem, created: !existing, updated: !!existing, demo: !!data.demo }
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

/** 粘贴题面兜底：把粘贴内容当作 HTML 或 Markdown */
export async function importProblemFromPaste({ ojId, title, content }) {
  let description = content || ''
  if (looksLikeHtml(description)) description = htmlToMarkdown(description, { assetUrls: state.assetUrls })
  description = await localizeImages(description)
  const now = nowISO()
  const existing = ojId ? state.problems.find((p) => (p.ojId || '').toLowerCase() === ojId.toLowerCase()) : null
  const patch = {
    ojId: ojId || '',
    ojUrl: ojId ? `https://code.xdf.cn/oj/problem/${ojId}` : '',
    title: title || ojId || '未命名题目',
    description,
    snapshotAt: now
  }
  if (existing) {
    const problem = await updateProblem(existing.id, patch, { silent: true, touch: false })
    return { problem, created: false, updated: true }
  }
  const problem = await addProblem(patch, { silent: true })
  return { problem, created: true, updated: false }
}

export { addAssetFromBlob }