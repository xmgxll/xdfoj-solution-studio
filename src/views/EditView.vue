<script setup>
import { ref, reactive, computed, watch, onBeforeUnmount, nextTick, defineAsyncComponent } from 'vue'
import { useRoute, useRouter, onBeforeRouteLeave } from 'vue-router'
import {
  state, problemById, solutionsOf, addSolution, updateSolution, deleteSolution, duplicateSolution,
  setSelected, toast, statementEntryOf, statementOf, ojUrlOf, catalogOf
} from '../lib/store'
import { loadStatement, refreshStatement } from '../lib/api'
import { renderMarkdown, langLabel, countChars } from '../lib/markdown'
import {
  fmtTime, pad2, diffBadgeClass, readLS, writeLS, uid, DIFFICULTIES
} from '../lib/utils'
import Icon from '../components/Icon.vue'
import MarkdownEditor from '../components/MarkdownEditor.vue'
import CodeEditor from '../components/CodeEditor.vue'
import Modal from '../components/Modal.vue'

// 富文本编辑器及其 wangEditor / Prism 依赖按需加载，避免进入编辑页时扫描旧页面 DOM
const RichEditor = defineAsyncComponent(() => import('../components/RichEditor.vue'))

const route = useRoute()
const router = useRouter()

const problem = computed(() => problemById(String(route.params.id)))
const solutions = computed(() => (problem.value ? solutionsOf(problem.value.id) : []))
// 题面实时取自 XDFOJ（内存缓存，不落库）
const stmtEntry = computed(() => (problem.value ? statementEntryOf(problem.value) : null))
const stmt = computed(() => (problem.value ? statementOf(problem.value) : null))
const cat = computed(() => (problem.value ? catalogOf(problem.value) : null))
const stmtTitle = computed(() => {
  if (stmt.value?.title) return stmt.value.title
  if (!problem.value?.ojId) return '未登记题号'
  const e = stmtEntry.value
  if (cat.value?.title) return (e?.loading ? '正在获取题面 · ' : '') + cat.value.title
  if (!e || e.loading) return '正在获取题面…'
  return e.error ? '题面获取失败' : '待获取题面'
})

function ensureStatement() {
  const p = problem.value
  if (!p || !p.ojId) return
  loadStatement(p.ojId).catch(() => {})
}
watch(() => [problem.value?.id, problem.value?.ojId], ensureStatement, { immediate: true })
const activeIdx = ref(0)
// 新解法草稿：只有用户真正写下内容后才落库，避免点开「写题解」或「添加解法」就留下空记录
const draft = ref(false)
const isDraft = computed(() => draft.value || !solutions.value.length)
const activeSolution = computed(() => (isDraft.value ? null : solutions.value[activeIdx.value] || null))
const draftDefaultTitle = () => `解法 ${solutions.value.length + 1}`

const editorMode = ref(readLS('studio:editorMode', 'markdown'))
const savedText = ref('已自动保存')
const saving = ref(false)
const resyncing = ref(false)
const showDeleteSol = ref(false)
const solMenuOpen = ref(false)
const tagInput = ref('')
const tagEditOpen = ref(false)

const form = reactive({
  title: '', tags: [], ideaMd: '', timeComplexity: '', spaceComplexity: '',
  codes: [], notes: '', includeNotesInPdf: false
})

// 必填项：题解名称、解题思路、参考代码；缺任意一项都不允许保存
function ideaPlainText(t) {
  return (t || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim()
}
const hasIdea = computed(() => !!ideaPlainText(form.ideaMd))
const hasCode = computed(() => (form.codes || []).some((c) => (c.code || '').trim()))
const missingFields = computed(() => {
  const out = []
  if (!(form.title || '').trim()) out.push('题解名称')
  if (!hasIdea.value) out.push('解题思路')
  if (!hasCode.value) out.push('参考代码')
  return out
})
const saveBlocked = ref(false)

let loadingForm = false
let dirty = false
let saveTimer = null
let pendingSnapshot = null
let draftSavedId = ''
let draftTempId = ''
let saveQueue = Promise.resolve()
let savingCount = 0

function resetSaveState() {
  clearTimeout(saveTimer)
  saveTimer = null
  dirty = false
  pendingSnapshot = null
  draftSavedId = ''
  draftTempId = ''
}

function loadDraft() {
  loadingForm = true
  form.title = draftDefaultTitle()
  form.tags = []
  form.ideaMd = ''
  form.timeComplexity = ''
  form.spaceComplexity = ''
  form.notes = ''
  form.includeNotesInPdf = false
  form.codes = [{ id: uid('code'), lang: 'cpp', code: '' }]
  tagInput.value = ''
  tagEditOpen.value = false
  savedText.value = '尚未保存'
  saveBlocked.value = false
  resetSaveState()
  nextTick(() => { loadingForm = false })
}

function setMode(m) {
  if (editorMode.value === m) return
  editorMode.value = m
  writeLS('studio:editorMode', m)
}

function md(text) {
  return renderMarkdown(text || '', { assetUrls: state.assetUrls })
}

/* ---------- 表单装载与自动保存 ---------- */

function loadForm(sol) {
  draft.value = false
  loadingForm = true
  form.title = sol.title || ''
  form.tags = [...(sol.tags || [])]
  form.ideaMd = sol.ideaMd || ''
  form.timeComplexity = sol.timeComplexity || ''
  form.spaceComplexity = sol.spaceComplexity || ''
  form.notes = sol.notes || ''
  form.includeNotesInPdf = !!sol.includeNotesInPdf
  const codes = sol.codes && sol.codes.length ? sol.codes : [{ id: uid('code'), lang: 'cpp', code: '' }]
  form.codes = codes.map((c) => ({ id: c.id || uid('code'), lang: c.lang || 'cpp', code: c.code || '' }))
  tagInput.value = ''
  tagEditOpen.value = false
  const stamp = sol.updatedAt || problem.value?.updatedAt
  savedText.value = stamp ? `已自动保存 ${pad2(new Date(stamp).getHours())}:${pad2(new Date(stamp).getMinutes())}` : '尚未保存'
  saveBlocked.value = false
  resetSaveState()
  nextTick(() => { loadingForm = false })
}

watch(() => problem.value?.id, () => {
  draft.value = false
  activeIdx.value = 0
  resetSaveState()
})
watch(
  () => `${problem.value?.id || ''}|${activeSolution.value ? 'sol:' + activeSolution.value.id : 'draft'}`,
  () => {
    if (activeSolution.value) loadForm(activeSolution.value)
    else loadDraft()
  },
  { immediate: true }
)

watch(form, () => {
  if (loadingForm) return
  dirty = true
  saveBlocked.value = false
  savedText.value = '正在保存…'
  pendingSnapshot = buildSnapshot()
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => { persistNow() }, 650)
}, { deep: true })

function buildPayload() {
  const sol = activeSolution.value
  return {
    title: (form.title || '').trim() || sol?.title || draftDefaultTitle() || '未命名解法',
    tags: [...form.tags],
    ideaMd: form.ideaMd,
    timeComplexity: form.timeComplexity,
    spaceComplexity: form.spaceComplexity,
    codes: form.codes.map((c) => ({ id: c.id || uid('code'), lang: c.lang, code: c.code })),
    notes: form.notes,
    includeNotesInPdf: !!form.includeNotesInPdf
  }
}

// 保存当前表单的快照：即使路由已切走，保存仍使用快照里的题目/解法 id，不依赖响应式 route
function buildSnapshot() {
  const p = problem.value
  if (!p) return null
  const sol = activeSolution.value
  const payload = buildPayload()
  if (!sol) {
    if (!draftTempId) draftTempId = uid('s')
    payload.id = draftTempId
  }
  return {
    problemId: p.id,
    solutionId: sol?.id || null,
    isDraft: !sol,
    payload,
    missing: [...missingFields.value]
  }
}

function persistNow({ snapshot = null, keepalive = false } = {}) {
  clearTimeout(saveTimer)
  saveTimer = null
  if (!dirty) return Promise.resolve('noop')
  const snap = snapshot || buildSnapshot() || pendingSnapshot
  if (!snap) return Promise.resolve('noop')
  if (snap.missing?.length) {
    saveBlocked.value = true
    savedText.value = `尚未保存：请填写${snap.missing.join('、')}`
    return Promise.resolve('invalid')
  }
  dirty = false
  pendingSnapshot = null
  savingCount++
  saving.value = true
  const task = saveQueue.then(async () => {
    try {
      let solId = snap.solutionId || (snap.isDraft ? draftSavedId : null)
      if (!solId) {
        const created = await addSolution(snap.problemId, snap.payload, { keepalive })
        draftSavedId = created.id
        if (problem.value?.id === snap.problemId) {
          activeIdx.value = solutionsOf(snap.problemId).findIndex((s) => s.id === created.id)
          draft.value = false
        }
      } else {
        const updated = await updateSolution(solId, snap.payload, { touch: true, keepalive })
        if (!updated) throw new Error('题解不存在或已被删除')
      }
      if (problem.value?.id === snap.problemId && !dirty) {
        saveBlocked.value = false
        const d = new Date()
        savedText.value = `已自动保存 ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
      }
      return 'saved'
    } catch (e) {
      if (problem.value?.id === snap.problemId) {
        dirty = true
        saveBlocked.value = true
        savedText.value = '保存失败，请重试'
        toast('保存失败：' + (e.message || e), 'error')
      }
      return 'error'
    } finally {
      savingCount = Math.max(0, savingCount - 1)
      saving.value = savingCount > 0
    }
  })
  saveQueue = task.then(() => {}, () => {})
  return task
}

async function manualSave() {
  if (missingFields.value.length) {
    saveBlocked.value = true
    savedText.value = `尚未保存：请填写${missingFields.value.join('、')}`
    toast(`无法保存，请先填写：${missingFields.value.join('、')}`, 'error')
    return
  }
  dirty = true
  const r = await persistNow()
  if (r === 'saved') toast('题解已保存')
}

/* ---------- 解法切换 / 增删 ---------- */

async function switchSolution(i) {
  if (!isDraft.value && i === activeIdx.value) return
  solMenuOpen.value = false
  await persistNow()
  draft.value = false
  activeIdx.value = i
}

async function onAddSolution() {
  if (!problem.value) return
  solMenuOpen.value = false
  await persistNow()
  draft.value = true
  activeIdx.value = 0
  // 已是草稿时 key 不变，直接清空成一份新的草稿（不落库）
  if (isDraft.value && !activeSolution.value) loadDraft()
}

async function onDuplicateSolution() {
  solMenuOpen.value = false
  const sol = activeSolution.value
  if (!sol) return
  await persistNow()
  const copy = await duplicateSolution(sol.id)
  if (copy) activeIdx.value = solutions.value.findIndex((s) => s.id === copy.id)
}

function askDeleteSolution() {
  solMenuOpen.value = false
  if (!activeSolution.value) return
  showDeleteSol.value = true
}
async function confirmDeleteSolution() {
  const sol = activeSolution.value
  showDeleteSol.value = false
  if (!sol) return
  clearTimeout(saveTimer)
  dirty = false
  await deleteSolution(sol.id)
  const rest = solutionsOf(problem.value.id)
  if (!rest.length) {
    // 删掉最后一个解法后回到空白草稿，不自动生成空记录
    draft.value = true
    activeIdx.value = 0
  } else {
    activeIdx.value = Math.min(Math.max(activeIdx.value, 0), rest.length - 1)
  }
  toast('解法已删除', 'info')
}

/* ---------- 标签 / 代码块 ---------- */

function addTag() {
  const t = tagInput.value.trim().replace(/[,，、]/g, '')
  if (!t) return
  if (!form.tags.includes(t)) form.tags.push(t)
  tagInput.value = ''
}
function removeTag(i) { form.tags.splice(i, 1) }

function addCode() {
  form.codes.push({ id: uid('code'), lang: 'cpp', code: '' })
}
function removeCode(i) {
  if (form.codes.length <= 1) { toast('至少保留一个代码块', 'info'); return }
  form.codes.splice(i, 1)
}
async function copyCode(c) {
  try {
    await navigator.clipboard.writeText(c.code || '')
    toast('代码已复制')
  } catch {
    toast('复制失败，请检查浏览器剪贴板权限', 'error')
  }
}

/* ---------- 题面 / 导航 ---------- */

async function resync() {
  const p = problem.value
  if (!p?.ojId) { toast('该题没有登记题号，无法从 OJ 获取题面', 'error'); return }
  if (resyncing.value) return
  resyncing.value = true
  try {
    await persistNow()
    try {
      await refreshStatement(p.ojId)
    } catch (e) {
      toast('刷新题面失败：' + (e.message || e), 'error')
      return
    }
    if (stmtEntry.value?.error) {
      toast('刷新失败，当前显示上次题面：' + stmtEntry.value.error, 'error')
    } else {
      toast(`已刷新题面「${stmt.value?.title || p.ojId}」`)
    }
  } finally {
    resyncing.value = false
  }
}

async function previewPdf() {
  if (!problem.value) return
  await persistNow()
  setSelected([problem.value.id])
  writeLS('studio:lastProblemId', problem.value.id)
  router.push('/export')
}

async function goAi() {
  if (!problem.value) return
  await persistNow()
  setSelected([problem.value.id])
  writeLS('studio:lastProblemId', problem.value.id)
  router.push('/ai')
}

function backToList() { router.push('/problems') }

document.addEventListener('pagehide', flushKeepalive)
document.addEventListener('visibilitychange', onVisibilityChange)

function flushKeepalive() {
  if (!dirty) return
  const snap = pendingSnapshot || buildSnapshot()
  if (!snap || snap.missing?.length) return
  persistNow({ snapshot: snap, keepalive: true })
}

function onVisibilityChange() {
  if (document.visibilityState === 'hidden') flushKeepalive()
}

// 离开编辑页：先把最后修改保存完成，再放行路由；内容不完整或保存失败时先确认
onBeforeRouteLeave(async () => {
  clearTimeout(saveTimer)
  saveTimer = null
  if (!dirty) return true
  const snap = buildSnapshot() || pendingSnapshot
  if (!snap) return true
  if (snap.missing?.length) {
    return window.confirm(`当前题解还没填完（缺少：${snap.missing.join('、')}），离开后不会保存。确定离开？`)
  }
  const r = await persistNow({ snapshot: snap })
  if (r === 'error') return window.confirm('保存失败，离开后本次修改会丢失。仍要离开吗？')
  return true
})

onBeforeUnmount(() => {
  window.removeEventListener('pagehide', flushKeepalive)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  if (dirty) {
    const snap = pendingSnapshot || buildSnapshot()
    if (snap && !snap.missing?.length) persistNow({ snapshot: snap, keepalive: true })
  }
})
</script>

<template>
  <div v-if="!problem" class="page">
    <div class="card empty" style="margin-top: 30px">
      <div class="empty-ic"><Icon name="file-text" :size="26" /></div>
      <h3>没有找到这道题目</h3>
      <p>题目可能已被删除，或者链接不正确。</p>
      <button class="btn btn-primary" type="button" @click="backToList"><Icon name="chevron-left" :size="15" /> 返回题库</button>
    </div>
  </div>

  <div v-else class="page edit-page">
    <!-- 顶部子栏 -->
    <div class="subbar">
      <div class="crumbs">
        <button class="crumb-link" type="button" @click="backToList">题库</button>
        <Icon name="chevron-right" :size="14" class="crumb-sep" />
        <span class="crumb-cur ellipsis">{{ problem.ojId ? problem.ojId + ' · ' : '' }}{{ stmtTitle }}</span>
      </div>
      <div class="row sub-actions">
        <span class="saved-tip" :class="{ blocked: saveBlocked }">
          <span v-if="saving" class="spin" style="width: 12px; height: 12px"></span>
          <Icon v-else-if="saveBlocked" name="alert" :size="15" />
          <Icon v-else name="check-circle" :size="15" />
          {{ savedText }}
        </span>
        <button class="btn ai-entry" type="button" @click="goAi"><Icon name="sparkles" :size="16" /> AI 生成</button>
        <button class="btn" type="button" @click="previewPdf"><Icon name="eye" :size="16" /> 预览 PDF</button>
        <button class="btn btn-primary" type="button" :disabled="saving" @click="manualSave"><Icon name="save" :size="16" /> 保存题解</button>
      </div>
    </div>

    <div class="edit-layout">
      <!-- 左：题面（实时取自 XDFOJ，不落库） -->
      <aside class="card stmt-card">
        <div class="stmt-head">
          <div class="row wrap stmt-badges">
            <span v-if="problem.ojId" class="oj-chip">{{ problem.ojId }}</span>
            <span v-if="stmt?.difficulty" class="badge" :class="diffBadgeClass(stmt.difficulty)">{{ stmt.difficulty }}</span>
            <span v-if="stmt?.timeLimit" class="badge b-gray">{{ stmt.timeLimit }}</span>
            <span v-if="stmt?.memoryLimit" class="badge b-gray">{{ stmt.memoryLimit }}</span>
            <span v-if="stmtEntry?.loading" class="badge b-blue"><span class="spin" style="width: 10px; height: 10px"></span> 获取中</span>
          </div>
          <h2 class="stmt-title" :class="{ loading: !stmt && (stmtEntry?.loading || !stmtEntry), failed: !stmt && stmtEntry?.error }">{{ stmtTitle }}</h2>
          <div class="row wrap stmt-meta">
            <a v-if="ojUrlOf(problem)" class="stmt-link" :href="ojUrlOf(problem)" target="_blank" rel="noopener">
              在 XDFOJ 查看原题 <Icon name="external" :size="13" />
            </a>
            <span v-for="t in (stmt?.tags || [])" :key="t" class="chip static">{{ t }}</span>
          </div>
        </div>

        <div class="stmt-body">
          <!-- 首次加载中 -->
          <div v-if="!stmt && stmtEntry?.loading" class="stmt-state">
            <span class="spin"></span>
            <b>正在从 XDFOJ 获取题面…</b>
            <p class="muted">题面实时读取，不保存到本地</p>
          </div>
          <!-- 获取失败且没有缓存 -->
          <div v-else-if="!stmt && (stmtEntry?.error || !problem.ojId)" class="stmt-state err">
            <Icon name="alert" :size="22" />
            <b>{{ problem.ojId ? '题面获取失败' : '该题尚未登记题号' }}</b>
            <p v-if="problem.ojId">{{ stmtEntry?.error || 'OJ 没有返回题面数据' }}</p>
            <p v-else class="muted">题号由 XDFOJ 自动同步获取，请稍后重试刷新题面。</p>
            <button v-if="problem.ojId" class="btn btn-sm" type="button" :disabled="resyncing" @click="resync">
              <span v-if="resyncing" class="spin"></span><Icon v-else name="refresh" :size="14" /> 重试
            </button>
          </div>
          <template v-else-if="stmt">
            <!-- 刷新失败但保留上次题面 -->
            <div v-if="stmtEntry?.error" class="stmt-stale">
              <Icon name="alert" :size="14" /> 刷新失败，当前显示上次获取的题面：{{ stmtEntry.error }}
            </div>
            <section class="stmt-sec">
              <h4>题目描述</h4>
              <div v-if="stmt.description" class="md-body" v-html="md(stmt.description)"></div>
              <p v-else class="muted">暂无题目描述</p>
            </section>
            <section v-if="stmt.inputDesc" class="stmt-sec">
              <h4>输入描述</h4>
              <div class="md-body" v-html="md(stmt.inputDesc)"></div>
            </section>
            <section v-if="stmt.outputDesc" class="stmt-sec">
              <h4>输出描述</h4>
              <div class="md-body" v-html="md(stmt.outputDesc)"></div>
            </section>
            <section v-if="stmt.samples?.length" class="stmt-sec">
              <h4>样例</h4>
              <div v-for="(s, i) in stmt.samples" :key="i" class="sample-grid">
                <div class="sample-box">
                  <div class="sample-cap">输入 #{{ i + 1 }}</div>
                  <pre>{{ s.input }}</pre>
                </div>
                <div class="sample-box">
                  <div class="sample-cap">输出 #{{ i + 1 }}</div>
                  <pre>{{ s.output }}</pre>
                </div>
              </div>
            </section>
            <section v-if="stmt.hint" class="stmt-sec">
              <h4>提示 / 数据范围</h4>
              <div class="md-body" v-html="md(stmt.hint)"></div>
            </section>
          </template>
          <div v-else class="stmt-state">
            <b>等待获取题面…</b>
          </div>
        </div>

        <div class="stmt-foot">
          <span class="muted">
            <Icon name="clock" :size="14" />
            <template v-if="stmtEntry?.fetchedAt">题面来自 XDFOJ · {{ fmtTime(stmtEntry.fetchedAt) }}</template>
            <template v-else>题面来自 XDFOJ · 尚未获取</template>
          </span>
          <button class="btn btn-sm" type="button" :disabled="resyncing || !problem.ojId" @click="resync">
            <span v-if="resyncing" class="spin"></span><Icon v-else name="refresh" :size="14" /> {{ resyncing ? '刷新中…' : '刷新题面' }}
          </button>
        </div>
      </aside>

      <!-- 右：题解编辑 -->
      <section class="sol-col">
        <div class="card sol-card">
          <!-- 解法 Tabs -->
          <div class="sol-tabs">
            <button v-for="(s, i) in solutions" :key="s.id" class="sol-tab" :class="{ on: !isDraft && i === activeIdx }" type="button" @click="switchSolution(i)">
              <span class="sol-tab-idx">解法 {{ i + 1 }}</span>
              <span class="sol-tab-title ellipsis">{{ (s.title || '').replace(/^(解法\s*\d+\s*[·:：\-]?\s*|做法[一二三四五六七八九十\d]*[·:：\-]?\s*)/, '') || '未命名' }}</span>
            </button>
            <button v-if="isDraft" class="sol-tab on" type="button">
              <span class="sol-tab-idx">解法 {{ solutions.length + 1 }}</span>
              <span class="sol-tab-title ellipsis">新解法（未保存）</span>
            </button>
            <button class="sol-add" type="button" @click="onAddSolution"><Icon name="plus" :size="15" /> 添加解法</button>
          </div>

          <div v-if="activeSolution || isDraft" class="sol-body">
            <!-- 标题 + 操作 -->
            <div class="sol-head">
              <input v-model="form.title" class="title-input grow" :class="{ invalid: !form.title.trim() }" placeholder="题解名称（必填），如：前缀和优化" aria-required="true" />
              <span v-if="!form.title.trim()" class="req-tip"><Icon name="alert" :size="13" /> 请填写题解名称</span>
              <div v-if="activeSolution" class="row sol-head-actions">
                <button class="btn btn-sm del-sol-btn" type="button" @click="askDeleteSolution"><Icon name="trash" :size="14" /> 删除解法</button>
                <div class="menu-wrap">
                  <button class="btn btn-icon btn-ghost" type="button" aria-label="更多" @click="solMenuOpen = !solMenuOpen">
                    <Icon name="more" :size="18" />
                  </button>
                  <div v-if="solMenuOpen" class="dropdown" @click="solMenuOpen = false">
                    <button type="button" @click="onDuplicateSolution"><Icon name="copy" :size="15" /> 复制这个解法</button>
                  </div>
                </div>
              </div>
              <span v-else class="draft-flag"><Icon name="edit" :size="13" /> 填写后自动保存</span>
            </div>

            <!-- 算法标签 -->
            <div class="tag-row">
              <span class="field-label" style="margin-right: 2px">算法标签</span>
              <span v-for="(t, i) in form.tags" :key="t + i" class="algo-tag">
                {{ t }}<button type="button" aria-label="移除标签" @click="removeTag(i)"><Icon name="x" :size="11" /></button>
              </span>
              <template v-if="tagEditOpen">
                <input v-model="tagInput" class="tag-input" placeholder="标签名，回车添加" @keyup.enter="addTag" @blur="addTag(); tagEditOpen = false" />
              </template>
              <button v-else class="add-tag-btn" type="button" @click="tagEditOpen = true"><Icon name="plus" :size="13" /> 添加标签</button>
            </div>

            <!-- 思路编辑 -->
            <div class="sec-row">
              <div class="sec-title"><span class="sec-bar"></span> 解题思路 <span class="req">*</span></div>
              <div class="sec-right">
                <span v-if="!hasIdea" class="req-tip"><Icon name="alert" :size="13" /> 请填写解题思路</span>
                <span class="muted char-count">{{ countChars(form.ideaMd) }} 字</span>
                <div class="seg">
                  <button type="button" :class="{ on: editorMode === 'markdown' }" @click="setMode('markdown')"><Icon name="hash" :size="14" /> Markdown</button>
                  <button type="button" :class="{ on: editorMode === 'rich' }" @click="setMode('rich')"><Icon name="bold" :size="14" /> 富文本 (Word)</button>
                </div>
              </div>
            </div>
            <MarkdownEditor v-if="editorMode === 'markdown'" v-model="form.ideaMd" height="470px" />
            <RichEditor v-else v-model="form.ideaMd" height="470px" />

            <!-- 复杂度 -->
            <div class="cx-grid">
              <div class="field">
                <label><Icon name="clock" :size="13" /> 时间复杂度</label>
                <input v-model="form.timeComplexity" class="input mono" placeholder="如：O(n log n)" />
              </div>
              <div class="field">
                <label><Icon name="layers" :size="13" /> 空间复杂度</label>
                <input v-model="form.spaceComplexity" class="input mono" placeholder="如：O(n)" />
              </div>
            </div>

            <!-- 参考代码 -->
            <div class="sec-row">
              <div class="sec-title"><span class="sec-bar"></span> 参考代码 <span class="req">*</span></div>
              <div class="row" style="gap: 10px">
                <span v-if="!hasCode" class="req-tip"><Icon name="alert" :size="13" /> 请填写参考代码</span>
                <button class="btn btn-sm btn-soft" type="button" @click="addCode"><Icon name="plus" :size="14" /> 添加代码块</button>
              </div>
            </div>
            <div v-for="(c, ci) in form.codes" :key="c.id" class="code-card">
              <div class="code-head">
                <div class="row" style="gap: 8px">
                  <select v-model="c.lang" class="lang-select" aria-label="编程语言">
                    <option value="cpp">C++ (C++14)</option>
                    <option value="python">Python 3</option>
                  </select>
                  <span class="badge b-gray">{{ langLabel(c.lang) }}</span>
                  <span class="muted code-size">{{ (c.code || '').split('\n').length }} 行</span>
                </div>
                <div class="row" style="gap: 4px">
                  <button class="btn btn-xs btn-ghost code-btn" type="button" @click="copyCode(c)"><Icon name="copy" :size="13" /> 复制</button>
                  <button v-if="form.codes.length > 1" class="btn btn-xs btn-ghost code-btn" type="button" @click="removeCode(ci)"><Icon name="trash" :size="13" /> 移除</button>
                </div>
              </div>
              <CodeEditor v-model="c.code" :lang="c.lang" height="300px" />
            </div>

            <!-- 易错点 -->
            <div class="notes-box">
              <div class="notes-head">
                <div class="notes-title"><Icon name="alert" :size="16" /> 易错点 / 老师备注</div>
                <label class="notes-toggle">
                  <span>随 PDF 导出</span>
                  <button class="switch" :class="{ on: form.includeNotesInPdf }" type="button" role="switch" :aria-checked="form.includeNotesInPdf" @click="form.includeNotesInPdf = !form.includeNotesInPdf"></button>
                </label>
              </div>
              <textarea v-model="form.notes" class="notes-input" rows="3" placeholder="写给学生看的提醒（可选）"></textarea>
              <div class="notes-tip">开启后，以黄色提示框出现在 PDF 对应解法末尾</div>
            </div>
          </div>
        </div>
      </section>
    </div>

    <Modal v-model="showDeleteSol" title="删除解法">
      <p style="margin: 0; line-height: 1.7">
        确定删除「{{ activeSolution?.title }}」？思路、代码和备注会一并删除，无法恢复。
      </p>
      <template #footer>
        <button class="btn" type="button" @click="showDeleteSol = false">取消</button>
        <button class="btn btn-danger" type="button" @click="confirmDeleteSolution"><Icon name="trash" :size="15" /> 确认删除</button>
      </template>
    </Modal>
  </div>
</template>

<style scoped>
.edit-page { padding-top: 18px; padding-bottom: 50px; max-width: 1560px; }
.subbar { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 16px; flex-wrap: wrap; }
.crumbs { display: flex; align-items: center; gap: 7px; font-size: 13.5px; min-width: 0; }
.crumb-link { border: 0; background: transparent; padding: 0; color: var(--ink-2); font-weight: 600; }
.crumb-link:hover { color: var(--primary); }
.crumb-sep { color: var(--ink-3); }
.crumb-cur { font-weight: 700; color: var(--ink); max-width: 420px; }
.sub-actions { gap: 10px; }
.sub-actions .btn.ai-entry { background: var(--primary-50); color: var(--primary); box-shadow: inset 0 0 0 1px #D5E0FF; }
.sub-actions .btn.ai-entry:hover { background: #E3EBFF; }
.saved-tip { display: inline-flex; align-items: center; gap: 5px; font-size: 12.5px; color: var(--ink-2); margin-right: 6px; white-space: nowrap; }
.saved-tip .ic { color: var(--green); }
.saved-tip.blocked { color: #B54708; }
.saved-tip.blocked .ic { color: #D97706; }

.edit-layout { display: grid; grid-template-columns: minmax(340px, 0.82fr) minmax(0, 1.18fr); gap: 20px; align-items: start; }

/* 左侧题面 */
.stmt-card { position: sticky; top: 82px; max-height: calc(100vh - 100px); display: flex; flex-direction: column; overflow: hidden; }
.stmt-head { padding: 18px 20px 14px; border-bottom: 1px solid var(--line-2); }
.stmt-badges { gap: 8px; }
.stmt-title { margin: 12px 0 8px; font-size: 21px; font-weight: 800; letter-spacing: -.3px; line-height: 1.3; }
.stmt-title.loading { color: var(--ink-3); font-weight: 700; }
.stmt-title.failed { color: #B42318; font-weight: 700; }
.stmt-state {
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px;
  text-align: center; padding: 42px 16px; color: var(--ink-2); font-size: 13px; line-height: 1.6;
}
.stmt-state b { font-size: 14px; color: var(--ink); }
.stmt-state p { margin: 0; max-width: 320px; }
.stmt-state.err .ic { color: var(--red); }
.stmt-state.err b { color: #9B2C24; }
.stmt-state .btn { margin-top: 4px; }
.stmt-stale {
  display: flex; align-items: flex-start; gap: 6px; margin: 10px 0 2px; padding: 8px 10px; border-radius: 9px;
  background: #FFF7E8; border: 1px solid #F5DDB5; color: #8A4B0F; font-size: 12.5px; line-height: 1.55;
}
.stmt-stale .ic { flex: none; margin-top: 2px; }
.stmt-meta { gap: 8px; font-size: 12.5px; }
.stmt-link { display: inline-flex; align-items: center; gap: 4px; color: var(--primary); font-weight: 600; }
.stmt-link:hover { text-decoration: underline; }
.stmt-list { display: inline-flex; align-items: center; gap: 4px; color: var(--ink-3); margin-right: 4px; }
.stmt-body { padding: 6px 20px 16px; overflow-y: auto; flex: 1; }
.stmt-sec { margin-top: 16px; }
.stmt-sec h4 { margin: 0 0 6px; font-size: 13.5px; font-weight: 800; color: var(--ink); display: flex; align-items: center; gap: 6px; }
.stmt-sec h4::before { content: ""; width: 3px; height: 13px; border-radius: 2px; background: var(--primary); }
.stmt-sec .md-body { font-size: 13.5px; line-height: 1.75; }
.stmt-sec .md-body :deep(p) { margin: .35em 0; }
.sample-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 8px; }
.sample-box { background: var(--dark); border-radius: 11px; overflow: hidden; }
.sample-cap { font-size: 11px; font-weight: 700; color: #94A3B8; padding: 6px 11px; background: #0B1222; letter-spacing: .3px; }
.sample-box pre { margin: 0; padding: 10px 11px; color: #E2E8F0; font-family: var(--mono); font-size: 12.5px; line-height: 1.6; white-space: pre-wrap; word-break: break-all; }
.stmt-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 20px; border-top: 1px solid var(--line-2); background: #FAFBFD; font-size: 12px; }
.stmt-foot .muted { display: inline-flex; align-items: center; gap: 5px; }

/* 右侧编辑 */
.sol-col { min-width: 0; }
.sol-card { overflow: visible; }
.sol-tabs { display: flex; align-items: center; gap: 4px; padding: 10px 14px 0; border-bottom: 1px solid var(--line); overflow-x: auto; }
.sol-tab {
  position: relative; display: flex; flex-direction: column; align-items: flex-start; gap: 0;
  padding: 9px 16px 11px; border: 0; background: transparent; border-radius: 11px 11px 0 0;
  color: var(--ink-2); min-width: 120px; max-width: 230px; text-align: left; white-space: nowrap;
}
.sol-tab:hover { background: #F6F8FD; }
.sol-tab.on { background: var(--primary-50); color: var(--primary); }
.sol-tab.on::after { content: ""; position: absolute; left: 0; right: 0; bottom: -1px; height: 2px; background: var(--primary); }
.sol-tab-idx { font-size: 10.5px; font-weight: 700; opacity: .65; letter-spacing: .4px; }
.sol-tab-title { font-weight: 700; font-size: 13px; max-width: 190px; }
.sol-add { display: inline-flex; align-items: center; gap: 5px; border: 0; background: transparent; color: var(--primary); font-weight: 600; font-size: 13px; padding: 8px 12px; border-radius: 9px; white-space: nowrap; margin-bottom: 6px; }
.sol-add:hover { background: var(--primary-50); }
.sol-body { padding: 18px 22px 24px; display: flex; flex-direction: column; gap: 14px; }
.sol-head { display: flex; align-items: center; gap: 8px; }
.title-input {
  height: 42px; border: 1px solid transparent; border-radius: 10px; padding: 0 10px; margin-left: -10px;
  font-size: 17px; font-weight: 800; color: var(--ink); background: transparent; outline: none; transition: all .15s;
}
.title-input:hover { background: #F7F9FD; }
.title-input:focus { background: #fff; border-color: var(--primary); box-shadow: 0 0 0 3px rgba(61, 99, 245, .12); }
.title-input.invalid { border-color: #F0B8B2; background: #FFF8F7; }
.req { color: var(--red); font-weight: 800; margin-left: 1px; }
.req-tip { display: inline-flex; align-items: center; gap: 4px; flex: none; font-size: 12px; font-weight: 600; color: #B54708; white-space: nowrap; }
.req-tip .ic { color: #D97706; }
.menu-wrap { position: relative; }
.sol-head-actions { gap: 4px; flex: none; }
.del-sol-btn { color: var(--red); border-color: #F6D2CE; background: #FFF8F7; white-space: nowrap; }
.del-sol-btn:hover { background: var(--red-bg); border-color: #F0B8B2; }
.draft-flag { display: inline-flex; align-items: center; gap: 5px; flex: none; font-size: 12px; color: var(--ink-3); background: #F4F6FB; padding: 5px 10px; border-radius: 8px; white-space: nowrap; }
.dropdown { position: absolute; right: 0; top: 38px; z-index: 30; min-width: 168px; padding: 6px; background: #fff; border: 1px solid var(--line); border-radius: 12px; box-shadow: var(--shadow-lg); display: flex; flex-direction: column; }
.dropdown button { display: flex; align-items: center; gap: 8px; height: 34px; padding: 0 10px; border: 0; background: transparent; border-radius: 8px; font-size: 13px; font-weight: 600; color: var(--ink-2); text-align: left; }
.dropdown button:hover { background: var(--primary-50); color: var(--primary); }
.dropdown button.danger:hover { background: var(--red-bg); color: var(--red); }

.tag-row { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.algo-tag { display: inline-flex; align-items: center; gap: 4px; height: 27px; padding: 0 6px 0 10px; border-radius: 8px; background: var(--primary-50); color: var(--primary); font-size: 12.5px; font-weight: 700; }
.algo-tag button { border: 0; background: transparent; padding: 2px; border-radius: 5px; color: inherit; opacity: .6; display: inline-flex; }
.algo-tag button:hover { opacity: 1; background: rgba(61, 99, 245, .12); }
.add-tag-btn { display: inline-flex; align-items: center; gap: 3px; height: 27px; padding: 0 9px; border-radius: 8px; border: 1px dashed #C3CEE6; background: transparent; color: var(--ink-2); font-size: 12.5px; font-weight: 600; }
.add-tag-btn:hover { border-color: var(--primary); color: var(--primary); }
.tag-input { height: 27px; width: 130px; padding: 0 9px; border-radius: 8px; border: 1px solid var(--primary); outline: none; font-size: 12.5px; box-shadow: 0 0 0 3px rgba(61, 99, 245, .1); }

.sec-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 4px; }
.sec-title { display: flex; align-items: center; gap: 8px; font-weight: 800; font-size: 14px; }
.sec-bar { width: 4px; height: 15px; border-radius: 2px; background: var(--primary); }
.sec-right { display: flex; align-items: center; gap: 12px; }
.char-count { font-size: 12px; }

.cx-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-top: 4px; }
.cx-grid label { display: inline-flex; align-items: center; gap: 5px; }

.code-card { border-radius: 13px; overflow: hidden; background: #0F172A; border: 1px solid #1E293B; }
.code-head { display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; background: #0B1222; border-bottom: 1px solid #1E293B; }
.lang-select { height: 28px; padding: 0 26px 0 10px; border-radius: 8px; border: 1px solid #2B3B57; background-color: #16223A; color: #E2E8F0; font-size: 12px; font-weight: 700; outline: none; appearance: none;
  background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='11' height='11' viewBox='0 0 24 24' fill='none' stroke='%2394A3B8' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'><polyline points='6 9 12 15 18 9'/></svg>"); background-repeat: no-repeat; background-position: right 8px center; }
.code-head .badge.b-gray { background: rgba(148, 163, 184, .14); color: #94A3B8; }
.code-size { font-size: 11.5px; color: #7C8BA1; }
.code-btn { color: #CBD5E1; border-color: transparent; background: transparent; height: 27px; }
.code-btn:hover { background: rgba(255, 255, 255, .1); color: #fff; border-color: transparent; }
.code-card :deep(.code-editor) { border: 0; border-radius: 0; }

.notes-box { border: 1px solid #F0E2C8; background: #FCFAF5; border-radius: 13px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }
.notes-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.notes-title { display: inline-flex; align-items: center; gap: 6px; font-weight: 800; font-size: 13.5px; color: #8A4B0F; }
.notes-toggle { display: inline-flex; align-items: center; gap: 8px; font-size: 12.5px; font-weight: 600; color: #8A4B0F; cursor: pointer; }
.notes-input { width: 100%; border: 1px solid #EFE3CE; border-radius: 10px; background: #FFFDF9; padding: 9px 11px; resize: vertical; outline: none; font-size: 13.5px; line-height: 1.65; color: #4A3520; min-height: 68px; }
.notes-input:focus { border-color: #E8B878; box-shadow: 0 0 0 3px rgba(224, 123, 26, .1); }
.notes-input::placeholder { color: #B99A76; }
.notes-tip { font-size: 11.5px; color: #A07A4E; line-height: 1.5; }

@media (max-width: 1180px) {
  .edit-layout { grid-template-columns: 1fr; }
  .stmt-card { position: static; max-height: none; }
  .stmt-body { max-height: 520px; }
}
@media (max-width: 640px) {
  .cx-grid, .sample-grid { grid-template-columns: 1fr; }
  .sol-body { padding: 14px; }
  .sub-actions { width: 100%; flex-wrap: wrap; gap: 8px; }
  .saved-tip { width: 100%; margin-right: 0; }
}
</style>