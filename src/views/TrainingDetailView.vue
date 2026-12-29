<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Icon from '../components/Icon.vue'
import Modal from '../components/Modal.vue'
import PassPill from '../components/PassPill.vue'
import { renderMarkdown } from '../lib/markdown.js'
import { state, solutionsByProblem, setSelected, toast } from '../lib/store'
import { importProblemFromOj, fetchProblemStatus } from '../lib/api'
import { passMetaOf } from '../lib/problemStatus'
import { exportPackage } from '../lib/package'
import { downloadBlob, diffBadgeClass } from '../lib/utils'
import {
  ojAuth, loadOjAuth, fetchTraining, registerTraining, fetchTrainingProblems,
  trainingAuthInfo, fmtFullDateTime
} from '../lib/teams.js'

const route = useRoute()
const router = useRouter()
const gid = computed(() => String(route.params.gid || ''))
const tid = computed(() => String(route.params.tid || ''))

const loading = ref(true)
const error = ref('')
const training = ref(null)
const hasAccess = ref(false)
const problemsLoaded = ref(false)
const problemsLoading = ref(false)
const problemsError = ref('')

const password = ref('')
const showPassword = ref(false)
const showPasswordModal = ref(false)
const pwInput = ref(null)
const gateLoading = ref(false)
const gateError = ref('')

const problems = ref([])
const selected = ref([])
const descExpanded = ref(false)
const passMap = ref({})
const statusLoaded = ref(false)
const statusFailed = ref(false)
let statusSeq = 0

function passMetaForRow(row) {
  return passMetaOf(passMap.value, row?.ojId, { loaded: statusLoaded.value, failed: statusFailed.value })
}

async function loadProblemStatus(targetRows) {
  const seq = ++statusSeq
  statusLoaded.value = false
  statusFailed.value = false
  const ojIds = [...new Set((targetRows || []).map((r) => r.ojId).filter(Boolean))]
  if (!ojIds.length) {
    passMap.value = {}
    statusLoaded.value = true
    return
  }
  const groupId = Number(training.value?.gid || gid.value) || 0
  try {
    const data = await fetchProblemStatus({ gid: groupId, ojIds })
    if (seq !== statusSeq) return
    passMap.value = { ...(data.statuses || {}) }
    statusLoaded.value = true
  } catch (e) {
    if (seq !== statusSeq) return
    if (e?.code === 'NEED_LOGIN') return
    passMap.value = {}
    statusLoaded.value = true
    statusFailed.value = true
  }
}

const showExport = ref(false)
const exporting = ref('') // '' | 'pdf' | 'zip'
const exportError = ref('')
const writingId = ref('')
const aiPreparing = ref(false)

const authInfo = computed(() => trainingAuthInfo(training.value?.auth))
const ojTrainingUrl = computed(() => `https://code.xdf.cn/oj/training/${tid.value}/`)
const descHtml = computed(() => {
  if (!training.value?.description) return ''
  try { return renderMarkdown(String(training.value.description)) } catch { return '' }
})
const descLong = computed(() => String(training.value?.description || '').length > 360)

function ojProblemUrl(row) {
  return `https://code.xdf.cn/oj/training/${tid.value}/problem/${encodeURIComponent(row.problemId)}/`
}

const rows = computed(() => {
  const localByOj = new Map()
  for (const p of state.problems) {
    if (p.ojId) localByOj.set(String(p.ojId).toUpperCase(), p)
  }
  const solMap = solutionsByProblem.value
  return problems.value.map((p, i) => {
    const ojId = String(p.problemId || '').trim().toUpperCase()
    const local = localByOj.get(ojId) || null
    const sols = local ? (solMap.get(local.id) || []) : []
    return { ...p, index: i + 1, key: ojId, ojId, localId: local?.id || '', solutionCount: sols.length }
  })
})

const selectedRows = computed(() => rows.value.filter((r) => selected.value.includes(r.key)))
const solvedSelectedCount = computed(() => selectedRows.value.filter((r) => r.solutionCount > 0).length)
const unsolvedSelectedCount = computed(() => selectedRows.value.length - solvedSelectedCount.value)
const allSelected = computed(() => rows.value.length > 0 && rows.value.every((r) => selected.value.includes(r.key)))
const someSelected = computed(() => selected.value.length > 0 && !allSelected.value)
const problemCountShown = computed(() => (problemsLoaded.value ? rows.value.length : (training.value?.problemCount ?? 0)))
const authorName = computed(() => {
  const t = training.value
  if (!t) return '—'
  if (t.nickname) return t.nickname
  const mine = ojAuth.user
  if (mine && (t.author === mine.username || t.username === mine.username || t.author === mine.nickname)) return mine.nickname || mine.realname || t.author
  return t.username || t.author || '—'
})

function isSel(key) {
  return selected.value.includes(key)
}
function toggleSel(key) {
  selected.value = isSel(key) ? selected.value.filter((k) => k !== key) : [...selected.value, key]
}
function toggleAll() {
  selected.value = allSelected.value ? [] : rows.value.map((r) => r.key)
}
function clearSelection() {
  selected.value = []
}

async function loadProblems() {
  problemsLoading.value = true
  problemsError.value = ''
  try {
    const r = await fetchTrainingProblems(tid.value)
    problems.value = r.records || []
    if (r.training) training.value = { ...(training.value || {}), ...r.training }
    hasAccess.value = true
    problemsLoaded.value = true
    selected.value = selected.value.filter((k) => problems.value.some((p) => String(p.problemId || '').toUpperCase() === k))
    loadProblemStatus(rows.value)
  } catch (e) {
    if (e.code === 'NEED_LOGIN') return
    if (e.code === 'TRAINING_LOCKED') {
      hasAccess.value = false
      problemsLoaded.value = false
      gateError.value = e.message || '该训练已加密，请输入团队训练密码'
      showPasswordModal.value = true
    } else {
      problemsError.value = e.message || '读取训练题目失败'
    }
  } finally {
    problemsLoading.value = false
  }
}

async function loadTraining() {
  loading.value = true
  error.value = ''
  training.value = null
  problems.value = []
  problemsLoaded.value = false
  passMap.value = {}
  statusLoaded.value = false
  statusFailed.value = false
  statusSeq++
  hasAccess.value = false
  selected.value = []
  gateError.value = ''
  problemsError.value = ''
  descExpanded.value = false
  showPasswordModal.value = false
  password.value = ''
  showPassword.value = false
  try {
    const r = await fetchTraining(tid.value)
    training.value = r.training
    hasAccess.value = !!r.access
    if (hasAccess.value) await loadProblems()
    else showPasswordModal.value = true
  } catch (e) {
    if (e.code !== 'NEED_LOGIN') error.value = e.message || '读取训练信息失败'
  } finally {
    loading.value = false
  }
}

function focusPasswordInput() {
  nextTick(() => {
    const el = pwInput.value
    if (!el) return
    el.focus()
    try { el.select() } catch { /* ignore */ }
  })
}

function openPasswordModal() {
  gateError.value = ''
  showPasswordModal.value = true
}

function onPasswordModalClose() {
  if (gateLoading.value) return
  gateError.value = ''
  password.value = ''
  showPassword.value = false
}
function closePasswordModal() {
  if (gateLoading.value) return
  showPasswordModal.value = false
  onPasswordModalClose()
}
function onPwMask(e) {
  if (e.target === e.currentTarget) closePasswordModal()
}

watch(showPasswordModal, (v) => {
  if (v) focusPasswordInput()
})

async function submitPassword() {
  if (gateLoading.value) return
  const pw = password.value.trim()
  if (!pw) {
    gateError.value = '请输入团队训练密码'
    focusPasswordInput()
    return
  }
  gateLoading.value = true
  gateError.value = ''
  try {
    await registerTraining(tid.value, pw)
    password.value = ''
    showPassword.value = false
    showPasswordModal.value = false
    hasAccess.value = true
    toast('已解锁训练')
    await loadProblems()
  } catch (e) {
    if (e.code !== 'NEED_LOGIN') {
      gateError.value = e.message || '训练密码验证失败，请重试'
      focusPasswordInput()
    }
  } finally {
    gateLoading.value = false
  }
}

function goBack() {
  if (gid.value) router.push({ name: 'teamDetail', params: { gid: gid.value }, query: { tab: 'trainings' } })
  else router.push({ name: 'teams' })
}
function goTeams() {
  router.push({ name: 'teams' })
}

async function openEdit(row) {
  if (writingId.value) return
  writingId.value = row.ojId
  try {
    let id = row.localId
    if (!id) {
      const res = await importProblemFromOj(row.ojId)
      id = res?.problem?.id || ''
    }
    if (!id) throw new Error(`无法在本地题库登记题号 ${row.ojId}`)
    router.push({ name: 'edit', params: { id } })
  } catch (e) {
    toast(e.message || '打开题解编辑页失败', 'error')
  } finally {
    writingId.value = ''
  }
}

async function ensureLocalProblems(targetRows = selectedRows.value) {
  const ids = []
  for (const row of targetRows) {
    if (row.localId) {
      ids.push(row.localId)
      continue
    }
    const res = await importProblemFromOj(row.ojId)
    if (res?.problem?.id) ids.push(res.problem.id)
  }
  return ids
}

async function goAi() {
  if (aiPreparing.value || !unsolvedSelectedCount.value) return
  aiPreparing.value = true
  exportError.value = ''
  try {
    const targetRows = selectedRows.value.filter((r) => !r.solutionCount)
    const ids = await ensureLocalProblems(targetRows)
    if (!ids.length) throw new Error('已选题目没有匹配到本地题号，无法带入 AI 生成')
    setSelected(ids)
    showExport.value = false
    toast(`已选 ${ids.length} 道未写题解题目，进入 AI 生成`)
    const query = { from: 'training', tid: tid.value }
    const groupId = Number(training.value?.gid || gid.value) || 0
    if (groupId) query.gid = String(groupId)
    if (training.value?.title) query.tname = String(training.value.title)
    router.push({ name: 'ai', query })
  } catch (e) {
    toast(e.message || '打开 AI 生成失败', 'error')
  } finally {
    aiPreparing.value = ''
  }
}

function openExport() {
  if (!selectedRows.value.length) return
  exportError.value = ''
  showExport.value = true
}

async function exportToPdf() {
  if (exporting.value) return
  exporting.value = 'pdf'
  exportError.value = ''
  try {
    const ids = await ensureLocalProblems()
    if (!ids.length) throw new Error('已选题目没有匹配到本地题号，无法导出')
    setSelected(ids)
    showExport.value = false
    toast(`已选 ${ids.length} 题，进入导出中心`)
    const title = String(training.value?.title || '').trim()
    router.push({ name: 'export', query: title ? { from: 'training', title } : {} })
  } catch (e) {
    exportError.value = e.message || '准备导出 PDF 失败'
  } finally {
    exporting.value = ''
  }
}

async function exportZip() {
  if (exporting.value || solvedSelectedCount.value === 0) return
  exporting.value = 'zip'
  exportError.value = ''
  try {
    const ids = await ensureLocalProblems()
    if (!ids.length) throw new Error('已选题目没有匹配到本地题号，无法导出')
    const { blob, filename, manifest } = await exportPackage({
      scope: 'selected',
      problemIds: ids,
      include: { assets: true, notes: true }
    })
    downloadBlob(blob, filename)
    showExport.value = false
    toast(`已导出题解数据包 ${filename}`)
  } catch (e) {
    exportError.value = e.message || '导出题解数据包失败'
  } finally {
    exporting.value = ''
  }
}

onMounted(async () => {
  if (!ojAuth.loaded) {
    try { await loadOjAuth() } catch { /* ignore */ }
  }
  if (ojAuth.loggedIn) loadTraining()
  else loading.value = false
})

watch(() => ojAuth.loggedIn, (v) => {
  if (v && !training.value && !loading.value) loadTraining()
})

watch(tid, (v, old) => {
  if (v && v !== old && ojAuth.loggedIn) loadTraining()
})
</script>

<template>
  <div class="page tk-page">
    <div class="td-top">
      <button class="td-back" type="button" @click="goBack"><Icon name="chevron-left" :size="17" /> 返回团队训练</button>
      <a v-if="training" class="tm-btn tm-btn-soft" :href="ojTrainingUrl" target="_blank" rel="noopener">
        <Icon name="external" :size="14" /> 在 XDFOJ 打开训练
      </a>
    </div>

    <div v-if="!ojAuth.loaded" class="card td-state"><span class="spin"></span> 正在检查教师登录态…</div>

    <div v-else-if="!ojAuth.loggedIn" class="card td-state td-login-gate">
      <div class="td-gate-icon"><Icon name="users" :size="26" /></div>
      <h3>需要教师登录</h3>
      <p>{{ ojAuth.error || '教师登录已失效或尚未登录' }}</p>
      <button class="tm-btn tm-btn-primary" type="button" @click="goTeams">去教师登录</button>
    </div>

    <div v-else-if="loading" class="card td-state"><span class="spin"></span> 正在读取训练…</div>

    <div v-else-if="error" class="card td-state td-login-gate">
      <div class="td-gate-icon err"><Icon name="alert-circle" :size="26" /></div>
      <h3>读取训练失败</h3>
      <p>{{ error }}</p>
      <div class="row" style="gap: 8px">
        <button class="tm-btn tm-btn-primary" type="button" @click="loadTraining">重试</button>
        <button class="tm-btn" type="button" @click="goBack">返回团队训练</button>
      </div>
    </div>

    <template v-else-if="training">
      <!-- 训练头部 -->
      <div class="card tk-hero">
        <div class="tk-hero-main">
          <div class="tk-hero-icon" :class="'ic-' + training.auth"><Icon name="list" :size="27" /></div>
          <div class="tk-hero-text">
            <div class="tk-title-row">
              <h1>{{ training.title || '未命名训练' }}</h1>
              <span class="tk-auth" :class="authInfo.cls">{{ authInfo.label }}</span>
              <span v-if="training.categoryName" class="tk-cat">{{ training.categoryName }}</span>
            </div>
            <div class="tk-under">
              <span>训练 #{{ training.id }}</span>
              <span v-if="gid || training.gid">团队 #{{ gid || training.gid }}</span>
              <span><Icon name="user" :size="13" /> {{ authorName }}</span>
              <span v-if="training.gmtModified"><Icon name="clock" :size="13" /> 更新 {{ fmtFullDateTime(training.gmtModified) }}</span>
            </div>
          </div>
          <div class="tk-hero-stats">
            <div><b>{{ problemCountShown }}</b><span>题目</span></div>
            <div><b>{{ training.acCount ?? 0 }}</b><span>完成人次</span></div>
          </div>
        </div>
      </div>

      <!-- 未解锁：锁定占位页（密码在弹窗中输入） -->
      <div v-if="!hasAccess" class="card tk-locked">
        <div class="tk-gate-icon"><Icon name="lock" :size="28" /></div>
        <h2>该训练已加密</h2>
        <p class="tk-locked-sub">「{{ training.title }}」是{{ authInfo.label }}，输入密码后查看简介与题目</p>
        <button class="tm-btn tm-btn-primary tk-locked-btn" type="button" @click="openPasswordModal">
          <Icon name="lock" :size="15" /> 输入训练密码
        </button>
        <div class="tk-gate-hint tk-locked-hint">
          <Icon name="info" :size="15" />
          <span>验证后记住权限，下次不用再输</span>
        </div>
      </div>

      <!-- 已解锁：简介 + 题目 -->
      <template v-else>
        <div v-if="training.description" class="card tk-desc-card">
          <div class="tk-card-head"><Icon name="book-open" :size="16" /> 训练简介</div>
          <div class="tk-desc-wrap" :class="{ collapsed: descLong && !descExpanded }">
            <div class="tk-md" v-html="descHtml"></div>
          </div>
          <button v-if="descLong" class="tk-desc-toggle" type="button" @click="descExpanded = !descExpanded">
            {{ descExpanded ? '收起简介' : '展开简介' }}
            <Icon name="chevron-down" :size="14" :style="descExpanded ? 'transform: rotate(180deg)' : ''" />
          </button>
        </div>

        <div class="card tk-panel">
          <div class="tk-toolbar">
            <div>
              <div class="tk-panel-title"><Icon name="code" :size="17" /> 训练题目 <em>{{ rows.length }}</em></div>
              <div class="tk-panel-sub">勾选后可 AI 生成或导出题解文件</div>
            </div>
            <div class="tk-actions">
              <button class="tm-btn tm-btn-soft tk-export-btn" type="button" :disabled="!unsolvedSelectedCount || problemsLoading || !!exporting || !!writingId || aiPreparing" @click="goAi">
                <span v-if="aiPreparing" class="spin"></span><Icon v-else name="sparkles" :size="15" /> AI 生成
              </button>
              <button class="tm-btn tm-btn-primary tk-export-btn" type="button" :disabled="!selected.length || problemsLoading" @click="openExport">
                <Icon name="download" :size="15" /> 导出题解文件
                <span v-if="selected.length" class="tk-btn-count">{{ selected.length }}</span>
              </button>
            </div>
          </div>

          <div v-if="problemsLoading" class="td-state tk-inner-state"><span class="spin"></span> 正在读取题目…</div>

          <div v-else-if="problemsError" class="tk-inline-err">
            <Icon name="alert-circle" :size="16" /> {{ problemsError }}
            <button class="tk-link-btn" type="button" @click="loadProblems">重试</button>
          </div>

          <div v-else-if="!rows.length" class="td-empty-block">
            <div class="td-empty-icon"><Icon name="code" :size="24" /></div>
            <h3>暂无题目</h3>
            <p>稍后刷新，或到新东方 OJ 查看。</p>
          </div>

          <template v-else>
            <div class="tk-table-wrap">
              <table class="tk-table">
                <thead>
                  <tr>
                    <th class="tk-col-ck">
                      <button class="tk-ck" :class="{ on: allSelected, part: someSelected }" type="button" :aria-label="allSelected ? '取消全选' : '全选题目'" @click="toggleAll">
                        <Icon v-if="allSelected" name="check" :size="13" />
                        <span v-else-if="someSelected" class="tk-ck-dash"></span>
                      </button>
                    </th>
                    <th class="tk-col-index">序号</th>
                    <th class="tk-col-pid">题号</th>
                    <th>题目</th>
                    <th class="tk-col-status">状态</th>
                    <th class="tk-col-diff">难度</th>
                    <th class="tk-col-tags">标签</th>
                    <th class="tk-col-sol">题解</th>
                    <th class="tk-col-act">操作</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="r in rows" :key="r.key" :class="{ sel: isSel(r.key) }">
                    <td class="tk-col-ck">
                      <button class="tk-ck" :class="{ on: isSel(r.key) }" type="button" :aria-label="'选择 ' + r.problemId" @click="toggleSel(r.key)">
                        <Icon v-if="isSel(r.key)" name="check" :size="13" />
                      </button>
                    </td>
                    <td class="tk-order">{{ r.index }}</td>
                    <td><span class="td-pid">{{ r.problemId }}</span></td>
                    <td><div class="tk-ptitle">{{ r.title || '未命名题目' }}</div></td>
                    <td class="tk-col-status"><PassPill :meta="passMetaForRow(r)" /></td>
                    <td>
                      <span v-if="r.difficulty" class="badge" :class="diffBadgeClass(r.difficulty)">{{ r.difficulty }}</span>
                      <span v-else class="td-dash">—</span>
                    </td>
                    <td>
                      <span v-if="r.tags && r.tags.length" class="td-tags" :title="r.tags.join('、')">
                        <span v-for="tag in r.tags.slice(0, 3)" :key="tag" class="td-tag">{{ tag }}</span>
                        <span v-if="r.tags.length > 3" class="td-tag">+{{ r.tags.length - 3 }}</span>
                      </span>
                      <span v-else class="td-dash">—</span>
                    </td>
                    <td>
                      <span class="tk-sol-tag" :class="r.solutionCount ? 'has' : 'none'">
                        <template v-if="r.solutionCount">已写 {{ r.solutionCount }} 个解法</template>
                        <template v-else>未写</template>
                      </span>
                    </td>
                    <td class="tk-col-act">
                      <div class="tk-row-actions">
                        <button class="tk-link-btn" type="button" :disabled="writingId === r.ojId" @click="openEdit(r)">
                          {{ writingId === r.ojId ? '打开中…' : (r.solutionCount ? '编辑题解' : '写题解') }}
                        </button>
                        <a class="td-ext" :href="ojProblemUrl(r)" target="_blank" rel="noopener" title="在新东方 OJ 打开题目">OJ <Icon name="external" :size="12" /></a>
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div class="tk-foot">
              <span>共 {{ rows.length }} 题</span>
              <span v-if="selected.length">已选 <b>{{ selected.length }}</b> 题 · 已有题解 <b>{{ solvedSelectedCount }}</b><template v-if="unsolvedSelectedCount"> · 未写 {{ unsolvedSelectedCount }}</template></span>
              <span v-else>勾选题目后可 AI 生成或导出题解文件</span>
            </div>
          </template>
        </div>
      </template>
    </template>

    <!-- 团队训练密码弹窗 -->
    <Teleport to="body">
      <div v-if="showPasswordModal" class="modal-mask" @mousedown="onPwMask">
        <div class="pw-modal" role="dialog" aria-modal="true" aria-labelledby="pw-modal-title">
          <button class="pw-close" type="button" aria-label="关闭" :disabled="gateLoading" @click="closePasswordModal">
            <Icon name="x" :size="18" />
          </button>
          <div class="pw-icon"><Icon name="lock" :size="23" /></div>
          <h3 id="pw-modal-title" class="pw-title">输入训练密码</h3>
          <p class="pw-sub">输入教练给的密码</p>
          <form class="pw-form" @submit.prevent="submitPassword">
            <div class="pw-field" :class="{ err: !!gateError }">
              <Icon name="lock" :size="18" />
              <input
                ref="pwInput"
                v-model="password"
                :type="showPassword ? 'text' : 'password'"
                name="training-password"
                placeholder="输入训练密码"
                autocomplete="off"
                :disabled="gateLoading"
                aria-label="团队训练密码"
              />
              <button type="button" class="pw-eye" tabindex="-1" @click="showPassword = !showPassword">{{ showPassword ? '隐藏' : '显示' }}</button>
            </div>
            <div v-if="gateError" class="pw-err" role="alert"><Icon name="alert-circle" :size="15" /> {{ gateError }}</div>
            <button class="pw-submit" type="submit" :disabled="gateLoading">
              <span v-if="gateLoading" class="spin"></span>
              <span>{{ gateLoading ? '验证中…' : '验证并进入' }}</span>
              <Icon v-if="!gateLoading" name="arrow-right" :size="17" />
            </button>
          </form>
          <p class="pw-hint">验证后记住权限，下次不用再输</p>
        </div>
      </div>
    </Teleport>

    <!-- 导出题解文件弹窗 -->
    <Modal v-model="showExport" title="导出题解文件" :close-on-mask="!exporting">
      <div class="ex-sum">
        <div class="ex-sum-title">已选 {{ selectedRows.length }} 题</div>
        <div class="ex-chips">
          <span v-for="r in selectedRows.slice(0, 6)" :key="r.key" class="ex-chip"><b>{{ r.problemId }}</b> {{ r.title }}</span>
          <span v-if="selectedRows.length > 6" class="ex-chip ex-chip-more">+{{ selectedRows.length - 6 }} 题</span>
        </div>
      </div>
      <div class="ex-options">
        <button class="ex-opt" type="button" :disabled="!!exporting" @click="exportToPdf">
          <div class="ex-opt-icon blue"><Icon name="file-text" :size="22" /></div>
          <div class="ex-opt-text">
            <div class="ex-opt-title">PDF 题解讲义</div>
            <div class="ex-opt-desc">进入导出中心，选内容、排版后导出 PDF</div>
            <div class="ex-opt-note">
              已有题解 {{ solvedSelectedCount }} 道<template v-if="unsolvedSelectedCount">，{{ unsolvedSelectedCount }} 道仅含题面</template>
            </div>
          </div>
          <span v-if="exporting === 'pdf'" class="spin"></span>
          <Icon v-else name="arrow-right" :size="18" class="ex-opt-arrow" />
        </button>
        <button class="ex-opt" type="button" :class="{ disabled: solvedSelectedCount === 0 }" :disabled="!!exporting || solvedSelectedCount === 0" @click="exportZip">
          <div class="ex-opt-icon green"><Icon name="package" :size="22" /></div>
          <div class="ex-opt-text">
            <div class="ex-opt-title">题解数据包（.zip）</div>
            <div class="ex-opt-desc">下载已选题目的题解数据（JSON）</div>
            <div class="ex-opt-note">
              <template v-if="solvedSelectedCount > 0">打包已有题解的 {{ solvedSelectedCount }} 道题<template v-if="unsolvedSelectedCount">；{{ unsolvedSelectedCount }} 道不进包</template></template>
              <template v-else>所选题目暂无题解</template>
            </div>
          </div>
          <span v-if="exporting === 'zip'" class="spin"></span>
          <Icon v-else name="download" :size="18" class="ex-opt-arrow" />
        </button>
      </div>
      <div v-if="exportError" class="ex-err" role="alert"><Icon name="alert-circle" :size="15" /> {{ exportError }}</div>
      <template #footer>
        <button class="btn btn-ghost" type="button" :disabled="!!exporting" @click="showExport = false">取消</button>
      </template>
    </Modal>
  </div>
</template>

<style scoped>
.tk-page { max-width: 1320px; }
.td-top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 14px; gap: 10px; }
.td-back { display: inline-flex; align-items: center; gap: 3px; border: none; background: none; padding: 6px 10px 6px 2px; color: #4c5c76; font-size: 14px; font-weight: 700; cursor: pointer; border-radius: 8px; }
.td-back:hover { color: #2f6bff; }

.tm-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 36px; padding: 0 14px; border-radius: 10px;
  border: 1px solid var(--line, #e3e9f2); background: #fff; color: var(--ink, #17233d); font-weight: 600; font-size: 13.5px;
  cursor: pointer; text-decoration: none; white-space: nowrap; transition: background .15s, border-color .15s;
}
.tm-btn:hover { border-color: #b9c8e2; background: #f7f9fd; }
.tm-btn:disabled { opacity: .5; cursor: not-allowed; }
.tm-btn-primary { background: var(--primary); border-color: var(--primary); color: #fff; }
.tm-btn-primary:hover { background: var(--primary-600); border-color: var(--primary-600); }
.tm-btn-soft { background: var(--primary-50); border-color: transparent; color: var(--primary); }
.tm-btn-soft:hover { background: #E3EBFF; border-color: transparent; }

.td-state { display: flex; align-items: center; justify-content: center; gap: 10px; padding: 80px 24px; color: #68758a; font-size: 14px; border-radius: 18px; }
.td-login-gate { flex-direction: column; text-align: center; gap: 8px; }
.td-gate-icon { width: 60px; height: 60px; border-radius: 18px; background: #eaf1ff; color: #2f6bff; display: flex; align-items: center; justify-content: center; margin-bottom: 4px; }
.td-gate-icon.err { background: #fff0f0; color: #d64545; }
.td-login-gate h3 { margin: 0; font-size: 17px; color: #1e2b43; }
.td-login-gate p { margin: 0 0 12px; font-size: 13.5px; color: #7b8799; }

/* ---------- 训练头部 ---------- */
.tk-hero { border-radius: 18px; border: 1px solid #e7edf5; background: #fff; padding: 20px 22px; margin-bottom: 16px; }
.tk-hero-main { display: flex; align-items: center; gap: 16px; }
.tk-hero-icon { width: 58px; height: 58px; border-radius: 14px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; color: var(--primary); background: var(--primary-50); }
.tk-hero-text { flex: 1; min-width: 0; }
.tk-title-row { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; }
.tk-title-row h1 { margin: 0; font-size: 22px; font-weight: 800; color: #13203a; line-height: 1.35; letter-spacing: .2px; }
.tk-auth { font-size: 12px; font-weight: 700; padding: 3px 9px; border-radius: 7px; white-space: nowrap; }
.tk-auth.t-public { background: #e8f8ef; color: #148a4f; }
.tk-auth.t-protected { background: #fff3e2; color: #c06900; }
.tk-auth.t-private { background: #f0ecff; color: #6747e0; }
.tk-cat { font-size: 12px; font-weight: 700; color: #2f5bc2; background: #eaf1ff; border-radius: 7px; padding: 3px 9px; white-space: nowrap; }
.tk-under { margin-top: 7px; display: flex; gap: 14px; flex-wrap: wrap; font-size: 12.5px; color: #8491a5; }
.tk-under span { display: inline-flex; align-items: center; gap: 4px; }
.tk-hero-stats { display: flex; gap: 8px; flex-shrink: 0; }
.tk-hero-stats > div { min-width: 72px; padding: 10px 14px; border-radius: 12px; background: #f7f9fd; text-align: center; }
.tk-hero-stats b { display: block; font-size: 20px; font-weight: 800; color: #1c2c47; line-height: 1.15; font-variant-numeric: tabular-nums; }
.tk-hero-stats span { font-size: 11.5px; color: #8b97a9; }

/* ---------- 未解锁占位与训练密码弹窗 ---------- */
.tk-locked { max-width: 560px; margin: 34px auto 0; padding: 34px 36px 30px; border-radius: 22px; border: 1px solid #e7edf5; background: #fff; text-align: center; }
.tk-gate-icon { width: 64px; height: 64px; border-radius: 20px; margin: 0 auto 16px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; color: var(--primary); background: var(--primary-50); }
.tk-locked h2 { margin: 0 0 8px; font-size: 20px; font-weight: 800; color: #17233d; }
.tk-locked-sub { margin: 0 auto 22px; font-size: 13.5px; line-height: 1.75; color: #6e7d93; max-width: 440px; }
.tk-locked-btn { height: 42px; padding: 0 20px; font-size: 14px; border-radius: 11px; }
.tk-locked-hint { max-width: 460px; margin-left: auto; margin-right: auto; }
.tk-gate-hint { display: flex; align-items: flex-start; gap: 7px; text-align: left; padding: 10px 12px; border-radius: 10px; background: #f6f9ff; color: #7688a3; font-size: 12px; line-height: 1.65; }
.tk-gate-hint :deep(svg) { flex-shrink: 0; margin-top: 2px; color: #6f8fd8; }
.pw-modal { position: relative; width: min(440px, 100%); box-sizing: border-box; padding: 28px 32px 24px; border-radius: 22px; background: #fff; box-shadow: 0 24px 64px rgba(15, 23, 42, .22); animation: modal-in .18s ease-out; }
.pw-close { position: absolute; top: 18px; right: 18px; width: 32px; height: 32px; border: none; border-radius: 10px; background: #f4f6fa; color: #7a879b; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; transition: background .15s, color .15s; }
.pw-close:hover { background: #ebeff5; color: #3b4a62; }
.pw-close:disabled { opacity: .5; cursor: default; }
.pw-icon { width: 48px; height: 48px; border-radius: 14px; display: flex; align-items: center; justify-content: center; color: var(--primary); background: var(--primary-50, #eef3ff); }
.pw-title { margin: 15px 0 0; font-size: 24px; font-weight: 800; color: #14213d; line-height: 1.3; letter-spacing: .2px; }
.pw-sub { margin: 5px 0 0; font-size: 14px; line-height: 1.55; color: #66758a; }
.pw-form { margin-top: 15px; display: flex; flex-direction: column; gap: 10px; }
.pw-field { display: flex; align-items: center; gap: 9px; height: 50px; padding: 0 13px 0 15px; border-radius: 13px; border: 1.5px solid #d7e1f0; background: #fff; color: #7d8da5; transition: border-color .15s, box-shadow .15s; }
.pw-field:focus-within { border-color: var(--primary); box-shadow: 0 0 0 3px rgba(61, 99, 245, .1); }
.pw-field.err { border-color: #f0a0a0; background: #fffafa; }
.pw-field input { flex: 1; min-width: 0; height: 100%; border: none; outline: none; background: transparent; font-size: 15px; color: #17233d; }
.pw-field input::placeholder { color: #9aa8bb; }
.pw-eye { border: none; background: none; color: #5f6f86; font-size: 13px; font-weight: 700; cursor: pointer; padding: 6px 2px; }
.pw-eye:hover { color: var(--primary); }
.pw-err { display: flex; align-items: center; gap: 6px; margin-top: -2px; color: #c22f2f; font-size: 13px; font-weight: 600; text-align: left; }
.pw-submit { width: 100%; height: 46px; border: none; border-radius: 12px; background: var(--primary); color: #fff; font-size: 15.5px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center; gap: 7px; cursor: pointer; transition: background .15s; }
.pw-submit:hover { background: #3155e8; }
.pw-submit:disabled { opacity: .72; cursor: default; }
.pw-submit .spin { border-color: rgba(255, 255, 255, .35); border-top-color: #fff; }
.pw-hint { margin: 11px 0 0; font-size: 12.5px; line-height: 1.55; color: #96a2b4; }
.tk-gate-hint :deep(svg) { flex-shrink: 0; margin-top: 2px; color: #6f8fd8; }

/* ---------- 简介 ---------- */
.tk-desc-card { border-radius: 18px; padding: 18px 22px; border: 1px solid #e7edf5; background: #fff; margin-bottom: 16px; }
.tk-card-head { display: flex; align-items: center; gap: 7px; font-size: 14px; font-weight: 800; color: #1c2b45; margin-bottom: 10px; }
.tk-card-head :deep(svg) { color: #2f6bff; }
.tk-desc-wrap { position: relative; overflow: hidden; }
.tk-desc-wrap.collapsed { max-height: 190px; }
.tk-desc-wrap.collapsed::after { display: none; }
.tk-desc-toggle { margin-top: 10px; display: inline-flex; align-items: center; gap: 4px; border: none; background: #f2f6ff; color: #2f6bff; font-size: 12.5px; font-weight: 700; padding: 6px 12px; border-radius: 8px; cursor: pointer; }
.tk-desc-toggle:hover { background: #e6efff; }
.tk-md { font-size: 14px; line-height: 1.85; color: #3b4a62; word-break: break-word; overflow-x: auto; }
.tk-md :deep(h1), .tk-md :deep(h2), .tk-md :deep(h3), .tk-md :deep(h4) { color: #17233d; font-weight: 800; margin: 14px 0 8px; line-height: 1.45; }
.tk-md :deep(h1) { font-size: 19px; } .tk-md :deep(h2) { font-size: 17px; } .tk-md :deep(h3) { font-size: 15.5px; }
.tk-md :deep(p) { margin: 0 0 10px; }
.tk-md :deep(ul), .tk-md :deep(ol) { margin: 0 0 10px; padding-left: 22px; }
.tk-md :deep(li) { margin: 3px 0; }
.tk-md :deep(a) { color: #2f6bff; }
.tk-md :deep(img) { max-width: 100%; border-radius: 8px; }
.tk-md :deep(blockquote) { margin: 0 0 10px; padding: 8px 14px; border-left: 3px solid #9dbdff; background: #f6f9ff; color: #4c5f80; border-radius: 0 8px 8px 0; }
.tk-md :deep(code) { background: #f2f5fb; border-radius: 5px; padding: 1px 5px; font-size: 12.5px; color: #354a70; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
.tk-md :deep(pre) { background: #0f172a; color: #e2e8f0; padding: 14px 16px; border-radius: 10px; overflow-x: auto; }
.tk-md :deep(pre code) { background: transparent; color: inherit; padding: 0; }
.tk-md :deep(table) { border-collapse: collapse; width: 100%; margin: 0 0 12px; font-size: 13px; }
.tk-md :deep(th), .tk-md :deep(td) { border: 1px solid #e3e9f2; padding: 7px 10px; text-align: left; }
.tk-md :deep(th) { background: #f5f8fd; }

/* ---------- 题目面板 ---------- */
.tk-panel { border-radius: 18px; padding: 18px 20px 14px; border: 1px solid #e7edf5; background: #fff; }
.tk-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 14px; margin-bottom: 14px; }
.tk-panel-title { display: flex; align-items: center; gap: 7px; font-size: 15px; font-weight: 800; color: #1c2b45; }
.tk-panel-title :deep(svg) { color: #2f6bff; }
.tk-panel-title em { font-style: normal; font-size: 11.5px; font-weight: 700; min-width: 22px; height: 19px; padding: 0 6px; border-radius: 10px; background: #e7efff; color: #2f6bff; display: inline-flex; align-items: center; justify-content: center; }
.tk-panel-sub { margin-top: 4px; font-size: 12.5px; color: #8b97a9; }
.tk-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.tk-export-btn { height: 39px; padding: 0 16px; font-size: 13.5px; flex-shrink: 0; }
.tk-btn-count { min-width: 20px; height: 19px; padding: 0 6px; border-radius: 10px; background: rgba(255, 255, 255, .24); color: #fff; font-size: 11.5px; font-weight: 800; display: inline-flex; align-items: center; justify-content: center; }

.tk-inner-state { padding: 46px 20px; font-size: 13.5px; }
.tk-inline-err { display: flex; align-items: center; gap: 8px; padding: 14px 16px; border-radius: 11px; background: #fff5f5; border: 1px solid #ffdada; color: #c22f2f; font-size: 13px; margin-bottom: 10px; }
.td-empty-block { text-align: center; padding: 42px 16px; }
.td-empty-icon { width: 54px; height: 54px; border-radius: 16px; background: #eef3fb; color: #6e8bbf; display: flex; align-items: center; justify-content: center; margin: 0 auto 12px; }
.td-empty-block h3 { margin: 0 0 5px; font-size: 15px; color: #26344d; }
.td-empty-block p { margin: 0; font-size: 13px; color: #8793a6; }

.tk-table-wrap { overflow-x: auto; border: 1px solid #edf1f7; border-radius: 13px; }
.tk-table { width: 100%; border-collapse: collapse; min-width: 980px; }
.tk-table th { text-align: left; padding: 10px 12px; font-size: 12px; font-weight: 700; color: #7c8aa0; border-bottom: 1px solid #e9eef6; background: #f8fafd; white-space: nowrap; }
.tk-table td { padding: 11px 12px; border-bottom: 1px solid #f0f3f8; font-size: 13px; vertical-align: middle; }
.tk-table tbody tr:last-child td { border-bottom: none; }
.tk-table tbody tr:hover td { background: #fafcff; }
.tk-table tbody tr.sel td { background: #f3f7ff; }
.tk-table tbody tr.sel:hover td { background: #edf3ff; }
.tk-col-ck { width: 46px; text-align: center !important; }
.tk-col-index { width: 56px; }
.tk-col-pid { width: 140px; }
.tk-col-status { width: 96px; }
.tk-col-diff { width: 104px; }
.tk-col-tags { width: 230px; }
.tk-col-sol { width: 128px; }
.tk-col-act { width: 150px; }
.tk-order { color: #93a0b4; font-variant-numeric: tabular-nums; }
.tk-ptitle { font-weight: 600; color: #22304a; line-height: 1.5; }
.tk-sol-tag { display: inline-flex; align-items: center; padding: 3px 8px; border-radius: 7px; font-size: 11.5px; font-weight: 700; white-space: nowrap; }
.tk-sol-tag.has { background: #e8f8ef; color: #148a4f; }
.tk-sol-tag.none { background: #f1f4fa; color: #8c99ac; }
.tk-row-actions { display: inline-flex; align-items: center; gap: 11px; white-space: nowrap; }
.tk-link-btn { border: none; background: none; padding: 0; color: #2f6bff; font-size: 12.5px; font-weight: 700; cursor: pointer; }
.tk-link-btn:hover { text-decoration: underline; }
.tk-link-btn:disabled { opacity: .55; cursor: default; text-decoration: none; }
.td-ext { display: inline-flex; align-items: center; gap: 2px; color: #5c6e8a; font-size: 12.5px; font-weight: 600; text-decoration: none; white-space: nowrap; }
.td-ext:hover { color: #2f6bff; }
.td-pid { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12.5px; font-weight: 700; color: #2f5bc2; background: #edf3ff; border-radius: 6px; padding: 2px 7px; white-space: nowrap; }
.td-tags { display: inline-flex; gap: 5px; flex-wrap: wrap; }
.td-tag { font-size: 11.5px; color: #5c6e8a; background: #f1f4fa; border-radius: 5px; padding: 1px 6px; white-space: nowrap; }
.td-dash { color: #b6c0cf; }

.tk-ck { width: 19px; height: 19px; border-radius: 6px; border: 1.5px solid #c7d3e5; background: #fff; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; padding: 0; color: #fff; vertical-align: middle; transition: all .12s; }
.tk-ck:hover { border-color: #2f6bff; }
.tk-ck.on, .tk-ck.part { background: #2f6bff; border-color: #2f6bff; }
.tk-ck-dash { width: 9px; height: 2px; border-radius: 1px; background: #fff; display: block; }

.tk-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding-top: 12px; font-size: 12.5px; color: #8793a6; }
.tk-foot b { color: #2f5bc2; font-weight: 800; }

/* ---------- 导出弹窗 ---------- */
.ex-sum { padding: 12px 14px; border-radius: 12px; background: #f7f9fd; margin-bottom: 14px; }
.ex-sum-title { font-size: 13px; font-weight: 800; color: #26344d; margin-bottom: 8px; }
.ex-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.ex-chip { font-size: 12px; color: #4b5d79; background: #fff; border: 1px solid #e5ecf6; border-radius: 7px; padding: 3px 8px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ex-chip b { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; color: #2f5bc2; margin-right: 4px; }
.ex-chip-more { color: #7f8ea5; }
.ex-options { display: flex; flex-direction: column; gap: 10px; }
.ex-opt { display: flex; align-items: center; gap: 13px; width: 100%; text-align: left; padding: 14px 15px; border-radius: 13px; border: 1.5px solid #e4ebf5; background: #fff; cursor: pointer; transition: border-color .15s, background .15s; }
.ex-opt:hover:not(:disabled) { border-color: #a9c4ff; background: #fafcff; }
.ex-opt:disabled { cursor: not-allowed; }
.ex-opt.disabled { opacity: .6; background: #fafbfd; }
.ex-opt-icon { width: 44px; height: 44px; border-radius: 12px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; }
.ex-opt-icon.blue { background: var(--primary-50); color: var(--primary); }
.ex-opt-icon.green { background: #EAF6EF; color: #1D8A5B; }
.ex-opt-text { flex: 1; min-width: 0; }
.ex-opt-title { display: flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 800; color: #1c2b45; margin-bottom: 3px; }
.ex-opt-desc { font-size: 12.5px; line-height: 1.6; color: #6c7b92; margin-bottom: 4px; }
.ex-opt-note { font-size: 12px; color: #8a97aa; }
.ex-opt-arrow { color: #9aabc2; flex-shrink: 0; }
.ex-err { margin-top: 12px; display: flex; align-items: center; gap: 6px; padding: 9px 12px; border-radius: 9px; background: #fff1f1; border: 1px solid #ffd2d2; color: #c22f2f; font-size: 12.5px; font-weight: 600; }

@media (max-width: 900px) {
  .tk-hero-stats { display: none; }
  .tk-toolbar { flex-direction: column; align-items: stretch; }
  .tk-actions { align-self: flex-start; flex-wrap: wrap; }
  .tk-export-btn { align-self: flex-start; }
  .tk-locked { padding: 26px 20px 24px; margin-top: 12px; }
}
@media (max-width: 760px) {
  .tk-hero-main { align-items: flex-start; }
  .tk-hero-icon { width: 48px; height: 48px; border-radius: 13px; }
  .tk-title-row h1 { font-size: 18px; }
  .pw-modal { padding: 24px 22px 22px; border-radius: 20px; }
  .pw-close { top: 14px; right: 14px; }
  .pw-title { font-size: 22px; }
}
</style>