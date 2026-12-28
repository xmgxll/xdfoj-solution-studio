<script setup>
import { ref, reactive, computed, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { state, solutionsOf, toast } from '../lib/store'
import { ojAuth, loadOjAuth, loginOjFromBrowser, logoutOj, fmtFullDateTime, initialOf } from '../lib/teams'
import { exportPackage, importPackage, PACKAGE_VERSION } from '../lib/package'
import { fetchDbInfo } from '../lib/remotedb'
import { todayStamp, fmtTime, formatBytes, downloadBlob, readLS } from '../lib/utils'
import Icon from '../components/Icon.vue'

const route = useRoute()

/* ============ 左侧：数据包 ============ */

const pkgTab = ref(route.query.tab === 'import' ? 'import' : 'export')
const scope = ref(state.selectedIds.length ? 'selected' : 'all')
const include = reactive({ assets: true, notes: true })
const exporting = ref(false)
const lastExport = ref(readLS('studio:lastPackageExport', null))

const withSolutions = (p) => solutionsOf(p.id).length > 0
const exportTargets = computed(() => {
  let arr = []
  if (scope.value === 'selected') arr = state.problems.filter((p) => state.selectedIds.includes(p.id))
  else arr = state.problems
  // 数据包只打包有题解的题目（自动登记的其余 OJ 题目没有题解内容，不占包体）
  return arr.filter(withSolutions)
})
const problemsWithSolutions = computed(() => state.problems.filter(withSolutions).length)
const filename = computed(() => `题解包-${todayStamp()}.zip`)

async function doExport() {
  if (exporting.value) return
  if (scope.value === 'selected' && !state.selectedIds.length) { toast('还没在题库勾选题目', 'error'); return }
  if (!exportTargets.value.length) { toast('所选范围没有带题解的题目', 'error'); return }
  exporting.value = true
  try {
    const { blob, filename: fname, manifest } = await exportPackage({
      scope: scope.value,
      problemIds: [...state.selectedIds],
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

const storage = reactive({ usage: 0, quota: 0, pct: 0, ok: false, dir: '', bytes: 0, files: 0 })

async function refreshStorage() {
  try {
    // 数据保存在本机硬盘（server/data/studio/），不再占用浏览器 IndexedDB
    const info = await fetchDbInfo()
    storage.ok = true
    storage.dir = info.dir || ''
    storage.bytes = info.bytes || 0
    storage.files = Array.isArray(info.files) ? info.files.length : 0
    storage.usage = storage.bytes
    storage.quota = 0
    storage.pct = 0
  } catch { storage.ok = false }
}

async function backupAll() {
  try {
    const { blob, filename: fname } = await exportPackage({
      scope: 'all',
      include: { assets: true, notes: true }
    })
    downloadBlob(blob, `题解工坊-完整备份-${todayStamp()}.zip`)
    lastExport.value = readLS('studio:lastPackageExport', null)
    toast(`已导出完整备份 ${fname}`)
  } catch (e) {
    toast('备份失败：' + (e.message || e), 'error')
  }
}

/* ============ 右侧：教师账号 ============ */

const authUser = computed(() => ojAuth.user || {})
const authName = computed(() => authUser.value.nickname || authUser.value.realname || '新东方 OJ 教师')
const authSchool = computed(() => authUser.value.school || '新东方 OJ')
const authAccount = computed(() => authUser.value.email || authUser.value.username || '—')
const authMethod = computed(() => {
  if (ojAuth.method === 'token') return '登录令牌'
  return ojAuth.source || '本机浏览器'
})
const authLoginAt = computed(() => fmtFullDateTime(ojAuth.loginAt) || '—')
const authExpiresAt = computed(() => fmtFullDateTime(ojAuth.expiresAt) || '—')

const avatarFailed = ref(false)
const reauthBusy = ref(false)
const showLogout = ref(false)
const logoutBusy = ref(false)

async function refreshAuth() {
  if (reauthBusy.value) return
  reauthBusy.value = true
  try {
    await loginOjFromBrowser()
    avatarFailed.value = false
    toast('已重新读取教师登录态')
  } catch (e) {
    toast(e.message || '读取失败', 'error')
  } finally {
    reauthBusy.value = false
  }
}

async function confirmLogout() {
  if (logoutBusy.value) return
  logoutBusy.value = true
  try {
    await logoutOj()
    showLogout.value = false
  } finally {
    logoutBusy.value = false
  }
}

onMounted(async () => {
  refreshStorage()
  await loadOjAuth()
})
</script>

<template>
  <div class="page settings-page">
    <div class="page-head">
      <div>
        <h1 class="page-title">设置</h1>
        <p class="page-sub">数据包、教师账号与本地存储</p>
      </div>
      <div class="row">
        <span class="badge" :class="state.serverOnline ? 'b-green' : 'b-red'">
          <span class="dot" :style="{ background: state.serverOnline ? 'var(--green)' : 'var(--red)' }"></span>
          {{ state.serverOnline ? '服务运行中' : '服务未连接' }}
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
            </div>
            <div class="card-sub">打包题号与题解（.zip，不含题面），可在另一台电脑导入</div>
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
                  <b>全部有题解的题目</b>
                  <span>{{ state.problems.length }} 道题中 {{ problemsWithSolutions }} 道有题解 · 共 {{ state.solutions.length }} 个解法</span>
                </div>
              </div>
              <div class="radio-card" :class="{ on: scope === 'selected' }" @click="scope = 'selected'">
                <span class="radio-dot"></span>
                <div class="grow">
                  <b>已选题目 <span class="mini-pill">{{ state.selectedIds.length }}</span></b>
                  <span>{{ state.selectedIds.length ? `只导出已选题目 · 其中 ${exportTargets.length} 道有题解` : '还没在题库勾选题目' }}</span>
                </div>
              </div>
            </div>
          </div>

          <div class="field-block">
            <div class="blk-label">包含内容</div>
            <div class="ck-grid">
              <button class="ck-item" :class="{ on: include.assets }" type="button" @click="include.assets = !include.assets">
                <span class="ck" :class="{ on: include.assets }"><Icon v-if="include.assets" name="check" /></span>
                <span><b>图片资源</b><i>题解引用的图片</i></span>
              </button>
              <button class="ck-item" :class="{ on: include.notes }" type="button" @click="include.notes = !include.notes">
                <span class="ck" :class="{ on: include.notes }"><Icon v-if="include.notes" name="check" /></span>
                <span><b>老师备注</b><i>易错点 / 备注</i></span>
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

          <div class="last-export">
            <Icon name="clock" :size="15" />
            <template v-if="lastExport">
              上次导出：<b>{{ lastExport.filename }}</b> · {{ fmtTime(lastExport.at) }} · {{ lastExport.counts?.problems || 0 }} 题 / {{ lastExport.counts?.solutions || 0 }} 解法
            </template>
            <template v-else>暂无导出记录</template>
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
              <span>仅支持 .zip（数据包 v{{ PACKAGE_VERSION }}）</span>
            </template>
            <template v-else>
              <b>{{ file.name }}</b>
              <span>{{ formatBytes(file.size) }} · 点击可重新选择</span>
            </template>
          </div>
          <div v-if="file" class="row" style="margin-top: -4px">
            <button class="btn btn-xs btn-ghost" type="button" @click.stop="clearFile"><Icon name="x" :size="13" /> 移除</button>
          </div>

          <div class="field-block">
            <div class="blk-label">合并方式</div>
            <div class="scope-list">
              <div class="radio-card" :class="{ on: importMode === 'merge' }" @click="importMode = 'merge'">
                <span class="radio-dot"></span>
                <div class="grow">
                  <b>合并题解</b>
                  <span>保留本地题解，追加包内新解法</span>
                </div>
              </div>
              <div class="radio-card" :class="{ on: importMode === 'overwrite' }" @click="importMode = 'overwrite'">
                <span class="radio-dot"></span>
                <div class="grow">
                  <b>覆盖旧题解</b>
                  <span>用数据包内题解替换本地同题号题解</span>
                </div>
              </div>
            </div>
          </div>

          <div class="ck-grid two">
            <button class="ck-item" :class="{ on: importAssets }" type="button" @click="importAssets = !importAssets">
              <span class="ck" :class="{ on: importAssets }"><Icon v-if="importAssets" name="check" /></span>
              <span><b>导入图片资源</b><i>题解引用的图片</i></span>
            </button>
            <button class="ck-item" :class="{ on: importNotes }" type="button" @click="importNotes = !importNotes">
              <span class="ck" :class="{ on: importNotes }"><Icon v-if="importNotes" name="check" /></span>
              <span><b>导入老师备注</b><i>易错点 / 备注</i></span>
            </button>
          </div>

          <button class="btn btn-primary btn-block btn-lg" type="button" :disabled="!file || importing" @click="doImport">
            <span v-if="importing" class="spin"></span><Icon v-else name="upload" :size="16" /> {{ importing ? '正在导入…' : '开始导入' }}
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

      <!-- ================= 右：教师账号 ================= -->
      <section class="card acc-card">
        <div class="acc-head">
          <div class="acc-ic">
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="m16 11 2 2 4-4"/></svg>
          </div>
          <div class="grow">
            <div class="acc-title-row">
              <h2 class="acc-title">教师账号</h2>
              <span class="acc-badge">已登录</span>
            </div>
            <div class="acc-sub">新东方 OJ 教师账号 · 接口自动授权</div>
          </div>
        </div>

        <div class="acc-body">
          <div class="acc-hero">
            <img v-if="authUser.avatar && !avatarFailed" class="acc-avatar" :src="authUser.avatar" alt="" @error="avatarFailed = true" />
            <div v-else class="acc-avatar acc-avatar-fallback">{{ initialOf(authName) }}</div>
            <div class="acc-who">
              <div class="acc-name">{{ authName }} <span class="acc-role">教师</span></div>
              <div class="acc-school">{{ authSchool }}</div>
            </div>
            <div class="acc-hero-tag">XDFOJ · TEACHER</div>
          </div>

          <div class="acc-meta">
            <div><span>登录方式</span><b>{{ authMethod }}</b></div>
            <div><span>账号</span><b class="mono acc-email" :title="authAccount">{{ authAccount }}</b></div>
            <div><span>登录时间</span><b>{{ authLoginAt }}</b></div>
            <div><span>有效期至</span><b>{{ authExpiresAt }}</b></div>
          </div>

          <div class="acc-actions">
            <button class="acc-btn acc-btn-refresh" type="button" :disabled="reauthBusy" @click="refreshAuth">
              <span v-if="reauthBusy" class="spin"></span>
              <svg v-else width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>
              {{ reauthBusy ? '正在读取…' : '重新读取登录态' }}
            </button>
            <button class="acc-btn acc-btn-danger" type="button" @click="showLogout = true">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/></svg>
              退出登录
            </button>
          </div>

          <div class="acc-note">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>
            登录态只保存在本机，令牌不返回浏览器
          </div>
        </div>
      </section>
    </div>

    <!-- 底部：本地数据存储 -->
    <div class="card storage-bar">
      <div class="storage-ic"><Icon name="layers" :size="20" /></div>
      <div class="storage-main">
        <div class="row" style="gap: 8px">
          <b>本地存储</b>
          <span class="badge b-green">本机硬盘</span>
        </div>
        <div class="storage-sub">
          存放在本机 <span class="mono">server/data/studio/</span>，清缓存不丢 · 当前占用 <b>{{ formatBytes(storage.bytes) }}</b> · {{ storage.files }} 个文件
        </div>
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

    <!-- 退出登录确认 -->
    <Teleport to="body">
      <div v-if="showLogout" class="logout-mask" @mousedown.self="!logoutBusy && (showLogout = false)">
        <div class="logout-dialog" role="dialog" aria-modal="true" aria-labelledby="logout-title">
          <div class="logout-ic">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/></svg>
          </div>
          <h3 id="logout-title">退出登录？</h3>
          <p>退出后无法访问题库、团队与接口，再次进入需重新读取新东方教师登录态。</p>
          <p class="logout-sub">本机题库与题解不受影响。</p>
          <div class="logout-actions">
            <button class="logout-cancel" type="button" :disabled="logoutBusy" @click="showLogout = false">取消</button>
            <button class="logout-danger" type="button" :disabled="logoutBusy" @click="confirmLogout">{{ logoutBusy ? '正在退出…' : '退出登录' }}</button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.settings-page { max-width: 1520px; padding-bottom: 50px; }
.settings-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 20px; align-items: start; }

.card-head { display: flex; gap: 13px; align-items: flex-start; padding: 20px 22px 14px; }
.head-ic { width: 42px; height: 42px; border-radius: 12px; display: flex; align-items: center; justify-content: center; flex: none; }
.head-ic.blue { background: var(--primary-50); color: var(--primary); }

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

/* ============ 教师账号 ============ */
.acc-card { display: flex; flex-direction: column; }
.acc-head { display: flex; gap: 13px; align-items: flex-start; padding: 20px 22px 14px; }
.acc-ic { width: 42px; height: 42px; border-radius: 12px; background: var(--green-bg); color: var(--green); display: flex; align-items: center; justify-content: center; flex: none; }
.acc-title-row { display: flex; align-items: center; gap: 8px; }
.acc-title { margin: 0; font-size: 16.5px; font-weight: 800; letter-spacing: -.1px; line-height: 1.35; }
.acc-badge { display: inline-flex; align-items: center; height: 20px; padding: 0 8px; border-radius: 999px; background: var(--green-bg); color: #0E8A52; font-size: 11.5px; font-weight: 700; }
.acc-sub { font-size: 12.5px; color: var(--ink-3); margin-top: 3px; line-height: 1.5; }
.acc-body { padding: 4px 22px 22px; display: flex; flex-direction: column; gap: 14px; }

.acc-hero {
  position: relative; overflow: hidden; border-radius: 14px; padding: 18px;
  background: #16264E; color: #fff; display: flex; align-items: center; gap: 14px;
}
.acc-avatar { width: 54px; height: 54px; border-radius: 50%; object-fit: cover; flex: none; border: 1.5px solid rgba(255, 255, 255, .26); background: var(--primary); display: block; }
.acc-avatar-fallback { display: flex; align-items: center; justify-content: center; font-size: 20px; font-weight: 800; color: #fff; }
.acc-who { min-width: 0; flex: 1; }
.acc-name { display: flex; align-items: center; gap: 8px; font-size: 18px; font-weight: 800; line-height: 1.3; letter-spacing: .2px; }
.acc-role { display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: 6px; border: 1px solid rgba(255, 255, 255, .22); background: rgba(255, 255, 255, .10); font-size: 10.5px; font-weight: 700; color: rgba(255, 255, 255, .9); letter-spacing: .3px; }
.acc-school { font-size: 12.5px; color: rgba(255, 255, 255, .72); margin-top: 3px; line-height: 1.4; }
.acc-hero-tag { position: absolute; right: 16px; top: 15px; font-family: var(--mono); font-size: 9.5px; letter-spacing: 1.3px; color: rgba(255, 255, 255, .34); white-space: nowrap; }

.acc-meta { display: grid; grid-template-columns: 1fr 1fr; border: 1px solid var(--line); border-radius: 12px; overflow: hidden; background: #FAFBFD; }
.acc-meta > div { padding: 11px 14px; min-width: 0; }
.acc-meta > div:nth-child(odd) { border-right: 1px solid var(--line-2); }
.acc-meta > div:nth-child(-n+2) { border-bottom: 1px solid var(--line-2); }
.acc-meta span { display: block; font-size: 11.5px; color: var(--ink-3); line-height: 1.4; margin-bottom: 3px; }
.acc-meta b { display: block; font-size: 13px; font-weight: 700; color: var(--ink); line-height: 1.5; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.acc-meta b.acc-email { font-family: var(--mono); font-size: 12px; font-weight: 600; }

.acc-actions { display: flex; gap: 10px; }
.acc-btn {
  flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  height: 40px; padding: 0 12px; border-radius: 10px; border: 1px solid var(--line);
  background: #fff; font-size: 13px; font-weight: 700; color: var(--ink); white-space: nowrap;
  transition: background .15s, border-color .15s;
}
.acc-btn:disabled { opacity: .6; cursor: not-allowed; }
.acc-btn-refresh { background: var(--primary-50); border-color: #D9E4FF; color: var(--primary); }
.acc-btn-refresh:hover:not(:disabled) { background: #E3EBFF; }
.acc-btn-danger { background: #fff; border-color: #F0D4D0; color: #B4463C; }
.acc-btn-danger:hover { background: #FFF7F6; border-color: #E9C1BC; }
.acc-btn .spin { width: 13px; height: 13px; border-radius: 50%; display: inline-block; border: 2px solid rgba(61, 99, 245, .25); border-top-color: var(--primary); animation: acc-spin .7s linear infinite; }
@keyframes acc-spin { to { transform: rotate(360deg); } }
.acc-note { display: flex; align-items: center; justify-content: center; gap: 6px; margin-top: -2px; font-size: 11.5px; color: var(--ink-3); line-height: 1.5; }
.acc-note svg { flex: none; color: var(--green); }

/* ============ 退出登录确认 ============ */
.logout-mask { position: fixed; inset: 0; z-index: 1200; background: rgba(15, 23, 42, .45); display: flex; align-items: center; justify-content: center; padding: 24px; }
.logout-dialog { width: 432px; max-width: 100%; background: #fff; border-radius: 18px; padding: 26px 26px 22px; box-shadow: 0 24px 64px rgba(15, 23, 42, .24); }
.logout-ic { width: 44px; height: 44px; border-radius: 13px; background: var(--red-bg); color: #D8453B; display: flex; align-items: center; justify-content: center; margin-bottom: 16px; }
.logout-dialog h3 { margin: 0 0 8px; font-size: 19px; font-weight: 800; letter-spacing: -.1px; color: var(--ink); }
.logout-dialog p { margin: 0; font-size: 13.5px; line-height: 1.75; color: var(--ink-2); }
.logout-dialog .logout-sub { margin-top: 5px; font-size: 12.5px; color: var(--ink-3); }
.logout-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 22px; }
.logout-actions button { height: 40px; padding: 0 18px; border-radius: 10px; font-size: 13.5px; font-weight: 700; cursor: pointer; }
.logout-actions button:disabled { opacity: .6; cursor: not-allowed; }
.logout-cancel { border: 1px solid var(--line); background: #fff; color: var(--ink); }
.logout-cancel:hover:not(:disabled) { background: #F7F9FC; }
.logout-danger { border: 1px solid #D8453B; background: #D8453B; color: #fff; }
.logout-danger:hover:not(:disabled) { background: #C43B32; border-color: #C43B32; }

/* ============ 底部存储条 ============ */
.storage-bar { display: flex; align-items: center; gap: 16px; margin-top: 20px; padding: 18px 22px; flex-wrap: wrap; }
.storage-ic { width: 44px; height: 44px; border-radius: 12px; background: #F1F4FB; color: var(--ink-2); display: flex; align-items: center; justify-content: center; flex: none; }
.storage-main { flex: 1; min-width: 260px; }
.storage-main b { font-size: 14px; font-weight: 800; }
.storage-sub { font-size: 12.5px; color: var(--ink-2); margin-top: 3px; line-height: 1.6; }
.storage-sub b { font-size: 12.5px; color: var(--ink); }
.storage-progress { height: 6px; border-radius: 6px; background: #EDF1F8; margin-top: 8px; overflow: hidden; max-width: 560px; }
.sp-fill { height: 100%; border-radius: 6px; background: var(--primary); transition: width .4s; }
.storage-side { display: flex; align-items: center; gap: 18px; flex-wrap: wrap; }
.storage-nums { display: flex; gap: 18px; }
.storage-nums div { text-align: center; }
.storage-nums b { display: block; font-size: 18px; font-weight: 800; line-height: 1.2; font-variant-numeric: tabular-nums; }
.storage-nums span { display: block; font-size: 11.5px; color: var(--ink-3); }

@media (max-width: 1160px) {
  .settings-grid { grid-template-columns: 1fr; }
}
@media (max-width: 640px) {
  .ck-grid { grid-template-columns: 1fr; }
  .export-row { flex-direction: column; align-items: stretch; }
}
@media (max-width: 520px) {
  .acc-meta { grid-template-columns: 1fr; }
  .acc-meta > div:nth-child(odd) { border-right: 0; }
  .acc-meta > div:nth-child(-n+3) { border-bottom: 1px solid var(--line-2); }
  .acc-actions { flex-direction: column; }
  .acc-hero-tag { display: none; }
}
</style>
