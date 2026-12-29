// Markdown 渲染（KaTeX 公式 + highlight.js 代码高亮）与富文本互转
import MarkdownIt from 'markdown-it'
import katex from 'katex'
import hljs from 'highlight.js'
import DOMPurify from 'dompurify'
import TurndownService from 'turndown'
import { gfm } from 'turndown-plugin-gfm'

/* ---------- HTML 输出消毒：所有 Markdown / 富文本进 v-html 前统一经过这里 ---------- */

const PURIFY_CONFIG = {
  FORBID_TAGS: [
    'script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'svg',
    'form', 'input', 'button', 'textarea', 'select', 'option',
    'style', 'link', 'meta', 'base', 'template', 'audio', 'video', 'source'
  ],
  FORBID_ATTR: ['srcdoc', 'action', 'formaction'],
  ALLOW_DATA_ATTR: false,
  ALLOW_UNKNOWN_PROTOCOLS: false
}

function sanitizeHtml(html) {
  return DOMPurify.sanitize(String(html || ''), PURIFY_CONFIG)
}

/* ---------- 资源地址互转：asset://id  <->  blob URL ---------- */

export function assetsToUrls(text, assetUrls = {}) {
  if (!text) return ''
  return String(text).replace(/asset:\/\/([A-Za-z0-9_-]+)/g, (m, id) => assetUrls[id] || m)
}

export function urlsToAssets(text, assetUrls = {}) {
  let out = String(text || '')
  for (const [id, url] of Object.entries(assetUrls)) {
    if (!url || typeof url !== 'string' || !url.startsWith('blob:')) continue
    if (out.includes(url)) out = out.split(url).join('asset://' + id)
  }
  return out.replace(/blob:[^\s)"'<>]+/g, (m) => m) // 其它 blob 地址保持原样
}

/* ---------- 数学公式插件 ---------- */

function mathInline(state, silent) {
  const src = state.src
  const start = state.pos
  if (src.charCodeAt(start) !== 0x24) return false
  // $$ 交给块级规则处理
  if (src.charCodeAt(start + 1) === 0x24) return false
  const next = start + 1 < src.length ? src.charCodeAt(start + 1) : -1
  if (next === -1 || next === 0x20 || next === 0x09 || next === 0x0a) return false
  let pos = start + 1
  let close = -1
  while ((pos = src.indexOf('$', pos)) !== -1) {
    let back = pos - 1
    while (back > start && src[back] === '\\') back--
    if ((pos - back) % 2 === 1) {
      close = pos
      break
    }
    pos += 1
  }
  if (close === -1) return false
  const before = src.charCodeAt(close - 1)
  if (before === 0x20 || before === 0x09 || before === 0x0a) return false
  const content = src.slice(start + 1, close)
  if (!content.trim() || content.includes('\n')) return false
  if (!silent) {
    const token = state.push('math_inline', 'math', 0)
    token.markup = '$'
    token.content = content
  }
  state.pos = close + 1
  return true
}

function mathBlock(state, startLine, endLine, silent) {
  const start = state.bMarks[startLine] + state.tShift[startLine]
  const max = state.eMarks[startLine]
  if (state.sCount[startLine] - state.blkIndent >= 4) return false
  const first = state.src.slice(start, max)
  if (!first.startsWith('$$')) return false
  const rest = first.slice(2)
  // 单行 $$ ... $$
  const trimmed = rest.trim()
  if (trimmed.length >= 2 && trimmed.endsWith('$$')) {
    const content = trimmed.slice(0, -2).trim()
    if (!content) return false
    if (!silent) {
      const token = state.push('math_block', 'math', 0)
      token.block = true
      token.content = content
      token.markup = '$$'
    }
    state.line = startLine + 1
    return true
  }
  // 多行
  let nextLine = startLine + 1
  const lines = [rest]
  let closed = false
  while (nextLine < endLine) {
    const lineStart = state.bMarks[nextLine] + state.tShift[nextLine]
    const lineEnd = state.eMarks[nextLine]
    const line = state.src.slice(lineStart, lineEnd)
    const t = line.trimEnd()
    if (t.endsWith('$$')) {
      lines.push(line.slice(0, line.lastIndexOf('$$')))
      closed = true
      nextLine++
      break
    }
    lines.push(line)
    nextLine++
  }
  if (!closed) return false
  if (!silent) {
    const token = state.push('math_block', 'math', 0)
    token.block = true
    token.content = lines.join('\n').trim()
    token.markup = '$$'
  }
  state.line = nextLine
  return true
}

function renderMath(content, displayMode) {
  try {
    return katex.renderToString(content, {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
      output: 'htmlAndMathml'
    })
  } catch (e) {
    return `<code class="math-error">${escapeHtml(content)}</code>`
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

export function normalizeLang(lang) {
  const l = String(lang || '').toLowerCase()
  if (['c++', 'cpp', 'cc', 'cxx'].includes(l)) return 'cpp'
  if (['py', 'python3', 'python'].includes(l)) return 'python'
  return l
}

export function langLabel(lang) {
  const l = normalizeLang(lang)
  if (l === 'cpp') return 'C++'
  if (l === 'python') return 'Python'
  return lang || '代码'
}

/* ---------- markdown-it 实例 ---------- */

const md = new MarkdownIt({
  html: true,
  linkify: true,
  breaks: true,
  typographer: false
})

md.inline.ruler.after('escape', 'math_inline', mathInline)
md.block.ruler.after('blockquote', 'math_block', mathBlock, { alt: ['paragraph', 'reference', 'blockquote', 'list'] })

md.renderer.rules.math_inline = (tokens, idx) => renderMath(tokens[idx].content, false)
md.renderer.rules.math_block = (tokens, idx) => `<div class="math-block">${renderMath(tokens[idx].content, true)}</div>`

md.renderer.rules.fence = (tokens, idx) => {
  const token = tokens[idx]
  const info = (token.info || '').trim().split(/\s+/)[0]
  const lang = normalizeLang(info)
  const code = token.content
  let highlighted
  if (lang && hljs.getLanguage(lang)) {
    try {
      highlighted = hljs.highlight(code, { language: lang, ignoreIllegals: true }).value
    } catch {
      highlighted = escapeHtml(code)
    }
  } else {
    highlighted = escapeHtml(code)
  }
  return `<pre class="code-block"><code class="hljs language-${escapeHtml(lang || 'plaintext')}">${highlighted}</code></pre>`
}

// 外链在新窗口打开
const defaultLinkOpen = md.renderer.rules.link_open || ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options))
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  tokens[idx].attrSet('target', '_blank')
  tokens[idx].attrSet('rel', 'noopener noreferrer')
  return defaultLinkOpen(tokens, idx, options, env, self)
}

/**
 * 渲染 Markdown 为 HTML（含公式与代码高亮）
 * @param {string} text 原始 Markdown（可包含 asset://id）
 * @param {object} opts { assetUrls }
 */
export function renderMarkdown(text, opts = {}) {
  const src = assetsToUrls(text || '', opts.assetUrls || {})
  return sanitizeHtml(md.render(src))
}

/**
 * 富文本场景：HTML 中的 asset://id 已替换为 blob 地址，消毒后渲染
 */
export function renderHtmlWithAssets(html, opts = {}) {
  return sanitizeHtml(assetsToUrls(html || '', opts.assetUrls || {}))
}

/* ---------- 纯 Markdown → 富文本 HTML（供 wangEditor 编辑） ---------- */

const plainMd = new MarkdownIt({ html: false, linkify: true, breaks: true })

export function mdToEditorHtml(text, opts = {}) {
  const src = assetsToUrls(text || '', opts.assetUrls || {})
  return sanitizeHtml(plainMd.render(src))
}

/* ---------- 富文本 HTML → Markdown ---------- */

const td = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  bulletListMarker: '-',
  emDelimiter: '*',
  strongDelimiter: '**',
  hr: '---',
  br: '\n'
})
td.use(gfm)

export function htmlToMarkdown(html, opts = {}) {
  let out = ''
  try {
    out = td.turndown(html || '')
  } catch {
    out = String(html || '').replace(/<[^>]+>/g, '')
  }
  return urlsToAssets(out, opts.assetUrls || {})
}

/** 简单的字数/字符统计，用于界面提示 */
export function countChars(text) {
  return String(text || '').replace(/\s+/g, '').length
}