// 本地硬盘数据库的 HTTP 客户端（数据由本地 Node 服务保存在 server/data/studio/）
// 浏览器只做展示与缓存：清除浏览器缓存 / 换浏览器都不会丢数据。
import { markOjExpired } from './teams'
import { apiFetch } from './http'

async function parse(res) {
  const text = await res.text()
  let data = null
  if (text) {
    try { data = JSON.parse(text) } catch { throw new Error('本地服务返回异常，请确认已运行 npm start') }
  }
  if (res.status === 401 || data?.code === 'NEED_LOGIN') {
    const msg = data?.error || '登录已过期，请重新登录'
    markOjExpired(msg)
    const err = new Error(msg)
    err.code = 'NEED_LOGIN'
    throw err
  }
  if (!res.ok) throw new Error(data?.error || `本地服务请求失败 HTTP ${res.status}`)
  if (!data) throw new Error('本地服务无响应')
  if (data.ok === false) throw new Error(data.error || '本地服务返回失败')
  return data
}

async function jsonReq(url, options = {}) {
  const res = await apiFetch(url, options)
  return parse(res)
}

export async function loadState() {
  const data = await jsonReq('/api/db/state')
  return {
    problems: Array.isArray(data.problems) ? data.problems : [],
    solutions: Array.isArray(data.solutions) ? data.solutions : [],
    presets: Array.isArray(data.presets) ? data.presets : [],
    assets: Array.isArray(data.assets) ? data.assets : []
  }
}

/** 批量写入：{ problemsPut, problemsDel, solutionsPut, solutionsDel, presetsPut, presetsDel } */
export async function batch(payload, options = {}) {
  const data = await jsonReq('/api/db/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {}),
    keepalive: !!options.keepalive
  })
  return data.result || {}
}

export const putProblem = (problem) => batch({ problemsPut: [problem] })
export const putSolution = (solution, options = {}) => batch({ solutionsPut: [solution] }, options)
export const putPreset = (preset) => batch({ presetsPut: [preset] })
export const deletePreset = (id) => batch({ presetsDel: [id] })

export function assetUrl(id) {
  return `/api/db/assets/${encodeURIComponent(id)}`
}

export async function uploadAsset(id, blob, type = 'image/png', name = '') {
  const qs = new URLSearchParams({ id, type: blob?.type || type || 'image/png', name: name || id })
  const res = await apiFetch('/api/db/asset?' + qs.toString(), { method: 'POST', body: blob })
  const data = await parse(res)
  return data.asset
}

export async function fetchAssetBlob(id) {
  const res = await fetch(assetUrl(id))
  if (!res.ok) throw new Error('图片资源不存在')
  return res.blob()
}

export async function fetchDbInfo() {
  return jsonReq('/api/db/info')
}