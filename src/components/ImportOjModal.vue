<script setup>
import { ref, reactive, watch, computed } from 'vue'
import Modal from './Modal.vue'
import Icon from './Icon.vue'
import { state } from '../lib/store'
import { importProblemFromOj, importProblemFromPaste, pushRecentImport, testOjConnection, fetchOjProblemList } from '../lib/api'
import { extractOjId, diffBadgeClass } from '../lib/utils'

const props = defineProps({ modelValue: { type: Boolean, default: false } })
const emit = defineEmits(['update:modelValue', 'done'])

const tab = ref('browse') // browse（搜索 OJ 题库）| api（按题号批量）| paste（粘贴题面）
const rawIds = ref('')
const running = ref(false)
const results = ref([]) // { id, status: 'waiting'|'running'|'ok'|'error', message }

const paste = ref({ ojId: '', title: '', content: '' })
const pasteSaving = ref(false)

const isDemo = computed(() => state.settings.demoMode)
const existingIds = computed(() => new Set(state.problems.map((p) => String(p.ojId || '').toLowerCase()).filter(Boolean)))

const browse = reactive({
  keyword: '',
  loading: false,
  error: '',
  records: [],
  total: 0,
  current: 1,
  pages: 1,
  selected: []
})
const PAGE_SIZE = 8

watch(() => props.modelValue, (open) => {
  if (!open) return
  tab.value = 'browse'
  results.value = []
  running.value = false
  rawIds.value = ''
  browse.keyword = ''
  browse.records = []
  browse.error = ''
  browse.total = 0
  browse.current = 1
  browse.pages = 1
  browse.selected = []
  searchBrowse(1)
})

async function searchBrowse(page = 1) {
  if (browse.loading) return
  browse.loading = true
  browse.error = ''
  try {
    const r = await fetchOjProblemList({ keyword: browse.keyword, page, limit: PAGE_SIZE })
    browse.records = r.records || []
    browse.total = Number(r.total) || 0
    browse.current = Number(r.current) || page
    browse.pages = Number(r.pages) || 1
  } catch (e) {
    browse.error = e.message || String(e)
    browse.records = []
    browse.total = 0
  } finally {
    browse.loading = false
  }
}

function toggleBrowse(id) {
  const i = browse.selected.indexOf(id)
  if (i >= 0) browse.selected.splice(i, 1)
  else browse.selected.push(id)
}

async function importSelected() {
  if (!browse.selected.length || running.value) return
  const ids = [...browse.selected]
  await runImportIds(ids)
  browse.selected = []
  // 导入后刷新「已在题库」标记
}

function fillDemo() {
  rawIds.value = 'P1010\nP1005\nC2N02\nP1017\nP1014\nP1009'
  results.value = []
}

function parseIds() {
  const list = []
  const seen = new Set()
  for (const line of rawIds.value.split(/[\n,，;；\s]+/)) {
    const id = extractOjId(line)
    if (!id) continue
    const key = id.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    list.push(id)
  }
  return list
}

async function runImport() {
  await runImportIds(parseIds())
}

async function runImportIds(ids) {
  if (!ids.length || running.value) return
  running.value = true
  // 如果当前是真实模式且还没测过连接，先测一次，失败则提示
  if (!isDemo.value && !state.connection.checked) {
    const t = await testOjConnection()
    if (!t.ok) {
      results.value = ids.map((id) => ({ id, status: 'error', message: 'API 未连接：' + (t.message || '请到设置检查配置') }))
      running.value = false
      return
    }
  }
  results.value = ids.map((id) => ({ id, status: 'waiting', message: '排队中' }))
  let okCount = 0
  for (const item of results.value) {
    item.status = 'running'
    item.message = '正在拉取题面…'
    try {
      const r = await importProblemFromOj(item.id)
      item.status = 'ok'
      item.message = (r.created ? '已导入' : '已更新题面快照（题解已保留）') + ` · ${r.problem.title}`
      okCount++
      pushRecentImport({ ojId: item.id, title: r.problem.title, mode: isDemo.value ? 'demo' : 'api', status: 'ok' })
      emit('done', r.problem)
    } catch (e) {
      item.status = 'error'
      item.message = e.message || String(e)
      pushRecentImport({ ojId: item.id, title: '', mode: isDemo.value ? 'demo' : 'api', status: 'error' })
    }
  }
  running.value = false
  if (okCount) emit('done', true)
}

async function savePaste() {
  if (!paste.value.content.trim() && !paste.value.title.trim()) return
  pasteSaving.value = true
  try {
    const r = await importProblemFromPaste({ ...paste.value })
    pushRecentImport({ ojId: paste.value.ojId, title: r.problem.title, mode: 'paste', status: 'ok' })
    emit('done', r.problem)
    paste.value = { ojId: '', title: '', content: '' }
  } finally {
    pasteSaving.value = false
  }
}
</script>

<template>
  <Modal :model-value="modelValue" title="从 XDFOJ 导入题目" wide @update:model-value="emit('update:modelValue', $event)">
    <div class="seg import-seg">
      <button :class="{ on: tab === 'browse' }" @click="tab = 'browse'"><Icon name="book-open" /> 浏览 OJ 题库</button>
      <button :class="{ on: tab === 'api' }" @click="tab = 'api'"><Icon name="cloud" /> 按题号批量拉取</button>
      <button :class="{ on: tab === 'paste' }" @click="tab = 'paste'"><Icon name="file-text" /> 粘贴题面兜底</button>
    </div>

    <!-- 浏览/搜索 OJ 题库 -->
    <template v-if="tab === 'browse'">
      <div class="mode-tip" :class="{ demo: isDemo }">
        <Icon :name="isDemo ? 'info' : 'cloud'" :size="16" />
        <div v-if="isDemo">
          当前为<b>演示模式</b>：列表为内置示例题（P1010、P1005、C2N02、P1017、P1014、P1009）。在「设置」关闭演示模式后，这里会实时搜索真实 XDFOJ 题库。
        </div>
        <div v-else>
          实时搜索真实 XDFOJ 题库（<span class="mono">GET /get-problem-list</span>）。已导入过的题（标「已在题库」）再次导入只更新题面快照，<b>题解按题号保留</b>。
        </div>
      </div>
      <div class="browse-bar">
        <div class="search-box grow">
          <Icon name="search" :size="15" />
          <input v-model="browse.keyword" class="input" placeholder="搜索题号或标题，如 P1010、A+B、排序" @keyup.enter="searchBrowse(1)" />
        </div>
        <button class="btn btn-primary" type="button" :disabled="browse.loading" @click="searchBrowse(1)">
          <span v-if="browse.loading" class="spin"></span><Icon v-else name="search" :size="15" /> 搜索
        </button>
      </div>

      <div v-if="browse.error" class="browse-err"><Icon name="alert" :size="15" /> {{ browse.error }}</div>
      <div v-else-if="!browse.loading && !browse.records.length" class="browse-empty">没有找到匹配的题目，换个关键词试试（可按题号或标题关键字搜索）。</div>
      <div v-else class="oj-list">
        <label v-for="r in browse.records" :key="r.problemId" class="oj-row" :class="{ on: browse.selected.includes(r.problemId) }">
          <input type="checkbox" :checked="browse.selected.includes(r.problemId)" @change="toggleBrowse(r.problemId)" />
          <span class="oj-chip">{{ r.problemId }}</span>
          <span class="oj-title ellipsis" :title="r.title">{{ r.title }}</span>
          <span class="oj-tags">
            <span v-for="t in (r.tags || []).slice(0, 2)" :key="t" class="chip static">{{ t }}</span>
          </span>
          <span class="badge" :class="diffBadgeClass(r.difficulty)">{{ r.difficulty || '未分级' }}</span>
          <span v-if="existingIds.has(String(r.problemId).toLowerCase())" class="badge b-green">已在题库</span>
        </label>
      </div>

      <div class="browse-foot">
        <button class="btn btn-primary" type="button" :disabled="!browse.selected.length || running" @click="importSelected">
          <span v-if="running" class="spin"></span><Icon v-else name="download" :size="15" />
          {{ running ? '正在导入…' : `导入所选（${browse.selected.length}）` }}
        </button>
        <span class="muted browse-count">共 {{ browse.total }} 题 · 第 {{ browse.current }} / {{ browse.pages }} 页</span>
        <button class="btn btn-sm" type="button" :disabled="browse.loading || browse.current <= 1" @click="searchBrowse(browse.current - 1)">上一页</button>
        <button class="btn btn-sm" type="button" :disabled="browse.loading || browse.current >= browse.pages" @click="searchBrowse(browse.current + 1)">下一页</button>
      </div>
    </template>

    <template v-else-if="tab === 'api'">
      <div class="mode-tip" :class="{ demo: isDemo }">
        <Icon :name="isDemo ? 'info' : 'cloud'" :size="16" />
        <div v-if="isDemo">
          当前为<b>演示模式</b>：不请求真实 OJ，直接返回内置的示例题面（P1010、P1005、C2N02、P1017、P1014、P1009）。
          在「设置」中关闭演示模式后即可拉取线上题目。
        </div>
        <div v-else>
          将通过本地服务代理请求 <span class="mono">{{ state.settings.apiBaseUrl }}{{ state.settings.problemPath }}</span>，
          每行一个题号或题目链接即可批量拉取；已存在的题目按题号更新题面快照，<b>不会覆盖已写好的题解</b>。
        </div>
      </div>
      <div class="field">
        <div class="row-between">
          <label>题目编号或链接（每行一个，支持粘贴整个题单）</label>
          <button v-if="isDemo" type="button" class="btn btn-xs btn-soft" @click="fillDemo">填入演示题号</button>
        </div>
        <textarea v-model="rawIds" class="textarea mono" rows="4" placeholder="P1010&#10;P1005&#10;https://code.xdf.cn/oj/problem/C2N02"></textarea>
      </div>
      <div class="row">
        <button class="btn btn-primary" type="button" :disabled="running || !rawIds.trim()" @click="runImport">
          <span v-if="running" class="spin"></span><Icon v-else name="download" :size="15" /> {{ running ? '正在导入…' : '开始导入' }}
        </button>
        <span class="muted" style="font-size: 12.5px">已存在的题目（按题号匹配）只更新题面快照，不会覆盖已写好的题解。</span>
      </div>
    </template>

    <template v-else>
      <div class="mode-tip">
        <Icon name="info" :size="16" />
        <div>当 API 暂时不可用时，可以直接从 XDFOJ 题目页复制题面文字或 HTML 粘贴到这里，先建题再写题解。</div>
      </div>
      <div class="form-row">
        <div class="field" style="width: 150px">
          <label>题号</label>
          <input v-model="paste.ojId" class="input mono" placeholder="P1024" />
        </div>
        <div class="field grow">
          <label>标题</label>
          <input v-model="paste.title" class="input" placeholder="题目名称" />
        </div>
      </div>
      <div class="field">
        <label>题面内容（纯文本、Markdown 或富文本 HTML 均可）</label>
        <textarea v-model="paste.content" class="textarea" rows="7" placeholder="把题目描述、输入输出、样例直接粘贴进来…"></textarea>
      </div>
      <div class="row">
        <button class="btn btn-primary" type="button" :disabled="pasteSaving || (!paste.content.trim() && !paste.title.trim())" @click="savePaste">
          <span v-if="pasteSaving" class="spin"></span><Icon v-else name="save" :size="15" /> 保存到题库
        </button>
      </div>
    </template>

    <!-- 导入结果（题库浏览 / 批量拉取共用） -->
    <div v-if="tab !== 'paste' && results.length" class="result-list">
      <div v-for="r in results" :key="r.id" class="result-item" :class="r.status">
        <span class="oj-chip">{{ r.id }}</span>
        <span class="res-msg grow ellipsis" :title="r.message">{{ r.message }}</span>
        <span class="res-ic">
          <span v-if="r.status === 'running'" class="spin"></span>
          <Icon v-else-if="r.status === 'ok'" name="check-circle" :size="17" />
          <Icon v-else-if="r.status === 'error'" name="alert" :size="17" />
          <Icon v-else name="clock" :size="16" />
        </span>
      </div>
    </div>
  </Modal>
</template>

<style scoped>
.import-seg { align-self: flex-start; }
.mode-tip {
  display: flex; gap: 9px; align-items: flex-start; padding: 11px 13px; border-radius: 11px;
  background: var(--primary-50); color: #33478F; font-size: 12.5px; line-height: 1.6;
}
.mode-tip.demo { background: var(--orange-bg); color: #8A4B0F; }
.mode-tip .ic { margin-top: 2px; flex: none; }
.mode-tip b { font-weight: 800; }
.result-list { display: flex; flex-direction: column; gap: 6px; max-height: 220px; overflow: auto; }
.result-item {
  display: flex; align-items: center; gap: 10px; padding: 9px 12px; border-radius: 10px;
  background: #F7F9FD; border: 1px solid var(--line-2); font-size: 13px;
}
.result-item.ok { background: #F2FBF6; border-color: #CFEEDD; }
.result-item.ok .res-ic { color: var(--green); }
.result-item.error { background: #FFF6F5; border-color: #F8D7D3; }
.result-item.error .res-ic { color: var(--red); }
.result-item.error .res-msg { color: #9B2C24; }
.result-item.waiting .res-ic { color: var(--ink-3); }
.res-msg { color: var(--ink-2); }
.res-ic { display: inline-flex; align-items: center; }
.form-row { display: flex; gap: 12px; }

/* 浏览 OJ 题库 */
.browse-bar { display: flex; gap: 10px; align-items: center; }
.browse-bar .search-box { flex: 1; }
.browse-err {
  display: flex; gap: 8px; align-items: center; padding: 12px 14px; border-radius: 11px;
  background: #FFF6F5; border: 1px solid #F8D7D3; color: #9B2C24; font-size: 13px;
}
.browse-empty { padding: 22px 0; text-align: center; color: var(--ink-3); font-size: 13px; }
.oj-list {
  display: flex; flex-direction: column; gap: 6px; max-height: 300px; overflow: auto;
  padding: 2px; border-radius: 12px;
}
.oj-row {
  display: flex; align-items: center; gap: 10px; padding: 9px 11px; border-radius: 10px;
  border: 1px solid var(--line-2); background: #fff; cursor: pointer; font-size: 13px;
  transition: border-color .15s, background .15s;
}
.oj-row:hover { border-color: var(--primary-200, #B9C6F5); background: #FAFBFF; }
.oj-row.on { border-color: var(--primary); background: var(--primary-50); }
.oj-row input[type="checkbox"] { width: 15px; height: 15px; accent-color: var(--primary); flex: none; }
.oj-row .oj-chip { flex: none; }
.oj-title { flex: 1; min-width: 0; font-weight: 600; color: var(--ink-1); }
.oj-tags { display: inline-flex; gap: 5px; flex: none; max-width: 190px; overflow: hidden; }
.oj-tags .chip { font-size: 11px; padding: 1px 7px; }
.browse-foot { display: flex; align-items: center; gap: 10px; padding-top: 2px; }
.browse-count { font-size: 12.5px; margin-right: auto; }
</style>