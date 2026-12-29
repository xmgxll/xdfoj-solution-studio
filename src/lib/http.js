// 本地服务请求封装：写请求自动携带 CSRF 令牌（令牌从同源 GET /api/csrf 获取，不落盘）
let csrfToken = ''
let csrfPromise = null

async function getCsrfToken(force = false) {
  if (!force && csrfToken) return csrfToken
  if (!force && csrfPromise) return csrfPromise
  if (force) csrfToken = ''
  csrfPromise = (async () => {
    const res = await fetch('/api/csrf', { cache: 'no-store' })
    let data = null
    try { data = await res.json() } catch { /* ignore */ }
    if (!res.ok || !data?.token) throw new Error('本地服务安全令牌获取失败，请确认服务正在运行')
    csrfToken = data.token
    return csrfToken
  })().finally(() => { csrfPromise = null })
  return csrfPromise
}

export async function apiFetch(url, options = {}) {
  const method = String(options.method || 'GET').toUpperCase()
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    getCsrfToken().catch(() => {})
    return fetch(url, options)
  }
  const headers = new Headers(options.headers || {})
  for (let attempt = 0; attempt < 2; attempt++) {
    headers.set('X-Studio-CSRF', await getCsrfToken(attempt > 0))
    const res = await fetch(url, { ...options, headers })
    if (res.status === 403 && attempt === 0) {
      let data = null
      try { data = await res.clone().json() } catch { /* ignore */ }
      if (data?.code === 'CSRF_INVALID') continue
    }
    return res
  }
  return fetch(url, options)
}

// 应用加载后预热安全令牌，保证页面关闭时的 keepalive 保存无需再等待令牌请求
getCsrfToken().catch(() => {})