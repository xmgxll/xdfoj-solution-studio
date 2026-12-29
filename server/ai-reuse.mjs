// 复用 XDFOJ 通过代码：去掉提交信息注释块，校验复用代码只补注释不改逻辑

const META_RE = /@(runId|language|author|submitTime)\b/

function trimBlankEnd(s) {
  return String(s ?? '').replace(/\n+$/, '')
}

// 去掉 OJ 在提交代码末尾附带的提交信息注释块（@runId/@language/@author/@submitTime）
export function stripSubmissionMeta(raw) {
  const code = String(raw ?? '').replace(/\r\n?/g, '\n')
  const lines = code.split('\n')
  let end = lines.length - 1
  while (end >= 0 && !lines[end].trim()) end--
  if (end < 0) return ''

  const last = lines[end].trim()
  if (last.endsWith('*/')) {
    let start = end
    while (start >= 0 && !lines[start].includes('/*')) start--
    if (start >= 0 && META_RE.test(lines.slice(start, end + 1).join('\n'))) {
      return trimBlankEnd(lines.slice(0, start).join('\n'))
    }
  }

  for (const q of ['"""', "'''"]) {
    if (!last.endsWith(q)) continue
    let start = end
    while (start >= 0) {
      const idx = lines[start].indexOf(q)
      if (idx >= 0 && (start < end || lines[start].indexOf(q, idx + 3) >= 0)) break
      start--
    }
    if (start >= 0 && META_RE.test(lines.slice(start, end + 1).join('\n'))) {
      return trimBlankEnd(lines.slice(0, start).join('\n'))
    }
  }

  let start = end
  let sawMeta = false
  while (start >= 0) {
    const t = lines[start].trim()
    if (!t) { start--; continue }
    if (!/^(\/\/|#|--|;)/.test(t)) break
    if (META_RE.test(t)) sawMeta = true
    start--
  }
  if (sawMeta) return trimBlankEnd(lines.slice(0, start + 1).join('\n'))
  return trimBlankEnd(code)
}

function cleanCpp(code) {
  const s = String(code || '')
  let out = ''
  const comments = []
  let i = 0
  while (i < s.length) {
    const c = s[i]
    const n = s[i + 1]
    if (c === '"' || c === "'") {
      const q = c
      out += c
      i++
      while (i < s.length) {
        out += s[i]
        if (s[i] === '\\' && i + 1 < s.length) { out += s[i + 1]; i += 2; continue }
        if (s[i] === q) { i++; break }
        i++
      }
      continue
    }
    if (c === '/' && n === '/') {
      let j = i + 2
      while (j < s.length && s[j] !== '\n') j++
      comments.push(s.slice(i, j))
      i = j
      continue
    }
    if (c === '/' && n === '*') {
      let j = i + 2
      while (j < s.length && !(s[j] === '*' && s[j + 1] === '/')) j++
      j = Math.min(s.length, j + 2)
      comments.push(s.slice(i, j))
      i = j
      continue
    }
    out += c
    i++
  }
  return { code: out, comments }
}

function cleanPython(code) {
  const s = String(code || '')
  let out = ''
  const comments = []
  let i = 0
  while (i < s.length) {
    const c = s[i]
    if (c === '#') {
      let j = i + 1
      while (j < s.length && s[j] !== '\n') j++
      comments.push(s.slice(i, j))
      i = j
      continue
    }
    if (c === '"' || c === "'") {
      const q = s.slice(i, i + 3) === c.repeat(3) ? c.repeat(3) : c
      out += q
      i += q.length
      while (i < s.length) {
        if (s[i] === '\\') { out += s.slice(i, i + 2); i += 2; continue }
        if (s.slice(i, i + q.length) === q) { out += q; i += q.length; break }
        out += s[i]
        i++
      }
      continue
    }
    out += c
    i++
  }
  return { code: out, comments }
}

function cppTokens(code) {
  const cleaned = cleanCpp(code).code
  const tokens = cleaned.match(/[A-Za-z_]\w*|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s]/g) || []
  const directives = cleaned.split('\n').map((l) => l.trim().replace(/\s+/g, '')).filter((l) => l.startsWith('#'))
  return { tokens, directives }
}

function pythonShape(code) {
  return cleanPython(code).code.split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => {
      const indent = l.match(/^[ \t]*/)[0]
      const tokens = l.trim().match(/[A-Za-z_]\w*|\d+(?:\.\d+)?|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s]/g) || []
      return indent + '|' + tokens.join(' ')
    })
}

function codeChanged(a, b, lang) {
  if (lang === 'python') {
    const x = pythonShape(a)
    const y = pythonShape(b)
    return x.length !== y.length || x.some((v, i) => v !== y[i])
  }
  const x = cppTokens(a)
  const y = cppTokens(b)
  return x.tokens.length !== y.tokens.length ||
    x.tokens.some((v, i) => v !== y.tokens[i]) ||
    x.directives.length !== y.directives.length ||
    x.directives.some((v, i) => v !== y.directives[i])
}

function commentCoverage(code, lang) {
  const lines = code.split('\n').filter((l) => l.trim() && !/^[{}\s]+$/.test(l))
  const mark = lang === 'python' ? '#' : '//'
  return lines.length ? lines.filter((l) => l.includes(mark)).length / lines.length : 1
}

/**
 * 校验 AI 输出的复用代码：逻辑与语句必须和通过代码一致，只允许新增注释。
 * @returns {{ ok: boolean, code?: string, reason?: string }}
 */
export function checkReusedCode(original, candidate, lang = 'cpp') {
  const orig = stripSubmissionMeta(original)
  const cand = stripSubmissionMeta(candidate)
  if (!cand.trim()) return { ok: false, reason: '没有输出复用代码' }
  if (codeChanged(orig, cand, lang)) {
    return { ok: false, reason: '复用代码的逻辑或代码内容被改动了，只能保留原代码并补充中文注释' }
  }
  const comments = (lang === 'python' ? cleanPython(cand) : cleanCpp(cand)).comments
  const text = comments.join('\n')
  if (!comments.length) return { ok: false, reason: '复用代码没有添加注释' }
  if (META_RE.test(text)) return { ok: false, reason: '复用代码里仍有提交信息注释' }
  if (!/[\u4e00-\u9fa5]/.test(text)) return { ok: false, reason: '复用代码补充的注释需要使用中文' }
  const ratio = commentCoverage(cand, lang)
  const need = lang === 'python' ? 0.3 : 0.35
  const nonBlank = cand.split('\n').filter((l) => l.trim() && !/^[{}\s]+$/.test(l)).length
  if (nonBlank >= 8 && ratio < need) {
    return { ok: false, reason: `注释太少，请按规范给关键语句补充中文行尾注释` }
  }
  return { ok: true, code: cand }
}