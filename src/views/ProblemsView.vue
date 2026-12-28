<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import {
  state, solutionsByProblem, solutionsOf, toggleSelected, setSelected, clearSelection, isSelected,
  deleteProblem, updateProblem, addProblem, toast
} from '../lib/store'
import { DIFFICULTIES, DIFF_COLORS, diffBadgeClass, fmtTime, readLS, writeLS, downloadBlob, todayStamp, nowISO, pad2 } from '../lib/utils'
import { exportPackage } from '../lib/package'
import { getRecentImports, syncAllProblemsFromOj, persistSettings } from '../lib/api'
import Icon from '../components/Icon.vue'
import ProblemFormModal from '../components/ProblemFormModal.vue'
import ImportOjModal from '../components/ImportOjModal.vue'
import Modal from '../components/Modal.vue'

const router = useRouter()
const route = useRoute()

const view = ref('all')
const diff = ref('')
const tag = ref('')
const q = ref('')
const sort = ref('updated')
const mode = ref(readLS('studio:viewMode', 'list'))
const tagsExpanded = ref(false)

const showForm = ref(false)
const editingProblem = ref(null)
const showImport = ref(false)
const openMenuId = ref(null)
const deleting = ref(null)
const showListModal = ref(false)
const listInput = ref('')
const exportingPkg = ref(false)
const syncing = ref(false)
const syncProgress = ref({ index: 0, total: 0 })
const ojCount = computed(() => state.problems.filter((p) => p.ojId).length)

/** 按题号（ojId）重新拉取本库全部题目的题面快照；只更新题面字段，题解按题号保留 */
async function syncAllStatements() {
  if (syncing.value) return
  const targets = state.problems.filter((p) => p.ojId)
  if (!targets.length) { toast('题库里还没有带题号的题目，请先从 OJ 导入', 'error'); return }
  syncing.value = true
  syncProgress.value = { index: 0, total: targets.length }
  try {
    const r = await syncAllProblemsFromOj((p) => { syncProgress.value = { index: p.index, total: p.total } })
    await persistSettings({ lastSyncAt: nowISO() })
    state.connection = { ...state.connection, checked: true }
    const done = r.updated + r.created
    if (r.failed.length) {
      toast(`已同步 ${done} 题，${r.failed.length} 题失败：${r.failed[0].ojId} ${r.failed[0].message}`, 'error')
    } else {
      toast(`已同步 ${done} 题题面（${state.settings.demoMode ? '演示模式' : '真实 OJ'}），${r.solutionsKept} 份题解已保留`)
    }
  } catch (e) {
    toast('同步失败：' + (e.message || e), 'error')
  } finally {
    syncing.value = false
    syncProgress.value = { index: 0, total: 0 }
  }
}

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
    pct: total ? Math.round((withSol / total) * 100) : 0,
    avg: total ? (solTotal / total).toFixed(1) : '0',
    lists: new Set(state.problems.map((p) => p.listName).filter(Boolean)).size
  }
})

const viewCounts = computed(() => ({
  all: state.problems.length,
  with: stats.value.withSol,
  pending: stats.value.pending,
  recent: state.problems.filter((p) => new Date(p.updatedAt).getTime() >= recentCutoff.value).length
}))

const diffCounts = computed(() => {
  const map = {}
  for (const p of state.problems) map[p.difficulty || '未分级'] = (map[p.difficulty || '未分级'] || 0) + 1
  return map
})

const tagList = computed(() => {
  const map = new Map()
  for (const p of state.problems) for (const t of p.tags || []) map.set(t, (map.get(t) || 0) + 1)
  return [...map.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh'))
})
const visibleTags = computed(() => (tagsExpanded.value ? tagList.value : tagList.value.slice(0, 10)))

const diffOrder = Object.fromEntries(DIFFICULTIES.map((d, i) => [d, i]))

const filtered = computed(() => {
  const kw = q.value.trim().toLowerCase()
  let list = state.problems.filter((p) => {
    if (view.value === 'with' && !(solutionsByProblem.value.get(p.id) || []).length) return false
    if (view.value === 'pending' && (solutionsByProblem.value.get(p.id) || []).length) return false
    if (view.value === 'recent' && new Date(p.updatedAt).getTime() < recentCutoff.value) return false
    if (diff.value && (p.difficulty || '未分级') !== diff.value) return false
    if (tag.value && !(p.tags || []).includes(tag.value)) return false
    if (kw) {
      const hay = [p.ojId, p.title, p.listName, ...(p.tags || [])].join(' ').toLowerCase()
      if (!hay.includes(kw)) return false
    }
    return true
  })
  const byTime = (x) => new Date(x || 0).getTime() || 0
  if (sort.value === 'updated') list = [...list].sort((a, b) => byTime(b.updatedAt) - byTime(a.updatedAt))
  else if (sort.value === 'created') list = [...list].sort((a, b) => byTime(b.createdAt) - byTime(a.createdAt))
  else if (sort.value === 'title') list = [...list].sort((a, b) => String(a.ojId || '').localeCompare(String(b.ojId || ''), 'zh', { numeric: true }))
  else if (sort.value === 'solutions') list = [...list].sort((a, b) => (solutionsByProblem.value.get(b.id) || []).length - (solutionsByProblem.value.get(a.id) || []).length)
  else if (sort.value === 'difficulty') list = [...list].sort((a, b) => (diffOrder[a.difficulty] ?? 99) - (diffOrder[b.difficulty] ?? 99))
  return list
})

function setView(v) { view.value = v }
function toggleDiff(d) { diff.value = diff.value === d ? '' : d }
function toggleTag(t) { tag.value = tag.value === t ? '' : t }
function resetFilters() { view.value = 'all'; diff.value = ''; tag.value = ''; q.value = '' }

/* ---------- 选择 ---------- */

const allChecked = computed(() => filtered.value.length > 0 && filtered.value.every((p) => isSelected(p.id)))
const someChecked = computed(() => filtered.value.some((p) => isSelected(p.id)) && !allChecked.value)

function toggleAll() {
  const ids = filtered.value.map((p) => p.id)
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

function openAdd() {
  editingProblem.value = null
  showForm.value = true
}
function openForm(p) {
  openMenuId.value = null
  editingProblem.value = p
  showForm.value = true
}

function onFormSaved() {
  editingProblem.value = null
}

async function duplicateAsNew(p) {
  openMenuId.value = null
  const copy = { ...p }
  delete copy.id
  copy.title = p.title + '（副本）'
  copy.ojId = ''
  copy.ojUrl = ''
  copy.snapshotAt = nowISO()
  await addProblem(copy)
}

function askDelete(p) {
  openMenuId.value = null
  deleting.value = p
}
async function confirmDelete() {
  if (!deleting.value) return
  const p = deleting.value
  deleting.value = null
  await deleteProblem(p.id)
}

function goExport() {
  router.push('/export')
}

async function exportSelectedPackage() {
  if (!state.selectedIds.length || exportingPkg.value) return
  exportingPkg.value = true
  try {
    const { blob, filename, manifest } = await exportPackage({
      scope: 'selected', problemIds: [...state.selectedIds],
      include: { snapshots: true, assets: true, notes: true, solutionsOnly: false }
    })
    downloadBlob(blob, filename)
    toast(`已导出 ${manifest.counts.problems} 道题的数据包 ${filename}`)
  } catch (e) {
    toast('导出失败：' + (e.message || e), 'error')
  } finally {
    exportingPkg.value = false
  }
}

function openListModal() {
  listInput.value = [...new Set(state.problems.filter((p) => state.selectedIds.includes(p.id)).map((p) => p.listName).filter(Boolean))][0] || ''
  showListModal.value = true
}
const existingLists = computed(() => [...new Set(state.problems.map((p) => p.listName).filter(Boolean))])
async function applyList() {
  const name = listInput.value.trim()
  if (!name) { toast('请输入题单名称', 'error'); return }
  for (const id of state.selectedIds) await updateProblem(id, { listName: name }, { silent: true, touch: false })
  showListModal.value = false
  toast(`已将 ${state.selectedIds.length} 道题加入题单「${name}」`)
}

function closeMenu() { openMenuId.value = null }

onMounted(() => {
  document.addEventListener('click', closeMenu)
  if (route.query.open === 'import') showImport.value = true
})
onBeforeUnmount(() => document.removeEventListener('click', closeMenu))

const recentImports = computed(() => getRecentImports().slice(0, 3))
</script>

<template>
  <div class="page problems-page" :class="{ 'has-bar': state.selectedIds.length > 0 }">
    <div class="page-head">
      <div>
        <h1 class="page-title">题库</h1>
        <p class="page-sub">管理 XDFOJ 题目与题解 · 共 {{ stats.total }} 道题，{{ stats.solTotal }} 个解法</p>
      </div>
      <div class="row wrap head-actions">
        <button class="btn" type="button" @click="router.push('/settings?tab=data')"><Icon name="upload" :size="16" /> 导入数据包</button>
        <button class="btn" type="button" @click="showImport = true"><Icon name="cloud" :size="16" /> 从 OJ 导入</button>
        <button class="btn btn-primary" type="button" @click="openAdd"><Icon name="plus" :size="16" /> 手动添加</button>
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
                <span class="dot" :style="{ background: state.connection.ok ? 'var(--green)' : 'var(--orange)' }"></span>
                {{ state.connection.ok ? (state.connection.mode === 'demo' ? '演示模式 · 已连接' : 'API 已连接') : 'API 未连接' }}
              </div>
            </div>
          </div>
          <div class="sync-line">
            {{ state.settings.lastSyncAt ? '上次同步 ' + fmtTime(state.settings.lastSyncAt) : '尚未同步，可从 OJ 导入题目或同步已有题面' }}
          </div>
          <button class="btn btn-sm btn-block" type="button" @click="showImport = true"><Icon name="cloud" :size="14" /> 从 OJ 导入</button>
          <button class="btn btn-sm btn-block btn-soft" type="button" :disabled="syncing || !ojCount" @click="syncAllStatements">
            <span v-if="syncing" class="spin"></span><Icon v-else name="refresh" :size="14" />
            {{ syncing ? `正在同步 ${syncProgress.index}/${syncProgress.total}…` : `同步全部题面（${ojCount}）` }}
          </button>
          <div v-if="ojCount" class="sync-hint">按题号重新拉取题面，只更新题面快照，已写好的题解保持绑定不丢失</div>
          <router-link to="/settings" class="sync-link">同步与 API 设置 <Icon name="arrow-right" :size="13" /></router-link>
        </div>
      </aside>

      <!-- 主内容 -->
      <section class="main-col">
        <div class="stats-grid">
          <div class="card stat-card">
            <div class="stat-ic blue"><Icon name="book-open" :size="20" /></div>
            <div>
              <div class="stat-num">{{ stats.total }}</div>
              <div class="stat-label">题目总数</div>
              <div class="stat-sub">覆盖 {{ stats.lists }} 个题单</div>
            </div>
          </div>
          <div class="card stat-card">
            <div class="stat-ic green"><Icon name="edit" :size="20" /></div>
            <div>
              <div class="stat-num">{{ stats.withSol }}</div>
              <div class="stat-label">已有题解</div>
              <div class="stat-sub">占比 {{ stats.pct }}%</div>
            </div>
          </div>
          <div class="card stat-card">
            <div class="stat-ic purple"><Icon name="layers" :size="20" /></div>
            <div>
              <div class="stat-num">{{ stats.solTotal }}</div>
              <div class="stat-label">解法总数</div>
              <div class="stat-sub">平均 {{ stats.avg }} 种 / 题</div>
            </div>
          </div>
          <div class="card stat-card">
            <div class="stat-ic orange"><Icon name="download" :size="20" /></div>
            <div>
              <div class="stat-num">{{ stats.monthExports }}</div>
              <div class="stat-label">本月导出</div>
              <div class="stat-sub">A4 讲义 / 数据包</div>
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
                    <button class="ck" :class="{ on: allChecked, partial: someChecked }" type="button" aria-label="全选当前列表" @click="toggleAll">
                      <Icon v-if="allChecked" name="check" /><Icon v-else-if="someChecked" name="minus" />
                    </button>
                  </th>
                  <th>题目</th>
                  <th style="width: 110px">难度</th>
                  <th style="width: 200px">知识点</th>
                  <th style="width: 96px">解法数</th>
                  <th style="width: 120px">题面快照</th>
                  <th style="width: 120px">更新时间</th>
                  <th style="width: 168px">操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="p in filtered" :key="p.id" :class="{ selected: isSelected(p.id) }" @click="toggleRow(p)">
                  <td @click.stop>
                    <button class="ck" :class="{ on: isSelected(p.id) }" type="button" :aria-label="'选择 ' + p.title" @click="toggleSelected(p.id)">
                      <Icon v-if="isSelected(p.id)" name="check" />
                    </button>
                  </td>
                  <td>
                    <div class="prob-cell">
                      <span v-if="p.ojId" class="oj-chip">{{ p.ojId }}</span>
                      <div class="prob-text">
                        <a class="prob-title" href="#" @click.prevent.stop="openEdit(p)">{{ p.title }}</a>
                        <div class="prob-sub ellipsis">{{ p.listName || '未归入题单' }} · {{ p.timeLimit }} / {{ p.memoryLimit }}</div>
                      </div>
                    </div>
                  </td>
                  <td><span class="badge" :class="diffBadgeClass(p.difficulty)">{{ p.difficulty || '未分级' }}</span></td>
                  <td>
                    <div class="tag-cell">
                      <span v-for="t in (p.tags || []).slice(0, 2)" :key="t" class="chip static">{{ t }}</span>
                      <span v-if="(p.tags || []).length > 2" class="chip static more-tag">+{{ p.tags.length - 2 }}</span>
                    </div>
                  </td>
                  <td>
                    <span class="sol-pill" :class="{ zero: !(solutionsByProblem.get(p.id) || []).length }">
                      {{ (solutionsByProblem.get(p.id) || []).length }} 个解法
                    </span>
                  </td>
                  <td class="time-cell">{{ fmtTime(p.snapshotAt) }}</td>
                  <td class="time-cell">{{ fmtTime(p.updatedAt) }}</td>
                  <td @click.stop>
                    <div class="row action-cell">
                      <button class="btn btn-sm btn-soft" type="button" @click="openEdit(p)">
                        {{ (solutionsByProblem.get(p.id) || []).length ? '编辑' : '写题解' }}<Icon v-if="!(solutionsByProblem.get(p.id) || []).length" name="arrow-right" :size="13" />
                      </button>
                      <div class="menu-wrap">
                        <button class="btn btn-icon btn-ghost" type="button" aria-label="更多操作" @click.stop="openMenuId = openMenuId === p.id ? null : p.id">
                          <Icon name="more" :size="17" />
                        </button>
                        <div v-if="openMenuId === p.id" class="dropdown" @click.stop>
                          <button type="button" @click="openForm(p)"><Icon name="edit" :size="15" /> 编辑题目信息</button>
                          <button type="button" @click="openEdit(p)"><Icon name="file-text" :size="15" /> 打开题解编辑</button>
                          <button type="button" @click="duplicateAsNew(p)"><Icon name="copy" :size="15" /> 复制为新题</button>
                          <button type="button" class="danger" @click="askDelete(p)"><Icon name="trash" :size="15" /> 删除题目</button>
                        </div>
                      </div>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <!-- 网格视图 -->
          <div v-else-if="filtered.length && mode === 'grid'" class="grid-wrap">
            <div v-for="p in filtered" :key="p.id" class="prob-card" :class="{ selected: isSelected(p.id) }" @click="toggleRow(p)">
              <div class="row-between">
                <div class="row" @click.stop>
                  <button class="ck" :class="{ on: isSelected(p.id) }" type="button" @click="toggleSelected(p.id)">
                    <Icon v-if="isSelected(p.id)" name="check" />
                  </button>
                  <span v-if="p.ojId" class="oj-chip">{{ p.ojId }}</span>
                </div>
                <span class="badge" :class="diffBadgeClass(p.difficulty)">{{ p.difficulty || '未分级' }}</span>
              </div>
              <a class="pc-title" href="#" @click.prevent.stop="openEdit(p)">{{ p.title }}</a>
              <div class="pc-tags">
                <span v-for="t in (p.tags || []).slice(0, 3)" :key="t" class="chip static">{{ t }}</span>
              </div>
              <div class="pc-meta">
                <span class="sol-pill" :class="{ zero: !(solutionsByProblem.get(p.id) || []).length }">{{ (solutionsByProblem.get(p.id) || []).length }} 个解法</span>
                <span class="muted">{{ fmtTime(p.updatedAt) }} 更新</span>
              </div>
              <div class="row pc-actions" @click.stop>
                <button class="btn btn-sm btn-soft grow" type="button" @click="openEdit(p)"><Icon name="edit" :size="14" /> 写题解</button>
                <button class="btn btn-sm" type="button" @click="openForm(p)">编辑信息</button>
              </div>
            </div>
          </div>

          <!-- 空状态 -->
          <div v-else class="empty">
            <div class="empty-ic"><Icon :name="state.problems.length ? 'search' : 'book-open'" :size="26" /></div>
            <h3 v-if="state.problems.length">没有找到符合条件的题目</h3>
            <h3 v-else>题库还是空的</h3>
            <p v-if="state.problems.length">换个关键词，或者 <button class="link reset-inline" type="button" @click="resetFilters">重置筛选条件</button></p>
            <p v-else>从 XDFOJ 导入题目，或手动添加一道题开始编写题解</p>
            <div v-if="!state.problems.length" class="row" style="justify-content: center; margin-top: 14px">
              <button class="btn btn-primary" type="button" @click="showImport = true"><Icon name="cloud" :size="16" /> 从 OJ 导入</button>
              <button class="btn" type="button" @click="openAdd"><Icon name="plus" :size="16" /> 手动添加</button>
            </div>
          </div>
        </div>

        <div v-if="recentImports.length" class="recent-imports card">
          <div class="ri-title"><Icon name="clock" :size="15" /> 最近从 OJ 导入</div>
          <div v-for="(r, i) in recentImports" :key="i" class="ri-item">
            <span class="oj-chip">{{ r.ojId || '—' }}</span>
            <span class="grow ellipsis">{{ r.title || (r.status === 'ok' ? '已导入' : '导入失败') }}</span>
            <span class="badge" :class="r.status === 'ok' ? 'b-green' : 'b-red'">{{ r.status === 'ok' ? '成功' : '失败' }}</span>
            <span class="muted ri-time">{{ fmtTime(r.at) }}</span>
          </div>
        </div>
      </section>
    </div>

    <!-- 底部悬浮操作条 -->
    <transition name="bar">
      <div v-if="state.selectedIds.length" class="float-bar">
        <span class="fb-count"><b>{{ state.selectedIds.length }}</b> 道题已选</span>
        <div class="fb-sep"></div>
        <button class="fb-btn primary" type="button" @click="goExport"><Icon name="download" :size="15" /> 导出 PDF 题解</button>
        <button class="fb-btn" type="button" @click="openListModal"><Icon name="folder" :size="15" /> 加入题单</button>
        <button class="fb-btn" type="button" :disabled="exportingPkg" @click="exportSelectedPackage">
          <span v-if="exportingPkg" class="spin"></span><Icon v-else name="package" :size="15" /> 导出数据包
        </button>
        <button class="fb-btn ghost" type="button" @click="clearSelection"><Icon name="x" :size="15" /> 清除选择</button>
      </div>
    </transition>

    <!-- 弹窗 -->
    <ProblemFormModal v-model="showForm" :problem="editingProblem" @saved="onFormSaved" />
    <ImportOjModal v-model="showImport" @done="() => {}" />

    <Modal :model-value="!!deleting" title="删除题目" @update:model-value="deleting = null">
      <p style="margin: 0; line-height: 1.7">
        确定删除题目 <b>{{ deleting?.title }}</b> 吗？<br />
        <span class="muted">该题下的 {{ deleting ? solutionsOf(deleting.id).length : 0 }} 个解法也会一并删除，操作不可恢复。</span>
      </p>
      <template #footer>
        <button class="btn" type="button" @click="deleting = null">取消</button>
        <button class="btn btn-danger" type="button" @click="confirmDelete"><Icon name="trash" :size="15" /> 确认删除</button>
      </template>
    </Modal>

    <Modal v-model="showListModal" title="加入题单 / 讲次">
      <div class="field">
        <label>题单名称</label>
        <input v-model="listInput" class="input" placeholder="如：CSP-J 冲刺第 4 讲" @keyup.enter="applyList" />
      </div>
      <div v-if="existingLists.length" class="row wrap">
        <button v-for="l in existingLists" :key="l" class="chip" :class="{ active: listInput === l }" type="button" @click="listInput = l">{{ l }}</button>
      </div>
      <template #footer>
        <button class="btn" type="button" @click="showListModal = false">取消</button>
        <button class="btn btn-primary" type="button" @click="applyList">确定加入</button>
      </template>
    </Modal>
  </div>
</template>

<style scoped>
.problems-page.has-bar { padding-bottom: 110px; }
.head-actions .btn { height: 40px; }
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
.sync-title { font-weight: 800; font-size: 13.5px; }
.sync-sub { font-size: 12px; color: var(--ink-2); display: flex; align-items: center; gap: 6px; margin-top: 1px; }
.sync-sub .dot { width: 7px; height: 7px; }
.sync-line { font-size: 12px; color: var(--ink-3); line-height: 1.5; }
.sync-hint { font-size: 11.5px; color: var(--ink-3); line-height: 1.55; margin-top: -4px; }
.sync-link { display: inline-flex; align-items: center; gap: 4px; font-size: 12.5px; font-weight: 600; color: var(--primary); }

/* 主区 */
.main-col { display: flex; flex-direction: column; gap: 18px; min-width: 0; }
.stats-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; }
.stat-card { display: flex; align-items: center; gap: 14px; padding: 16px 18px; }
.stat-ic { width: 44px; height: 44px; border-radius: 12px; display: flex; align-items: center; justify-content: center; flex: none; }
.stat-ic.blue { background: var(--primary-50); color: var(--primary); }
.stat-ic.green { background: var(--green-bg); color: var(--green); }
.stat-ic.purple { background: var(--purple-bg); color: var(--purple); }
.stat-ic.orange { background: var(--orange-bg); color: var(--orange); }
.stat-num { font-size: 24px; font-weight: 800; line-height: 1.1; letter-spacing: -.5px; font-variant-numeric: tabular-nums; }
.stat-label { font-size: 13px; font-weight: 600; color: var(--ink-2); margin-top: 2px; }
.stat-sub { font-size: 11.5px; color: var(--ink-3); margin-top: 1px; }

.table-card { overflow: visible; }
.toolbar { display: flex; align-items: center; gap: 12px; padding: 14px 18px; border-bottom: 1px solid var(--line-2); flex-wrap: wrap; }
.count-text { font-size: 12.5px; white-space: nowrap; }
.sort-select { width: 124px; height: 34px; font-size: 13px; }
.view-seg button { padding: 0 9px; height: 28px; }
.table-wrap { overflow-x: auto; border-radius: 0 0 var(--radius) var(--radius); }
.tbl td { cursor: default; }
.tbl tbody tr { cursor: pointer; }

.prob-cell { display: flex; align-items: center; gap: 10px; min-width: 190px; }
.prob-text { min-width: 0; }
.prob-title { font-weight: 700; font-size: 14px; color: var(--ink); display: block; line-height: 1.35; }
.prob-title:hover { color: var(--primary); }
.prob-sub { font-size: 12px; color: var(--ink-3); margin-top: 2px; max-width: 280px; }
.tag-cell { display: flex; gap: 5px; flex-wrap: nowrap; overflow: hidden; }
.tag-cell .chip { height: 23px; padding: 0 8px; font-size: 11.5px; }
.more-tag { color: var(--ink-3); }
.sol-pill {
  display: inline-flex; align-items: center; height: 24px; padding: 0 9px; border-radius: 7px;
  background: var(--primary-50); color: var(--primary); font-size: 12px; font-weight: 700; white-space: nowrap;
}
.sol-pill.zero { background: #F4F6FA; color: var(--ink-3); }
.time-cell { font-size: 12.5px; color: var(--ink-2); white-space: nowrap; font-variant-numeric: tabular-nums; }
.action-cell { gap: 4px; }
.action-cell .btn-sm { height: 31px; padding: 0 11px; }
.menu-wrap { position: relative; }
.dropdown {
  position: absolute; right: 0; top: 38px; z-index: 30; min-width: 176px; padding: 6px;
  background: #fff; border: 1px solid var(--line); border-radius: 12px; box-shadow: var(--shadow-lg);
  display: flex; flex-direction: column;
}
.dropdown button {
  display: flex; align-items: center; gap: 8px; height: 34px; padding: 0 10px; border: 0; background: transparent;
  border-radius: 8px; font-size: 13px; font-weight: 600; color: var(--ink-2); text-align: left;
}
.dropdown button:hover { background: var(--primary-50); color: var(--primary); }
.dropdown button.danger:hover { background: var(--red-bg); color: var(--red); }

/* 网格 */
.grid-wrap { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 14px; padding: 18px; }
.prob-card { border: 1px solid var(--line); border-radius: 14px; padding: 14px 15px; background: #fff; cursor: pointer; transition: all .15s; display: flex; flex-direction: column; gap: 9px; }
.prob-card:hover { border-color: #C7D4F5; box-shadow: 0 8px 22px rgba(27, 36, 55, .07); transform: translateY(-1px); }
.prob-card.selected { border-color: var(--primary); background: #F6F9FF; box-shadow: 0 0 0 3px rgba(61, 99, 245, .08); }
.pc-title { font-weight: 800; font-size: 15px; line-height: 1.4; }
.pc-title:hover { color: var(--primary); }
.pc-tags { display: flex; gap: 5px; flex-wrap: wrap; min-height: 24px; }
.pc-tags .chip { height: 23px; padding: 0 8px; font-size: 11.5px; }
.pc-meta { display: flex; align-items: center; justify-content: space-between; font-size: 12px; gap: 6px; }
.pc-actions { margin-top: 2px; }

.empty { padding: 60px 20px; }
.reset-inline { border: 0; background: transparent; padding: 0; font-size: inherit; }

.recent-imports { padding: 14px 18px; }
.ri-title { display: flex; align-items: center; gap: 6px; font-weight: 700; font-size: 13px; color: var(--ink-2); margin-bottom: 8px; }
.ri-item { display: flex; align-items: center; gap: 10px; padding: 7px 0; border-top: 1px solid var(--line-2); font-size: 13px; }
.ri-time { font-size: 12px; white-space: nowrap; }

/* 悬浮操作条 */
.float-bar {
  position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 60;
  display: flex; align-items: center; gap: 6px; padding: 9px 12px 9px 20px;
  background: #0F172A; color: #E2E8F0; border-radius: 16px;
  box-shadow: 0 18px 44px rgba(15, 23, 42, .38); white-space: nowrap;
}
.fb-count { font-size: 13.5px; color: #CBD5E1; }
.fb-count b { color: #fff; font-size: 15px; margin-right: 2px; }
.fb-sep { width: 1px; height: 22px; background: rgba(255, 255, 255, .16); margin: 0 8px; }
.fb-btn {
  display: inline-flex; align-items: center; gap: 6px; height: 36px; padding: 0 14px;
  border-radius: 10px; border: 0; background: rgba(255, 255, 255, .08); color: #E2E8F0;
  font-weight: 600; font-size: 13px; transition: background .15s;
}
.fb-btn:hover { background: rgba(255, 255, 255, .16); color: #fff; }
.fb-btn.primary { background: var(--primary); color: #fff; }
.fb-btn.primary:hover { background: #4D70FF; }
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