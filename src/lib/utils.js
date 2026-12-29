export function uid(prefix = '') {
  const s = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
    : Math.random().toString(36).slice(2, 10) + Date.now().toString(36)
  return prefix ? prefix + '-' + s : s
}

export function nowISO() {
  return new Date().toISOString()
}

export function pad2(n) {
  return String(n).padStart(2, '0')
}

export function fmtTime(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (isNaN(d.getTime())) return String(iso)
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

export function fmtDate(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (isNaN(d.getTime())) return String(iso)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

export function fmtDateCN(iso) {
  const d = iso ? new Date(iso) : new Date()
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月`
}

/** 题号列宽：按当前列表最长题号自适应，短题号保持原列宽，长题号完整显示 */
export function pidColumnWidth(ids, minWidth = 88) {
  let longest = 0
  for (const id of ids || []) {
    const len = String(id || '').trim().length
    if (len > longest) longest = len
  }
  return Math.max(minWidth, Math.ceil(longest * 7.3 + 40)) + 'px'
}

export function todayStamp() {
  const d = new Date()
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`
}

export function formatBytes(n) {
  if (!n && n !== 0) return '—'
  if (n < 1024) return n + ' B'
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB'
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB'
  return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB'
}

export const DIFFICULTIES = ['语法入门', 'CSP-J-', 'CSP-J', 'CSP-J+', 'CSP-S', '省选']
export const DIFF_COLORS = {
  '语法入门': '#12A160',
  'CSP-J-': '#0E8B96',
  'CSP-J': '#3D63F5',
  'CSP-J+': '#5344D8',
  'CSP-S': '#7351E8',
  '省选': '#E07B1A'
}
export function diffBadgeClass(diff) {
  switch (diff) {
    case '语法入门': return 'b-green'
    case 'CSP-J-': return 'b-teal'
    case 'CSP-J': return 'b-blue'
    case 'CSP-J+': return 'b-indigo'
    case 'CSP-S': return 'b-purple'
    case '省选': return 'b-orange'
    default: return 'b-gray'
  }
}

export function debounce(fn, wait = 400) {
  let timer = null
  const wrapped = (...args) => {
    clearTimeout(timer)
    timer = setTimeout(() => fn(...args), wait)
  }
  wrapped.flush = (...args) => {
    clearTimeout(timer)
    fn(...args)
  }
  return wrapped
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}

export function safeFileName(s, fallback = 'problem') {
  return (String(s || '').replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '') || fallback).slice(0, 60)
}

export function extractOjId(input) {
  const s = String(input || '').trim()
  if (!s) return ''
  const m = s.match(/\/problem\/([A-Za-z0-9_-]+)/i)
  if (m) return m[1]
  const m2 = s.match(/[?&](?:pid|problemId|id)=([A-Za-z0-9_-]+)/i)
  if (m2) return m2[1]
  return s.split(/\s+/)[0]
}

export function stripMd(md, max = 120) {
  let s = String(md || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\$[^$\n]+\$/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#>*`_\-~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (s.length > max) s = s.slice(0, max) + '…'
  return s
}

export function looksLikeHtml(s) {
  return /<\/?[a-z][\s\S]*>/i.test(String(s || ''))
}

export function cloneDeep(obj) {
  return JSON.parse(JSON.stringify(obj))
}

export function readLS(key, fallback) {
  try {
    const v = localStorage.getItem(key)
    return v ? JSON.parse(v) : fallback
  } catch {
    return fallback
  }
}

export function writeLS(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* ignore quota */
  }
}