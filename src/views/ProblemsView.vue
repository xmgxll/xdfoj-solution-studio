<script setup>
import { ref, reactive, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import {
  state, solutionsByProblem, toggleSelected, setSelected, clearSelection, isSelected,
  toast, statementEntryOf, statementOf, catalogOf, reloadState, stmtKey
} from '../lib/store'
import { DIFFICULTIES, DIFF_COLORS, diffBadgeClass, fmtTime, readLS, writeLS, downloadBlob, pad2 } from '../lib/utils'
import { exportPackage } from '../lib/package'
import { ensureCatalog, syncCatalog, getCatalogStatus, fetchProblemStatus } from '../lib/api'
import Icon from '../components/Icon.vue'

const router = useRouter()

const view = ref('all')
const diff = ref('')
const tag = ref('')
const q = ref('')
const sort = ref('updated')
const mode = ref(readLS('studio:viewMode', 'list'))
const tagsExpanded = ref(false)
const page = ref(Math.max(1, Number(readLS('studio:page', 1)) || 1))
const pageSize = ref(Number(readLS('studio:pageSize', 20)) || 20)
watch(page, (v) => writeLS('studio:page', v))
watch(pageSize, (v) => writeLS('studio:pageSize', v))

const exportingPkg = ref(false)

/* ---------- 自动同步 XDFOJ 全部题目（服务端多页拉取 → 本地硬盘数据库登记题号） ---------- */

const syncing = ref(false)
const syncProgress = reactive({ page: 0, totalPages: 0, fetched: 0, total: 0 })
const catalogMeta = computed(() => state.catalogMeta)
const ojCount = computed(() => state.problems.length)
const progressPct = computed(() => {
  const p = syncProgress
  if (!p.totalPages) return 8
  return Math.min(100, Math.max(8, Math.round((p.page / p.totalPages) * 100)))
})
let pollTimer = null
let autoStarted = false

function applyStatus(st) {
  if (!st) return
  syncing.value = !!st.syncing
  const pr = st.progress || {}
  syncProgress.page = pr.page || 0
  syncProgress.totalPages = pr.totalPages || 0
  syncProgress.fetched = pr.fetched || 0
  syncProgress.total = pr.total || 0
}

function waitCatalogDone() {
  return new Promise((resolve) => {
    const tick = async () => {
      try {
        const st = await getCatalogStatus()
        applyStatus(st)
        if (!st.syncing) return resolve(st)
      } catch { /* 本地服务短暂不可用时继续轮询 */ }
      pollTimer = setTimeout(tick, 650)
    }
    pollTimer = setTimeout(tick, 500)
  })
}

/** 同步 OJ 全部题目：auto=true 为进入题库页自动触发（服务端 6 小时内已同步过则跳过网络拉取，只补登记缺失题号） */
async function syncCatalogNow({ auto = false } = {}) {
  if (syncing.value) return
  syncing.value = true
  if (auto) { syncProgress.page = 0; syncProgress.totalPages = 0; syncProgress.fetched = 0; syncProgress.total = 0 }
  try {
    const r = await syncCatalog({ auto })
    applyStatus(r)
    let st = r
    if (r.syncing) st = await waitCatalogDone()
    clearTimeout(pollTimer)
    if (st.error) {
      toast('同步 OJ 题库失败：' + st.error, 'error', 4200)
      return
    }
    if (st.lastAdded > 0 || (!st.upToDate && st.syncedAt)) {
      await ensureCatalog()
      await reloadState()
    }
    if (st.upToDate) {
      if (st.lastAdded > 0) {
        toast(`${auto ? '已自动同步' : '已同步'} OJ 题目：补登记 ${st.lastAdded} 道，题库共 ${state.problems.length} 道题`)
      } else if (!auto) {
        toast(`OJ 题目已是最新（共 ${st.count} 道）`)
      }
      return
    }
    toast(`${auto ? '已自动同步' : '已同步'} ${st.count} 道 OJ 题目（新增登记 ${st.lastAdded || 0} 题），题库共 ${state.problems.length} 道题`, 'success', 3400)
  } catch (e) {
    toast('同步 OJ 题库失败：' + (e.message || e), 'error', 4200)
  } finally {
    clearTimeout(pollTimer)
    syncing.value = false
  }
}

async function bootCatalog() {
  if (autoStarted || !state.ready) return
  autoStarted = true
  try { await ensureCatalog() } catch { /* 忽略，下面 sync 会给出错误提示 */ }
  await syncCatalogNow({ auto: true })
}
watch(() => state.ready, (ok) => { if (ok) bootCatalog() }, { immediate: true })

/* ---------- 题目展示辅助：优先用 OJ 题目目录元数据（标题/难度/知识点），没有时退回实时题面 ---------- */

function metaOf(p) {
  const c = catalogOf(p)
  const s = statementOf(p)
  return {
    title: c?.title || s?.title || '',
    difficulty: c?.difficulty || s?.difficulty || '',
    tags: (c?.tags && c.tags.length) ? c.tags : (s?.tags || [])
  }
}
function titleOf(p) {
  const t = metaOf(p).title
  if (t) return t
  if (!p.ojId) return '未登记题号'
  const e = statementEntryOf(p)
  if (e?.loading) return '正在获取题面…'
  if (e?.error) return '题面获取失败'
  return '待获取题面'
}
function diffOf(p) {
  return metaOf(p).difficulty
}
function tagsOf(p) {
  return metaOf(p).tags
}
function subOf(p) {
  const s = statementOf(p)
  return s?.timeLimit ? `${s.timeLimit} / ${s.memoryLimit || '—'}` : ''
}

/* ---------- 题目状态：做题状态 + 题解状态 + 团队 / 训练 / 比赛来源 ---------- */

const passMap = reactive({})
const sourceMap = reactive({})
const statusLoaded = ref(false)
const statusFailed = ref(false)
const sourcesRefreshing = ref(false)
let statusPollTimer = null
let statusPollCount = 0

const PASS_META = {
  ac: { key: 'ac', label: '已通过', icon: 'check' },
  fail: { key: 'fail', label: '未通过', icon: 'x' },
  judging: { key: 'judging', label: '判题中', icon: 'clock' },
  todo: { key: 'todo', label: '未做', icon: '' },
  loading: { key: 'loading', label: '读取中', icon: '' },
  unknown: { key: 'unknown', label: '—', icon: '' }
}
function passMetaOf(p) {
  const key = stmtKey(p?.ojId)
  if (!key) return PASS_META.unknown
  if (!statusLoaded.value) return PASS_META.loading
  if (statusFailed.value && !passMap[key]) return PASS_META.unknown
  return PASS_META[passMap[key]] || PASS_META.todo
}

const SOURCE_META = {
  team: { key: 'team', label: '团队', cls: 'team', icon: 'users' },
  train: { key: 'train', label: '训练', cls: 'train', icon: 'book-open' },
  'contest-live': { key: 'contest-live', label: '比赛 · 进行中', cls: 'contest-live', icon: 'flag' },
  'contest-upcoming': { key: 'contest-upcoming', label: '比赛 · 未开始', cls: 'contest-upcoming', icon: 'flag' },
  'contest-end': { key: 'contest-end', label: '比赛 · 已结束', cls: 'contest-end', icon: 'flag' }
}
function sourceTagsOf(p) {
  const key = stmtKey(p?.ojId)
  const arr = key ? (sourceMap[key] || []) : []
  const out = []
  for (const s of arr) {
    if (s.type === 'team') out.push(SOURCE_META.team)
    else if (s.type === 'train') out.push(SOURCE_META.train)
    else if (s.type === 'contest') {
      if (s.state === 'live') out.push(SOURCE_META['contest-live'])
      else if (s.state === 'upcoming') out.push(SOURCE_META['contest-upcoming'])
      else out.push(SOURCE_META['contest-end'])
    }
  }
  return out
}
function hasSolOf(p) {
  return (solutionsByProblem.value.get(p.id) || []).length > 0
}

async function loadProblemStatus({ refresh = false, silent = false } = {}) {
  if (!silent) statusFailed.value = false
  try {
    const data = await fetchProblemStatus({ refresh })
    for (const k of Object.keys(passMap)) delete passMap[k]
    for (const k of Object.keys(sourceMap)) delete sourceMap[k]
    for (const [k, v] of Object.entries(data.statuses || {})) passMap[k] = v
    for (const [k, v] of Object.entries(data.sources || {})) sourceMap[k] = v
    statusLoaded.value = true
    statusFailed.value = false
    sourcesRefreshing.value = !!data.sourcesRefreshing
    clearTimeout(statusPollTimer)
    if (sourcesRefreshing.value && statusPollCount < 24) {
      statusPollCount++
      statusPollTimer = setTimeout(() => loadProblemStatus({ silent: true }), 5000)
    } else if (!sourcesRefreshing.value) {
      statusPollCount = 0
    }
  } catch (e) {
    if (e?.code === 'NEED_LOGIN') return
    statusLoaded.value = true
    statusFailed.value = !Object.keys(passMap).length
    console.warn('[problems] 读取题目状态失败：' + (e?.message || e))
  }
}

onMounted(() => { loadProblemStatus({ refresh: true }) })

/* ---------- 统计与筛选 ---------- */

const recentCutoff = computed(() => Date.now() - 7 * 24 * 3600 * 1000)

const stats = computed(() => {
  const total = state.problems.length
  const withSol = state.problems.filter((p) => (solutionsByProblem.value.get(p.id) || []).length > 0).length
  const solTotal = state.solutions.length
  const now = new Date()
  const monthPrefix = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`
  const history = readLS('studio:exportHistory', [])
  const monthExports = history.filter((h) => String(h.at || '').slice(0, 7) === monthPrefix).length
  return {
    total, withSol, pending: total - withSol, solTotal, monthExports,
    pct: total ? Number(((withSol / total) * 100).toFixed(1)) : 0,
    avg: total ? (solTotal / total).toFixed(1) : '0'
  }
})

const viewCounts = computed(() => ({
  all: state.problems.length,
  with: stats.value.withSol,
  pending: stats.value.pending,
  recent: state.problems.filter((p) => {
    const t = new Date(p.updatedAt || 0).getTime()
    return t && t >= recentCutoff.value
  }).length
}))

// 难度 / 知识点统计来自 OJ 题目目录（没有目录信息时退回实时题面）
const diffCounts = computed(() => {
  const map = {}
  for (const p of state.problems) {
    const d = catalogOf(p)?.difficulty || statementOf(p)?.difficulty
    if (!d) continue
    map[d] = (map[d] || 0) + 1
  }
  return map
})

const tagList = computed(() => {
  const map = new Map()
  for (const p of state.problems) for (const t of tagsOf(p)) map.set(t, (map.get(t) || 0) + 1)
  return [...map.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh'))
})
const visibleTags = computed(() => (tagsExpanded.value ? tagList.value : tagList.value.slice(0, 10)))

const diffOrder = Object.fromEntries(DIFFICULTIES.map((d, i) => [d, i]))

const filtered = computed(() => {
  const kw = q.value.trim().toLowerCase()
  let list = state.problems.filter((p) => {
    const sols = solutionsByProblem.value.get(p.id) || []
    if (view.value === 'with' && !sols.length) return false
    if (view.value === 'pending' && sols.length) return false
    if (view.value === 'recent') {
      const t = new Date(p.updatedAt || 0).getTime()
      if (!t || t < recentCutoff.value) return false
    }
    const m = metaOf(p)
    if (diff.value && m.difficulty !== diff.value) return false
    if (tag.value && !m.tags.includes(tag.value)) return false
    if (kw) {
      const hay = [p.ojId, m.title, m.difficulty, ...m.tags].join(' ').toLowerCase()
      if (!hay.includes(kw)) return false
    }
    return true
  })
  const byTime = (x) => new Date(x || 0).getTime() || 0
  if (sort.value === 'updated') list = [...list].sort((a, b) => byTime(b.updatedAt) - byTime(a.updatedAt))
  else if (sort.value === 'created') list = [...list].sort((a, b) => byTime(b.createdAt) - byTime(a.createdAt))
  else if (sort.value === 'title') list = [...list].sort((a, b) => String(a.ojId || '').localeCompare(String(b.ojId || ''), 'zh', { numeric: true }))
  else if (sort.value === 'solutions') list = [...list].sort((a, b) => (solutionsByProblem.value.get(b.id) || []).length - (solutionsByProblem.value.get(a.id) || []).length)
  else if (sort.value === 'difficulty') list = [...list].sort((a, b) => (diffOrder[metaOf(a).difficulty] ?? 99) - (diffOrder[metaOf(b).difficulty] ?? 99))
  return list
})

/* ---------- 分页（题库同步后会有数千道题，表格按页渲染） ---------- */

const totalPages = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize.value)))
const paged = computed(() => {
  const start = (page.value - 1) * pageSize.value
  return filtered.value.slice(start, start + pageSize.value)
})
watch([view, diff, tag, q, sort, pageSize], () => { page.value = 1 })
watch(totalPages, (n) => { if (page.value > n) page.value = n })

function setView(v) { view.value = v }
function toggleDiff(d) { diff.value = diff.value === d ? '' : d }
function toggleTag(t) { tag.value = tag.value === t ? '' : t }
function resetFilters() { view.value = 'all'; diff.value = ''; tag.value = ''; q.value = '' }

/* ---------- 选择（分页后「全选」= 全选当前页） ---------- */

const allChecked = computed(() => paged.value.length > 0 && paged.value.every((p) => isSelected(p.id)))
const someChecked = computed(() => paged.value.some((p) => isSelected(p.id)) && !allChecked.value)

function toggleAll() {
  const ids = paged.value.map((p) => p.id)
  if (allChecked.value) setSelected(state.selectedIds.filter((id) => !ids.includes(id)))
  else setSelected([...state.selectedIds, ...ids])
}
function toggleRow(p) { toggleSelected(p.id) }
function setMode(m) { mode.value = m; writeLS('studio:viewMode', m) }

/* ---------- 跳转 / 操作 ---------- */

function openEdit(p) {
  writeLS('studio:lastProblemId', p.id)
  router.push(`/problems/${p.id}/edit`)
}

function goExport() {
  router.push('/export')
}

function goAi() {
  if (!state.selectedIds.length) return
  router.push('/ai')
}

async function exportSelectedPackage() {
  if (!state.selectedIds.length || exportingPkg.value) return
  exportingPkg.value = true
  try {
    const { blob, filename, manifest } = await exportPackage({
      scope: 'selected', problemIds: [...state.selectedIds],
      include: { assets: true, notes: true }
    })
    downloadBlob(blob, filename)
    toast(`已导出数据包 ${filename}`)
  } catch (e) {
    toast('导出失败：' + (e.message || e), 'error')
  } finally {
    exportingPkg.value = false
  }
}

onBeforeUnmount(() => {
  clearTimeout(pollTimer)
  clearTimeout(statusPollTimer)
})
</script>

<template>
  <div class="page problems-page" :class="{ 'has-bar': state.selectedIds.length > 0 }">
    <div class="page-head">
      <div>
        <h1 class="page-title">题库</h1>
        <p class="page-sub">XDFOJ 题库 · 共 {{ stats.total }} 道题</p>
      </div>
    </div>

    <div class="layout">
      <!-- 左侧筛选栏 -->
      <aside class="sidebar">
        <div class="card card-pad side-card">
          <div class="side-title">视图</div>
          <button v-for="v in [
            { key: 'all', label: '全部题目', icon: 'book-open' },
            { key: 'with', label: '已有题解', icon: 'check-circle' },
            { key: 'pending', label: '待补充题解', icon: 'clock' },
            { key: 'recent', label: '最近编辑', icon: 'edit' }
          ]" :key="v.key" class="side-item" :class="{ on: view === v.key }" type="button" @click="setView(v.key)">
            <Icon :name="v.icon" :size="16" />
            <span class="grow">{{ v.label }}</span>
            <span class="cnt">{{ viewCounts[v.key] }}</span>
          </button>

          <div class="side-title mt">难度</div>
          <button v-for="d in DIFFICULTIES" :key="d" class="side-item" :class="{ on: diff === d }" type="button" @click="toggleDiff(d)">
            <span class="dot" :style="{ background: DIFF_COLORS[d] }"></span>
            <span class="grow">{{ d }}</span>
            <span class="cnt">{{ diffCounts[d] || 0 }}</span>
          </button>

          <div class="row-between mt">
            <div class="side-title" style="margin: 0">知识点</div>
            <button v-if="tag" class="link clear-tag" type="button" @click="tag = ''">清除</button>
          </div>
          <div class="tag-cloud">
            <button v-for="t in visibleTags" :key="t.name" class="chip" :class="{ active: tag === t.name }" type="button" @click="toggleTag(t.name)">
              {{ t.name }} <span class="tag-n">{{ t.count }}</span>
            </button>
            <button v-if="tagList.length > 10" class="chip ghost-chip" type="button" @click="tagsExpanded = !tagsExpanded">
              {{ tagsExpanded ? '收起' : `+${tagList.length - 10}` }}
            </button>
          </div>
          <button v-if="view !== 'all' || diff || tag || q" class="btn btn-block btn-sm reset-btn" type="button" @click="resetFilters">
            <Icon name="rotate-ccw" :size="14" /> 重置筛选
          </button>
        </div>

        <div class="card card-pad sync-card">
          <div class="row">
            <div class="sync-ic"><Icon name="cloud" :size="17" /></div>
            <div class="grow">
              <div class="sync-title">XDFOJ 同步</div>
              <div class="sync-sub">
                <span class="dot" :style="{ background: state.serverOnline ? 'var(--green)' : 'var(--orange)' }"></span>
                {{ state.serverOnline ? '账号已登录' : '本地服务未连接' }}
              </div>
            </div>
          </div>
          <div class="sync-line">
            OJ 题目目录：{{ catalogMeta.count || 0 }} / {{ catalogMeta.total || 0 }} 题
            <template v-if="catalogMeta.syncedAt"><br />上次同步 {{ fmtTime(catalogMeta.syncedAt) }}</template>
          </div>
          <div v-if="syncing" class="sync-progress">
            <div class="sync-bar"><div class="sync-fill" :style="{ width: progressPct + '%' }"></div></div>
            <div class="sync-line">
              <template v-if="syncProgress.totalPages">正在同步全部题目：第 {{ syncProgress.page }}/{{ syncProgress.totalPages }} 页 · 已获取 {{ syncProgress.fetched }}/{{ syncProgress.total || '…' }} 题</template>
              <template v-else>正在连接 OJ 获取题目列表…</template>
            </div>
          </div>
          <button class="btn btn-sm btn-block btn-soft sync-now-btn" type="button" :disabled="syncing || !state.serverOnline" @click="syncCatalogNow({ auto: false })">
            <span v-if="syncing" class="spin"></span><Icon v-else name="refresh" :size="14" />
            {{ syncing ? `正在同步 ${syncProgress.page}/${syncProgress.totalPages || '…'} 页…` : '同步全部 OJ 题目' }}
          </button>
          <div class="sync-hint">只同步题号与目录，题面实时获取</div>
        </div>
      </aside>

      <!-- 主内容 -->
      <section class="main-col">
        <div class="stats-grid">
          <div class="card stat-card">
            <div class="stat-ic"><Icon name="book-open" :size="20" /></div>
            <div>
              <div class="stat-num">{{ stats.total }}</div>
              <div class="stat-label">题目总数</div>
            </div>
          </div>
          <div class="card stat-card">
            <div class="stat-ic"><Icon name="edit" :size="20" /></div>
            <div>
              <div class="stat-num">{{ stats.withSol }}</div>
              <div class="stat-label">已有题解</div>
            </div>
          </div>
          <div class="card stat-card">
            <div class="stat-ic"><Icon name="layers" :size="20" /></div>
            <div>
              <div class="stat-num">{{ stats.solTotal }}</div>
              <div class="stat-label">解法总数</div>
            </div>
          </div>
          <div class="card stat-card">
            <div class="stat-ic"><Icon name="download" :size="20" /></div>
            <div>
              <div class="stat-num">{{ stats.monthExports }}</div>
              <div class="stat-label">本月导出</div>
            </div>
          </div>
        </div>

        <div class="card table-card">
          <div class="toolbar">
            <div class="search-box" style="width: 300px">
              <Icon name="search" />
              <input v-model="q" class="input" placeholder="搜索题号、标题、知识点…" />
            </div>
            <span class="muted count-text">共 {{ filtered.length }} 道题</span>
            <div class="grow"></div>
            <select v-model="sort" class="select sort-select" aria-label="排序方式">
              <option value="updated">最近更新</option>
              <option value="created">最近添加</option>
              <option value="title">按题号</option>
              <option value="difficulty">按难度</option>
              <option value="solutions">按解法数</option>
            </select>
            <div class="seg view-seg">
              <button type="button" :class="{ on: mode === 'list' }" title="列表视图" @click="setMode('list')"><Icon name="rows" /></button>
              <button type="button" :class="{ on: mode === 'grid' }" title="网格视图" @click="setMode('grid')"><Icon name="grid" /></button>
            </div>
          </div>

          <!-- 列表视图 -->
          <div v-if="filtered.length && mode === 'list'" class="table-wrap">
            <table class="tbl">
              <thead>
                <tr>
                  <th style="width: 42px">
                    <button class="ck" :class="{ on: allChecked, partial: someChecked }" type="button" aria-label="全选当前页" title="全选当前页" @click="toggleAll">
                      <Icon v-if="allChecked" name="check" /><Icon v-else-if="someChecked" name="minus" />
                    </button>
                  </th>
                  <th>题目</th>
                  <th class="st-head">状态</th>
                  <th style="width: 96px">难度</th>
                  <th style="width: 210px">知识点</th>
                  <th style="width: 112px">更新时间</th>
                  <th style="width: 104px">操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="p in paged" :key="p.id" :class="{ selected: isSelected(p.id) }" @click="toggleRow(p)">
                  <td @click.stop>
                    <button class="ck" :class="{ on: isSelected(p.id) }" type="button" :aria-label="'选择 ' + titleOf(p)" @click="toggleSelected(p.id)">
                      <Icon v-if="isSelected(p.id)" name="check" />
                    </button>
                  </td>
                  <td>
                    <div class="prob-cell">
                      <span v-if="p.ojId" class="oj-chip">{{ p.ojId }}</span>
                      <div class="prob-text">
                        <a class="prob-title" :class="{ failed: titleOf(p) === '题面获取失败' }" href="#" :title="titleOf(p)" @click.prevent.stop="openEdit(p)">{{ titleOf(p) }}</a>
                        <div v-if="subOf(p)" class="prob-sub ellipsis">{{ subOf(p) }}</div>
                      </div>
                    </div>
                  </td>
                  <td>
                    <div class="st-col-wrap">
                      <div class="st-line">
                        <span class="st-pill" :class="passMetaOf(p).key">
                          <span v-if="passMetaOf(p).icon || passMetaOf(p).key === 'todo'" class="st-ic">
                            <span v-if="passMetaOf(p).key === 'todo'" class="st-dot"></span>
                            <Icon v-else :name="passMetaOf(p).icon" :size="passMetaOf(p).key === 'judging' ? 11 : 10" />
                          </span>
                          {{ passMetaOf(p).label }}
                        </span>
                        <span v-for="s in sourceTagsOf(p)" :key="s.key" class="src-chip" :class="s.cls">
                          <Icon :name="s.icon" :size="11" />{{ s.label }}
                        </span>
                      </div>
                      <div class="sol-line" :class="hasSolOf(p) ? 'done' : 'todo'">
                        <Icon name="edit" :size="11" />
                        {{ hasSolOf(p) ? '已写题解' : '未写题解' }}
                      </div>
                    </div>
                  </td>
                  <td>
                    <span v-if="diffOf(p)" class="badge" :class="diffBadgeClass(diffOf(p))">{{ diffOf(p) }}</span>
                    <span v-else class="muted">—</span>
                  </td>
                  <td>
                    <div class="tag-cell">
                      <span v-for="t in tagsOf(p).slice(0, 2)" :key="t" class="chip static">{{ t }}</span>
                      <span v-if="tagsOf(p).length > 2" class="chip static more-tag">+{{ tagsOf(p).length - 2 }}</span>
                      <span v-if="!tagsOf(p).length" class="muted">—</span>
                    </div>
                  </td>
                  <td class="time-cell">{{ p.updatedAt ? fmtTime(p.updatedAt) : '—' }}</td>
                  <td @click.stop>
                    <button class="btn btn-sm action-btn" type="button" @click="openEdit(p)">
                      {{ (solutionsByProblem.get(p.id) || []).length ? '编辑题解' : '写题解' }}
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <!-- 网格视图 -->
          <div v-else-if="filtered.length && mode === 'grid'" class="grid-wrap">
            <div v-for="p in paged" :key="p.id" class="prob-card" :class="{ selected: isSelected(p.id) }" @click="toggleRow(p)">
              <div class="row-between">
                <div class="row" @click.stop>
                  <button class="ck" :class="{ on: isSelected(p.id) }" type="button" @click="toggleSelected(p.id)">
                    <Icon v-if="isSelected(p.id)" name="check" />
                  </button>
                  <span v-if="p.ojId" class="oj-chip">{{ p.ojId }}</span>
                </div>
                <span v-if="diffOf(p)" class="badge" :class="diffBadgeClass(diffOf(p))">{{ diffOf(p) }}</span>
                <span v-else class="badge b-gray">—</span>
              </div>
              <a class="pc-title" href="#" @click.prevent.stop="openEdit(p)">{{ titleOf(p) }}</a>
              <div class="pc-status">
                <div class="st-line">
                  <span class="st-pill" :class="passMetaOf(p).key">
                    <span v-if="passMetaOf(p).icon || passMetaOf(p).key === 'todo'" class="st-ic">
                      <span v-if="passMetaOf(p).key === 'todo'" class="st-dot"></span>
                      <Icon v-else :name="passMetaOf(p).icon" :size="passMetaOf(p).key === 'judging' ? 11 : 10" />
                    </span>
                    {{ passMetaOf(p).label }}
                  </span>
                  <span v-for="s in sourceTagsOf(p)" :key="s.key" class="src-chip" :class="s.cls">
                    <Icon :name="s.icon" :size="11" />{{ s.label }}
                  </span>
                </div>
                <div class="sol-line" :class="hasSolOf(p) ? 'done' : 'todo'">
                  <Icon name="edit" :size="11" />
                  {{ hasSolOf(p) ? '已写题解' : '未写题解' }}
                </div>
              </div>
              <div class="pc-tags">
                <span v-for="t in tagsOf(p).slice(0, 3)" :key="t" class="chip static">{{ t }}</span>
                <span v-if="!tagsOf(p).length" class="muted" style="font-size: 12px">—</span>
              </div>
              <div class="pc-meta">
                <span class="muted">{{ p.updatedAt ? fmtTime(p.updatedAt) + ' 更新' : '尚未编辑' }}</span>
              </div>
              <div class="row pc-actions" @click.stop>
                <button class="btn btn-sm action-btn grow" type="button" @click="openEdit(p)">
                  {{ (solutionsByProblem.get(p.id) || []).length ? '编辑题解' : '写题解' }}
                </button>
              </div>
            </div>
          </div>

          <!-- 空状态 -->
          <div v-else class="empty">
            <div class="empty-ic"><Icon :name="state.problems.length ? 'search' : 'book-open'" :size="26" /></div>
            <h3 v-if="state.problems.length">没有找到符合条件的题目</h3>
            <h3 v-else-if="syncing">正在从 XDFOJ 同步全部题目…</h3>
            <h3 v-else>题库还是空的</h3>
            <p v-if="state.problems.length">换个关键词，或者 <button class="link reset-inline" type="button" @click="resetFilters">重置筛选条件</button></p>
            <p v-else-if="syncing">首次同步需要拉取全部题目列表，请稍候片刻</p>
            <p v-else>点击左侧「同步全部 OJ 题目」从 XDFOJ 拉取全部题目，即可开始编写题解</p>
            <div v-if="!state.problems.length && !syncing" class="row" style="justify-content: center; margin-top: 14px">
              <button class="btn btn-primary" type="button" :disabled="!state.serverOnline" @click="syncCatalogNow({ auto: false })"><Icon name="refresh" :size="16" /> 同步全部 OJ 题目</button>
            </div>
          </div>

          <!-- 分页 -->
          <div v-if="filtered.length" class="pager">
            <span class="muted">共 {{ filtered.length }} 道题 · 第 {{ page }} / {{ totalPages }} 页</span>
            <div class="grow"></div>
            <select v-model.number="pageSize" class="select pager-size" aria-label="每页条数">
              <option :value="20">20 条/页</option>
              <option :value="50">50 条/页</option>
              <option :value="100">100 条/页</option>
            </select>
            <button class="btn btn-sm" type="button" :disabled="page <= 1" @click="page = 1">首页</button>
            <button class="btn btn-sm" type="button" :disabled="page <= 1" @click="page--">上一页</button>
            <button class="btn btn-sm" type="button" :disabled="page >= totalPages" @click="page++">下一页</button>
            <button class="btn btn-sm" type="button" :disabled="page >= totalPages" @click="page = totalPages">末页</button>
          </div>
        </div>
      </section>
    </div>

    <!-- 底部悬浮操作条 -->
    <transition name="bar">
      <div v-if="state.selectedIds.length" class="float-bar">
        <span class="fb-count">已选 <b>{{ state.selectedIds.length }}</b> 题</span>
        <div class="fb-sep"></div>
        <button class="fb-btn" type="button" @click="goAi"><Icon name="sparkles" :size="15" /> AI 生成</button>
        <button class="fb-btn" type="button" @click="goExport"><Icon name="download" :size="15" /> 导出 PDF</button>
        <button class="fb-btn" type="button" :disabled="exportingPkg" @click="exportSelectedPackage">
          <span v-if="exportingPkg" class="spin"></span><Icon v-else name="package" :size="15" /> 导出数据包
        </button>
        <button class="fb-btn ghost" type="button" @click="clearSelection"><Icon name="x" :size="15" /> 取消选择</button>
      </div>
    </transition>
  </div>
</template>

<style scoped>
.problems-page.has-bar { padding-bottom: 110px; }
.layout { display: grid; grid-template-columns: 252px minmax(0, 1fr); gap: 20px; align-items: start; }

/* 侧栏 */
.sidebar { display: flex; flex-direction: column; gap: 16px; position: sticky; top: 84px; }
.side-card { padding: 16px 14px; }
.side-title { font-size: 12px; font-weight: 800; color: var(--ink-3); letter-spacing: .6px; padding: 0 8px 8px; }
.side-title.mt { margin-top: 14px; }
.side-item {
  display: flex; align-items: center; gap: 9px; width: 100%; height: 36px; padding: 0 10px;
  border: 0; background: transparent; border-radius: 9px; font-weight: 600; font-size: 13.5px;
  color: var(--ink-2); text-align: left; transition: all .14s;
}
.side-item .ic { color: var(--ink-3); }
.side-item:hover { background: #F4F7FC; color: var(--ink); }
.side-item.on { background: var(--primary-50); color: var(--primary); }
.side-item.on .ic { color: var(--primary); }
.side-item .cnt { font-size: 12px; font-weight: 700; color: var(--ink-3); font-variant-numeric: tabular-nums; }
.side-item.on .cnt { color: var(--primary); }
.tag-cloud { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 6px; }
.tag-cloud .chip { height: 26px; font-size: 12px; }
.tag-n { opacity: .6; font-size: 11px; margin-left: 2px; }
.ghost-chip { background: transparent; border: 1px dashed #CBD5E6; color: var(--ink-3); }
.clear-tag { font-size: 12px; padding: 0 8px 8px; }
.reset-btn { margin-top: 14px; }
.sync-card { padding: 16px; display: flex; flex-direction: column; gap: 10px; }
.sync-ic { width: 34px; height: 34px; border-radius: 10px; background: var(--primary-50); color: var(--primary); display: flex; align-items: center; justify-content: center; flex: none; }
.sync-now-btn { height: 36px; font-weight: 700; margin-top: 2px; }
.sync-title { font-weight: 800; font-size: 13.5px; }
.sync-sub { font-size: 12px; color: var(--ink-2); display: flex; align-items: center; gap: 6px; margin-top: 1px; }
.sync-sub .dot { width: 7px; height: 7px; }
.sync-line { font-size: 12px; color: var(--ink-3); line-height: 1.5; }
.sync-progress { display: flex; flex-direction: column; gap: 6px; padding: 9px 10px; border-radius: 10px; background: #F5F8FF; border: 1px solid #DCE6FF; }
.sync-bar { height: 6px; border-radius: 4px; background: #E1E9FB; overflow: hidden; }
.sync-fill { height: 100%; border-radius: 4px; background: var(--primary); transition: width .4s ease; }
.sync-hint { font-size: 11.5px; color: var(--ink-3); line-height: 1.55; margin-top: -4px; }

/* 主区 */
.main-col { display: flex; flex-direction: column; gap: 18px; min-width: 0; }
.stats-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; }
.stat-card { display: flex; align-items: center; gap: 14px; padding: 16px 18px; }
.stat-ic { width: 44px; height: 44px; border-radius: 12px; display: flex; align-items: center; justify-content: center; flex: none; background: #F2F4F8; color: #667085; }
.stat-card:first-child .stat-ic { background: var(--primary-50); color: var(--primary); }
.stat-num { font-size: 24px; font-weight: 800; line-height: 1.1; letter-spacing: -.5px; font-variant-numeric: tabular-nums; }
.stat-label { font-size: 13px; font-weight: 600; color: var(--ink-2); margin-top: 2px; }

.table-card { overflow: visible; }
.toolbar { display: flex; align-items: center; gap: 12px; padding: 14px 18px; border-bottom: 1px solid var(--line-2); flex-wrap: wrap; }
.count-text { font-size: 12.5px; white-space: nowrap; }
.sort-select { width: 124px; height: 34px; font-size: 13px; }
.view-seg button { padding: 0 9px; height: 28px; }
.table-wrap { overflow-x: auto; border-radius: 0; }
.table-card .tbl th:first-child, .table-card .tbl td:first-child { padding-left: 18px; }
.table-card .tbl th:last-child, .table-card .tbl td:last-child { padding-right: 18px; }
.table-card .tbl td { padding-top: 10px; padding-bottom: 10px; }
.tbl td { cursor: default; }
.tbl tbody tr { cursor: pointer; }

/* 状态列：做题状态 + 来源标签 + 题解状态 */
.st-head { width: 216px; }
.st-col-wrap { white-space: nowrap; }
.st-line { display: flex; align-items: center; gap: 6px; flex-wrap: nowrap; min-height: 24px; }
.st-pill {
  display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 9px 0 4px;
  border-radius: 8px; font-size: 12px; font-weight: 700; line-height: 1; border: 1px solid transparent; flex: none;
}
.st-pill.ac { background: #ECFDF3; color: #15803D; border-color: #CBEFD9; padding-left: 3px; }
.st-pill.fail { background: #FFF4EB; color: #C2410C; border-color: #FFDDC2; padding-left: 3px; }
.st-pill.judging { background: #EEF4FF; color: #2457D6; border-color: #D3E1FF; padding-left: 3px; }
.st-pill.todo { background: #F3F5F9; color: #64748B; border-color: #E3E8F0; padding-left: 5px; }
.st-pill.loading, .st-pill.unknown { background: #F3F5F9; color: #94A3B8; border-color: #E3E8F0; padding: 0 9px; }
.st-ic { width: 16px; height: 16px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; flex: none; }
.st-pill.ac .st-ic { background: #16A34A; color: #fff; }
.st-pill.fail .st-ic { background: #EA580C; color: #fff; }
.st-pill.judging .st-ic { background: #3D63F5; color: #fff; }
.st-pill.todo .st-ic { width: 14px; height: 14px; background: transparent; }
.st-ic :deep(.ic) { width: 10px; height: 10px; stroke-width: 3; }
.st-pill.judging .st-ic :deep(.ic) { width: 11px; height: 11px; stroke-width: 2; }
.st-dot { width: 12px; height: 12px; border-radius: 50%; border: 1.6px solid #9AA6B8; display: inline-block; background: #fff; }
.src-chip {
  display: inline-flex; align-items: center; gap: 3px; height: 20px; padding: 0 6px; border-radius: 6px;
  font-size: 11px; font-weight: 700; line-height: 1; border: 1px solid transparent; flex: none;
}
.src-chip.team { background: #F1F4F9; color: #475569; border-color: #E2E8F0; }
.src-chip.train { background: #F3EEFF; color: #6D28D9; border-color: #E4D8FF; }
.src-chip.contest-live { background: #FFF0F1; color: #BE123C; border-color: #FFD6DC; }
.src-chip.contest-end { background: #FFF5F5; color: #9F5360; border-color: #F4DDE1; }
.src-chip.contest-upcoming { background: #F8FAFC; color: #64748B; border-color: #E2E8F0; }
.src-chip :deep(.ic) { width: 11px; height: 11px; stroke-width: 1.8; }
.sol-line { display: flex; align-items: center; gap: 5px; margin-top: 4px; height: 17px; font-size: 11.5px; line-height: 1; }
.sol-line.done { color: #3D63F5; font-weight: 600; }
.sol-line.todo { color: #94A3B8; font-weight: 500; }
.sol-line :deep(.ic) { width: 11px; height: 11px; }
.pc-status { display: flex; flex-direction: column; gap: 4px; }
.pc-status .st-line { flex-wrap: wrap; }
.pc-status .sol-line { margin-top: 0; }

.prob-cell { display: flex; align-items: center; gap: 10px; min-width: 210px; }
.prob-text { min-width: 0; }
.prob-title { font-weight: 700; font-size: 14px; color: var(--ink); display: block; line-height: 1.35; }
.prob-title:hover { color: var(--primary); }
.prob-title.failed { color: #B42318; }
.prob-sub { font-size: 12px; color: var(--ink-3); margin-top: 2px; max-width: 280px; }
.tag-cell { display: flex; gap: 5px; flex-wrap: nowrap; overflow: hidden; }
.tag-cell .chip { height: 23px; padding: 0 8px; font-size: 11.5px; }
.more-tag { color: var(--ink-3); }
.time-cell { font-size: 12.5px; color: var(--ink-2); white-space: nowrap; font-variant-numeric: tabular-nums; }
.action-btn { height: 31px; padding: 0 12px; white-space: nowrap; gap: 4px; background: #fff; border: 1px solid var(--line); color: var(--ink); font-weight: 600; }
.action-btn:hover { border-color: #C7D4F5; color: var(--primary); background: #F7F9FF; }

/* 分页 */
.pager {
  display: flex; align-items: center; gap: 8px; padding: 12px 18px; border-top: 1px solid var(--line-2);
  font-size: 12.5px; flex-wrap: wrap;
}
.pager .btn-sm { height: 30px; padding: 0 11px; }
.pager-size { width: 104px; height: 30px; font-size: 12.5px; }

/* 网格 */
.grid-wrap { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 14px; padding: 18px; }
.prob-card { border: 1px solid var(--line); border-radius: 14px; padding: 14px 15px; background: #fff; cursor: pointer; transition: all .15s; display: flex; flex-direction: column; gap: 9px; }
.prob-card:hover { border-color: #C7D4F5; }
.prob-card.selected { border-color: var(--primary); background: #F6F9FF; }
.pc-title { font-weight: 800; font-size: 15px; line-height: 1.4; }
.pc-title:hover { color: var(--primary); }
.pc-tags { display: flex; gap: 5px; flex-wrap: wrap; min-height: 24px; }
.pc-tags .chip { height: 23px; padding: 0 8px; font-size: 11.5px; }
.pc-meta { display: flex; align-items: center; justify-content: space-between; font-size: 12px; gap: 6px; }
.pc-actions { margin-top: 2px; }

.empty { padding: 60px 20px; }
.reset-inline { border: 0; background: transparent; padding: 0; font-size: inherit; }

/* 悬浮操作条 */
.float-bar {
  position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 60;
  display: flex; align-items: center; gap: 6px; padding: 9px 12px 9px 20px;
  background: #141C2E; color: #E2E8F0; border-radius: 14px;
  box-shadow: 0 10px 28px rgba(15, 23, 42, .16); white-space: nowrap;
}
.fb-count { font-size: 13.5px; color: #CBD5E1; }
.fb-count b { color: #fff; font-size: 15px; margin-right: 2px; }
.fb-sep { width: 1px; height: 22px; background: rgba(255, 255, 255, .16); margin: 0 8px; }
.fb-btn {
  display: inline-flex; align-items: center; gap: 6px; height: 36px; padding: 0 14px;
  border-radius: 10px; border: 0; background: rgba(255, 255, 255, .08); color: #E2E8F0;
  font-weight: 600; font-size: 13px; cursor: pointer; transition: background .15s, color .15s;
}
.fb-btn:not(:disabled):hover { background: var(--primary); color: #fff; }
.fb-btn:disabled { opacity: .55; cursor: default; }
.fb-btn.ghost { background: transparent; color: #94A3B8; }
.fb-btn.ghost:hover { color: #fff; background: rgba(255, 255, 255, .08); }
.bar-enter-active, .bar-leave-active { transition: opacity .2s, transform .2s; }
.bar-enter-from, .bar-leave-to { opacity: 0; transform: translate(-50%, 16px); }

@media (max-width: 1240px) {
  .stats-grid { grid-template-columns: repeat(2, 1fr); }
}
@media (max-width: 1020px) {
  .layout { grid-template-columns: 1fr; }
  .sidebar { position: static; display: grid; grid-template-columns: 1fr 1fr; align-items: start; }
}
@media (max-width: 720px) {
  .page { padding: 18px 14px 50px; }
  .sidebar { grid-template-columns: 1fr; }
  .stats-grid { grid-template-columns: 1fr 1fr; gap: 10px; }
  .float-bar { max-width: calc(100vw - 20px); overflow-x: auto; padding-left: 14px; }
}
</style>