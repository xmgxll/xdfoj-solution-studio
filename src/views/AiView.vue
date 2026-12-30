<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import Icon from '../components/Icon.vue'
import Modal from '../components/Modal.vue'
import { state, reloadState, setSelected, clearSelection, catalogOf, stmtKey, toast } from '../lib/store'
import { importProblemFromOj, ensureCatalog } from '../lib/api'
import {
  getAiSettings, saveAiSettings, testAiProvider, listAiProviderModels, listAiTasks, createAiTask,
  aiTaskAction, retryAiItem, adoptAiItem, deleteAiTask
} from '../lib/ai'

const tab = ref('batch')
const route = useRoute()
const trainingContext = computed(() => {
  const tid = Number(route.query.tid) || 0
  const gid = Number(route.query.gid) || 0
  if (!tid && !gid) return null
  return { tid, gid, title: String(route.query.tname || '').trim() }
})

/* ---------------- 选题 ---------------- */
const addOjId = ref('')
const addingOj = ref(false)
const pickHint = ref('')

function problemTitle(problemId) {
  const p = state.problems.find((x) => x.id === problemId)
  if (!p) return ''
  return catalogOf(p)?.title || state.statements[stmtKey(p.ojId)]?.data?.title || ''
}
const selectedProblems = computed(() => state.selectedIds
  .map((id) => {
    const p = state.problems.find((x) => x.id === id)
    return p ? { id: p.id, ojId: p.ojId || '', title: problemTitle(p.id) } : null
  })
  .filter(Boolean))

function removePicked(id) {
  setSelected(state.selectedIds.filter((x) => x !== id))
}
function clearPickedAll() {
  const prevIds = selectedProblems.value.map((p) => p.id)
  if (!prevIds.length) return
  clearSelection()
  pickHint.value = ''
  toast(`已移除 ${prevIds.length} 道题`, 'success', 5000, {
    label: '撤销',
    onClick: () => setSelected([...state.selectedIds, ...prevIds])
  })
}
async function addByOjId() {
  const raw = addOjId.value.trim().toUpperCase()
  if (!raw || addingOj.value) return
  pickHint.value = ''
  const existing = state.problems.find((p) => String(p.ojId || '').toUpperCase() === raw)
  if (existing) {
    if (!state.selectedIds.includes(existing.id)) setSelected([...state.selectedIds, existing.id])
    addOjId.value = ''
    return
  }
  addingOj.value = true
  try {
    const r = await importProblemFromOj(raw)
    if (r?.problem?.id && !state.selectedIds.includes(r.problem.id)) setSelected([...state.selectedIds, r.problem.id])
    addOjId.value = ''
    toast(`已加入 ${raw}`)
  } catch (e) {
    pickHint.value = e.message || '题号不存在或题面拉取失败'
  } finally {
    addingOj.value = false
  }
}

/* ---------------- AI 通道与风格设置 ---------------- */
const providers = ref([])
const styles = ref([])
const activeStyleId = ref('')
const loadingSettings = ref(false)
const savingSettings = ref(false)
const settingsError = ref('')
const activeStyle = computed(() => styles.value.find((s) => s.id === activeStyleId.value) || null)
const enabledProviders = computed(() => providers.value.filter((p) => p.enabled))

const WORKBUDDY_MODELS = [
  { id: 'hy4.1-flash', name: 'Hy4.1 flash', rate: 0 },
  { id: 'hy4.1-flash-paid', name: 'Hy4.1 flash', rate: 0.03 },
  { id: 'glm-5.3-flash', name: 'GLM-5.3-Flash', rate: 0.08 },
  { id: 'space-bunny', name: 'Space-Bunny', rate: 0.08 },
  { id: 'minimax-m3.1-flash', name: 'MiniMax-M3.1-Flash', rate: 0.08 },
  { id: 'kimi-k3.2-flash', name: 'Kimi-K3.2-Flash', rate: 0.10 },
  { id: 'deepseek-v4.1-flash', name: 'DeepSeek-V4.1-Flash', rate: 0.11 },
  { id: 'mimo-v2.6-pro', name: 'Xiaomi MiMo-V2.6-Pro', rate: 0.13 },
  { id: 'fast-model', name: '快速', rate: 0.15 },
  { id: 'hy4std', name: 'Hy4', rate: 0.29 },
  { id: 'step-5', name: 'Step-5', rate: 0.33 },
  { id: 'minimax-m4', name: 'MiniMax-M4', rate: 0.35 },
  { id: 'balanced-model', name: '均衡', rate: 0.50 },
  { id: 'deepseek-v4-pro', name: 'DeepSeek-V4-Pro', rate: 0.51 },
  { id: 'qwen4-max', name: 'Qwen4-Max', rate: 0.53 },
  { id: 'glm-5.4', name: 'GLM-5.4', rate: 0.69 },
  { id: 'glm-5.3', name: 'GLM-5.3', rate: 0.69 },
  { id: 'minimax-m4-highspeed', name: 'MiniMax-M4-Highspeed', rate: 0.70 },
  { id: 'kimi-k2.8-preview', name: 'Kimi-K2.8-Preview', rate: 0.77 },
  { id: 'glm-5.2', name: 'GLM-5.2', rate: 0.79 },
  { id: 'kimi-k3.1-pro', name: 'Kimi-K3.1-Pro', rate: 0.97 },
  { id: 'deep-model', name: '极致', rate: 1.00 },
  { id: 'kimi-k3-1', name: 'Kimi-K3', rate: 1.62 },
]

function creditText(rate) {
  const n = Number(rate)
  return `x${Number.isFinite(n) && n >= 0 ? n.toFixed(2) : '0.00'}`
}
function modelRateText(name, rate) { return `${name || '未填模型'} · 积分 ${creditText(rate)}` }
function formatRateText(v) {
  const n = Number(v)
  return Number.isFinite(n) && n >= 0 ? Math.min(999, Math.round(n * 100) / 100).toFixed(2) : '1.00'
}
function creditClass(rate) {
  const r = Number(rate) || 0
  if (r === 0) return 'b-green'
  return r <= 0.5 ? 'b-blue' : r <= 1 ? 'b-orange' : 'b-red'
}
function isWorkbuddyProvider(p) {
  return p?.type === 'cli' && /workbuddy|codebuddy/i.test([p.name, p.command, ...(p.args || [])].join(' '))
}
function isDoubaoProvider(p) {
  return p?.type === 'cli' && /doubao/i.test([p.name, p.command, ...(p.args || [])].join(' '))
}
function modelFromArgs(args = []) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--model' && args[i + 1]) return args[i + 1]
    if (String(args[i]).startsWith('--model=')) return String(args[i]).slice(8)
  }
  return ''
}
function workbuddyModel(p) {
  if (!isWorkbuddyProvider(p)) return null
  const id = p.model || modelFromArgs(p.args || [])
  const found = WORKBUDDY_MODELS.find((m) => m.id === id)
  if (found) return found
  const rate = Number(p.creditRate)
  return { id: id || 'hy4.1-flash', name: id || 'Hy4.1 flash', rate: Number.isFinite(rate) ? rate : 0 }
}
function setModelArgs(args, modelId, always = false) {
  const out = []
  let hadModel = false
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === '--model') {
      hadModel = true
      if (modelId) out.push('--model', modelId)
      i++
      continue
    }
    if (String(a).startsWith('--model=')) {
      hadModel = true
      if (modelId) out.push('--model=' + modelId)
      continue
    }
    out.push(a)
  }
  if (modelId && !hadModel && always) out.push('--model', modelId)
  return out
}
function providerModelId(p) {
  if (isWorkbuddyProvider(p)) return workbuddyModel(p).id
  return p.model || modelFromArgs(p.args || []) || ''
}
function providerModelName(p) {
  if (isWorkbuddyProvider(p)) return workbuddyModel(p).name
  const id = providerModelId(p)
  return p.modelName || id || '未填模型'
}
function providerRate(p) {
  if (isWorkbuddyProvider(p)) return workbuddyModel(p).rate
  const n = Number(p?.creditRate)
  return Number.isFinite(n) && p?.creditRate !== '' && p?.creditRate !== null && p?.creditRate !== undefined ? n : 1
}
function lineList(v) { return (Array.isArray(v) ? v : []).join('\n') }
function setLines(obj, key, text) { obj[key] = String(text).split(/\r?\n/) }

function applySettings(data = {}) {
  if (Array.isArray(data.providers)) providers.value = data.providers
  if (Array.isArray(data.styles)) styles.value = data.styles
  if (!styles.value.some((s) => s.id === activeStyleId.value)) activeStyleId.value = styles.value[0]?.id || ''
  if (!styles.value.some((s) => s.id === form.styleId)) form.styleId = styles.value[0]?.id || ''
  if (form.providerMode !== 'auto' && !providers.value.some((p) => p.id === form.providerMode && p.enabled)) form.providerMode = 'auto'
}
async function reloadSettings(silent = false) {
  loadingSettings.value = true
  settingsError.value = ''
  try {
    const data = await getAiSettings()
    applySettings(data)
    if (!silent) toast('已还原')
  } catch (e) {
    settingsError.value = e.message || '读取 AI 设置失败'
  } finally {
    loadingSettings.value = false
  }
}
async function persistAll(successMsg = '已保存') {
  savingSettings.value = true
  try {
    const data = await saveAiSettings({ providers: providers.value, styles: styles.value })
    applySettings(data)
    if (successMsg) toast(successMsg)
  } catch (e) {
    toast(e.message || '保存失败', 'error')
    throw e
  } finally {
    savingSettings.value = false
  }
}
async function saveAllSettings() { try { await persistAll('设置已保存') } catch { /* toast 已提示 */ } }

async function toggleProvider(p) {
  p.enabled = !p.enabled
  try { await persistAll(p.enabled ? '已启用通道' : '已停用通道') } catch { p.enabled = !p.enabled }
}
async function deleteProvider(p) {
  if (!window.confirm(`删除通道「${p.name}」？`)) return
  providers.value = providers.value.filter((x) => x.id !== p.id)
  try { await persistAll('已删除通道') } catch { await reloadSettings(true) }
}

const providerModalOpen = ref(false)
const providerForm = ref(blankProvider())
const modalTest = ref({ ok: null, text: '' })
const modalTesting = ref(false)
const testResults = reactive({})
const testingId = ref('')
const doubaoModels = ref([])
const doubaoModelsLoading = ref(false)
const doubaoModelsError = ref('')
let doubaoModelsKey = ''
let doubaoLoadTimer = null
let doubaoLoadSeq = 0
const isWorkbuddyForm = computed(() => providerForm.value.type === 'cli' && /workbuddy|codebuddy/i.test([providerForm.value.name, providerForm.value.command, providerForm.value.argsText].join(' ')))
const isDoubaoForm = computed(() => providerForm.value.type === 'cli' && /doubao/i.test([providerForm.value.name, providerForm.value.command, providerForm.value.argsText].join(' ')))
const isListForm = computed(() => isWorkbuddyForm.value || isDoubaoForm.value)
function workbuddyRateFor(modelId) {
  const m = WORKBUDDY_MODELS.find((x) => x.id === modelId) || WORKBUDDY_MODELS[0]
  return m.rate
}
function workbuddyOptionLabel(m) {
  const dup = WORKBUDDY_MODELS.some((x) => x.id !== m.id && x.name === m.name)
  if (!dup) return m.name
  return `${m.name}（${Number(m.rate) === 0 ? '免费' : 'x' + formatRateText(m.rate)}）`
}
function formRateNumber() {
  const raw = String(providerForm.value.creditRateText ?? '').trim()
  const n = Number(raw)
  return raw !== '' && Number.isFinite(n) && n >= 0 ? Math.min(999, n) : 0
}
const formRateDisplay = computed(() => {
  if (isWorkbuddyForm.value) return formatRateText(workbuddyRateFor(providerForm.value.model))
  if (isDoubaoForm.value) {
    const m = doubaoModels.value.find((x) => x.id === providerForm.value.model)
    if (m) {
      const r = Number(m.rate)
      if (Number.isFinite(r)) return formatRateText(r)
    }
  }
  return formatRateText(formRateNumber())
})
function syncListFormRate() {
  const f = providerForm.value
  let rate = null
  if (isWorkbuddyForm.value) {
    const m = WORKBUDDY_MODELS.find((x) => x.id === f.model) || WORKBUDDY_MODELS[0]
    if (!f.model) f.model = m.id
    rate = m.rate
  } else if (isDoubaoForm.value) {
    const m = doubaoModels.value.find((x) => x.id === f.model)
    if (m) {
      const r = Number(m.rate)
      if (Number.isFinite(r)) rate = r
    }
  }
  if (rate !== null) {
    f.creditRate = rate
    f.creditRateText = formatRateText(rate)
  }
}

function blankProvider() {
  return {
    id: '', name: '', type: 'api', enabled: true, creditRate: 1, creditRateText: '1.00', timeoutSec: 120,
    baseUrl: '', model: '', modelName: '', apiKey: '', hasApiKey: false, apiKeyHint: '', maxTokens: 6144,
    command: '', argsText: '', promptMode: 'stdin', cwd: '', shell: false
  }
}
function doubaoFormKey() {
  const f = providerForm.value
  return [f.name, f.command, f.argsText, f.cwd, f.shell].join('\n')
}
const doubaoLoadKey = computed(() => isDoubaoForm.value ? doubaoFormKey() : '')
async function loadDoubaoModels(force = false) {
  if (!isDoubaoForm.value) return
  const key = doubaoFormKey()
  if (!force && doubaoModelsKey === key && doubaoModels.value.length) return
  const seq = ++doubaoLoadSeq
  const f = providerForm.value
  if (doubaoModelsKey !== key || force) doubaoModels.value = []
  doubaoModelsLoading.value = true
  doubaoModelsError.value = ''
  try {
    const list = await listAiProviderModels({
      id: f.id, name: f.name, type: 'cli', command: f.command,
      args: String(f.argsText || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean),
      cwd: f.cwd, shell: f.shell
    })
    if (seq !== doubaoLoadSeq || doubaoFormKey() !== key) return
    doubaoModels.value = list
    doubaoModelsKey = key
    let match = list.find((m) => m.id === providerForm.value.model)
    if (!match) {
      const byName = list.find((m) => m.name === providerForm.value.model)
      if (byName) { providerForm.value.model = byName.id; match = byName }
    }
    if (!providerForm.value.model) {
      const def = list.find((m) => m.isDefault) || list[0]
      if (def) { providerForm.value.model = def.id; match = def }
    }
    if (match) {
      providerForm.value.modelName = match.name
      const r = Number(match.rate)
      if (Number.isFinite(r)) {
        providerForm.value.creditRate = r
        providerForm.value.creditRateText = formatRateText(r)
      }
    }
  } catch (e) {
    if (seq === doubaoLoadSeq && doubaoFormKey() === key) doubaoModelsError.value = e.message || '读取豆包模型失败'
  } finally {
    if (seq === doubaoLoadSeq) doubaoModelsLoading.value = false
  }
}
function onDoubaoModelChange() {
  const m = doubaoModels.value.find((x) => x.id === providerForm.value.model)
  if (!m) return
  providerForm.value.modelName = m.name
  const r = Number(m.rate)
  if (Number.isFinite(r)) {
    providerForm.value.creditRate = r
    providerForm.value.creditRateText = formatRateText(r)
  }
}
watch(doubaoLoadKey, (key) => {
  clearTimeout(doubaoLoadTimer)
  if (!key || !providerModalOpen.value) return
  if (doubaoModelsKey === key && doubaoModels.value.length) return
  doubaoLoadTimer = setTimeout(() => { loadDoubaoModels() }, 400)
})
watch(providerModalOpen, (open) => {
  if (!open) clearTimeout(doubaoLoadTimer)
})
watch([isWorkbuddyForm, () => providerForm.value.model], () => {
  if (providerModalOpen.value) syncListFormRate()
})

function openProvider(p = null) {
  modalTest.value = { ok: null, text: '' }
  doubaoModelsError.value = ''
  clearTimeout(doubaoLoadTimer)
  doubaoLoadSeq++
  doubaoModels.value = []
  doubaoModelsKey = ''
  doubaoModelsLoading.value = false
  if (p) {
    const form = { ...blankProvider(), ...p, argsText: (p.args || []).join('\n'), creditRateText: formatRateText(p.creditRate ?? 1) }
    if (isWorkbuddyProvider(p)) {
      const m = workbuddyModel(p)
      form.model = m.id
      form.creditRate = m.rate
      form.creditRateText = formatRateText(m.rate)
    } else {
      form.model = providerModelId(p)
    }
    providerForm.value = form
  } else {
    providerForm.value = blankProvider()
  }
  providerModalOpen.value = true
  if (isDoubaoForm.value) loadDoubaoModels(true)
}
watch(isDoubaoForm, (yes) => {
  if (!yes) doubaoModelsError.value = ''
})
watch(() => providerForm.value.type, (type) => {
  if (type !== 'cli') doubaoModelsError.value = ''
})
function normalizeRateText() {
  const raw = String(providerForm.value.creditRateText ?? '').trim()
  if (raw === '') return
  const n = Number(raw)
  if (Number.isFinite(n) && n >= 0) providerForm.value.creditRateText = formatRateText(n)
}
function providerPayload() {
  const f = providerForm.value
  const isWorkbuddy = isWorkbuddyForm.value
  const isDoubao = isDoubaoForm.value
  const p = { ...f }
  p.args = String(f.argsText || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean)
  delete p.argsText
  delete p.apiKeyHint
  delete p.creditRateText
  p.model = String(f.model || '').trim()
  if (isWorkbuddy) {
    const m = WORKBUDDY_MODELS.find((x) => x.id === p.model) || WORKBUDDY_MODELS[0]
    p.model = m.id
    p.args = setModelArgs(p.args, m.id, true)
    p.creditRate = m.rate
  } else {
    if (p.type === 'cli') p.args = setModelArgs(p.args, p.model, isDoubao)
    const raw = String(f.creditRateText ?? '').trim()
    const r = Number(raw)
    p.creditRate = raw !== '' && Number.isFinite(r) && r >= 0 ? Math.min(999, Math.round(r * 100) / 100) : NaN
    if (isDoubao) {
      const m = doubaoModels.value.find((x) => x.id === p.model)
      p.modelName = m ? m.name : String(f.modelName || '').trim()
      if (m && Number.isFinite(Number(m.rate))) p.creditRate = Number(m.rate)
      else if (!Number.isFinite(p.creditRate)) p.creditRate = 1
    } else {
      p.modelName = ''
    }
  }
  delete p.costTier
  if (!p.id) p.id = 'prov-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5)
  return p
}
function validateProvider(p) {
  if (!p.name) return '通道名称没填'
  if (!p.model) return '模型名没填'
  if (!Number.isFinite(Number(p.creditRate)) || Number(p.creditRate) < 0) return '积分倍率没填'
  if (p.type === 'api') {
    if (!p.baseUrl) return '接口地址没填'
    if (!p.apiKey && !p.hasApiKey) return 'API Key 没填'
  } else if (!p.command) return 'CLI 命令没填'
  return ''
}
async function testFormProvider() {
  const p = providerPayload()
  const msg = validateProvider(p)
  if (msg) { modalTest.value = { ok: false, text: msg }; return }
  modalTesting.value = true
  modalTest.value = { ok: null, text: '测试中…' }
  const r = await testAiProvider(p)
  modalTesting.value = r.ok
  modalTest.value = r.ok
    ? { ok: true, text: `连接正常 · ${r.ms}ms` }
    : { ok: false, text: r.error || '连接失败' }
}
async function saveProvider() {
  const p = providerPayload()
  const msg = validateProvider(p)
  if (msg) { toast(msg, 'error'); return }
  const idx = providers.value.findIndex((x) => x.id === p.id)
  if (idx >= 0) providers.value[idx] = { ...providers.value[idx], ...p }
  else providers.value.push(p)
  try {
    await persistAll('通道已保存')
    providerModalOpen.value = false
  } catch { await reloadSettings(true) }
}
async function testProvider(p) {
  testingId.value = p.id
  testResults[p.id] = { ok: null, text: '测试中…' }
  const r = await testAiProvider(p)
  testResults[p.id] = r.ok
    ? { ok: true, text: `连接正常 · ${r.ms}ms` }
    : { ok: false, text: r.error || '连接失败' }
  testingId.value = ''
}

function addStyle() {
  const base = activeStyle.value || styles.value[0]
  if (!base) return
  const copy = JSON.parse(JSON.stringify(base))
  copy.id = 'style-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 4)
  copy.name = `${base.name || '风格模板'} 副本`
  styles.value.push(copy)
  activeStyleId.value = copy.id
  toast('已新建模板，改完点「保存设置」')
}
async function removeStyle() {
  if (styles.value.length <= 1) return
  if (!window.confirm(`删除风格模板「${activeStyle.value?.name || ''}」？`)) return
  styles.value = styles.value.filter((s) => s.id !== activeStyleId.value)
  activeStyleId.value = styles.value[0]?.id || ''
  try { await persistAll('已删除风格模板') } catch { await reloadSettings(true) }
}

/* ---------------- 批量生成任务 ---------------- */
const form = reactive({
  styleId: '',
  providerMode: 'auto',
  extraPrompt: '',
  languages: ['cpp', 'python'],
  maxFixAttempts: 2,
  autoAdopt: false
})
const tasks = ref([])
const creating = ref(false)
const taskError = ref('')
let refreshing = false
let pollTimer = null
let adoptedInitialized = false
const seenAdopted = new Set()

const sortedTasks = computed(() => [...tasks.value].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)))

function toggleLang(lang) {
  const i = form.languages.indexOf(lang)
  if (i >= 0) {
    if (form.languages.length > 1) form.languages.splice(i, 1)
  } else {
    form.languages.push(lang)
  }
}
async function startBatch() {
  if (!state.selectedIds.length || creating.value) return
  creating.value = true
  try {
    const task = await createAiTask({
      problemIds: [...state.selectedIds],
      styleId: form.styleId,
      providerMode: form.providerMode,
      extraPrompt: form.extraPrompt.trim(),
      languages: [...form.languages],
      maxFixAttempts: Number(form.maxFixAttempts) || 0,
      autoAdopt: form.autoAdopt,
      trainingId: trainingContext.value?.tid || 0,
      groupId: trainingContext.value?.gid || 0,
      trainingTitle: trainingContext.value?.title || ''
    })
    tasks.value = [task, ...tasks.value.filter((t) => t.id !== task.id)]
    toast(`已创建任务 · ${task.items.length} 道题`)
    tab.value = 'batch'
    setTimeout(refreshTasks, 300)
  } catch (e) {
    toast(e.message || '创建任务失败', 'error')
  } finally {
    creating.value = false
  }
}

function replaceTask(task) {
  const i = tasks.value.findIndex((t) => t.id === task.id)
  if (i >= 0) tasks.value[i] = task
  else tasks.value.unshift(task)
}
async function refreshTasks(showError = false) {
  if (refreshing) return
  refreshing = true
  try {
    const list = await listAiTasks()
    const newly = []
    for (const t of list) {
      for (const it of t.items || []) {
        if (it.adoptedSolutionId && !seenAdopted.has(it.id)) {
          seenAdopted.add(it.id)
          if (adoptedInitialized) newly.push(it)
        }
      }
    }
    tasks.value = list
    adoptedInitialized = true
    taskError.value = ''
    if (newly.length) {
      await reloadState()
      toast(`已写入题解库：${newly.map((x) => x.ojId).join('、')}`)
    }
  } catch (e) {
    taskError.value = e.message || '读取任务失败'
    if (showError) toast(taskError.value, 'error')
  } finally {
    refreshing = false
  }
}
async function doTaskAction(taskId, action) {
  try {
    const task = await aiTaskAction(taskId, action)
    replaceTask(task)
    toast(action === 'pause' ? '当前题完成后暂停' : action === 'resume' ? '继续执行' : '已停止后续题目')
    refreshTasks()
  } catch (e) { toast(e.message || '操作失败', 'error') }
}
async function retryItem(task, item) {
  try {
    const next = await retryAiItem(task.id, item.id)
    replaceTask(next)
    toast(`已重新排队 ${item.ojId}`)
    refreshTasks()
  } catch (e) { toast(e.message || '重试失败', 'error') }
}
async function adoptItem(task, item) {
  try {
    const next = await adoptAiItem(task.id, item.id)
    replaceTask(next)
    await reloadState()
    toast(`已写入题解库：${item.ojId}`)
  } catch (e) { toast(e.message || '写入失败', 'error') }
}
async function removeTask(task) {
  if (!window.confirm('删除这条任务？已入库的题解不受影响。')) return
  try {
    await deleteAiTask(task.id)
    tasks.value = tasks.value.filter((t) => t.id !== task.id)
    toast('已删除任务')
  } catch (e) { toast(e.message || '删除失败', 'error') }
}

function taskConvSession(task) {
  const c = task?.aiConversation
  if (!c || !c.providerId) return null
  return c.sessions?.[c.providerId] || null
}
function taskConvSummary(task) {
  const c = task?.aiConversation
  if (!c || !c.providerId) return ''
  const s = taskConvSession(task)
  const name = c.providerName || 'AI 通道'
  if (c.shared && s?.sessionId) {
    const sid = String(s.sessionId)
    const short = sid.length > 14 ? `${sid.slice(0, 6)}…${sid.slice(-4)}` : sid
    return `${name} · ${s.turns || 0} 轮 · ${short}`
  }
  if (!c.shared) return `${name} · 当前通道不支持共用对话`
  return `${name} · 等待开启对话`
}
function taskConvLastEvent(task) {
  const events = task?.aiConversation?.events || []
  return events.length ? events[events.length - 1]?.msg || '' : ''
}
function taskConvEvents(task) {
  return (task?.aiConversation?.events || []).slice(-10)
}

function taskCount(task, status) { return (task.items || []).filter((it) => it.status === status).length }
function taskActiveCount(task) {
  return (task.items || []).filter((it) => ['queued', 'generating', 'submitting', 'fixing', 'accepted'].includes(it.status)).length
}
function taskProgress(task) {
  const total = task.items?.length || 0
  if (!total) return 0
  const done = task.items.filter((it) => ['adopted', 'verified', 'failed', 'cancelled'].includes(it.status)).length
  return Math.round(done / total * 100)
}
function taskStatusLabel(task) {
  if (task.status === 'running' && task.pauseRequested) return '暂停中'
  return ({ queued: '排队中', running: '运行中', paused: '已暂停', done: '已完成', cancelled: '已取消' })[task.status] || task.status
}
function taskBadgeClass(task) {
  if (task.status === 'running') return 'b-blue'
  if (task.status === 'done') return 'b-green'
  if (task.status === 'paused') return 'b-orange'
  if (task.status === 'cancelled') return 'b-gray'
  return 'b-gray'
}
function isTaskRunning(task) { return task.status === 'running' || task.status === 'queued' }
function isTaskPausable(task) { return task.status === 'running' && !task.pauseRequested }
function isTaskResumable(task) { return task.status === 'paused' || (task.status === 'running' && task.pauseRequested) }

function itemStatusLabel(item) {
  return ({
    queued: '排队中', generating: '生成中', submitting: '提交判题', fixing: '修复中',
    accepted: '处理中', verified: '待入库', adopted: '已入库', failed: '失败', cancelled: '已取消'
  })[item.status] || item.status
}
function itemBadgeClass(item) {
  if (item.status === 'adopted') return 'b-green'
  if (item.status === 'verified' || item.status === 'accepted') return 'b-blue'
  if (item.status === 'failed') return 'b-red'
  if (['generating', 'submitting', 'fixing'].includes(item.status)) return 'b-orange'
  return 'b-gray'
}
function verdictOf(item, lang) { return item.verification?.[lang] || null }
function verdictShort(item, lang) {
  const v = verdictOf(item, lang)
  if (!v) return '未测'
  if (v.skipped) return '跳过'
  if (v.accepted) return 'AC'
  if (v.submitting || ['PENDING', 'COMPILING', 'JUDGING', 'SUBMITTING'].includes(v.verdict)) return '判题中'
  return v.verdict || '—'
}
function verdictClass(item, lang) {
  const v = verdictOf(item, lang)
  if (!v) return 'v-idle'
  if (v.skipped) return 'v-idle'
  if (v.accepted) return 'v-ac'
  if (v.submitting || ['PENDING', 'COMPILING', 'JUDGING', 'SUBMITTING'].includes(v.verdict)) return 'v-run'
  return 'v-fail'
}
function canRetry(item) { return item.status === 'failed' || item.status === 'verified' }
function canManualAdopt(task, item) {
  return item.status === 'verified' && !item.adoptedSolutionId && (task.languages || []).every((l) => item.verification?.[l]?.accepted || item.verification?.[l]?.skipped)
}
function fmtTime(v) {
  if (!v) return ''
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/* 详情弹窗 */
const detailOpen = ref(false)
const detailTaskId = ref('')
const detailItemId = ref('')
const detailTask = computed(() => tasks.value.find((t) => t.id === detailTaskId.value) || null)
const detailItem = computed(() => detailTask.value?.items?.find((it) => it.id === detailItemId.value) || null)
const detailTitle = computed(() => detailItem.value ? `${detailItem.value.ojId} ${detailItem.value.title || problemTitle(detailItem.value.problemId)}` : '题解详情')
const detailLogs = computed(() => detailItem.value?.logs || [])

function openDetail(task, item) {
  detailTaskId.value = task.id
  detailItemId.value = item.id
  detailOpen.value = true
}

onMounted(async () => {
  if (!state.catalogMeta.loaded) ensureCatalog().catch(() => {})
  await Promise.all([reloadSettings(true), refreshTasks()])
  pollTimer = setInterval(() => refreshTasks(), 1500)
})
onBeforeUnmount(() => { if (pollTimer) clearInterval(pollTimer) })
</script>

<template>
  <div class="page ai-page">
    <div class="page-head">
      <div>
        <h1 class="page-title">AI 生成</h1>
        <div class="page-sub">批量生成题解，OJ 通过后入库</div>
      </div>
      <div class="ai-tabs">
        <button class="ai-tab" :class="{ active: tab === 'batch' }" type="button" @click="tab = 'batch'">
          <Icon name="zap" :size="15" /> 批量生成
        </button>
        <button class="ai-tab" :class="{ active: tab === 'settings' }" type="button" @click="tab = 'settings'">
          <Icon name="sliders" :size="15" /> 通道与风格
        </button>
      </div>
    </div>

    <!-- ============ 批量生成 ============ -->
    <template v-if="tab === 'batch'">
      <div class="ai-setup-grid">
        <section class="card card-pad">
          <div class="sec-head">
            <div>
              <h2 class="card-title">1. 选择题号</h2>
              <div class="card-sub">同步题库勾选，也可输题号</div>
            </div>
            <div class="sec-actions">
              <button v-if="selectedProblems.length" class="btn btn-danger clear-picked-btn" type="button" title="移除全部已选题目" @click="clearPickedAll">
                <Icon name="trash" :size="13" /> 全部移除
              </button>
              <router-link to="/problems" class="link sm-link">去题库选题 →</router-link>
            </div>
          </div>
          <div class="picked-box">
            <div v-if="selectedProblems.length" class="picked-list">
              <span v-for="p in selectedProblems" :key="p.id" class="pick-chip">
                <b class="mono">{{ p.ojId }}</b>
                <span class="pick-title ellipsis">{{ p.title || '未加载标题' }}</span>
                <button class="pick-x" type="button" aria-label="移除" @click="removePicked(p.id)"><Icon name="x" :size="12" /></button>
              </span>
            </div>
            <div v-else class="empty-line">还没选题，去题库勾选或输入题号</div>
          </div>
          <div v-if="trainingContext" class="train-ctx">
            <Icon name="book-open" :size="13" />
            <span>团队训练<template v-if="trainingContext.title">：{{ trainingContext.title }}</template></span>
            <span class="muted">优先复用通过代码</span>
          </div>
          <div class="add-row">
            <input
              v-model="addOjId"
              class="input mono"
              type="text"
              placeholder="输入题号，如 P1005"
              @keydown.enter.prevent="addByOjId"
            />
            <button class="btn btn-sm" type="button" :disabled="addingOj || !addOjId.trim()" @click="addByOjId">
              {{ addingOj ? '查找中…' : '加入' }}
            </button>
          </div>
          <div v-if="pickHint" class="field-tip err-text">{{ pickHint }}</div>
        </section>

        <section class="card card-pad">
          <div class="sec-head">
            <div>
              <h2 class="card-title">2. 生成设置</h2>
            </div>
          </div>
          <div class="form-grid">
            <div class="field">
              <label>风格模板</label>
              <select v-model="form.styleId" class="select">
                <option v-for="s in styles" :key="s.id" :value="s.id">{{ s.name }}</option>
              </select>
            </div>
            <div class="field">
              <label>AI 通道</label>
              <select v-model="form.providerMode" class="select">
                <option value="auto">自动（优先低倍率）</option>
                <option v-for="p in enabledProviders" :key="p.id" :value="p.id">{{ p.name }} · {{ modelRateText(providerModelName(p), providerRate(p)) }}</option>
              </select>
            </div>
          </div>
          <div class="field prompt-field">
            <label>补充提示词</label>
            <textarea
              v-model="form.extraPrompt"
              class="textarea prompt-ta"
              rows="3"
              maxlength="2000"
              placeholder="例如：用队列模拟，思路讲得适合刚学循环的学生"
            ></textarea>
            <div class="field-tip">可选，随题目发给 AI</div>
          </div>
          <div class="opt-block">
            <div class="field-label">生成语言</div>
            <div class="lang-row">
              <button class="lang-card" :class="{ on: form.languages.includes('cpp') }" type="button" @click="toggleLang('cpp')">
                <span class="ck" :class="{ on: form.languages.includes('cpp') }"><Icon v-if="form.languages.includes('cpp')" name="check" /></span>
                C++14
              </button>
              <button class="lang-card" :class="{ on: form.languages.includes('python') }" type="button" @click="toggleLang('python')">
                <span class="ck" :class="{ on: form.languages.includes('python') }"><Icon v-if="form.languages.includes('python')" name="check" /></span>
                Python 3
              </button>
            </div>
          </div>
          <div class="form-grid">
            <div class="field">
              <label>最多修复次数</label>
              <input v-model.number="form.maxFixAttempts" class="input" type="number" min="0" max="3" />
              <div class="field-tip">未通过时按错误信息修复，0 为只提交一次</div>
            </div>
            <div class="field">
              <label>AC 后入库</label>
              <div class="switch-row">
                <button class="switch" :class="{ on: form.autoAdopt }" type="button" aria-label="切换自动入库" @click="form.autoAdopt = !form.autoAdopt"></button>
                <span class="small">{{ form.autoAdopt ? '所选语言全 AC 后自动入库' : 'AC 后停待入库，手动写入' }}</span>
              </div>
            </div>
          </div>
          <div v-if="!enabledProviders.length" class="ai-notice">
            还没配置 AI 通道。
            <button class="link-btn" type="button" @click="tab = 'settings'">去添加 →</button>
          </div>
          <div class="conv-note">同一任务的多道题、重试和修复都共用一个 AI 对话；不同任务各自独立。</div>
          <button
            class="btn btn-primary btn-lg btn-block start-btn"
            type="button"
            :disabled="creating || !selectedProblems.length || !enabledProviders.length"
            @click="startBatch"
          >
            <Icon name="zap" />
            {{ creating ? '创建中…' : `开始生成${selectedProblems.length ? ' ' + selectedProblems.length + ' 道题' : ''}` }}
          </button>
        </section>
      </div>

      <section class="tasks-section">
        <div class="row-between tasks-head">
          <div>
            <h2 class="card-title">生成任务</h2>
            <div class="card-sub">任务在本地运行，关了页面也会继续</div>
          </div>
          <button class="btn btn-sm" type="button" @click="refreshTasks(true)">
            <Icon name="refresh" :size="15" /> 刷新
          </button>
        </div>
        <div v-if="taskError" class="ai-alert"><Icon name="alert-circle" :size="16" /> {{ taskError }}</div>
        <div v-if="!sortedTasks.length" class="card ai-empty">
          <div class="ai-empty-ic"><Icon name="sparkles" :size="24" /></div>
          <h3>还没有任务</h3>
          <p>选好题号，点「开始生成」</p>
        </div>

        <div v-for="task in sortedTasks" :key="task.id" class="card task-card">
          <div class="task-top">
            <div class="task-summary">
              <div class="row wrap task-meta-row">
                <span class="badge" :class="taskBadgeClass(task)">{{ taskStatusLabel(task) }}</span>
                <b class="task-name">{{ task.items.length }} 道题</b>
                <span v-if="task.trainingTitle" class="badge b-gray" :title="task.trainingTitle">训练 · {{ task.trainingTitle }}</span>
                <span v-if="task.extraPrompt" class="badge b-gray" :title="task.extraPrompt">含提示词</span>
                <span class="muted small">{{ fmtTime(task.createdAt) }} · {{ task.styleName || '风格模板' }} · {{ task.autoAdopt ? '自动入库' : '手动入库' }}</span>
              </div>
              <div class="task-stats">
                已入库 {{ taskCount(task, 'adopted') }}
                <i>·</i> 待入库 {{ taskCount(task, 'verified') }}
                <i>·</i> 失败 {{ taskCount(task, 'failed') }}
                <i>·</i> 进行中 {{ taskActiveCount(task) }}
              </div>
              <div v-if="task.aiConversation?.providerId" class="task-conv-row">
                <span class="badge" :class="task.aiConversation.shared ? 'b-blue' : 'b-gray'">{{ task.aiConversation.shared ? '共用对话' : '单次请求' }}</span>
                <span class="conv-text ellipsis">{{ taskConvSummary(task) }}</span>
                <span v-if="taskConvLastEvent(task)" class="muted small ellipsis conv-last">{{ taskConvLastEvent(task) }}</span>
              </div>
              <div class="prog"><div class="prog-inner" :style="{ width: taskProgress(task) + '%' }"></div></div>
            </div>
            <div class="task-ops">
              <button v-if="isTaskPausable(task)" class="btn btn-sm" type="button" @click="doTaskAction(task.id, 'pause')">
                <Icon name="pause" :size="14" /> 暂停
              </button>
              <button v-if="isTaskResumable(task)" class="btn btn-sm btn-soft" type="button" @click="doTaskAction(task.id, 'resume')">
                <Icon name="play" :size="14" /> 继续
              </button>
              <button class="btn btn-sm btn-danger btn-icon" type="button" title="删除任务" :disabled="isTaskRunning(task)" @click="removeTask(task)">
                <Icon name="trash" :size="15" />
              </button>
            </div>
          </div>

          <div class="item-list">
            <div v-for="item in task.items" :key="item.id" class="item-row">
              <div class="item-main">
                <span class="oj-chip">{{ item.ojId }}</span>
                <span class="item-title ellipsis">{{ item.title || problemTitle(item.problemId) || '未获取标题' }}</span>
              </div>
              <div class="item-verdicts">
                <span v-if="item.acceptedCodeSource" class="badge b-green">复用{{ item.acceptedCodeSource.sourceLabel }}通过代码</span>
                <span v-for="lang in task.languages" :key="lang" class="verdict-pill" :class="verdictClass(item, lang)">
                  {{ lang === 'cpp' ? 'C++' : 'Python' }} {{ verdictShort(item, lang) }}
                </span>
                <span v-if="item.styleWarnings?.length" class="badge b-orange">风格提示 {{ item.styleWarnings.length }}</span>
              </div>
              <div class="item-state">
                <span class="badge" :class="itemBadgeClass(item)">{{ itemStatusLabel(item) }}</span>
              </div>
              <div class="item-ops">
                <button class="btn btn-xs" type="button" @click="openDetail(task, item)"><Icon name="eye" :size="14" /> 查看</button>
                <button v-if="canRetry(item)" class="btn btn-xs" type="button" @click="retryItem(task, item)"><Icon name="rotate-ccw" :size="13" /> 重试</button>
                <button v-if="canManualAdopt(task, item)" class="btn btn-xs btn-soft" type="button" @click="adoptItem(task, item)">写入题解库</button>
              </div>
              <div v-if="item.error" class="item-error">{{ item.error }}</div>
            </div>
          </div>
        </div>
      </section>
    </template>

    <!-- ============ 通道与风格 ============ -->
    <template v-else>
      <div v-if="settingsError" class="ai-alert"><Icon name="alert-circle" :size="16" /> {{ settingsError }}</div>
      <div class="ai-settings-grid">
        <section class="card card-pad">
          <div class="sec-head">
            <div>
              <h2 class="card-title">AI 通道</h2>
              <div class="card-sub">支持 API 与本地 CLI，自动优先低倍率</div>
            </div>
            <button class="btn btn-sm btn-primary" type="button" @click="openProvider()"><Icon name="plus" :size="15" /> 添加通道</button>
          </div>

          <div v-if="loadingSettings && !providers.length" class="empty-line">读取中…</div>
          <div v-else-if="!providers.length" class="ai-empty small-empty">
            <div class="ai-empty-ic"><Icon name="cloud" :size="22" /></div>
            <h3>还没有 AI 通道</h3>
            <p>添加 API 或本地 CLI 通道后即可生成</p>
          </div>

          <div v-for="p in providers" :key="p.id" class="prov-card">
            <div class="prov-top">
              <div class="row wrap prov-name">
                <b>{{ p.name }}</b>
                <span class="badge b-blue">{{ p.type === 'cli' ? 'CLI' : 'API' }}</span>
                <span class="badge" :class="creditClass(providerRate(p))">{{ modelRateText(providerModelName(p), providerRate(p)) }}</span>
                <span v-if="!p.enabled" class="badge b-gray">已停用</span>
              </div>
              <div class="prov-ops">
                <button class="btn btn-xs" type="button" :disabled="testingId === p.id" @click="testProvider(p)">
                  <span v-if="testingId === p.id" class="spin" style="width:12px;height:12px" />
                  <Icon v-else name="zap" :size="13" /> 测试
                </button>
                <button class="btn btn-xs" type="button" @click="openProvider(p)">编辑</button>
                <button class="btn btn-xs btn-danger btn-icon" type="button" title="删除通道" @click="deleteProvider(p)">
                  <Icon name="trash" :size="14" />
                </button>
              </div>
            </div>
            <div class="prov-meta mono">
              {{ p.type === 'api' ? `${p.baseUrl || '未填地址'} · ${p.model || '未填模型'}` : `${p.command || '未填命令'} ${(p.args || []).join(' ')}` }}
            </div>
            <div class="prov-bottom">
              <button class="switch" :class="{ on: p.enabled }" type="button" :aria-label="p.enabled ? '停用通道' : '启用通道'" @click="toggleProvider(p)"></button>
              <span class="muted small">
                {{ p.enabled ? '已启用' : '已停用' }} · 超时 {{ p.timeoutSec }}s<template v-if="p.type === 'api'"> · {{ p.hasApiKey ? 'Key ' + p.apiKeyHint : '未配置 Key' }}</template>
              </span>
              <span v-if="testResults[p.id]" class="test-msg" :class="{ err: testResults[p.id].ok === false }">{{ testResults[p.id].text }}</span>
            </div>
          </div>
        </section>

        <section class="card card-pad style-card">
          <div class="sec-head">
            <div>
              <h2 class="card-title">代码与注释风格</h2>
              <div class="card-sub">每行一条，随示例代码交给 AI</div>
            </div>
            <button class="btn btn-sm" type="button" @click="addStyle"><Icon name="plus" :size="15" /> 新建模板</button>
          </div>

          <div class="style-toolbar">
            <select v-model="activeStyleId" class="select">
              <option v-for="s in styles" :key="s.id" :value="s.id">{{ s.name }}</option>
            </select>
            <button class="btn btn-sm btn-danger" type="button" :disabled="styles.length <= 1" @click="removeStyle">
              <Icon name="trash" :size="14" /> 删除
            </button>
          </div>

          <template v-if="activeStyle">
            <div class="field">
              <label>模板名称</label>
              <input v-model="activeStyle.name" class="input" type="text" />
            </div>
            <div class="form-grid">
              <div class="field">
                <label>C++14 代码规则</label>
                <textarea class="textarea" rows="8" :value="lineList(activeStyle.cppRules)" @input="setLines(activeStyle, 'cppRules', $event.target.value)"></textarea>
              </div>
              <div class="field">
                <label>Python 3 代码规则</label>
                <textarea class="textarea" rows="8" :value="lineList(activeStyle.pythonRules)" @input="setLines(activeStyle, 'pythonRules', $event.target.value)"></textarea>
              </div>
            </div>
            <div class="form-grid">
              <div class="field">
                <label>中文注释规则（两门语言通用）</label>
                <textarea class="textarea" rows="6" :value="lineList(activeStyle.commentRules)" @input="setLines(activeStyle, 'commentRules', $event.target.value)"></textarea>
              </div>
              <div class="field">
                <label>禁止事项</label>
                <textarea class="textarea" rows="6" :value="lineList(activeStyle.forbidden)" @input="setLines(activeStyle, 'forbidden', $event.target.value)"></textarea>
              </div>
            </div>
            <div class="field">
              <label>C++14 风格示例代码</label>
              <textarea v-model="activeStyle.cppExample" class="textarea code-ta" rows="16" spellcheck="false"></textarea>
            </div>
            <div class="field">
              <label>Python 3 风格示例代码（可选）</label>
              <textarea v-model="activeStyle.pythonExample" class="textarea code-ta" rows="6" spellcheck="false" placeholder="可粘贴一段 Python 风格样例，AI 会一并模仿"></textarea>
            </div>
            <div class="style-actions">
              <button class="btn" type="button" :disabled="savingSettings" @click="reloadSettings()">还原</button>
              <button class="btn btn-primary" type="button" :disabled="savingSettings" @click="saveAllSettings">
                <Icon name="save" :size="15" /> {{ savingSettings ? '保存中…' : '保存设置' }}
              </button>
            </div>
          </template>
        </section>
      </div>
    </template>

    <!-- 通道编辑弹窗 -->
    <Modal v-model="providerModalOpen" :title="providerForm.id ? '编辑 AI 通道' : '添加 AI 通道'" wide>
      <div class="form-grid">
        <div class="field">
          <label>通道名称</label>
          <input v-model="providerForm.name" class="input" type="text" placeholder="例如 豆包 CLI / WorkBuddy CLI" />
        </div>
        <div class="field">
          <label>通道类型</label>
          <div class="chip-row">
            <button class="ai-chip" :class="{ active: providerForm.type === 'api' }" type="button" @click="providerForm.type = 'api'">API（OpenAI 兼容）</button>
            <button class="ai-chip" :class="{ active: providerForm.type === 'cli' }" type="button" @click="providerForm.type = 'cli'">本地 CLI / Agent</button>
          </div>
        </div>
      </div>
      <div class="model-rate-grid">
        <div class="field">
          <label>模型</label>
          <select v-if="isWorkbuddyForm" v-model="providerForm.model" class="select">
            <option v-if="providerForm.model && !WORKBUDDY_MODELS.some((m) => m.id === providerForm.model)" :value="providerForm.model">{{ providerForm.model }}</option>
            <option v-for="m in WORKBUDDY_MODELS" :key="m.id" :value="m.id">{{ workbuddyOptionLabel(m) }}</option>
          </select>
          <template v-else-if="isDoubaoForm">
            <select v-model="providerForm.model" class="select" @change="onDoubaoModelChange">
              <option v-if="!providerForm.model" value="" disabled>读取模型…</option>
              <option v-if="providerForm.model && !doubaoModels.some((m) => m.id === providerForm.model)" :value="providerForm.model">{{ providerForm.modelName || providerForm.model }}</option>
              <option v-for="m in doubaoModels" :key="m.id" :value="m.id">{{ m.name || m.id }}</option>
            </select>
            <div v-if="doubaoModelsError" class="field-tip err-text">{{ doubaoModelsError }}</div>
          </template>
          <input v-else v-model="providerForm.model" class="input mono" type="text" placeholder="模型名" />
        </div>
        <div class="field">
          <label>积分倍率</label>
          <div class="rate-field" :class="{ auto: isListForm }">
            <span class="rate-x">x</span>
            <input v-if="isListForm" class="rate-num mono" type="text" :value="formRateDisplay" readonly tabindex="-1" aria-label="积分倍率" aria-readonly="true" />
            <input v-else v-model="providerForm.creditRateText" class="rate-num mono" type="text" inputmode="decimal" aria-label="积分倍率" @blur="normalizeRateText" />
            <span v-if="isListForm" class="rate-auto-tag">自动</span>
          </div>
        </div>
      </div>

      <template v-if="providerForm.type === 'api'">
        <div class="field">
          <label>接口地址</label>
          <input v-model="providerForm.baseUrl" class="input mono" type="text" placeholder="例如 https://ark.cn-beijing.volces.com/api/v3" />
          <div class="field-tip">OpenAI 兼容地址，自动请求 /chat/completions</div>
        </div>
        <div class="form-grid">
          <div class="field">
            <label>最大输出 tokens</label>
            <input v-model.number="providerForm.maxTokens" class="input" type="number" min="512" max="16384" step="256" />
          </div>
          <div class="field">
            <label>API Key</label>
            <input v-model="providerForm.apiKey" class="input mono" type="password" autocomplete="off" :placeholder="providerForm.hasApiKey ? `已保存（${providerForm.apiKeyHint}），留空不修改` : '只保存在本机 server/data/ai-config.json'" />
          </div>
        </div>
      </template>

      <template v-else>
        <div class="field">
          <label>CLI 命令</label>
          <input v-model="providerForm.command" class="input mono" type="text" placeholder="例如 workbuddy 或 node" />
        </div>
        <div class="field">
          <label>命令参数</label>
          <textarea v-model="providerForm.argsText" class="textarea mono" rows="4" placeholder="每行一个参数；可用 {prompt}；留空则从 stdin 传入提示词"></textarea>
        </div>
        <div class="form-grid">
          <div class="field">
            <label>提示词传入方式</label>
            <select v-model="providerForm.promptMode" class="select">
              <option value="stdin">写入标准输入（stdin）</option>
              <option value="arg">作为最后一个命令行参数</option>
            </select>
          </div>
          <div class="field">
            <label>工作目录（可选）</label>
            <input v-model="providerForm.cwd" class="input mono" type="text" placeholder="默认项目目录" />
          </div>
        </div>
        <label class="check-line">
          <input v-model="providerForm.shell" type="checkbox" /> 通过系统 shell 执行（.cmd/.bat 自动启用）
        </label>
      </template>

      <div class="form-grid">
        <div class="field">
          <label>超时时间（秒）</label>
          <input v-model.number="providerForm.timeoutSec" class="input" type="number" min="10" max="600" />
        </div>
        <div class="field">
          <label>启用状态</label>
          <div class="switch-row">
            <button class="switch" :class="{ on: providerForm.enabled }" type="button" @click="providerForm.enabled = !providerForm.enabled"></button>
            <span class="small">{{ providerForm.enabled ? '启用' : '停用' }}</span>
          </div>
        </div>
      </div>
      <div v-if="modalTest.text" class="test-msg" :class="{ err: modalTest.ok === false }">{{ modalTest.text }}</div>

      <template #footer>
        <button class="btn" type="button" :disabled="modalTesting" @click="testFormProvider">
          <span v-if="modalTesting" class="spin" style="width:13px;height:13px" />
          {{ modalTesting ? '测试中…' : '测试连接' }}
        </button>
        <button class="btn" type="button" @click="providerModalOpen = false">取消</button>
        <button class="btn btn-primary" type="button" :disabled="savingSettings" @click="saveProvider">{{ savingSettings ? '保存中…' : '保存通道' }}</button>
      </template>
    </Modal>

    <!-- 题解详情弹窗 -->
    <Modal v-model="detailOpen" :title="detailTitle" wide>
      <template v-if="detailItem">
        <div class="detail-meta">
          <span class="badge" :class="itemBadgeClass(detailItem)">{{ itemStatusLabel(detailItem) }}</span>
          <span v-if="detailItem.providerUsed" class="muted small">{{ detailItem.providerUsed }}</span>
          <span v-if="detailItem.acceptedCodeSource" class="badge b-green">
            已通过代码 · {{ detailItem.acceptedCodeSource.sourceLabel }}<template v-if="detailItem.acceptedCodeSource.submitId"> #{{ detailItem.acceptedCodeSource.submitId }}</template>
          </span>
          <span class="muted small">尝试 {{ detailItem.attempts || 0 }} 次</span>
          <span v-if="detailItem.adoptedSolutionId" class="badge b-green">已写入题解库</span>
        </div>
        <div v-if="detailItem.error" class="ai-alert"><Icon name="alert-circle" :size="16" /> {{ detailItem.error }}</div>
        <div v-if="detailTask?.aiConversation?.providerId" class="conv-box">
          <div class="conv-box-head">
            <b>任务共用对话</b>
            <span class="badge" :class="detailTask.aiConversation.shared ? 'b-blue' : 'b-gray'">{{ detailTask.aiConversation.shared ? '已共享' : '单次请求' }}</span>
          </div>
          <div class="conv-box-meta">
            {{ taskConvSummary(detailTask) }}
            <template v-if="detailTask.aiConversation.shared"> · {{ detailTask.items?.length || 0 }} 道题共用</template>
          </div>
          <div v-if="taskConvEvents(detailTask).length" class="conv-events">
            <div v-for="(ev, i) in taskConvEvents(detailTask)" :key="i" class="conv-event">
              <span class="muted mono">{{ fmtTime(ev.at) }}</span> {{ ev.msg }}
            </div>
          </div>
        </div>
        <div v-if="detailItem.styleWarnings?.length" class="warning-box">
          <b>风格提示</b>
          <ul><li v-for="(w, i) in detailItem.styleWarnings" :key="i">{{ w }}</li></ul>
        </div>
        <div v-if="detailTask?.extraPrompt" class="draft-block prompt-view">
          <div class="draft-label">补充提示词</div>
          <pre class="draft-text">{{ detailTask.extraPrompt }}</pre>
        </div>

        <div class="verif-grid">
          <div v-for="lang in (detailTask?.languages || [])" :key="lang" class="verif-card">
            <div class="row-between">
              <b>{{ lang === 'cpp' ? 'C++14' : 'Python 3' }}</b>
              <span class="verdict-pill" :class="verdictClass(detailItem, lang)">{{ verdictShort(detailItem, lang) }}</span>
            </div>
            <template v-if="verdictOf(detailItem, lang)">
              <div class="verif-line">{{ verdictOf(detailItem, lang).verdictLabel || '' }}<template v-if="verdictOf(detailItem, lang).submitId"> · 提交 #{{ verdictOf(detailItem, lang).submitId }}</template></div>
              <div v-if="verdictOf(detailItem, lang).accepted && !verdictOf(detailItem, lang).skipped && !verdictOf(detailItem, lang).reused" class="verif-line muted">{{ verdictOf(detailItem, lang).time }}ms · {{ verdictOf(detailItem, lang).memory }}KB</div>
              <div v-if="verdictOf(detailItem, lang).errorMessage" class="verif-err">{{ verdictOf(detailItem, lang).errorMessage }}</div>
              <div v-if="verdictOf(detailItem, lang).failedCases?.length" class="verif-line muted">{{ verdictOf(detailItem, lang).failedCases.join('，') }}</div>
            </template>
            <div v-else class="verif-line muted">未判题</div>
          </div>
        </div>

        <template v-if="detailItem.draft">
          <div class="draft-head">
            <b>{{ detailItem.draft.title || '题解草稿' }}</b>
            <span v-for="t in detailItem.draft.tags" :key="t" class="badge b-gray">{{ t }}</span>
          </div>
          <div class="draft-complexity muted small">
            时间 {{ detailItem.draft.timeComplexity || '—' }} · 空间 {{ detailItem.draft.spaceComplexity || '—' }}
          </div>
          <div v-if="detailItem.draft.ideaMd" class="draft-block">
            <div class="draft-label">解题思路</div>
            <pre class="draft-text">{{ detailItem.draft.ideaMd }}</pre>
          </div>
          <div v-if="detailItem.draft.notes" class="draft-block">
            <div class="draft-label">备注</div>
            <pre class="draft-text">{{ detailItem.draft.notes }}</pre>
          </div>
          <div v-for="c in detailItem.draft.codes" :key="c.lang" class="draft-block">
            <div class="draft-label">{{ c.lang === 'cpp' ? 'C++14 参考代码' : 'Python 3 参考代码' }}</div>
            <pre class="code-view">{{ c.code }}</pre>
          </div>
        </template>
        <div v-else class="empty-line">还没有题解草稿</div>

        <details v-if="detailLogs.length" class="log-box">
          <summary>日志（{{ detailLogs.length }}）</summary>
          <div v-for="(l, i) in detailLogs" :key="i" class="log-line">
            <span class="muted mono">{{ fmtTime(l.at) }}</span> {{ l.msg }}
          </div>
        </details>
      </template>
      <template #footer>
        <button class="btn" type="button" @click="detailOpen = false">关闭</button>
        <button v-if="detailTask && detailItem && canRetry(detailItem)" class="btn" type="button" @click="retryItem(detailTask, detailItem)">
          <Icon name="rotate-ccw" :size="14" /> 重试该题
        </button>
        <button v-if="detailTask && detailItem && canManualAdopt(detailTask, detailItem)" class="btn btn-primary" type="button" @click="adoptItem(detailTask, detailItem)">
          写入题解库
        </button>
      </template>
    </Modal>
  </div>
</template>

<style scoped>
.ai-tabs { display: flex; gap: 6px; flex-wrap: wrap; }
.ai-tab {
  display: inline-flex; align-items: center; gap: 6px; height: 34px; padding: 0 13px;
  border-radius: 9px; border: 1px solid transparent; background: #F5F7FB; color: #5d6b82;
  font-size: 13.5px; font-weight: 600; transition: all .15s;
}
.ai-tab:hover { background: #EDF2FA; }
.ai-tab.active { background: var(--primary-50); color: var(--primary); border-color: #D5E0FF; }

.ai-setup-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; margin-bottom: 24px; }
.sec-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.sec-actions { display: flex; align-items: center; gap: 12px; flex: none; }
.sec-actions .clear-picked-btn { height: 30px; padding: 0 10px; border-radius: 8px; font-size: 12.5px; gap: 5px; }
.sec-actions .clear-picked-btn .ic { width: 13px; height: 13px; }
.sm-link { font-size: 12.5px; white-space: nowrap; }
.picked-box { min-height: 78px; border: 1px solid var(--line); border-radius: 12px; background: #FAFBFD; padding: 10px; margin-bottom: 10px; }
.train-ctx { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; padding: 7px 10px; border-radius: 9px; background: #F3F7FF; color: #2F5BC2; font-size: 12.5px; font-weight: 600; }
.train-ctx .muted { font-weight: 500; }
.picked-list { display: flex; flex-wrap: wrap; gap: 7px; max-height: 152px; overflow: auto; }
.pick-chip {
  display: inline-flex; align-items: center; gap: 6px; max-width: 100%; height: 30px; padding: 0 6px 0 9px;
  border-radius: 9px; background: #fff; border: 1px solid var(--line); font-size: 12.5px;
}
.pick-chip b { color: var(--primary); font-size: 12px; white-space: nowrap; flex: none; }
.pick-title { max-width: 160px; min-width: 0; color: var(--ink-2); }
.pick-x { width: 20px; height: 20px; flex: none; border: 0; border-radius: 6px; background: transparent; color: var(--ink-3); display: inline-flex; align-items: center; justify-content: center; padding: 0; }
.pick-x:hover { background: var(--red-bg); color: var(--red); }
.empty-line { color: var(--ink-3); font-size: 13px; padding: 10px 4px; }
.conv-note { margin: 0 0 10px; color: var(--ink-3); font-size: 12.5px; line-height: 1.55; }
.task-conv-row { display: flex; align-items: center; gap: 7px; margin-top: 8px; min-width: 0; }
.conv-text { color: var(--ink-2); font-size: 12.5px; min-width: 0; }
.conv-last { min-width: 0; flex: 0 1 auto; }
.conv-box { border: 1px solid var(--line); border-radius: 10px; background: #FAFBFD; padding: 10px 12px; margin-bottom: 12px; }
.conv-box-head { display: flex; align-items: center; gap: 7px; margin-bottom: 5px; font-size: 13px; }
.conv-box-meta { color: var(--ink-2); font-size: 12.5px; line-height: 1.5; }
.conv-events { margin-top: 8px; border-top: 1px solid var(--line); padding-top: 7px; display: grid; gap: 4px; }
.conv-event { color: var(--ink-2); font-size: 12.5px; line-height: 1.5; }
.add-row { display: flex; gap: 8px; }
.add-row .input { flex: 1; min-width: 0; }
.err-text { color: var(--red); margin-top: 6px; }

.form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-bottom: 12px; }
.modal .form-grid { margin-bottom: 0; }
.modal .ai-chip { height: 38px; padding: 0 12px; border-radius: 10px; }
.model-rate-grid { display: grid; grid-template-columns: minmax(0, 1fr) 196px; gap: 12px; }
.rate-field {
  display: flex; align-items: center; gap: 8px; height: 38px; padding: 0 11px;
  border: 1px solid var(--line); border-radius: 10px; background: #fff; box-sizing: border-box;
}
.rate-field:not(.auto):focus-within { border-color: var(--primary); box-shadow: 0 0 0 3px rgba(61, 99, 245, .13); }
.rate-field.auto { background: #F7F9FC; }
.rate-x { color: var(--ink-3); font-family: var(--mono); font-size: 13px; flex: none; line-height: 1; }
.rate-num {
  flex: 1; min-width: 0; height: 100%; padding: 0; border: 0; outline: none; background: transparent;
  color: var(--ink); font-family: var(--mono); font-size: 13px;
}
.rate-auto-tag {
  flex: none; padding: 2px 7px; border-radius: 6px; background: #EEF1F6;
  color: var(--ink-3); font-size: 11.5px; font-weight: 600; line-height: 1.45;
}
.ai-page .field { min-width: 0; }
.prompt-field { margin-bottom: 12px; }
.prompt-ta { min-height: 76px; resize: vertical; line-height: 1.6; }
.prompt-view { margin-bottom: 12px; }
.opt-block { margin-bottom: 12px; }
.lang-row { display: flex; gap: 8px; margin-top: 6px; flex-wrap: wrap; }
.lang-card {
  display: inline-flex; align-items: center; gap: 8px; height: 36px; padding: 0 12px;
  border: 1px solid var(--line); border-radius: 10px; background: #fff; color: var(--ink-2);
  font-size: 13px; font-weight: 600; transition: all .15s;
}
.lang-card:hover { border-color: #C7D4F5; }
.lang-card.on { border-color: #D5E0FF; background: var(--primary-50); color: var(--primary); }
.switch-row { display: flex; align-items: center; gap: 9px; min-height: 38px; }
.switch-row .small { font-size: 12.5px; color: var(--ink-2); line-height: 1.45; }
.ai-notice { padding: 10px 12px; border-radius: 10px; background: var(--orange-bg); color: #9A5A0C; font-size: 12.5px; margin-bottom: 12px; }
.link-btn { border: 0; background: transparent; padding: 0; color: var(--primary); font-weight: 700; cursor: pointer; }
.start-btn { margin-top: 4px; }
.ai-alert {
  display: flex; align-items: center; gap: 8px; padding: 10px 13px; border-radius: 10px;
  background: var(--red-bg); color: #A32A22; font-size: 13px; margin-bottom: 12px;
}

.tasks-section { display: flex; flex-direction: column; gap: 12px; }
.tasks-head { margin-top: 2px; }
.ai-empty { text-align: center; padding: 42px 20px; color: var(--ink-3); }
.ai-empty h3 { margin: 0 0 5px; color: var(--ink); font-size: 15px; }
.ai-empty p { margin: 0; font-size: 13px; }
.ai-empty-ic { width: 48px; height: 48px; border-radius: 14px; background: var(--primary-50); color: var(--primary); display: flex; align-items: center; justify-content: center; margin: 0 auto 12px; }
.small-empty { padding: 26px 14px; }

.task-card { padding: 0; overflow: hidden; }
.task-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; padding: 16px 18px 14px; border-bottom: 1px solid var(--line-2); }
.task-summary { flex: 1; min-width: 0; }
.task-meta-row { gap: 8px; }
.task-name { font-size: 14px; }
.task-stats { margin-top: 8px; font-size: 12.5px; color: var(--ink-2); }
.task-stats i { font-style: normal; color: #C3CBDA; margin: 0 5px; }
.prog { height: 6px; border-radius: 6px; background: #EEF2F8; overflow: hidden; margin-top: 10px; max-width: 520px; }
.prog-inner { height: 100%; background: var(--primary); border-radius: 6px; transition: width .25s; }
.task-ops { display: flex; align-items: center; gap: 7px; flex: none; }

.item-list { display: flex; flex-direction: column; }
.item-row {
  display: grid; grid-template-columns: minmax(180px, 1.5fr) minmax(190px, 1.2fr) auto auto;
  align-items: center; gap: 10px 14px; padding: 12px 18px; border-bottom: 1px solid var(--line-2);
}
.item-row:last-child { border-bottom: 0; }
.item-main { display: flex; align-items: center; gap: 8px; min-width: 0; }
.item-title { font-size: 13.5px; font-weight: 600; color: var(--ink); min-width: 0; }
.item-verdicts { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.verdict-pill {
  display: inline-flex; align-items: center; height: 24px; padding: 0 8px; border-radius: 7px;
  font-size: 11.5px; font-weight: 700; font-family: var(--mono); white-space: nowrap;
}
.verdict-pill.v-ac { background: var(--green-bg); color: var(--green); }
.verdict-pill.v-fail { background: var(--red-bg); color: var(--red); }
.verdict-pill.v-run { background: var(--primary-50); color: var(--primary); }
.verdict-pill.v-idle { background: #F1F4F9; color: var(--ink-3); }
.item-state { white-space: nowrap; }
.item-ops { display: flex; align-items: center; gap: 6px; justify-content: flex-end; flex-wrap: wrap; }
.item-error { grid-column: 1 / -1; font-size: 12px; color: var(--red); background: #FFF8F7; border: 1px solid #F6DDD9; border-radius: 8px; padding: 7px 10px; word-break: break-word; }

.ai-settings-grid { display: flex; flex-direction: column; gap: 16px; }
.prov-card { border: 1px solid var(--line); border-radius: 12px; padding: 13px 14px; margin-bottom: 10px; background: #fff; }
.prov-card:last-child { margin-bottom: 0; }
.prov-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.prov-name { gap: 6px; }
.prov-ops { display: flex; align-items: center; gap: 6px; flex: none; }
.prov-meta { margin-top: 7px; font-size: 12px; color: var(--ink-2); word-break: break-all; line-height: 1.55; }
.prov-bottom { display: flex; align-items: center; gap: 9px; margin-top: 9px; flex-wrap: wrap; }
.test-msg { font-size: 12.5px; font-weight: 600; color: var(--green); word-break: break-word; }
.test-msg.err { color: var(--red); }

.style-toolbar { display: flex; gap: 8px; margin-bottom: 14px; }
.style-toolbar .select { flex: 1; min-width: 0; }
.style-card .field { margin-bottom: 12px; }
.code-ta { font-family: var(--mono); font-size: 12.5px; line-height: 1.65; background: #FAFBFD; }
.style-actions { display: flex; justify-content: flex-end; gap: 9px; margin-top: 4px; }
.chip-row { display: flex; gap: 6px; flex-wrap: wrap; }
.ai-chip {
  display: inline-flex; align-items: center; gap: 5px; height: 32px; padding: 0 11px; border-radius: 9px;
  border: 1px solid transparent; background: #F5F7FB; color: #5d6b82; font-size: 13px; font-weight: 600;
  cursor: pointer; white-space: nowrap; transition: all .15s;
}
.ai-chip:hover { background: #EDF2FA; }
.ai-chip.active { background: var(--primary-50); color: var(--primary); border-color: #D5E0FF; }
.check-line { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--ink-2); margin: 2px 0 12px; }
.check-line input { accent-color: var(--primary); }

.detail-meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.warning-box { border: 1px solid #F3D8B7; background: var(--orange-bg); border-radius: 10px; padding: 9px 12px; font-size: 12.5px; color: #8C5410; }
.warning-box b { display: block; margin-bottom: 4px; }
.warning-box ul { margin: 0; padding-left: 18px; }
.verif-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.verif-card { border: 1px solid var(--line); border-radius: 11px; padding: 10px 12px; min-width: 0; }
.verif-line { font-size: 12.5px; margin-top: 6px; word-break: break-word; }
.verif-err { margin-top: 6px; font-size: 12px; color: var(--red); background: #FFF8F7; border-radius: 7px; padding: 6px 8px; word-break: break-word; white-space: pre-wrap; }
.draft-head { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; font-size: 14px; }
.draft-complexity { margin-top: 2px; }
.draft-block { display: flex; flex-direction: column; gap: 5px; }
.draft-label { font-size: 12.5px; font-weight: 700; color: var(--ink-2); }
.draft-text { margin: 0; font-family: var(--sans); font-size: 13px; line-height: 1.7; white-space: pre-wrap; word-break: break-word; background: #FAFBFD; border: 1px solid var(--line-2); border-radius: 10px; padding: 10px 12px; max-height: 220px; overflow: auto; }
.code-view { margin: 0; font-family: var(--mono); font-size: 12.5px; line-height: 1.65; white-space: pre; overflow: auto; background: var(--dark); color: #E2E8F0; border-radius: 12px; padding: 13px 14px; max-height: 360px; }
.log-box { border-top: 1px solid var(--line-2); padding-top: 10px; font-size: 12.5px; color: var(--ink-2); }
.log-box summary { cursor: pointer; font-weight: 700; color: var(--ink); }
.log-line { margin-top: 5px; line-height: 1.55; word-break: break-word; }
.log-line .muted { margin-right: 6px; font-size: 11.5px; }

@media (max-width: 1100px) {
  .ai-setup-grid { grid-template-columns: 1fr; }
}
@media (max-width: 900px) {
  .item-row { grid-template-columns: minmax(0, 1fr) auto; }
  .item-verdicts { grid-column: 1 / -1; order: 3; }
  .item-state { grid-column: 2; grid-row: 1; justify-self: end; }
  .item-ops { grid-column: 1 / -1; justify-content: flex-start; order: 4; }
}
@media (max-width: 700px) {
  .ai-page { padding: 18px 14px 48px; }
  .page-head { align-items: flex-start; flex-direction: column; gap: 12px; }
  .sec-head { gap: 8px; }
  .sec-actions { gap: 6px; }
  .sec-actions .clear-picked-btn { padding: 0 7px; }
  .sm-link { font-size: 12px; }
  .form-grid { grid-template-columns: 1fr; }
  .model-rate-grid { grid-template-columns: 1fr; }
  .task-top { flex-direction: column; }
  .task-ops { width: 100%; }
  .verif-grid { grid-template-columns: 1fr; }
  .item-row { padding: 12px 13px; }
  .card-pad { padding: 16px; }
}
</style>