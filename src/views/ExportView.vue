<script setup>
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { state, solutionsOf, savePreset, toast, statementOf, statementEntryOf, catalogOf, toggleSelected, setSelected, clearSelection } from '../lib/store'
import { loadStatement, ensureCatalog } from '../lib/api'
import { ojAuth } from '../lib/teams'
import { normalizeLang } from '../lib/markdown'
import { readLS, writeLS, nowISO, diffBadgeClass } from '../lib/utils'
import { collectCoverTags, FALLBACK_COVER_TAGS } from '../lib/coverTags'
import Icon from '../components/Icon.vue'
import LayoutDialog from '../components/LayoutDialog.vue'
import Modal from '../components/Modal.vue'

const router = useRouter()
const route = useRoute()

const TEMPLATES = {
  student: { label: '学生版', desc: '题面 + 思路 + 代码', flags: { info: 1, desc: 1, io: 1, samples: 1, hint: 0, idea: 1, complexity: 1, code: 1, notes: 0 } },
  full: { label: '完整版', desc: '含提示与易错点', flags: { info: 1, desc: 1, io: 1, samples: 1, hint: 1, idea: 1, complexity: 1, code: 1, notes: 1 } },
  ideaOnly: { label: '仅题解', desc: '不含题面', flags: { info: 1, desc: 0, io: 0, samples: 0, hint: 0, idea: 1, complexity: 1, code: 1, notes: 0 } }
}
const STMT_KEYS = ['info', 'desc', 'io', 'samples', 'hint']
const SOL_KEYS = ['idea', 'complexity', 'code', 'notes']
const STMT_LABELS = { info: '题目信息', desc: '题目描述', io: '输入 / 输出描述', samples: '样例', hint: '提示 / 数据范围' }
const SOL_LABELS = { idea: '解题思路', complexity: '复杂度', code: '参考代码', notes: '易错点 / 老师备注' }

/* ---------- 基础数据 ---------- */

const selectedProblems = computed(() => state.problems.filter((p) => state.selectedIds.includes(p.id)))
const missingSolutionIds = computed(() => selectedProblems.value.filter((p) => solutionsOf(p.id).length === 0).map((p) => p.id))
const coverTagOptions = computed(() => {
  const list = collectCoverTags(
    selectedProblems.value.map((p) => ({ ...p, tags: statementOf(p)?.tags || p.tags || [] }))
  ).map((x) => x.name)
  return list.length ? list : [...FALLBACK_COVER_TAGS]
})

function goAiFill() {
  if (!missingSolutionIds.value.length) return
  setSelected(missingSolutionIds.value)
  router.push('/ai')
}

/* 题面实时取自 XDFOJ（内存缓存，不落库；这里只用于显示标题 / 难度徽标） */
function titleOf(p) {
  const s = statementOf(p)
  if (s?.title) return s.title
  const c = catalogOf(p)
  if (c?.title) return c.title
  if (!p.ojId) return '未登记题号'
  const e = statementEntryOf(p)
  if (!e || e.loading) return '正在获取题面…'
  return e.error ? '题面获取失败' : '待获取题面'
}
function diffOf(p) {
  return statementOf(p)?.difficulty || catalogOf(p)?.difficulty || ''
}
watch(
  () => selectedProblems.value.map((p) => p.ojId || '').join('|'),
  () => {
    for (const p of selectedProblems.value) {
      if (p.ojId) loadStatement(p.ojId).catch(() => {})
    }
  },
  { immediate: true }
)

const blocks = reactive({})
const expanded = reactive(new Set())

const CODE_LANGS = [
  { key: 'all', label: '全部语言' },
  { key: 'cpp', label: '全部导出 C++' },
  { key: 'python', label: '全部导出 Python' }
]
const savedCodeLang = readLS('studio:exportCodeLang', 'all')
const codeLang = ref(['all', 'cpp', 'python'].includes(savedCodeLang) ? savedCodeLang : 'all')
const langName = (key) => (key === 'cpp' ? 'C++' : key === 'python' ? 'Python' : '')
function solutionHasLang(s, lang) {
  return (s.codes || []).some((c) => (c.code || '').trim() && normalizeLang(c.lang) === lang)
}

const accountName = computed(() => {
  const u = ojAuth.user || {}
  return u.nickname || u.realname || u.username || '教师'
})

const layout = reactive({
  lectureTitle: '题解讲义', subtitle: '', teacher: accountName.value, date: '', watermark: '新东方内部资料',
  headerText: '', showCover: true, showToc: true, showLinks: true, coverTags: null
})

function defaultLayout() {
  const now = new Date()
  return {
    lectureTitle: '题解讲义',
    subtitle: 'XDFOJ 题解系统 · 课堂讲义',
    teacher: accountName.value || state.settings.teacherName || '方老师',
    date: `${now.getFullYear()} 年 ${now.getMonth() + 1} 月`,
    watermark: '新东方内部资料',
    headerText: '题解讲义',
    showCover: true,
    showToc: true,
    showLinks: true,
    coverTags: null
  }
}
Object.assign(layout, defaultLayout())
const savedLayout = readLS('studio:exportLayout', null)
if (savedLayout && typeof savedLayout === 'object') {
  const restored = { ...savedLayout }
  // 旧版默认署名写死「方老师」，读取时迁到当前教师账号姓名；用户自己改过的署名保留
  if (restored.teacher === '方老师') restored.teacher = accountName.value
  // 旧版默认水印是「内部资料」，自动换成新默认；用户清空或自定义的水印保留
  if (restored.watermark === '内部资料') restored.watermark = '新东方内部资料'
  Object.assign(layout, restored)
}

/* 从团队训练进入导出中心时，直接用训练名称作为讲义标题与页眉 */
const titleFromTraining = ref(false)
function applyTrainingTitleFromRoute() {
  const q = route.query || {}
  const raw = Array.isArray(q.title) ? q.title[0] : q.title
  const title = String(raw || '').trim()
  if (!['training', 'contest'].includes(q.from) || !title) return
  titleFromTraining.value = true
  layout.lectureTitle = title
  layout.headerText = title
}
applyTrainingTitleFromRoute()
watch(() => [route.query.from, route.query.title], applyTrainingTitleFromRoute)

/* ---------- 内容块初始化 ---------- */

function ensureProblemBlocks(p) {
  if (!blocks[p.id]) {
    blocks[p.id] = { info: true, desc: true, io: true, samples: true, hint: false, solutions: {} }
  }
  const b = blocks[p.id]
  for (const s of solutionsOf(p.id)) {
    if (!b.solutions[s.id]) {
      b.solutions[s.id] = { idea: true, complexity: true, code: true, notes: !!s.includeNotesInPdf }
    }
  }
}

const AUTO_EXPAND_MAX = 3
function ensureAll() {
  const list = selectedProblems.value
  const ids = new Set(list.map((p) => p.id))
  for (const p of list) ensureProblemBlocks(p)
  // 取消勾选的题目不再保留展开状态
  for (const id of Array.from(expanded)) if (!ids.has(id)) expanded.delete(id)
  // 题目较少时默认展开方便逐项调整；超过 3 题默认收起，先看清单再按需展开
  if (list.length <= AUTO_EXPAND_MAX) list.forEach((p) => expanded.add(p.id))
}

watch(
  () => [selectedProblems.value.map((p) => p.id).join('|'), state.solutions.length],
  () => ensureAll(),
  { immediate: true }
)

/* ---------- 勾选树 ---------- */

const cleanSolTitle = (t) => (t || '').replace(/^(解法\s*\d+\s*[·:：\-]?\s*|做法[一二三四五六七八九十\d]*[·:：\-]?\s*)/, '') || '未命名解法'

function stmtAllOn(pid) {
  const b = blocks[pid]
  return !!b && STMT_KEYS.every((k) => b[k])
}
function solAllOn(pid, sid) {
  const sb = blocks[pid]?.solutions?.[sid]
  return !!sb && SOL_KEYS.every((k) => sb[k])
}
function solPartial(pid, sid) {
  const sb = blocks[pid]?.solutions?.[sid]
  if (!sb) return false
  const some = SOL_KEYS.some((k) => sb[k])
  return some && !SOL_KEYS.every((k) => sb[k])
}
function probAllOn(pid) {
  if (!blocks[pid]) return false
  return stmtAllOn(pid) && solutionsOf(pid).every((s) => solAllOn(pid, s.id))
}
function probPartial(pid) {
  const b = blocks[pid]
  if (!b) return false
  let some = STMT_KEYS.some((k) => b[k])
  for (const s of solutionsOf(pid)) {
    const sb = b.solutions[s.id]
    if (sb && SOL_KEYS.some((k) => sb[k])) some = true
  }
  return some && !probAllOn(pid)
}
function toggleProblem(pid) {
  const b = blocks[pid]
  if (!b) return
  const on = !probAllOn(pid)
  STMT_KEYS.forEach((k) => { b[k] = on })
  for (const s of solutionsOf(pid)) {
    const sb = b.solutions[s.id]
    if (sb) SOL_KEYS.forEach((k) => { sb[k] = on })
  }
}
function toggleSol(pid, sid) {
  const sb = blocks[pid]?.solutions?.[sid]
  if (!sb) return
  const on = !solAllOn(pid, sid)
  SOL_KEYS.forEach((k) => { sb[k] = on })
}
function toggleLeaf(pid, key) {
  if (blocks[pid]) blocks[pid][key] = !blocks[pid][key]
}
function toggleSolLeaf(pid, sid, key) {
  const sb = blocks[pid]?.solutions?.[sid]
  if (sb) sb[key] = !sb[key]
}
const allExpanded = computed(() => selectedProblems.value.length > 0 && selectedProblems.value.every((p) => expanded.has(p.id)))
function toggleExpand(pid) {
  if (expanded.has(pid)) expanded.delete(pid)
  else expanded.add(pid)
}
function toggleExpandAll() {
  if (allExpanded.value) {
    expanded.clear()
  } else {
    for (const p of selectedProblems.value) expanded.add(p.id)
  }
}
function removeFromExport(p) {
  const title = statementOf(p)?.title || catalogOf(p)?.title || ''
  const label = [p.ojId, title].filter(Boolean).join(' ') || '题目'
  toggleSelected(p.id)
  expanded.delete(p.id)
  delete blocks[p.id]
  toast(`已移出「${label}」`)
  if (selectedProblems.value.length) schedulePreview()
  else resetPreviewState()
}
function clearAllSelected() {
  const prevIds = selectedProblems.value.map((p) => p.id)
  if (!prevIds.length) return
  const count = prevIds.length
  const prevBlocks = JSON.parse(JSON.stringify(blocks))
  const prevExpanded = [...expanded]
  clearSelection()
  for (const id of Object.keys(blocks)) delete blocks[id]
  expanded.clear()
  clearTimeout(autoTimer)
  clearTimeout(fallbackTimer)
  previewing.value = false
  previewReady.value = false
  pageCount.value = 0
  toast(`已移除 ${count} 道题`, 'success', 5000, {
    label: '撤销',
    onClick: () => {
      setSelected([...state.selectedIds, ...prevIds])
      Object.assign(blocks, prevBlocks)
      expanded.clear()
      prevExpanded.forEach((id) => expanded.add(id))
      nextTick(() => { if (selectedProblems.value.length) schedulePreview() })
    }
  })
}
function selectAllBlocks() {
  for (const p of selectedProblems.value) {
    ensureProblemBlocks(p)
    const b = blocks[p.id]
    STMT_KEYS.forEach((k) => { b[k] = true })
    for (const s of solutionsOf(p.id)) SOL_KEYS.forEach((k) => { if (b.solutions[s.id]) b.solutions[s.id][k] = true })
  }
}
function clearAllBlocks() {
  for (const p of selectedProblems.value) {
    const b = blocks[p.id]
    if (!b) continue
    STMT_KEYS.forEach((k) => { b[k] = false })
    for (const s of solutionsOf(p.id)) SOL_KEYS.forEach((k) => { if (b.solutions[s.id]) b.solutions[s.id][k] = false })
  }
}

const chosenCount = computed(() => {
  let n = 0
  for (const p of selectedProblems.value) {
    const b = blocks[p.id]
    if (!b) continue
    n += STMT_KEYS.filter((k) => b[k]).length
    for (const s of solutionsOf(p.id)) {
      const sb = b.solutions[s.id]
      if (!sb) continue
      for (const k of SOL_KEYS) {
        if (!sb[k]) continue
        if (k === 'code' && codeLang.value !== 'all' && !solutionHasLang(s, codeLang.value)) continue
        n++
      }
    }
  }
  return n
})
const emptyContent = computed(() => selectedProblems.value.length > 0 && chosenCount.value === 0)
const pageSummary = computed(() => {
  if (!selectedProblems.value.length) return '共 0 页'
  if (emptyContent.value) return '未选内容'
  return pageCount.value ? `共 ${pageCount.value} 页` : '页数计算中…'
})

function setCodeLang(lang) {
  if (!CODE_LANGS.some((x) => x.key === lang)) return
  codeLang.value = lang
  writeLS('studio:exportCodeLang', lang)
  if (lang === 'all') return
  let total = 0
  let missing = 0
  for (const p of selectedProblems.value) {
    ensureProblemBlocks(p)
    for (const s of solutionsOf(p.id)) {
      const sb = blocks[p.id]?.solutions?.[s.id]
      if (!sb) continue
      sb.code = true
      total++
      if (!solutionHasLang(s, lang)) missing++
    }
  }
  const name = langName(lang)
  if (!total) toast(`已切到 ${name}，选题暂无题解`)
  else if (missing) toast(`已统一导出 ${name} 参考代码，${missing} 个解法没有 ${name} 代码`)
  else toast(`已统一导出 ${name} 参考代码`)
}

/* ---------- 模板 / 预设 ---------- */

const template = ref('student')
const showPresetModal = ref(false)
const presetName = ref('')

function setFlagsForProblem(pid, flags) {
  const b = blocks[pid]
  if (!b) return
  STMT_KEYS.forEach((k) => { b[k] = !!flags[k] })
  for (const s of solutionsOf(pid)) {
    const sb = b.solutions[s.id]
    if (!sb) continue
    SOL_KEYS.forEach((k) => { sb[k] = !!flags[k] })
  }
}

function applyTemplate(key) {
  const tpl = TEMPLATES[key]
  if (!tpl) return
  for (const p of selectedProblems.value) {
    ensureProblemBlocks(p)
    setFlagsForProblem(p.id, tpl.flags)
  }
  template.value = key
}

function onTemplateChange(e) {
  const val = e.target.value
  if (val.startsWith('preset:')) {
    const preset = state.presets.find((p) => p.id === val.slice(7))
    if (preset) applyPreset(preset)
  } else {
    applyTemplate(val)
  }
}

function applyPreset(preset) {
  if (preset.layout) Object.assign(layout, defaultLayout(), preset.layout)
  for (const p of selectedProblems.value) {
    ensureProblemBlocks(p)
    const pb = preset.blocks?.[p.id]
    if (pb) {
      const b = blocks[p.id]
      STMT_KEYS.forEach((k) => { b[k] = !!pb[k] })
      for (const s of solutionsOf(p.id)) {
        const ps = pb.solutions?.[s.id]
        b.solutions[s.id] = {
          idea: ps ? !!ps.idea : true,
          complexity: ps ? !!ps.complexity : true,
          code: ps ? !!ps.code : true,
          notes: ps ? !!ps.notes : false
        }
      }
    } else {
      setFlagsForProblem(p.id, TEMPLATES[template.value]?.flags || TEMPLATES.student.flags)
    }
  }
  codeLang.value = ['all', 'cpp', 'python'].includes(preset.codeLang) ? preset.codeLang : 'all'
  template.value = 'preset:' + preset.id
  toast(`已应用预设「${preset.name}」`)
}

function openPresetModal() {
  presetName.value = ''
  showPresetModal.value = true
}
async function confirmSavePreset() {
  const name = presetName.value.trim()
  if (!name) { toast('请输入预设名称', 'error'); return }
  await savePreset(name, buildJob())
  showPresetModal.value = false
  toast(`已保存预设「${name}」`)
}

/* ---------- 版式弹窗 ---------- */

const showLayout = ref(false)
function applyLayout(out) {
  Object.assign(layout, out)
  toast('版式已更新')
}

/* ---------- 预览 job ---------- */

function buildJob() {
  const problems = selectedProblems.value
  const outBlocks = {}
  for (const p of problems) {
    ensureProblemBlocks(p)
    const b = blocks[p.id]
    const bs = { info: !!b.info, desc: !!b.desc, io: !!b.io, samples: !!b.samples, hint: !!b.hint, solutions: {} }
    for (const s of solutionsOf(p.id)) {
      const sb = b.solutions[s.id]
      if (!sb) continue
      if (SOL_KEYS.some((k) => sb[k])) {
        bs.solutions[s.id] = { idea: !!sb.idea, complexity: !!sb.complexity, code: !!sb.code, notes: !!sb.notes }
      }
    }
    outBlocks[p.id] = bs
  }
  return {
    version: 1,
    generatedAt: nowISO(),
    problemIds: problems.map((p) => p.id),
    blocks: outBlocks,
    layout: {
      lectureTitle: layout.lectureTitle, subtitle: layout.subtitle, teacher: layout.teacher, date: layout.date,
      watermark: layout.watermark, headerText: layout.headerText,
      showCover: !!layout.showCover, showToc: !!layout.showToc, showLinks: !!layout.showLinks,
      coverTags: Array.isArray(layout.coverTags) ? [...layout.coverTags] : null
    },
    codeLang: codeLang.value,
    template: template.value
  }
}

const previewKey = ref(0)
const previewUrl = ref('')
const previewing = ref(false)
const previewReady = ref(false)
const pageCount = ref(0)
let autoTimer = null
let fallbackTimer = null
let lastJobJson = ''

function resetPreviewState() {
  clearTimeout(autoTimer)
  clearTimeout(fallbackTimer)
  previewing.value = false
  previewReady.value = false
  pageCount.value = 0
}

function refreshPreview() {
  if (!selectedProblems.value.length || emptyContent.value) {
    resetPreviewState()
    return
  }
  const job = buildJob()
  lastJobJson = JSON.stringify(job)
  writeLS('printJob', job)
  writeLS('studio:exportLayout', {
    lectureTitle: layout.lectureTitle, subtitle: layout.subtitle, teacher: layout.teacher, date: layout.date,
    watermark: layout.watermark, headerText: layout.headerText, showCover: !!layout.showCover, showToc: !!layout.showToc, showLinks: !!layout.showLinks,
    coverTags: Array.isArray(layout.coverTags) ? [...layout.coverTags] : null
  })
  writeLS('studio:exportCodeLang', codeLang.value)
  previewing.value = true
  previewReady.value = false
  pageCount.value = 0
  previewKey.value++
  previewUrl.value = `/print?preview=1&k=${previewKey.value}`
  clearTimeout(fallbackTimer)
  fallbackTimer = setTimeout(() => { if (previewing.value) previewing.value = false }, 8000)
}

function schedulePreview() {
  if (!selectedProblems.value.length || emptyContent.value) {
    resetPreviewState()
    return
  }
  previewing.value = true
  clearTimeout(autoTimer)
  autoTimer = setTimeout(() => {
    if (!selectedProblems.value.length || emptyContent.value) { resetPreviewState(); return }
    if (JSON.stringify(buildJob()) === lastJobJson && previewReady.value) { previewing.value = false; return }
    refreshPreview()
  }, 650)
}

watch([blocks, layout, template, codeLang], () => schedulePreview(), { deep: true })

function onMessage(e) {
  if (e.origin !== window.location.origin) return
  const d = e.data || {}
  if (d.type === 'paged-ready') {
    if (!selectedProblems.value.length || emptyContent.value) return
    clearTimeout(fallbackTimer)
    previewing.value = false
    previewReady.value = true
    pageCount.value = d.pages || 0
  } else if (d.type === 'paged-error') {
    clearTimeout(fallbackTimer)
    previewing.value = false
    toast('预览生成失败：' + (d.message || '未知错误'), 'error')
  }
}

/* ---------- 导出 PDF ---------- */

const exportingPdf = ref(false)

function recordPdfExport(job, pages = pageCount.value || 0) {
  const history = readLS('studio:exportHistory', [])
  history.unshift({
    at: nowISO(),
    title: layout.lectureTitle,
    problems: job.problemIds.length,
    pages,
    kind: 'pdf'
  })
  writeLS('studio:exportHistory', history.slice(0, 20))
}

async function exportPdf() {
  if (!selectedProblems.value.length || emptyContent.value) return
  const job = buildJob()
  writeLS('printJob', job)

  // Electron 桌面端：主进程用 printToPDF 直接保存，不再弹打印窗口
  if (window.studioDesktop?.isDesktop) {
    if (exportingPdf.value) return
    exportingPdf.value = true
    try {
      const res = await window.studioDesktop.exportPdf({ suggestedName: layout.lectureTitle || '题解讲义' })
      if (res?.canceled) return
      if (!res?.ok) {
        toast('导出失败：' + (res?.error || '未知错误'), 'error')
        return
      }
      recordPdfExport(job, res.pages)
      toast(`已导出：${res.fileName || 'PDF'}`)
    } catch (e) {
      toast('导出失败：' + (e?.message || '未知错误'), 'error')
    } finally {
      exportingPdf.value = false
    }
    return
  }

  recordPdfExport(job)
  const w = window.open('/print?run=1', '_blank')
  if (!w) toast('浏览器拦截了新窗口，请允许本页弹出窗口后重试', 'error')
  else toast('已打开打印窗口，选择「另存为 PDF」')
}

/* ---------- 步骤条 ---------- */

const step = computed(() => {
  if (!selectedProblems.value.length) return 1
  if (previewReady.value && pageCount.value > 0) return 3
  return 2
})

function goProblems() { router.push('/problems') }

onMounted(() => {
  window.addEventListener('message', onMessage)
  if (!state.catalogMeta.loaded) ensureCatalog().catch(() => {})
  if (selectedProblems.value.length) nextTick(() => refreshPreview())
})
onBeforeUnmount(() => {
  window.removeEventListener('message', onMessage)
  clearTimeout(autoTimer)
  clearTimeout(fallbackTimer)
})
</script>

<template>
  <div class="page export-page">
    <div class="page-head">
      <div>
        <h1 class="page-title">导出中心</h1>
        <p class="page-sub">勾选内容，右侧实时预览 A4 讲义</p>
      </div>
      <div class="row wrap head-actions">
        <span class="sel-pill">已选 <b>{{ selectedProblems.length }}</b> 题</span>
        <button v-if="missingSolutionIds.length" class="btn ai-entry" type="button" @click="goAiFill"><Icon name="sparkles" :size="15" /> AI 补全题解 <span class="ai-count">{{ missingSolutionIds.length }}</span></button>
        <button class="btn" type="button" :disabled="!selectedProblems.length" @click="openPresetModal"><Icon name="save" :size="15" /> 存为预设</button>
        <button class="btn btn-soft" type="button" :disabled="!selectedProblems.length || previewing || emptyContent" @click="refreshPreview">
          <span v-if="previewing" class="spin"></span><Icon v-else name="refresh" :size="15" /> 刷新预览
        </button>
        <button class="btn btn-primary" type="button" :disabled="!selectedProblems.length || emptyContent || exportingPdf" @click="exportPdf">
          <span v-if="exportingPdf" class="spin"></span><Icon v-else name="download" :size="16" /> {{ exportingPdf ? '正在生成 PDF…' : '导出 PDF' }}
        </button>
      </div>
    </div>

    <!-- 步骤条 -->
    <div class="card steps">
      <div class="step" :class="{ on: step === 1, done: step > 1 }" @click="goProblems">
        <span class="step-n"><Icon v-if="step > 1" name="check" :size="14" /><template v-else>1</template></span>
        <div><b>选择题目</b><span>在题库勾选题目</span></div>
      </div>
      <Icon name="chevron-right" :size="16" class="step-sep" />
      <div class="step" :class="{ on: step === 2, done: step > 2 }">
        <span class="step-n"><Icon v-if="step > 2" name="check" :size="14" /><template v-else>2</template></span>
        <div><b>内容与版式</b><span>勾选内容，调整封面与页眉</span></div>
      </div>
      <Icon name="chevron-right" :size="16" class="step-sep" />
      <div class="step" :class="{ on: step === 3 }">
        <span class="step-n">3</span>
        <div><b>预览并导出</b><span>确认排版，导出 A4 PDF</span></div>
      </div>
      <div class="grow"></div>
      <div class="steps-meta">
        <span><Icon name="layers" :size="14" /> 已选 {{ chosenCount }} 个内容块</span>
        <span><Icon name="file-text" :size="14" /> {{ pageSummary }}</span>
      </div>
    </div>

    <!-- 未选题目 -->
    <div v-if="!selectedProblems.length" class="card empty" style="margin-top: 18px">
      <div class="empty-ic"><Icon name="download" :size="26" /></div>
      <h3>还没有选题</h3>
      <p>在题库勾选题目后，回到这里配置导出内容。</p>
      <button class="btn btn-primary" type="button" style="margin-top: 12px" @click="goProblems"><Icon name="book-open" :size="16" /> 去题库选题</button>
    </div>

    <!-- 主体两栏 -->
    <div v-else class="export-layout">
      <!-- 左：内容勾选树 -->
      <section class="card tree-card">
        <div class="tree-head">
          <div>
            <div class="card-title">导出内容</div>
            <div class="card-sub">点题号展开 · 勾选父项全选</div>
          </div>
          <div class="row tree-tools">
            <button class="link-btn" type="button" @click="toggleExpandAll">{{ allExpanded ? '收起全部' : '展开全部' }}</button>
            <span class="muted">·</span>
            <button class="link-btn" type="button" @click="selectAllBlocks">全选</button>
            <span class="muted">·</span>
            <button class="link-btn" type="button" @click="clearAllBlocks">清空</button>
          </div>
        </div>

        <div class="tree-controls">
          <div class="tree-controls-row">
            <div class="field" style="min-width: 0">
              <label>默认模板</label>
              <select class="select" :value="template" @change="onTemplateChange">
                <option value="student">学生版（{{ TEMPLATES.student.desc }}）</option>
                <option value="full">完整版（{{ TEMPLATES.full.desc }}）</option>
                <option value="ideaOnly">仅题解（{{ TEMPLATES.ideaOnly.desc }}）</option>
                <optgroup v-if="state.presets.length" label="我的预设">
                  <option v-for="p in state.presets" :key="p.id" :value="'preset:' + p.id">{{ p.name }}</option>
                </optgroup>
              </select>
            </div>
            <button class="btn layout-btn" type="button" @click="showLayout = true"><Icon name="layout" :size="15" /> 封面与版式</button>
          </div>
          <div class="code-lang-row" title="选一个语言：勾选全部解法的参考代码，只导出该语言">
            <span class="code-lang-label">参考代码</span>
            <div class="lang-seg" role="group" aria-label="统一导出的参考代码语言">
              <button
                v-for="opt in CODE_LANGS"
                :key="opt.key"
                class="lang-seg-btn"
                :class="{ on: codeLang === opt.key }"
                type="button"
                :aria-pressed="codeLang === opt.key"
                @click="setCodeLang(opt.key)"
              >{{ opt.label }}</button>
            </div>
          </div>
        </div>

        <div class="tree-body">
          <div v-for="p in selectedProblems" :key="p.id" class="tree-prob">
            <div class="tp-head">
              <button class="ck" :class="{ on: probAllOn(p.id), partial: probPartial(p.id) }" type="button" :aria-label="'整题全选 ' + titleOf(p)" @click="toggleProblem(p.id)">
                <Icon v-if="probAllOn(p.id)" name="check" /><Icon v-else-if="probPartial(p.id)" name="minus" />
              </button>
              <button class="tp-toggle" type="button" @click="toggleExpand(p.id)">
                <span v-if="p.ojId" class="oj-chip">{{ p.ojId }}</span>
                <span class="tp-title ellipsis">{{ titleOf(p) }}</span>
                <span v-if="diffOf(p)" class="badge" :class="diffBadgeClass(diffOf(p))">{{ diffOf(p) }}</span>
                <span v-else class="badge b-gray">—</span>
                <Icon :name="expanded.has(p.id) ? 'chevron-down' : 'chevron-right'" :size="15" class="tp-caret" />
              </button>
              <button class="del-btn" type="button" title="移出导出" :aria-label="`移出导出 ${[p.ojId, titleOf(p)].filter(Boolean).join(' ')}`" @click="removeFromExport(p)">
                <Icon name="trash" :size="15" />
              </button>
            </div>

            <div v-show="expanded.has(p.id)" class="tp-body">
              <!-- 题面内容块 -->
              <div class="leaf-row">
                <span class="leaf-group-label">题目</span>
                <div class="leaf-list">
                  <div v-for="k in STMT_KEYS" :key="k" class="leaf">
                    <button class="ck sm" :class="{ on: blocks[p.id]?.[k] }" type="button" @click="toggleLeaf(p.id, k)">
                      <Icon v-if="blocks[p.id]?.[k]" name="check" />
                    </button>
                    <span class="leaf-label">{{ STMT_LABELS[k] }}</span>
                  </div>
                </div>
              </div>

              <!-- 每个解法 -->
              <div v-for="(s, si) in solutionsOf(p.id)" :key="s.id" class="leaf-row sol-row">
                <span class="leaf-group-label">解法 {{ si + 1 }}</span>
                <div class="leaf-list">
                  <div class="sol-head-row">
                    <button class="ck sm" :class="{ on: solAllOn(p.id, s.id), partial: solPartial(p.id, s.id) }" type="button" @click="toggleSol(p.id, s.id)">
                      <Icon v-if="solAllOn(p.id, s.id)" name="check" /><Icon v-else-if="solPartial(p.id, s.id)" name="minus" />
                    </button>
                    <span class="sol-name ellipsis" :title="s.title">{{ cleanSolTitle(s.title) }}</span>
                    <span
                      class="badge b-gray sol-badge"
                      :class="{ dim: codeLang !== 'all' && !solutionHasLang(s, codeLang) }"
                      :title="codeLang !== 'all' && !solutionHasLang(s, codeLang) ? `没有 ${langName(codeLang)} 代码，导出时会跳过该解法的参考代码` : ''"
                    >{{ (s.codes || []).map((c) => normalizeLang(c.lang) === 'python' ? 'Python' : 'C++').join(' / ') || '未填代码' }}</span>
                  </div>
                  <div v-for="k in SOL_KEYS" :key="k" class="leaf">
                    <button class="ck sm" :class="{ on: blocks[p.id]?.solutions?.[s.id]?.[k] }" type="button" @click="toggleSolLeaf(p.id, s.id, k)">
                      <Icon v-if="blocks[p.id]?.solutions?.[s.id]?.[k]" name="check" />
                    </button>
                    <span class="leaf-label">{{ SOL_LABELS[k] }}</span>
                  </div>
                </div>
              </div>

              <div v-if="!solutionsOf(p.id).length" class="no-sol">
                <Icon name="info" :size="14" /> 暂无题解，只导出题面
              </div>
            </div>
          </div>
        </div>

        <div class="tree-foot">
          <span><Icon name="file-text" :size="14" /> 共 {{ selectedProblems.length }} 题 · {{ chosenCount }} 个内容块</span>
          <button class="btn btn-xs btn-danger" type="button" title="移除全部已选题目" @click="clearAllSelected">
            <Icon name="trash" :size="12" /> 全部移除
          </button>
        </div>
      </section>

      <!-- 右：A4 预览 -->
      <section class="card preview-card">
        <div class="pv-head">
          <div>
            <div class="card-title">A4 讲义预览</div>
            <div class="card-sub">{{ layout.lectureTitle }} · {{ emptyContent ? '未选内容' : (pageCount ? `共 ${pageCount} 页` : '排版中…') }}</div>
          </div>
          <div class="row" style="gap: 8px">
            <span class="pv-tip">按 A4 尺寸预览</span>
            <button class="btn btn-icon btn-ghost" type="button" title="刷新预览" :disabled="!selectedProblems.length || emptyContent || previewing" @click="refreshPreview"><Icon name="refresh" :size="16" /></button>
          </div>
        </div>
        <div class="pv-stage">
          <div v-if="emptyContent" class="pv-empty">
            <div class="empty-ic"><Icon name="file-text" :size="24" /></div>
            <h3>没有勾选可导出内容</h3>
            <p>左侧勾选题目或解法内容后，这里会生成预览。</p>
            <button class="btn btn-primary" type="button" @click="selectAllBlocks"><Icon name="check" :size="15" /> 全选内容</button>
          </div>
          <template v-else>
            <iframe
              :key="previewKey"
              :src="previewUrl"
              class="pv-frame"
              title="A4 讲义预览"
            ></iframe>
            <div v-if="previewing" class="pv-loading">
              <span class="spin"></span>
              <span>正在排版…</span>
            </div>
          </template>
        </div>
      </section>
    </div>

    <!-- 弹窗 -->
    <LayoutDialog v-model="showLayout" :layout="layout" :account-name="accountName" :title-from-training="titleFromTraining" :tag-options="coverTagOptions" @save="applyLayout" />

    <Modal v-model="showPresetModal" title="存为预设">
      <div class="field">
        <label>预设名称</label>
        <input v-model="presetName" class="input" placeholder="如：CSP-J 学生版" @keyup.enter="confirmSavePreset" />
        <span class="field-tip">保存当前勾选与封面版式，存本机浏览器，下次一键套用。</span>
      </div>
      <template #footer>
        <button class="btn" type="button" @click="showPresetModal = false">取消</button>
        <button class="btn btn-primary" type="button" @click="confirmSavePreset"><Icon name="save" :size="15" /> 保存预设</button>
      </template>
    </Modal>
  </div>
</template>

<style scoped>
.export-page { max-width: 1600px; padding-bottom: 40px; }
.head-actions { gap: 9px; }
.sel-pill { display: inline-flex; align-items: center; gap: 4px; height: 36px; padding: 0 13px; border-radius: 10px; background: #EEF2FB; color: var(--ink-2); font-size: 13px; font-weight: 600; white-space: nowrap; }
.sel-pill b { color: var(--primary); font-size: 15px; margin: 0 1px; }
.head-actions .btn.ai-entry { background: var(--primary-50); color: var(--primary); box-shadow: inset 0 0 0 1px #D5E0FF; }
.head-actions .btn.ai-entry:hover { background: #E3EBFF; }
.head-actions .ai-count { display: inline-flex; align-items: center; justify-content: center; min-width: 19px; height: 19px; padding: 0 5px; border-radius: 6px; background: #fff; color: var(--primary); font-size: 11.5px; font-weight: 800; }

/* 步骤条 */
.steps { display: flex; align-items: center; gap: 14px; padding: 12px 18px; flex-wrap: wrap; margin-bottom: 18px; }
.step { display: flex; align-items: center; gap: 10px; padding: 6px 8px; border-radius: 10px; cursor: default; }
.step:first-child { cursor: pointer; }
.step-n { width: 28px; height: 28px; border-radius: 50%; background: #EEF1F7; color: var(--ink-3); font-weight: 800; font-size: 13px; display: flex; align-items: center; justify-content: center; flex: none; }
.step.on .step-n { background: var(--primary); color: #fff; }
.step.done .step-n { background: var(--green-bg); color: var(--green); }
.step b { display: block; font-size: 13.5px; line-height: 1.3; }
.step.on b { color: var(--primary); }
.step span:not(.step-n) { display: block; font-size: 11.5px; color: var(--ink-3); white-space: nowrap; }
.step-sep { color: #C5CEDF; flex: none; }
.steps-meta { display: flex; align-items: center; gap: 16px; font-size: 12.5px; color: var(--ink-2); margin-left: auto; white-space: nowrap; }
.steps-meta span { display: inline-flex; align-items: center; gap: 5px; }

/* 两栏 */
.export-layout { display: grid; grid-template-columns: minmax(420px, 0.88fr) minmax(0, 1.12fr); gap: 18px; align-items: start; }

/* 左树 */
.tree-card { position: sticky; top: 82px; display: flex; flex-direction: column; overflow: hidden; max-height: calc(100vh - 104px); }
.tree-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 16px 18px 10px; flex: none; }
.tree-tools { padding-top: 2px; white-space: nowrap; }
.link-btn { border: 0; background: transparent; padding: 0; color: var(--primary); font-weight: 700; font-size: 12.5px; }
.link-btn:hover { text-decoration: underline; }
.tree-controls { display: flex; flex-direction: column; gap: 10px; padding: 4px 18px 14px; border-bottom: 1px solid var(--line-2); flex: none; }
.tree-controls-row { display: flex; align-items: flex-end; gap: 10px; }
.layout-btn { height: 38px; flex: none; }
.code-lang-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.code-lang-label { font-size: 12px; font-weight: 700; color: var(--ink-2); white-space: nowrap; }
.lang-seg { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.lang-seg-btn {
  display: inline-flex; align-items: center; justify-content: center; height: 32px; padding: 0 11px;
  border: 1px solid transparent; border-radius: 9px; background: #f5f7fb; color: #5d6b82;
  font-size: 13px; font-weight: 600; white-space: nowrap; cursor: pointer;
  transition: background .15s, color .15s, border-color .15s;
}
.lang-seg-btn:hover { background: #edf2fa; }
.lang-seg-btn.on { background: var(--primary-50); color: var(--primary); border-color: #D5E0FF; font-weight: 700; }
.lang-seg-btn:focus-visible { outline: 2px solid rgba(61, 99, 245, .35); outline-offset: 1px; }
.tree-body { flex: 1 1 auto; min-height: 180px; padding: 10px 12px 8px; overflow-y: auto; overscroll-behavior: contain; display: flex; flex-direction: column; gap: 8px; }

.tree-prob { flex: none; border: 1px solid var(--line); border-radius: 13px; background: #fff; overflow: hidden; transition: border-color .15s; }
.tree-prob:hover { border-color: #CFDAF3; }
.tp-head { display: flex; align-items: center; gap: 10px; padding: 10px 10px 10px 12px; background: #FAFBFE; }
.tp-toggle { display: flex; align-items: center; gap: 8px; flex: 1; min-width: 0; border: 0; background: transparent; padding: 0; text-align: left; }
.tp-title { font-weight: 700; font-size: 13.5px; flex: 1; min-width: 0; }
.tp-caret { color: var(--ink-3); flex: none; }
.del-btn { width: 30px; height: 30px; border-radius: 8px; border: 1px solid #E6EBF4; background: #fff; color: #98A3B7; display: inline-flex; align-items: center; justify-content: center; flex: none; cursor: pointer; transition: background .15s, border-color .15s, color .15s; }
.del-btn:hover { background: var(--red-bg); border-color: #F3C4BF; color: #D84A3F; }
.del-btn:focus-visible { outline: 2px solid rgba(61, 99, 245, .35); outline-offset: 1px; }
.tp-body { padding: 8px 12px 10px 14px; border-top: 1px solid var(--line-2); display: flex; flex-direction: column; gap: 8px; }

.leaf-row { display: flex; gap: 10px; align-items: flex-start; }
.leaf-group-label { width: 44px; flex: none; font-size: 11px; font-weight: 800; color: var(--ink-3); letter-spacing: .5px; padding-top: 6px; }
.leaf-list { flex: 1; min-width: 0; border-left: 2px solid #E6ECF7; padding-left: 12px; display: flex; flex-direction: column; gap: 2px; }
.leaf { display: flex; align-items: center; gap: 8px; height: 30px; border-radius: 8px; padding: 0 6px; margin-left: -6px; }
.leaf:hover { background: #F6F8FD; }
.leaf .ck.sm, .ck.sm { width: 16px; height: 16px; border-radius: 5px; }
.ck.sm .ic { width: 11px; height: 11px; }
.leaf-label { font-size: 13px; font-weight: 600; color: var(--ink); white-space: nowrap; }

.sol-row .leaf-group-label { color: var(--primary); }
.sol-head-row { display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 6px; margin: 2px -6px 2px -6px; background: var(--primary-50); border-radius: 8px; }
.sol-name { font-size: 12.5px; font-weight: 700; color: var(--primary); flex: 1; min-width: 0; }
.sol-badge { height: 21px; font-size: 11px; padding: 0 7px; background: #fff; color: var(--ink-2); }
.sol-badge.dim { opacity: .45; }
.no-sol { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ink-3); padding: 4px 0 2px 54px; }

.tree-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 11px 18px; border-top: 1px solid var(--line-2); background: #FAFBFD; font-size: 12.5px; color: var(--ink-2); flex-wrap: wrap; flex: none; }
.tree-foot span:first-child { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; }

/* 右预览 */
.preview-card { position: sticky; top: 82px; display: flex; flex-direction: column; overflow: hidden; height: calc(100vh - 104px); min-height: 560px; }
.pv-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 15px 18px 13px; border-bottom: 1px solid var(--line-2); }
.pv-tip { font-size: 11.5px; color: var(--ink-3); white-space: nowrap; }
.pv-stage { position: relative; flex: 1; min-height: 0; background: #E9EDF5; }
.pv-frame { width: 100%; height: 100%; border: 0; display: block; }
.pv-empty { height: 100%; min-height: 420px; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 24px; text-align: center; color: var(--ink-3); }
.pv-empty h3 { margin: 0 0 6px; color: var(--ink); font-size: 15px; }
.pv-empty p { margin: 0 0 14px; font-size: 13px; }
.pv-loading { position: absolute; inset: 0; background: rgba(233, 237, 245, .78); display: flex; align-items: center; justify-content: center; gap: 10px; font-weight: 600; color: var(--ink-2); font-size: 13.5px; }

@media (max-width: 1180px) {
  .export-layout { grid-template-columns: 1fr; }
  .preview-card { position: static; height: 760px; }
  .tree-card { position: static; max-height: none; }
  .tree-body { max-height: 560px; }
}
@media (max-width: 720px) {
  .steps-meta { margin-left: 0; }
  .tree-body { max-height: 480px; }
}
</style>