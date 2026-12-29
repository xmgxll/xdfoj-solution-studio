// AI 通道 / 风格模板 / 批量生成任务接口
import { markOjExpired } from './teams'
import { apiFetch } from './http'

async function aiRequest(url, options = {}) {
  const res = await apiFetch(url, options)
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { throw new Error('本地服务返回异常，请确认服务正在运行') }
  if (!data) throw new Error('本地服务没响应')
  if (res.status === 401 || data.code === 'NEED_LOGIN') {
    const msg = data.error || '登录已过期，请重新登录'
    markOjExpired(msg)
    throw new Error(msg)
  }
  if (data.ok === false) throw new Error(data.error || '请求失败')
  return data
}
const jsonPost = (url, body) => aiRequest(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body || {})
})

export async function getAiSettings() {
  return aiRequest('/api/ai/settings')
}
export async function saveAiSettings(payload) {
  return jsonPost('/api/ai/settings', payload)
}
export async function testAiProvider(provider) {
  try {
    return await jsonPost('/api/ai/settings/test', { provider })
  } catch (e) {
    return { ok: false, error: e.message || String(e) }
  }
}
export async function listAiProviderModels(provider) {
  const data = await jsonPost('/api/ai/settings/models', { provider })
  return data.models || []
}
export async function listAiTasks() {
  const data = await aiRequest('/api/ai/tasks')
  return data.tasks || []
}
export async function createAiTask(payload) {
  const data = await jsonPost('/api/ai/tasks', payload)
  return data.task
}
export async function aiTaskAction(taskId, action) {
  const data = await jsonPost(`/api/ai/tasks/${encodeURIComponent(taskId)}/${action}`)
  return data.task
}
export async function retryAiItem(taskId, itemId) {
  const data = await jsonPost(`/api/ai/tasks/${encodeURIComponent(taskId)}/items/${encodeURIComponent(itemId)}/retry`)
  return data.task
}
export async function adoptAiItem(taskId, itemId) {
  const data = await jsonPost(`/api/ai/tasks/${encodeURIComponent(taskId)}/items/${encodeURIComponent(itemId)}/adopt`)
  return data.task
}
export async function deleteAiTask(taskId) {
  return aiRequest(`/api/ai/tasks/${encodeURIComponent(taskId)}`, { method: 'DELETE' })
}