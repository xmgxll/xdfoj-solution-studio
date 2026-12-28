<script setup>
import { ref, reactive, computed, watch, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { state, solutionsOf, toast } from '../lib/store'
import { persistSettings, testOjConnection, getRecentImports } from '../lib/api'
import { exportPackage, importPackage, PACKAGE_VERSION } from '../lib/package'
import { todayStamp, fmtTime, formatBytes, downloadBlob, readLS, nowISO } from '../lib/utils'
import Icon from '../components/Icon.vue'

const route = useRoute()

/* ============ 左侧：数据包 ============ */

const pkgTab = ref(route.query.tab === 'import' ? 'import' : 'export')
const scope = ref(state.selectedIds.length ? 'selected' : 'all')
const selectedList = ref('')
const include = reactive({ snapshots: true, assets: true, notes: true, solutionsOnly: false })
const exporting = ref(false)
const lastExport = ref(readLS('studio:lastPackageExport', null))

const lists = computed(() => [...new Set(state.problems.map((p) => p.listName).filter(Boolean))])
watch(lists, (arr) => {
  if (!selectedList.value && arr.length) selectedList.value = arr[0]
}, { immediate: true })

const exportTargets = computed(() => {
  if (scope.value === 'selected') return state.problems.filter((p) => state.selectedIds.includes(p.id))
  if (scope.value === 'list') return state.problems.filter((p) => p.listName === selectedList.value)
  return state.problems
})
const exportSolCount = computed(() => exportTargets.value.reduce((n, p) => n + solutionsOf(p.id).length, 0))
const filename = computed(() => `题解包-${todayStamp()}.zip`)
const previewFiles = computed(() => {
  const arr = ['manifest.json']
  exportTargets.value.slice(0, 3).forEach((p) => arr.push(`problems/${p.ojId || p.id}.json`))
  if (exportTargets.value.length > 3) arr.push(`problems/… 共 ${exportTargets.value.length} 个题目文件`)
  if (include.assets) arr.push('assets/')
  return arr
})

async function doExport() {
  if (exporting.value) return
  if (scope.value === 'selected' && !state.selectedIds.length) { toast('还没有在题库中勾选题目', 'error'); return }
  if (scope.value === 'list' && !selectedList.value) { toast('请选择要导出的题单', 'error'); return }
  if (!exportTargets.value.length) { toast('所选范围内没有题目', 'error'); return }
  exporting.value = true
  try {
    const { blob, filename: fname, manifest } = await exportPackage({
      scope: scope.value,
      problemIds: [...state.selectedIds],
      listName: selectedList.value,
      include: { ...include }
    })
    downloadBlob(blob, fname)
    lastExport.value = readLS('studio:lastPackageExport', null)
    toast(`已导出 ${manifest.counts.problems} 道题 · ${manifest.counts.solutions} 个解法`)
  } catch (e) {
    toast('导出失败：' + (e.message || e), 'error')
  } finally {
    exporting.value = false
  }
}

/* ---------- 导入 ---------- */

const file = ref(null)
const fileInput = ref(null)
const dragOver = ref(false)
const importMode = ref('merge')
const importAssets = ref(true)
const importNotes = ref(true)
const importing = ref(false)
const importResult = ref(null)

function pickFile() { fileInput.value?.click() }
function setFile(f) {
  if (!f) return
  if (!/\.zip$/i.test(f.name)) { toast('请选择 .zip 格式的题解数据包', 'error'); return }
  file.value = f
  importResult.value = null
}
function onFileChange(e) {
  setFile(e.target.files?.[0] || null)
  e.target.value = ''
}
function onDrop(e) {
  dragOver.value = false
  setFile(e.dataTransfer?.files?.[0] || null)
}
function clearFile() { file.value = null; importResult.value = null }

async function doImport() {
  if (!file.value || importing.value) return
  importing.value = true
  importResult.value = null
  try {
    const summary = await importPackage(file.value, { mode: importMode.value, importAssets: importAssets.value, importNotes: importNotes.value })
    importResult.value = { ok: true, ...summary }
    toast(`导入完成：新增 ${summary.added} 题 · 更新 ${summary.updated} 题 · 合并 ${summary.merged} 题`)
    file.value = null
    refreshStorage()
  } catch (e) {
    importResult.value = { ok: false, error: e.message || String(e) }
    toast('导入失败：' + (e.message || e), 'error')
  } finally {
    importing.value = false
  }
}

/* ============ 底部：本地存储 ============ */

const storage = reactive({ usage: 0, quota: 0, pct: 0, ok: false })

async function refreshStorage() {
  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate()
      storage.usage = est.usage || 0
      storage.quota = est.quota || 0
      storage.pct = storage.quota ? Math.min(100, Math.round((storage.usage / storage.quota) * 100)) : 0
      storage.ok = true
    }
  } catch { /* ignore */ }
}

async function backupAll() {
  try {
    const { blob, filename: fname } = await exportPackage({
      scope: 'all',
      include: { snapshots: true, assets: true, notes: true, solutionsOnly: false }
    })
    downloadBlob(blob, `题解工坊-完整备份-${todayStamp()}.zip`)
    lastExport.value = readLS('studio:lastPackageExport', null)
    toast(`完整备份已导出：${fname}`)
  } catch (e) {
    toast('备份失败：' + (e.message || e), 'error')
  }
}

/* ============ 右侧：XDFOJ API ============ */

const form = reactive({
  demoMode: false,
  apiBaseUrl: '',
  authType: 'none',
  token: '',
  tokenHeaderName: 'Authorization',
  tokenQueryName: 'token',
  problemPath: '/get-problem-detail',
  problemIdParam: 'problemId',
  listPath: '/get-problem-list',
  trainingPath: '',
  autoSync: true,
  syncImages: true
})
const showToken = ref(false)
const advancedOpen = ref(false)
const testing = ref(false)
const savingApi = ref(false)
const recentImports = ref(getRecentImports())

watch(() => state.settings, (s) => {
  if (!s) return
  for (const k of Object.keys(form)) if (s[k] !== undefined) form[k] = s[k]
}, { deep: true, immediate: true })

const conn = computed(() => state.connection)
const connOk = computed(() => state.serverOnline && state.connection.ok)
const connTitle = computed(() => {
  if (!state.serverOnline) return '本地服务未连接'
  if (!conn.value.checked) return state.settings.demoMode ? '演示模式已就绪（未测试）' : '尚未测试连接'
  if (conn.value.ok) return `连接正常${conn.value.latency ? ` · 延迟 ${conn.value.latency} ms` : ''}（${conn.value.mode === 'demo' ? '演示模式' : '真实接口'}）`
  return '连接失败'
})

async function onTest() {
  if (testing.value) return
  testing.value = true
  try {
    const r = await testOjConnection({ ...form })
    toast(r.ok ? '连接成功' : '连接失败：' + (r.message || '请检查配置'), r.ok ? 'success' : 'error')
  } finally {
    testing.value = false
  }
}

async function onSaveApi() {
  if (savingApi.value) return
  if (!form.demoMode && form.authType !== 'none' && !String(form.token || '').trim()) {
    toast('真实模式下请先填写 API Token（或切换到演示模式）', 'error')
    return
  }
  if (!/^https?:\/\//i.test(String(form.apiBaseUrl || '').trim())) {
    toast('API 地址需以 http:// 或 https:// 开头', 'error')
    return
  }
  savingApi.value = true
  try {
    await persistSettings({ ...form })
    const r = await testOjConnection()
    if (r.ok) {
      await persistSettings({ lastTest: { ok: true, latency: r.latency, at: nowISO(), message: r.message }, lastSyncAt: nowISO() })
      toast('API 配置已保存，连接正常')
    } else {
      await persistSettings({ lastTest: { ok: false, latency: r.latency || 0, at: nowISO(), message: r.message } })
      toast('配置已保存，但连接失败：' + (r.message || ''), 'error')
    }
    recentImports.value = getRecentImports()
  } catch (e) {
    toast('保存失败：' + (e.message || e), 'error')
  } finally {
    savingApi.value = false
  }
}

onMounted(() => {
  refreshStorage()
  recentImports.value = getRecentImports()
})
</script>

<template>
  <div class="page settings-page">
    <div class="page-head">
      <div>
        <h1 class="page-title">数据包与设置</h1>
        <p class="page-sub">管理题解数据包的导入导出、XDFOJ API 连接与本地数据存储</p>
      </div>
      <div class="row">
        <span class="badge" :class="state.serverOnline ? 'b-green' : 'b-red'">
          <span class="dot" :style="{ background: state.serverOnline ? 'var(--green)' : 'var(--red)' }"></span>
          本地服务 {{ state.serverOnline ? '运行中' : '未连接' }}
        </span>
      </div>
    </div>

    <div class="settings-grid">
      <!-- ================= 左：题解数据包 ================= -->
      <section class="card pkg-card">
        <div class="card-head">
          <div class="head-ic blue"><Icon name="package" :size="20" /></div>
          <div class="grow">
            <div class="row" style="gap: 8px">
              <h2 class="card-title">题解数据包</h2>
              <span class="badge b-blue">格式 v{{ PACKAGE_VERSION }}</span>
            </div>
            <div class="card-sub">把题目与题解打包成 .zip，在学生机 / 另一台电脑上导入即可继续使用</div>
          </div>
        </div>

        <div class="seg pkg-seg">
          <button type="button" :class="{ on: pkgTab === 'export' }" @click="pkgTab = 'export'"><Icon name="download" :size="15" /> 导出数据包</button>
          <button type="button" :class="{ on: pkgTab === 'import' }" @click="pkgTab = 'import'"><Icon name="upload" :size="15" /> 导入数据包</button>
        </div>

        <!-- 导出 -->
        <div v-if="pkgTab === 'export'" class="pkg-body">
          <div class="field-block">
            <div class="blk-label">导出范围</div>
            <div class="scope-list">
              <div class="radio-card" :class="{ on: scope === 'all' }" @click="scope = 'all'">
                <span class="radio-dot"></span>
                <div class="grow">
                  <b>全部题目</b>
                  <span>当前题库共 {{ state.problems.length }} 道题 · {{ state.solutions.length }} 个解法</span>
                </div>
              </div>
              <div class="radio-card" :class="{ on: scope === 'selected' }" @click="scope = 'selected'">
                <span class="radio-dot"></span>
                <div class="grow">
                  <b>已选题目 <span class="mini-pill">{{ state.selectedIds.length }}</span></b>
                  <span>{{ state.selectedIds.length ? '只导出在题库中勾选的题目' : '尚未在题库中勾选题目' }}</span>
                </div>
              </div>
              <div class="radio-card" :class="{ on: scope === 'list' }" @click="scope = 'list'">
                <span class="radio-dot"></span>
                <div class="grow">
                  <b>按题单选择</b>
                  <span v-if="lists.length">按所属题单 / 讲次整组导出</span>
                  <span v-else>题库中还没有题单信息</span>
                  <select v-if="scope === 'list' && lists.length" v-model="selectedList" class="select list-select" @click.stop>
                    <option v-for="l in lists" :key="l" :value="l">{{ l }}（{{ state.problems.filter((p) => p.listName === l).length }} 题）</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          <div class="field-block">
            <div class="blk-label">包含内容</div>
            <div class="ck-grid">
              <button class="ck-item" :class="{ on: include.snapshots }" type="button" @click="include.snapshots = !include.snapshots">
                <span class="ck" :class="{ on: include.snapshots }"><Icon v-if="include.snapshots" name="check" /></span>
                <span><b>题面快照</b><i>题目描述、输入输出、样例、提示</i></span>
              </button>
              <button class="ck-item" :class="{ on: include.assets }" type="button" @click="include.assets = !include.assets">
                <span class="ck" :class="{ on: include.assets }"><Icon v-if="include.assets" name="check" /></span>
                <span><b>图片资源</b><i>题面中引用的图片一并打包</i></span>
              </button>
              <button class="ck-item" :class="{ on: include.notes }" type="button" @click="include.notes = !include.notes">
                <span class="ck" :class="{ on: include.notes }"><Icon v-if="include.notes" name="check" /></span>
                <span><b>老师备注</b><i>易错点 / 老师备注文本</i></span>
              </button>
              <button class="ck-item" :class="{ on: include.solutionsOnly }" type="button" @click="include.solutionsOnly = !include.solutionsOnly">
                <span class="ck" :class="{ on: include.solutionsOnly }"><Icon v-if="include.solutionsOnly" name="check" /></span>
                <span><b>仅题解</b><i>不导出题面，只保留题解内容</i></span>
              </button>
            </div>
          </div>

          <div class="export-row">
            <div class="fname">
              <Icon name="package" :size="16" />
              <span class="mono ellipsis">{{ filename }}</span>
            </div>
            <button class="btn btn-primary" type="button" :disabled="exporting" @click="doExport">
              <span v-if="exporting" class="spin"></span><Icon v-else name="download" :size="16" /> {{ exporting ? '正在打包…' : '导出数据包' }}
            </button>
          </div>

          <div class="pkg-preview">
            <div class="row-between">
              <div class="blk-label" style="margin: 0">数据包内容预览</div>
              <span class="muted preview-count">{{ exportTargets.length }} 题 · {{ exportSolCount }} 解法</span>
            </div>
            <div class="file-tree mono">
              <div v-for="(f, i) in previewFiles" :key="i" class="ft-row" :class="{ dim: f.includes('…') }">
                <Icon :name="f === 'manifest.json' ? 'file-text' : f.startsWith('assets') ? 'image' : 'code'" :size="14" />
                <span>{{ f }}</span>
                <span v-if="f === 'manifest.json'" class="ft-tag">格式 / 版本 / 统计</span>
              </div>
            </div>
          </div>

          <div class="last-export">
            <Icon name="clock" :size="15" />
            <template v-if="lastExport">
              上次导出：<b>{{ lastExport.filename }}</b> · {{ fmtTime(lastExport.at) }} · {{ lastExport.counts?.problems || 0 }} 题 / {{ lastExport.counts?.solutions || 0 }} 解法
            </template>
            <template v-else>还没有导出记录，导出后会显示在这里。</template>
          </div>
        </div>

        <!-- 导入 -->
        <div v-else class="pkg-body">
          <div
            class="dropzone"
            :class="{ over: dragOver, has: !!file }"
            @click="pickFile"
            @dragover.prevent="dragOver = true"
            @dragleave.prevent="dragOver = false"
            @drop.prevent="onDrop"
          >
            <input ref="fileInput" type="file" accept=".zip,application/zip" hidden @change="onFileChange" />
            <div class="dz-ic"><Icon name="upload" :size="24" /></div>
            <template v-if="!file">
              <b>点击选择，或把题解数据包拖到这里</b>
              <span>仅支持 .zip 格式（题解工坊数据包 v{{ PACKAGE_VERSION }}）</span>
            </template>
            <template v-else>
              <b>{{ file.name }}</b>
              <span>{{ formatBytes(file.size) }} · 点击可重新选择</span>
            </template>
          </div>
          <div v-if="file" class="row" style="margin-top: -4px">
            <button class="btn btn-xs btn-ghost" type="button" @click.stop="clearFile"><Icon name="x" :size="13" /> 移除已选文件</button>
          </div>

          <div class="field-block">
            <div class="blk-label">合并方式</div>
            <div class="scope-list">
              <div class="radio-card" :class="{ on: importMode === 'merge' }" @click="importMode = 'merge'">
                <span class="radio-dot"></span>
                <div class="grow">
                  <b>合并题解（保留两边）</b>
                  <span>同题号保留本地题面，按解法标题去重后追加数据包里的新解法</span>
                </div>
              </div>
              <div class="radio-card" :class="{ on: importMode === 'overwrite' }" @click="importMode = 'overwrite'">
                <span class="radio-dot"></span>
                <div class="grow">
                  <b>覆盖旧题解</b>
                  <span>用数据包内的题面与题解整体替换本地同题号题目</span>
                </div>
              </div>
            </div>
          </div>

          <div class="ck-grid two">
            <button class="ck-item" :class="{ on: importAssets }" type="button" @click="importAssets = !importAssets">
              <span class="ck" :class="{ on: importAssets }"><Icon v-if="importAssets" name="check" /></span>
              <span><b>导入图片资源</b><i>恢复题面中引用的图片</i></span>
            </button>
            <button class="ck-item" :class="{ on: importNotes }" type="button" @click="importNotes = !importNotes">
              <span class="ck" :class="{ on: importNotes }"><Icon v-if="importNotes" name="check" /></span>
              <span><b>导入老师备注</b><i>恢复易错点 / 备注文本</i></span>
            </button>
          </div>

          <button class="btn btn-primary btn-block btn-lg" type="button" :disabled="!file || importing" @click="doImport">
            <span v-if="importing" class="spin"></span><Icon v-else name="upload" :size="16" /> {{ importing ? '正在导入并合并题解…' : '开始导入题解包' }}
          </button>

          <div v-if="importResult" class="import-result" :class="importResult.ok ? 'ok' : 'err'">
            <div class="ir-title">
              <Icon :name="importResult.ok ? 'check-circle' : 'alert'" :size="17" />
              {{ importResult.ok ? '导入完成' : '导入失败' }}
            </div>
            <template v-if="importResult.ok">
              <div class="ir-stats">
                <span><b>{{ importResult.added }}</b> 新增题目</span>
                <span><b>{{ importResult.updated }}</b> 覆盖更新</span>
                <span><b>{{ importResult.merged }}</b> 合并题解</span>
                <span><b>{{ importResult.solutionsAdded }}</b> 新增解法</span>
                <span><b>{{ importResult.assets }}</b> 图片资源</span>
              </div>
              <div v-if="importResult.names?.length" class="ir-names">涉及题目：{{ importResult.names.join('、') }}</div>
            </template>
            <div v-else class="ir-error">{{ importResult.error }}</div>
          </div>
        </div>
      </section>

      <!-- ================= 右：XDFOJ API 连接 ================= -->
      <section class="card api-card">
        <div class="card-head">
          <div class="head-ic green"><Icon name="cloud" :size="20" /></div>
          <div class="grow">
            <div class="row" style="gap: 8px">
              <h2 class="card-title">XDFOJ API 连接</h2>
              <span class="badge" :class="connOk ? 'b-green' : 'b-orange'">{{ connOk ? '已连接' : '未连接' }}</span>
            </div>
            <div class="card-sub">Token（如需登录态）只写入本机 <span class="mono">server/data/config.json</span>，由本地服务代理请求，不经过前端页面；题面接口公开可读，默认无需 Token</div>
          </div>
        </div>

        <div class="api-body">
          <!-- 演示模式 -->
          <div class="demo-row" :class="{ on: form.demoMode }">
            <div class="grow">
              <b><Icon name="zap" :size="14" /> 演示模式</b>
              <span>默认关闭，直接请求真实 XDFOJ 题面接口（<span class="mono">/get-problem-detail</span>，公开可读）。开启后不联网，改用内置示例题面（P1010 / P1005 / C2N02 / P1017 / P1014 / P1009）演示流程。</span>
            </div>
            <button class="switch" :class="{ on: form.demoMode }" type="button" role="switch" :aria-checked="form.demoMode" @click="form.demoMode = !form.demoMode"></button>
          </div>

          <div class="form-grid">
            <div class="field span2">
              <label>API 地址</label>
              <input v-model="form.apiBaseUrl" class="input mono" placeholder="https://code.xdf.cn/api/oj" :disabled="form.demoMode" />
            </div>
            <div class="field">
              <label>鉴权方式</label>
              <select v-model="form.authType" class="select" :disabled="form.demoMode">
                <option value="none">无需鉴权（公开接口，推荐）</option>
                <option value="header">Authorization 请求头（放原始 Token）</option>
                <option value="bearer">Bearer Token</option>
                <option value="query">URL 参数</option>
              </select>
            </div>
            <div class="field">
              <label>API Token</label>
              <div class="token-wrap">
                <input v-model="form.token" class="input mono" :type="showToken ? 'text' : 'password'" placeholder="粘贴你的 XDFOJ API Token" :disabled="form.demoMode || form.authType === 'none'" autocomplete="off" />
                <button class="btn btn-icon btn-ghost token-eye" type="button" :title="showToken ? '隐藏' : '显示'" @click="showToken = !showToken"><Icon name="eye" :size="15" /></button>
              </div>
            </div>
            <div v-if="form.authType === 'header'" class="field">
              <label>Token 放在哪个请求头</label>
              <input v-model="form.tokenHeaderName" class="input mono" placeholder="Authorization" :disabled="form.demoMode" />
            </div>
            <div v-if="form.authType === 'query'" class="field">
              <label>Token 参数名</label>
              <input v-model="form.tokenQueryName" class="input mono" placeholder="token" :disabled="form.demoMode" />
            </div>
          </div>

          <button class="advanced-toggle" type="button" @click="advancedOpen = !advancedOpen">
            <Icon :name="advancedOpen ? 'chevron-down' : 'chevron-right'" :size="15" /> 高级设置（接口路径与参数）
          </button>
          <div v-if="advancedOpen" class="form-grid">
            <div class="field">
              <label>题面接口路径</label>
              <input v-model="form.problemPath" class="input mono" placeholder="/get-problem-detail" />
            </div>
            <div class="field">
              <label>题号参数名</label>
              <input v-model="form.problemIdParam" class="input mono" placeholder="problemId" />
            </div>
            <div class="field">
              <label>题单接口路径（可留空）</label>
              <input v-model="form.trainingPath" class="input mono" placeholder="如 /get-training-detail" />
            </div>
            <div class="field">
              <label>题目列表接口路径</label>
              <input v-model="form.listPath" class="input mono" placeholder="/get-problem-list" />
            </div>
          </div>

          <div class="switch-list">
            <div class="switch-row">
              <div class="grow">
                <b>每天 08:00 自动同步题面</b>
                <span>开启后，打开应用时若距上次同步超过 24 小时会提醒你重新同步</span>
              </div>
              <button class="switch" :class="{ on: form.autoSync }" type="button" role="switch" :aria-checked="form.autoSync" @click="form.autoSync = !form.autoSync"></button>
            </div>
            <div class="switch-row">
              <div class="grow">
                <b>同步时下载图片并转存本地</b>
                <span>通过本地服务代理下载题面图片，保存到 IndexedDB，导出 PDF 时离线可用</span>
              </div>
              <button class="switch" :class="{ on: form.syncImages }" type="button" role="switch" :aria-checked="form.syncImages" @click="form.syncImages = !form.syncImages"></button>
            </div>
          </div>

          <div class="api-actions">
            <button class="btn" type="button" :disabled="testing" @click="onTest">
              <span v-if="testing" class="spin"></span><Icon v-else name="zap" :size="15" /> {{ testing ? '测试中…' : '测试连接' }}
            </button>
            <button class="btn btn-primary grow" type="button" :disabled="savingApi" @click="onSaveApi">
              <span v-if="savingApi" class="spin"></span><Icon v-else name="save" :size="15" /> {{ savingApi ? '保存并同步中…' : '保存并同步' }}
            </button>
          </div>

          <div class="conn-bar" :class="connOk ? 'ok' : (conn.checked ? 'err' : 'idle')">
            <Icon :name="connOk ? 'check-circle' : (conn.checked ? 'alert' : 'info')" :size="17" />
            <div class="grow">
              <b>{{ connTitle }}</b>
              <span v-if="connOk && conn.sampleTitle">示例题：{{ conn.sampleTitle }} · {{ conn.message }}</span>
              <span v-else-if="!state.serverOnline">请通过 <span class="mono">npm start</span> 启动本地服务后访问 http://127.0.0.1:3789</span>
              <span v-else>{{ conn.message || '填写配置后点击「测试连接」验证' }}</span>
            </div>
            <span v-if="connOk && conn.latency" class="mono conn-ms">{{ conn.latency }} ms</span>
          </div>

          <div class="recent-block">
            <div class="row-between">
              <div class="blk-label" style="margin: 0">最近从 OJ 导入</div>
              <span class="muted" style="font-size: 12px">来自题库的导入记录</span>
            </div>
            <div v-if="recentImports.length" class="recent-list">
              <div v-for="(r, i) in recentImports.slice(0, 4)" :key="i" class="recent-row">
                <span class="oj-chip">{{ r.ojId || '—' }}</span>
                <span class="grow ellipsis">{{ r.title || (r.status === 'ok' ? '已导入' : '导入失败') }}</span>
                <span class="badge" :class="r.status === 'ok' ? 'b-green' : 'b-red'">{{ r.status === 'ok' ? '成功' : '失败' }}</span>
                <span class="muted r-time">{{ fmtTime(r.at) }}</span>
              </div>
            </div>
            <div v-else class="muted empty-line">还没有导入记录，去「题库 → 从 OJ 导入」试试。</div>
          </div>

          <div class="caps">
            <div class="cap">
              <span class="cap-ic blue"><Icon name="download" :size="16" /></span>
              <b>题面拉取</b>
              <span class="mono ellipsis">{{ form.problemPath || '—' }}</span>
            </div>
            <div class="cap">
              <span class="cap-ic purple"><Icon name="list" :size="16" /></span>
              <b>题单导入</b>
              <span class="mono ellipsis">{{ form.trainingPath || '待配置' }}</span>
            </div>
            <div class="cap">
              <span class="cap-ic green"><Icon name="refresh" :size="16" /></span>
              <b>更新检测</b>
              <span>{{ form.autoSync ? '已开启' : '已关闭' }}</span>
            </div>
          </div>
        </div>
      </section>
    </div>

    <!-- 底部：本地数据存储 -->
    <div class="card storage-bar">
      <div class="storage-ic"><Icon name="layers" :size="20" /></div>
      <div class="storage-main">
        <div class="row" style="gap: 8px">
          <b>本地数据存储</b>
          <span class="badge b-gray">IndexedDB · 仅保存在当前浏览器</span>
        </div>
        <div class="storage-sub">
          题解不经过服务器保存；清除浏览器站点数据前，建议先导出一次完整备份。
          <template v-if="storage.ok"> 当前占用约 <b>{{ formatBytes(storage.usage) }}</b> / 可用约 {{ formatBytes(storage.quota) }}（{{ storage.pct }}%）。</template>
        </div>
        <div class="storage-progress"><div class="sp-fill" :style="{ width: Math.max(storage.pct, 1.5) + '%' }"></div></div>
      </div>
      <div class="storage-side">
        <div class="storage-nums">
          <div><b>{{ state.problems.length }}</b><span>题目</span></div>
          <div><b>{{ state.solutions.length }}</b><span>解法</span></div>
          <div><b>{{ Object.keys(state.assetUrls).length }}</b><span>图片</span></div>
        </div>
        <button class="btn" type="button" @click="backupAll"><Icon name="download" :size="15" /> 导出完整备份</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.settings-page { max-width: 1520px; padding-bottom: 50px; }
.settings-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 20px; align-items: start; }

.card-head { display: flex; gap: 13px; align-items: flex-start; padding: 20px 22px 14px; }
.head-ic { width: 42px; height: 42px; border-radius: 12px; display: flex; align-items: center; justify-content: center; flex: none; }
.head-ic.blue { background: var(--primary-50); color: var(--primary); }
.head-ic.green { background: var(--green-bg); color: var(--green); }

/* ============ 数据包 ============ */
.pkg-card { display: flex; flex-direction: column; }
.pkg-seg { margin: 0 22px 4px; align-self: flex-start; }
.pkg-body { padding: 14px 22px 22px; display: flex; flex-direction: column; gap: 16px; }
.field-block { display: flex; flex-direction: column; gap: 8px; }
.blk-label { font-size: 12px; font-weight: 800; color: var(--ink-2); letter-spacing: .3px; }
.scope-list { display: flex; flex-direction: column; gap: 8px; }
.radio-card b { display: block; font-size: 13.5px; font-weight: 700; line-height: 1.4; }
.radio-card span:not(.radio-dot):not(.mini-pill) { display: block; font-size: 12px; color: var(--ink-3); line-height: 1.5; margin-top: 1px; }
.mini-pill { display: inline-flex; align-items: center; justify-content: center; min-width: 20px; height: 18px; padding: 0 6px; border-radius: 9px; background: var(--primary-50); color: var(--primary); font-size: 11px; font-weight: 800; margin-left: 4px; vertical-align: 1px; }
.list-select { margin-top: 8px; height: 34px; font-size: 13px; }

.ck-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.ck-item {
  display: flex; align-items: flex-start; gap: 9px; padding: 10px 11px; text-align: left;
  border: 1.5px solid var(--line); border-radius: 11px; background: #fff; transition: all .15s;
}
.ck-item:hover { border-color: #C7D4F5; }
.ck-item.on { border-color: #BFD0FF; background: #F7F9FF; }
.ck-item b { display: block; font-size: 13px; font-weight: 700; line-height: 1.35; }
.ck-item i { display: block; font-style: normal; font-size: 11.5px; color: var(--ink-3); line-height: 1.45; margin-top: 1px; }
.ck-item .ck { margin-top: 1px; }

.export-row { display: flex; align-items: center; gap: 10px; }
.fname {
  flex: 1; min-width: 0; height: 40px; display: flex; align-items: center; gap: 8px;
  padding: 0 12px; border-radius: 10px; background: #F5F7FC; border: 1px dashed #C9D4EA;
  color: var(--ink-2); font-size: 13px;
}
.fname .ic { color: var(--primary); flex: none; }
.export-row .btn { height: 40px; flex: none; }

.pkg-preview { background: #FAFBFE; border: 1px solid var(--line-2); border-radius: 12px; padding: 11px 13px; display: flex; flex-direction: column; gap: 8px; }
.preview-count { font-size: 11.5px; }
.file-tree { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--ink-2); }
.ft-row { display: flex; align-items: center; gap: 7px; height: 24px; padding: 0 6px; border-radius: 6px; }
.ft-row .ic { color: var(--primary); opacity: .8; flex: none; }
.ft-row.dim { color: var(--ink-3); font-style: italic; }
.ft-tag { margin-left: auto; font-size: 10.5px; color: var(--ink-3); font-family: var(--sans); }
.last-export { display: flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--ink-2); line-height: 1.6; }
.last-export .ic { color: var(--ink-3); flex: none; }
.last-export b { color: var(--ink); }

.dropzone {
  border: 1.5px dashed #C3D0EA; border-radius: 14px; background: #FAFBFE;
  padding: 26px 16px; text-align: center; cursor: pointer; transition: all .15s;
  display: flex; flex-direction: column; align-items: center; gap: 5px;
}
.dropzone:hover, .dropzone.over { border-color: var(--primary); background: #F3F7FF; }
.dropzone.has { border-style: solid; border-color: #BFD0FF; background: #F5F8FF; }
.dz-ic { width: 46px; height: 46px; border-radius: 13px; background: var(--primary-50); color: var(--primary); display: flex; align-items: center; justify-content: center; margin-bottom: 4px; }
.dropzone b { font-size: 14px; font-weight: 700; word-break: break-all; }
.dropzone span { font-size: 12px; color: var(--ink-3); }

.import-result { border-radius: 12px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }
.import-result.ok { background: #F2FBF6; border: 1px solid #C8EDD9; }
.import-result.err { background: #FFF6F5; border: 1px solid #F8D7D3; }
.ir-title { display: flex; align-items: center; gap: 6px; font-weight: 800; font-size: 13.5px; }
.import-result.ok .ir-title { color: #0B7A48; }
.import-result.err .ir-title { color: #9B2C24; }
.ir-stats { display: flex; flex-wrap: wrap; gap: 6px; }
.ir-stats span { display: inline-flex; align-items: baseline; gap: 4px; padding: 4px 9px; border-radius: 8px; background: #fff; font-size: 12px; color: var(--ink-2); border: 1px solid #D5EFE1; }
.ir-stats b { font-size: 14px; color: var(--green); font-weight: 800; }
.ir-names { font-size: 12.5px; color: var(--ink-2); line-height: 1.6; }
.ir-error { font-size: 13px; color: #9B2C24; line-height: 1.6; }

/* ============ API ============ */
.api-card { display: flex; flex-direction: column; }
.api-body { padding: 4px 22px 22px; display: flex; flex-direction: column; gap: 14px; }
.demo-row {
  display: flex; gap: 12px; align-items: flex-start; padding: 12px 14px;
  border: 1.5px solid var(--line); border-radius: 12px; background: #FAFBFD; transition: all .15s;
}
.demo-row.on { border-color: #F3D4AE; background: #FFF9F0; }
.demo-row b { display: flex; align-items: center; gap: 5px; font-size: 13.5px; }
.demo-row.on b { color: #8A4B0F; }
.demo-row span { display: block; font-size: 12px; color: var(--ink-3); line-height: 1.55; margin-top: 2px; }
.demo-row .switch { margin-top: 3px; }

.form-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 14px; }
.span2 { grid-column: span 2; }
.token-wrap { position: relative; }
.token-wrap .input { padding-right: 40px; }
.token-eye { position: absolute; right: 3px; top: 2px; width: 34px; height: 34px; color: var(--ink-3); }
.input:disabled, .select:disabled { background: #F5F7FB; color: var(--ink-3); cursor: not-allowed; }
.advanced-toggle { display: inline-flex; align-items: center; gap: 5px; border: 0; background: transparent; padding: 0; color: var(--primary); font-weight: 700; font-size: 12.5px; align-self: flex-start; }
.advanced-toggle:hover { text-decoration: underline; }

.switch-list { display: flex; flex-direction: column; border: 1px solid var(--line-2); border-radius: 12px; overflow: hidden; }
.switch-row { display: flex; align-items: center; gap: 12px; padding: 11px 14px; background: #FAFBFD; }
.switch-row + .switch-row { border-top: 1px solid var(--line-2); }
.switch-row b { display: block; font-size: 13px; font-weight: 700; }
.switch-row span { display: block; font-size: 11.5px; color: var(--ink-3); line-height: 1.5; margin-top: 1px; }

.api-actions { display: flex; gap: 10px; }
.api-actions .btn { height: 40px; }

.conn-bar { display: flex; align-items: flex-start; gap: 9px; padding: 11px 13px; border-radius: 11px; font-size: 12.5px; line-height: 1.55; }
.conn-bar.ok { background: var(--green-bg); color: #0B6E41; }
.conn-bar.err { background: var(--red-bg); color: #9B2C24; }
.conn-bar.idle { background: #F4F6FB; color: var(--ink-2); }
.conn-bar .ic { margin-top: 2px; flex: none; }
.conn-bar b { display: block; font-size: 13px; font-weight: 800; }
.conn-bar span { display: block; opacity: .85; word-break: break-word; }
.conn-ms { flex: none; align-self: center; font-weight: 800; font-size: 13px; background: rgba(255, 255, 255, .6); padding: 3px 8px; border-radius: 7px; }

.recent-block { display: flex; flex-direction: column; gap: 8px; }
.recent-list { display: flex; flex-direction: column; }
.recent-row { display: flex; align-items: center; gap: 9px; padding: 8px 0; border-top: 1px solid var(--line-2); font-size: 13px; }
.recent-row .grow { color: var(--ink); font-weight: 600; }
.r-time { font-size: 11.5px; white-space: nowrap; }
.empty-line { font-size: 12.5px; padding: 4px 0; }

.caps { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
.cap { display: flex; flex-direction: column; gap: 3px; padding: 11px 12px; border-radius: 12px; background: #FAFBFE; border: 1px solid var(--line-2); min-width: 0; }
.cap-ic { width: 30px; height: 30px; border-radius: 9px; display: flex; align-items: center; justify-content: center; margin-bottom: 4px; }
.cap-ic.blue { background: var(--primary-50); color: var(--primary); }
.cap-ic.purple { background: var(--purple-bg); color: var(--purple); }
.cap-ic.green { background: var(--green-bg); color: var(--green); }
.cap b { font-size: 12.5px; font-weight: 800; }
.cap > span:last-child { font-size: 11.5px; color: var(--ink-3); }

/* ============ 底部存储条 ============ */
.storage-bar { display: flex; align-items: center; gap: 16px; margin-top: 20px; padding: 18px 22px; flex-wrap: wrap; }
.storage-ic { width: 44px; height: 44px; border-radius: 12px; background: #F1F4FB; color: var(--ink-2); display: flex; align-items: center; justify-content: center; flex: none; }
.storage-main { flex: 1; min-width: 260px; }
.storage-main b { font-size: 14px; font-weight: 800; }
.storage-sub { font-size: 12.5px; color: var(--ink-2); margin-top: 3px; line-height: 1.6; }
.storage-sub b { font-size: 12.5px; color: var(--ink); }
.storage-progress { height: 6px; border-radius: 6px; background: #EDF1F8; margin-top: 8px; overflow: hidden; max-width: 560px; }
.sp-fill { height: 100%; border-radius: 6px; background: linear-gradient(90deg, #3D63F5, #6C8CFF); transition: width .4s; }
.storage-side { display: flex; align-items: center; gap: 18px; flex-wrap: wrap; }
.storage-nums { display: flex; gap: 18px; }
.storage-nums div { text-align: center; }
.storage-nums b { display: block; font-size: 18px; font-weight: 800; line-height: 1.2; font-variant-numeric: tabular-nums; }
.storage-nums span { display: block; font-size: 11.5px; color: var(--ink-3); }

@media (max-width: 1160px) {
  .settings-grid { grid-template-columns: 1fr; }
}
@media (max-width: 640px) {
  .form-grid, .ck-grid { grid-template-columns: 1fr; }
  .span2 { grid-column: span 1; }
  .export-row { flex-direction: column; align-items: stretch; }
  .caps { grid-template-columns: 1fr; }
}
</style>