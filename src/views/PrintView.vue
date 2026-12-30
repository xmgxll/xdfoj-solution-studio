<script setup>
// /print 页面：读取 localStorage 里的 printJob，从本地硬盘库（/api/db/state）取题目与题解，生成 A4 讲义并交给 Paged.js 分页
// 用法：/print?preview=1（导出中心内嵌预览）/ /print?run=1（独立窗口，排版完成后自动唤起打印）
import { onMounted } from 'vue'
import '../styles/print.css'
import hljs from 'highlight.js'
import { loadState, assetUrl } from '../lib/remotedb'
import { renderMarkdown, normalizeLang, langLabel } from '../lib/markdown'
import { readLS } from '../lib/utils'

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const cleanSolTitle = (t) => (t || '').replace(/^(解法\s*\d+\s*[·:：\-]?\s*|做法[一二三四五六七八九十\d]*[·:：\-]?\s*)/, '') || '未命名解法'
// 题解正文开头若自带了「### 思路」「### 易错点」这类标题，打印时去掉，避免与版面小标题重复
const stripLeadHeading = (md, names) => {
  const re = new RegExp(`^\\s*#{1,6}\\s*(?:${names})\\s*\\n+`)
  return String(md || '').replace(re, '')
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (window.PagedPolyfill) return resolve(window.PagedPolyfill)
    const s = document.createElement('script')
    s.src = src
    s.async = true
    s.onload = () => resolve(window.PagedPolyfill)
    s.onerror = () => reject(new Error('Paged.js 脚本加载失败，请确认 public/vendor/paged.polyfill.min.js 存在'))
    document.head.appendChild(s)
  })
}

function fatal(root, message) {
  root.innerHTML = `<div class="print-fatal"><h2>无法生成 PDF 讲义</h2><p>${esc(message)}</p><a href="/export">返回导出中心</a></div>`
}

/**
 * 导出 / 预览时实时向 XDFOJ 拉取题面（本地数据库不保存题面，只存题号与题解）。
 * 拉取失败不影响导出：返回 error，由调用方降级为「题面获取失败」提示，仅排版本地题解。
 */
async function fetchLiveStatement(ojId) {
  try {
    const res = await fetch('/api/oj/problem?id=' + encodeURIComponent(ojId))
    let data = null
    try { data = await res.json() } catch { /* ignore */ }
    if (!res.ok || !data || !data.ok || !data.problem) {
      throw new Error(data?.error || `HTTP ${res.status}`)
    }
    const raw = data.problem
    return {
      statement: {
        ...raw,
        inputDesc: raw.inputDesc ?? raw.input ?? '',
        outputDesc: raw.outputDesc ?? raw.output ?? ''
      },
      error: ''
    }
  } catch (e) {
    return { statement: null, error: e?.message || String(e) }
  }
}

/* ---------------- 各区块 HTML ---------------- */

function coverHtml(job, ctx) {
  const { layout, probCount, solCount, langCount, tags } = ctx
  return `
  <section class="cover-page doc">
    <div class="cover-inner">
      <div class="cover-top">
        <div class="cover-brand">
          <span class="cover-logo">解</span>
          <div class="cover-brand-text"><b>题解工坊</b><span>XDFOJ 题解系统</span></div>
        </div>
        <span class="cover-badge">内部资料</span>
      </div>
      <div class="cover-main">
        <div class="cover-kicker">课堂题解讲义</div>
        <h1 class="cover-title">${esc(layout.lectureTitle || '题解讲义')}</h1>
        ${layout.subtitle ? `<div class="cover-sub">${esc(layout.subtitle)}</div>` : ''}
        <div class="cover-rule"></div>
        <div class="cover-tags">${tags.map((t) => `<span>${esc(t)}</span>`).join('')}</div>
        <div class="cover-stats">
          <div><b>${probCount}</b><span>道题目</span></div>
          <div><b>${solCount}</b><span>种解法</span></div>
          ${langCount ? `<div><b>${langCount}</b><span>种参考代码语言</span></div>` : ''}
        </div>
      </div>
      <div class="cover-bottom">
        <div><b>${esc(layout.teacher || '')}</b><span>${esc(layout.date || '')}</span></div>
      </div>
    </div>
  </section>`
}

function tocHtml(job, items) {
  const rows = items.map((it, idx) => {
    const selSols = it.sols.filter((s) => includedSol(job, it.p.id, s.s))
    const solLines = selSols.length
      ? selSols.map((s) => `<span class="toc-sol">解法 ${s.si + 1} · ${esc(cleanSolTitle(s.s.title))}</span>`).join('')
      : '<span class="toc-sol dim">（暂无题解）</span>'
    return `
    <div class="toc-item">
      <span class="toc-num">T${idx + 1}</span>
      <div class="toc-main">
        <div class="toc-row1">
          <span class="toc-name">${esc(it.p.title)}</span>
          ${it.p.ojId ? `<span class="toc-oj">${esc(it.p.ojId)}</span>` : ''}
          <span class="toc-leader"></span>
          <span class="toc-pg" data-pg-for="${esc(it.p.id)}">—</span>
        </div>
        <div class="toc-sols">${solLines}</div>
      </div>
    </div>`
  }).join('')

  let solTotal = 0
  items.forEach((it) => { solTotal += it.sols.filter((s) => includedSol(job, it.p.id, s.s)).length })

  return `
  <section class="toc-page doc">
    <div class="toc-head">
      <div>
        <div class="toc-kicker">CONTENTS</div>
        <h2 class="toc-title">目录</h2>
      </div>
      <div class="toc-meta">${esc(job.layout.lectureTitle || '')}</div>
    </div>
    <div class="toc-list">${rows || '<div class="toc-empty">本次导出没有题目</div>'}</div>
    <div class="toc-foot">
      <span>共 <b>${items.length}</b> 道题 · <b>${solTotal}</b> 个解法 · 完整题解讲义</span>
      <span class="toc-foot-brand">题解工坊 · XDFOJ 题解系统</span>
    </div>
  </section>`
}

function selectedCodeLang(job) {
  return job?.codeLang === 'cpp' || job?.codeLang === 'python' ? job.codeLang : 'all'
}

function filteredCodes(s, job) {
  const want = selectedCodeLang(job)
  return (s.codes || []).filter((c) => (c.code || '').trim() && (want === 'all' || normalizeLang(c.lang) === want))
}

function includedSol(job, problemId, sol) {
  const sb = job.blocks?.[problemId]?.solutions?.[sol.id]
  if (!sb) return false
  if (sb.idea || sb.complexity || sb.notes) return true
  return !!sb.code && filteredCodes(sol, job).length > 0
}

/* 参考代码分页切块：超长代码按行拆成每页一块，避免跨页后没有标题栏或整块被截断 */
const CODE_PAGE_MAX_LINES = 46
const CODE_PAGE_CHUNK_LINES = 44
const CODE_LINE_COLS = 86

function codeLineCols(line) {
  let cols = 0
  for (const ch of String(line)) {
    if (ch === '\t') cols += 4 - (cols % 4)
    else cols += (ch.codePointAt(0) || 0) > 0x2e7f ? 2 : 1
  }
  return cols
}

function codeVisualLines(line) {
  return Math.max(1, Math.ceil(codeLineCols(line) / CODE_LINE_COLS))
}

function splitCodeForPages(code) {
  const text = String(code || '')
  const lines = text.split(/\r?\n/)
  const total = lines.reduce((n, line) => n + codeVisualLines(line), 0)
  if (total <= CODE_PAGE_MAX_LINES) return [text]
  const chunks = []
  let cur = []
  let curLines = 0
  for (const line of lines) {
    const n = codeVisualLines(line)
    if (cur.length && curLines + n > CODE_PAGE_CHUNK_LINES) {
      chunks.push(cur.join('\n'))
      cur = []
      curLines = 0
    }
    cur.push(line)
    curLines += n
  }
  if (cur.length) chunks.push(cur.join('\n'))
  return chunks
}

function codeLangSuffix(lang) {
  return lang === 'cpp' ? ' · C++14' : lang === 'python' ? ' · Python 3' : ''
}

function sec(title, html) {
  return `<div class="p-sec"><div class="p-h">${esc(title)}</div><div class="p-md">${html}</div></div>`
}

function problemHtml(job, p, idx, sols, assetUrls, stmtError = '') {
  const b = job.blocks?.[p.id] || {}
  const out = []
  out.push(`<section class="problem-block doc" data-prob-id="${esc(p.id)}">`)
  out.push(`<div class="prob-head"><div class="prob-title-row"><span class="t-badge">T${idx + 1}</span><h2 class="prob-title">${esc(p.title)}</h2>${p.ojId ? `<span class="oj-code">${esc(p.ojId)}</span>` : ''}</div></div>`)
  if (stmtError) {
    out.push(`<div class="p-sec"><div class="stmt-warn"><b>题面实时获取失败：</b>${esc(stmtError)}。题面相关内容无法显示，以下仅包含本地题解内容。</div></div>`)
  }

  if (b.info) {
    out.push(`<div class="prob-info">
      <div class="info-cell"><div class="info-label">题号</div><div class="info-val mono">${esc(p.ojId || '—')}</div></div>
      <div class="info-cell"><div class="info-label">难度</div><div class="info-val">${esc(p.difficulty || '—')}</div></div>
      <div class="info-cell"><div class="info-label">时间限制</div><div class="info-val">${esc(p.timeLimit || '—')}</div></div>
      <div class="info-cell"><div class="info-label">内存限制</div><div class="info-val">${esc(p.memoryLimit || '—')}</div></div>
    </div>`)
    const extras = []
    for (const t of p.tags || []) extras.push(`<span class="p-tag">${esc(t)}</span>`)
    if (extras.length) out.push(`<div class="prob-extra">${extras.join('')}</div>`)
    if (job.layout.showLinks && p.ojUrl) out.push(`<div class="p-link"><span>题目链接：</span>${esc(p.ojUrl)}</div>`)
  }

  if (b.desc && p.description) out.push(sec('题目描述', renderMarkdown(p.description, { assetUrls })))
  if (b.io) {
    if (p.inputDesc) out.push(sec('输入描述', renderMarkdown(p.inputDesc, { assetUrls })))
    if (p.outputDesc) out.push(sec('输出描述', renderMarkdown(p.outputDesc, { assetUrls })))
  }
  if (b.samples && p.samples?.length) {
    const grids = p.samples.map((s, i) => `
      <div class="sample-grid">
        <div class="sample-box"><div class="sample-cap">样例输入 #${i + 1}</div><pre>${esc(s.input)}</pre></div>
        <div class="sample-box"><div class="sample-cap">样例输出 #${i + 1}</div><pre>${esc(s.output)}</pre></div>
      </div>`).join('')
    out.push(`<div class="p-sec"><div class="p-h">样例</div><div class="samples-wrap">${grids}</div></div>`)
  }
  if (b.hint && p.hint) out.push(sec('提示 / 数据范围', renderMarkdown(p.hint, { assetUrls })))

  sols.forEach(({ s, si }) => {
    if (!includedSol(job, p.id, s)) return
    const sb = b.solutions?.[s.id] || {}
    const tagHtml = (s.tags || []).slice(0, 4).map((t) => `<span>${esc(t)}</span>`).join('')
    out.push(`<div class="sol-strip"><span class="sol-badge">解法 ${si + 1}</span><span class="sol-strip-title">${esc(cleanSolTitle(s.title))}</span>${tagHtml ? `<span class="sol-strip-tags">${tagHtml}</span>` : ''}</div>`)
    let wrote = false

    if (sb.idea && s.ideaMd && s.ideaMd.trim()) {
      out.push(sec('思路', renderMarkdown(stripLeadHeading(s.ideaMd, '思路'), { assetUrls })))
      wrote = true
    }
    if (sb.complexity && (s.timeComplexity || s.spaceComplexity)) {
      out.push(`<div class="p-sec"><div class="p-h">复杂度分析</div><div class="cx-grid">
        <div class="cx-box"><div class="cx-label">时间复杂度</div><div class="cx-val">${esc(s.timeComplexity || '—')}</div></div>
        <div class="cx-box"><div class="cx-label">空间复杂度</div><div class="cx-val">${esc(s.spaceComplexity || '—')}</div></div>
      </div></div>`)
      wrote = true
    }
    if (sb.code) {
      const codes = filteredCodes(s, job)
      if (codes.length) {
        let firstLong = false
        const blocks = []
        codes.forEach((c, bi) => {
          const lang = normalizeLang(c.lang)
          const tag = langLabel(lang) + codeLangSuffix(lang)
          const chunks = splitCodeForPages(c.code)
          if (bi === 0 && chunks.length > 1) firstLong = true
          chunks.forEach((chunk, ci) => {
            let body
            try {
              body = hljs.getLanguage(lang) ? hljs.highlight(chunk, { language: lang, ignoreIllegals: true }).value : esc(chunk)
            } catch { body = esc(chunk) }
            const cls = ['code-wrap']
            // 超长代码：第一块由外层 code-sec-break 另起一页，后续块以及多语言里的超长块也各自另起一页
            if (ci > 0 || (chunks.length > 1 && bi > 0)) cls.push('code-start-page')
            const capLabel = ci === 0 ? '参考代码' : '参考代码（续）'
            blocks.push(`<div class="${cls.join(' ')}" data-code-lang="${esc(tag)}"><div class="code-cap"><span>${capLabel}</span><span class="lang">${esc(tag)}</span></div><pre><code class="hljs language-${esc(lang)}">${body}</code></pre></div>`)
          })
        })
        out.push(`<div class="p-sec code-sec${firstLong ? ' code-sec-break' : ''}">${blocks.join('')}</div>`)
        wrote = true
      }
    }
    if (sb.notes && s.notes && s.notes.trim()) {
      out.push(`<div class="notes-box"><div class="notes-title">易错点 / 老师备注</div><div class="notes-body">${renderMarkdown(stripLeadHeading(s.notes, '易错点\\s*[/／]?\\s*老师备注|易错点|老师备注'), { assetUrls })}</div></div>`)
      wrote = true
    }
    if (!wrote) out.push(`<div class="p-sec"><div class="sol-empty">（该解法在本次导出中没有勾选任何内容）</div></div>`)
  })

  out.push('</section>')
  return out.join('\n')
}

/* ---------------- 分页后处理 ---------------- */

/* 封面：不参与 Paged.js 的正文流，排版完成后整页覆盖到第 1 页上（见 attachCover） */
function attachCover(page, markup) {
  if (!page) return
  const layer = document.createElement('div')
  layer.className = 'cover-layer'
  layer.innerHTML = markup
  page.appendChild(layer)
}

function decoratePages(pages, layout) {
  const total = pages.length
  const wm = (layout.watermark || '').trim()
  pages.forEach((page, idx) => {
    if (page.querySelector('.cover-page')) return
    const ov = document.createElement('div')
    ov.className = 'pg-overlay'
    if (wm) {
      const w = document.createElement('div')
      w.className = 'pg-wm'
      w.textContent = wm
      ov.appendChild(w)
    }
    const h = document.createElement('div')
    h.className = 'pg-header'
    h.innerHTML = `<span class="pg-header-brand">${esc(layout.headerText || layout.lectureTitle || '题解讲义')}</span><span>${esc(layout.subtitle || '')}</span>`
    const f = document.createElement('div')
    f.className = 'pg-footer'
    f.innerHTML = `<span>新东方 · 内部资料</span><span class="pg-page-num">第 ${idx + 1} 页 / 共 ${total} 页</span><span>${esc(layout.teacher || '')}</span>`
    ov.appendChild(h)
    ov.appendChild(f)
    page.appendChild(ov)
  })
}

function fixCodePagination(pages) {
  // 1) Paged.js 偶尔把代码块切在标题栏后：页底只剩「参考代码」栏，代码全在下一页。
  //    把标题栏移到下一页的代码片段顶部，删掉空壳，避免标题与代码分离。
  for (let i = 0; i < pages.length - 1; i++) {
    const page = pages[i]
    const next = pages[i + 1]
    for (const w of Array.from(page.querySelectorAll('.code-wrap'))) {
      if ((w.querySelector('pre')?.textContent || '').trim()) continue
      const cap = w.querySelector('.code-cap')
      const want = w.getAttribute('data-code-lang') || ''
      const target = Array.from(next.querySelectorAll('.code-wrap')).find((t) => {
        if (t.querySelector('.code-cap')) return false
        const tag = t.getAttribute('data-code-lang') || ''
        return !want || !tag || tag === want
      })
      if (cap && target) target.prepend(cap)
      if (!cap || target) w.remove()
    }
    for (const sec of Array.from(page.querySelectorAll('.code-sec'))) {
      if (!sec.querySelector('.code-wrap') && !sec.textContent.trim()) sec.remove()
    }
  }
  // 2) 跨页续接的代码片段没有标题栏，补上「参考代码（续）· 语言」，每页都能看清代码归属
  pages.forEach((pg) => {
    pg.querySelectorAll('.code-wrap').forEach((w) => {
      if (w.querySelector('.code-cap')) return
      const codeEl = w.querySelector('pre code')
      const m = (codeEl?.className || '').match(/language-([a-z0-9_+-]+)/i)
      const lang = normalizeLang(m ? m[1] : '')
      const tag = w.getAttribute('data-code-lang') || (langLabel(lang) + codeLangSuffix(lang))
      const cap = document.createElement('div')
      cap.className = 'code-cap'
      cap.innerHTML = `<span>参考代码（续）</span><span class="lang">${esc(tag)}</span>`
      w.prepend(cap)
    })
  })
}

function fillToc(pages) {
  const nodes = document.querySelectorAll('.toc-pg[data-pg-for]')
  nodes.forEach((node) => {
    const id = node.getAttribute('data-pg-for')
    const sel = `[data-prob-id="${String(id).replace(/"/g, '\\"')}"]`
    const idx = pages.findIndex((pg) => pg.querySelector(sel))
    if (idx >= 0) node.textContent = String(idx + 1)
  })
}

function countSelectedSolutions(job, problemId, sols) {
  return (sols || []).filter(({ s }) => includedSol(job, problemId, s)).length
}

/* ---------------- 主流程 ---------------- */

async function run() {
  const root = document.getElementById('print-root')
  const params = new URLSearchParams(window.location.search)
  const isPreview = params.get('preview') === '1'
  const autoRun = params.get('run') === '1'

  const job = readLS('printJob', null)
  if (!job || !Array.isArray(job.problemIds) || !job.problemIds.length) {
    fatal(root, '没有找到导出任务。请先在「导出中心」勾选题目并生成预览，或从导出中心点击「导出 PDF」。')
    window.parent?.postMessage({ type: 'paged-error', message: '缺少导出任务' }, window.location.origin)
    if (autoRun) window.studioDesktop?.printFailed?.('缺少导出任务')
    return
  }

  try {
    // 1. 取数据（本地硬盘数据库，由本地服务提供）
    const dbState = await loadState()
    const allProblems = dbState.problems || []
    const allSolutions = dbState.solutions || []
    const pmap = new Map(allProblems.map((p) => [p.id, p]))
    const items = []
    for (const pid of job.problemIds) {
      const p = pmap.get(pid)
      if (!p) continue
      const sols = allSolutions.filter((s) => s.problemId === pid).sort((a, b) => (a.orderIdx ?? 0) - (b.orderIdx ?? 0))
      items.push({ p, sols: sols.map((s, si) => ({ s, si })) })
    }
    if (!items.length) throw new Error('所选题目在本地数据库中已不存在，请回到导出中心重新选择')

    // 1.5 实时拉取每道题的题面（并发；失败时降级为提示，题解照常排版）
    await Promise.all(items.map(async (it) => {
      const base = { ...it.p, ojUrl: it.p.ojId ? `https://code.xdf.cn/oj/problem/${it.p.ojId}` : '' }
      if (!it.p.ojId) {
        it.p = { ...base, title: '（未登记题号）' }
        it.stmtError = '该题未登记题号'
        return
      }
      const r = await fetchLiveStatement(it.p.ojId)
      if (r.statement) {
        it.p = { ...base, ...r.statement, ojUrl: base.ojUrl }
        it.stmtError = ''
      } else {
        it.p = { ...base, title: '（题面获取失败）' }
        it.stmtError = r.error || '未知错误'
      }
    }))

    // 2. 资源地址（asset://id → 本地硬盘图片接口 URL）
    const assetUrls = {}
    const ids = new Set()
    const re = /asset:\/\/([A-Za-z0-9_-]+)/g
    let m
    const allText = JSON.stringify({ job, items })
    while ((m = re.exec(allText))) ids.add(m[1])
    for (const id of ids) assetUrls[id] = assetUrl(id)

    // 3. 生成 HTML
    const layout = {
      lectureTitle: '题解讲义', subtitle: '', teacher: '', date: '', watermark: '新东方内部资料', headerText: '',
      showCover: true, showToc: true, showLinks: true,
      ...(job.layout || {})
    }
    const tagCount = new Map()
    for (const it of items) for (const t of it.p.tags || []) tagCount.set(t, (tagCount.get(t) || 0) + 1)
    const tags = [...tagCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map((x) => x[0])
    if (!tags.length) tags.push('题解讲义', '课堂讲义')
    const solCount = items.reduce((n, it) => n + countSelectedSolutions(job, it.p.id, it.sols), 0)
    const langs = new Set()
    for (const it of items) {
      for (const { s } of it.sols) {
        const sb = job.blocks?.[it.p.id]?.solutions?.[s.id]
        if (!sb?.code) continue
        for (const c of filteredCodes(s, job)) langs.add(normalizeLang(c.lang))
      }
    }
    const langCount = langs.size
    let coverMarkup = ''

    // 每个 section 都放在顶层（不要套一层 .doc 容器）：Paged.js 只对顶层节点做分页切分。
    // 封面用一个空的占位 section 占据第 1 页，真正的封面在分页完成后整页绝对定位叠加到第 1 页
    // （Paged.js 0.5.0 的命名页 @page cover 会导致后续内容被拆成多张空白页，故不依赖命名页实现全出血）。
    const html = []
    if (layout.showCover) {
      html.push('<section class="cover-spacer doc" aria-hidden="true"></section>')
      coverMarkup = coverHtml(job, { layout, probCount: items.length, solCount, langCount, tags })
    }
    if (layout.showToc) html.push(tocHtml(job, items))
    items.forEach((it, idx) => html.push(problemHtml(job, it.p, idx, it.sols, assetUrls, it.stmtError)))

    document.title = layout.lectureTitle || '题解讲义'
    root.innerHTML = html.join('\n')

    // 4. 等待字体与图片就绪
    if (document.fonts?.ready) { try { await document.fonts.ready } catch { /* ignore */ } }
    await Promise.all(Array.from(root.querySelectorAll('img')).map((img) => {
      if (img.complete) return Promise.resolve()
      return new Promise((res) => { img.onload = res; img.onerror = res })
    }))

    // 5. Paged.js 分页（禁用自动运行，手动触发）
    window.PagedConfig = { auto: false }
    await loadScript('/vendor/paged.polyfill.min.js')
    if (!window.PagedPolyfill) throw new Error('Paged.js 未正确加载')
    const flow = await window.PagedPolyfill.preview()
    void flow

    const pages = Array.from(document.querySelectorAll('.pagedjs_pages .pagedjs_page'))
    if (!pages.length) throw new Error('分页结果为空')

    // 6. 修正参考代码分页残片，补续页语言栏；再叠加封面、页眉页脚与目录页码
    fixCodePagination(pages)
    if (layout.showCover && coverMarkup) attachCover(pages[0], coverMarkup)
    decoratePages(pages, layout)
    fillToc(pages)

    // 7. 预览模式 / 自动打印
    if (isPreview) {
      document.body.style.background = '#E9EDF5'
      document.body.classList.add('preview-mode')
    } else if (autoRun) {
      document.body.classList.add('printing-mode')
    }
    document.body.classList.add('paged-done')
    // 让浏览器完成一次布局后再通知父窗口
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))

    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'paged-ready', pages: pages.length }, window.location.origin)
    }
    window.dispatchEvent(new CustomEvent('paged-ready', { detail: { pages: pages.length } }))

    if (autoRun) {
      if (window.studioDesktop?.isDesktop) {
        // Electron 桌面端：通知主进程用 printToPDF 生成并保存
        setTimeout(() => { window.studioDesktop.printReady?.({ pages: pages.length }) }, 200)
      } else {
        setTimeout(() => { window.focus(); window.print() }, 650)
      }
    }
  } catch (e) {
    console.error('[print] 排版失败', e)
    const msg = e?.message || String(e)
    document.title = '排版失败 · 题解工坊'
    if (root) fatal(root, '排版过程出错：' + msg)
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'paged-error', message: msg }, window.location.origin)
    }
    if (autoRun) window.studioDesktop?.printFailed?.(msg)
  }
}

onMounted(() => { run() })
</script>

<template>
  <div id="print-root" class="print-root"></div>
</template>