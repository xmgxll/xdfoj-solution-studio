<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import Icon from '../components/Icon.vue'
import {
  ojAuth, loadOjAuth, loginOjFromBrowser, loginOjByToken, logoutOj,
  fetchTeams, isOwnTeam, teamType, fmtDate, parseOjDate, initialOf
} from '../lib/teams.js'

const router = useRouter()

const teams = ref([])
const loading = ref(false)
const loaded = ref(false)
const loadError = ref('')
const keyword = ref('')
const typeFilter = ref('all')
const ownerOnly = ref(false)
const sortBy = ref('created')
const failedAvatars = reactive(new Set())

const loginBusy = ref(false)
const loginError = ref('')
const showToken = ref(false)
const tokenInput = ref('')
const tokenBusy = ref(false)

const user = computed(() => ojAuth.user || {})

const createdCount = computed(() => teams.value.filter((t) => isOwnTeam(t, ojAuth.user)).length)
const joinedCount = computed(() => Math.max(0, teams.value.length - createdCount.value))
const totalMembers = computed(() => teams.value.reduce((sum, t) => sum + (Number(t.memberCount) || 0), 0))

const typeCounts = computed(() => {
  const c = { all: teams.value.length, 1: 0, 2: 0, 3: 0 }
  for (const t of teams.value) {
    const k = Number(t.auth)
    if (k in c) c[k] += 1
  }
  return c
})

const typeOptions = computed(() => [
  { value: 'all', label: '全部', count: typeCounts.value.all },
  { value: '1', label: '公开', count: typeCounts.value[1] },
  { value: '2', label: '保护', count: typeCounts.value[2] },
  { value: '3', label: '私有', count: typeCounts.value[3] }
])

const filtered = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  let arr = teams.value.filter((t) => {
    if (typeFilter.value !== 'all' && String(t.auth) !== String(typeFilter.value)) return false
    if (ownerOnly.value && !isOwnTeam(t, ojAuth.user)) return false
    if (!kw) return true
    return [t.name, t.shortName, t.brief, t.nickname, t.owner, t.username]
      .some((v) => String(v || '').toLowerCase().includes(kw))
  })
  arr = arr.slice()
  if (sortBy.value === 'members') {
    arr.sort((a, b) => (Number(b.memberCount) || 0) - (Number(a.memberCount) || 0))
  } else if (sortBy.value === 'name') {
    arr.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN'))
  } else {
    arr.sort((a, b) => (parseOjDate(b.gmtCreate)?.getTime() || 0) - (parseOjDate(a.gmtCreate)?.getTime() || 0))
  }
  return arr
})

async function fetchList() {
  if (!ojAuth.loggedIn) return
  loading.value = true
  loadError.value = ''
  try {
    const r = await fetchTeams()
    teams.value = r.records || []
    loaded.value = true
  } catch (e) {
    loadError.value = e.message || '读取团队失败'
  } finally {
    loading.value = false
  }
}

async function doBrowserLogin() {
  if (loginBusy.value) return
  loginBusy.value = true
  loginError.value = ''
  try {
    await loginOjFromBrowser()
    await fetchList()
  } catch (e) {
    loginError.value = e.message || '读取本机教师登录态失败'
  } finally {
    loginBusy.value = false
  }
}

async function doTokenLogin() {
  const token = tokenInput.value.trim()
  if (!token || tokenBusy.value) return
  tokenBusy.value = true
  loginError.value = ''
  try {
    await loginOjByToken(token)
    tokenInput.value = ''
    showToken.value = false
    await fetchList()
  } catch (e) {
    loginError.value = e.message || '令牌登录失败'
  } finally {
    tokenBusy.value = false
  }
}

async function doLogout() {
  await logoutOj()
  teams.value = []
  loaded.value = false
  loadError.value = ''
  keyword.value = ''
  typeFilter.value = 'all'
  ownerOnly.value = false
}

function openTeam(team) {
  router.push({ name: 'teamDetail', params: { gid: team.id } })
}

onMounted(async () => {
  try {
    await loadOjAuth()
  } catch (e) {
    loginError.value = e.message || ''
  }
  if (ojAuth.loggedIn) await fetchList()
})

watch(() => ojAuth.loggedIn, (v) => {
  if (v && !loaded.value && !loading.value) fetchList()
})
</script>

<template>
  <div class="page tm-page">
    <div class="page-head tm-head">
      <div>
        <h1 class="page-title">团队</h1>
        <div class="page-sub">
          <template v-if="ojAuth.loggedIn">
            新东方 OJ 教师团队 · {{ user.nickname || '教师' }}<template v-if="user.school">（{{ user.school }}）</template>
            <template v-if="loaded"> · 共 {{ teams.length }} 个团队</template>
          </template>
          <template v-else>读取新东方 OJ（code.xdf.cn）教师账号下的团队信息</template>
        </div>
      </div>
      <div v-if="ojAuth.loggedIn" class="tm-head-actions">
        <button class="tm-btn" type="button" :disabled="loading" @click="fetchList">
          <Icon name="refresh" :size="15" :class="{ spin: loading }" /> 刷新
        </button>
        <button class="tm-btn tm-btn-ghost" type="button" @click="doLogout">
          <Icon name="log-out" :size="15" /> 退出登录
        </button>
      </div>
    </div>

    <!-- 检查登录态 -->
    <div v-if="!ojAuth.loaded" class="card tm-state">
      <span class="spin"></span> 正在检查新东方 OJ 教师登录态…
    </div>

    <!-- 未登录：教师登录面板 -->
    <div v-else-if="!ojAuth.loggedIn" class="tm-login card">
      <div class="tm-login-left">
        <div class="tm-login-badge"><Icon name="users" :size="26" /></div>
        <h2>新东方 OJ · 教师登录</h2>
        <p>题解工坊是给老师用的教学工具。使用新东方 OJ 教师账号登录后，可以在这里查看你在 OJ 上的团队、成员、公告、训练与比赛。</p>
        <ul>
          <li><Icon name="shield" :size="16" /><span>教师账号通过新东方统一身份认证（E2）登录，无需在题解工坊输入账号密码</span></li>
          <li><Icon name="shield" :size="16" /><span>只读取本机浏览器里 code.xdf.cn 的登录态，令牌仅保存在本机硬盘，不会上传</span></li>
        </ul>
        <a class="tm-btn tm-btn-soft" href="https://code.xdf.cn/oj/" target="_blank" rel="noopener">
          <Icon name="external" :size="15" /> 打开新东方 OJ
        </a>
      </div>
      <div class="tm-login-right">
        <h3>教师登录</h3>
        <p class="tm-login-tip">请先在 <b>Edge / Chrome</b> 打开新东方 OJ 并完成教师登录，然后点击下方按钮：</p>
        <div v-if="ojAuth.expired" class="tm-alert warn">
          <Icon name="alert-circle" :size="16" /> {{ ojAuth.error || '新东方 OJ 教师登录已过期，请重新读取登录态。' }}
        </div>
        <button class="tm-btn tm-btn-primary tm-btn-lg" type="button" :disabled="loginBusy" @click="doBrowserLogin">
          <span v-if="loginBusy" class="spin"></span>
          <Icon v-else name="users" :size="17" />
          {{ loginBusy ? '正在读取本机教师登录态…' : '读取本机浏览器教师登录态' }}
        </button>
        <div class="tm-login-note">支持 Microsoft Edge、Google Chrome，自动识别已登录的教师账号</div>
        <div v-if="loginError" class="tm-alert err">
          <Icon name="alert-circle" :size="16" /> {{ loginError }}
        </div>
        <button class="tm-link-btn" type="button" @click="showToken = !showToken">
          {{ showToken ? '收起令牌登录' : '读取失败？改用令牌登录' }}
        </button>
        <div v-if="showToken" class="tm-token-box">
          <textarea
            v-model="tokenInput"
            class="tm-textarea"
            rows="3"
            spellcheck="false"
            placeholder="粘贴新东方 OJ 登录令牌（localStorage.token）"
          ></textarea>
          <div class="tm-token-help">
            获取方式：在已登录的新东方 OJ 页面按 <code>F12</code> 打开控制台，执行
            <code>localStorage.getItem('token')</code>，复制引号里的内容粘贴到这里。
          </div>
          <button class="tm-btn tm-btn-primary" type="button" :disabled="tokenBusy || !tokenInput.trim()" @click="doTokenLogin">
            {{ tokenBusy ? '校验中…' : '用令牌登录' }}
          </button>
        </div>
      </div>
    </div>

    <!-- 已登录：我的团队 -->
    <template v-else>
      <div v-if="ojAuth.expired" class="tm-alert warn">
        <Icon name="alert-circle" :size="16" /> {{ ojAuth.error || '新东方 OJ 教师登录已过期，请退出后重新登录。' }}
      </div>

      <div class="tm-stats">
        <div class="card tm-stat">
          <div class="tm-stat-icon blue"><Icon name="layers" :size="20" /></div>
          <div><b>{{ teams.length }}</b><span>我的团队</span></div>
        </div>
        <div class="card tm-stat">
          <div class="tm-stat-icon green"><Icon name="star" :size="20" /></div>
          <div><b>{{ createdCount }}</b><span>我创建的</span></div>
        </div>
        <div class="card tm-stat">
          <div class="tm-stat-icon purple"><Icon name="users" :size="20" /></div>
          <div><b>{{ joinedCount }}</b><span>我加入的</span></div>
        </div>
        <div class="card tm-stat">
          <div class="tm-stat-icon orange"><Icon name="user" :size="20" /></div>
          <div><b>{{ totalMembers }}</b><span>成员人次</span></div>
        </div>
      </div>

      <div class="tm-toolbar card">
        <div class="tm-search">
          <Icon name="search" :size="16" />
          <input v-model="keyword" type="search" placeholder="搜索团队名称、简称、简介或队长" />
        </div>
        <div class="tm-types">
          <button
            v-for="opt in typeOptions"
            :key="opt.value"
            class="tm-chip"
            :class="{ active: typeFilter === opt.value }"
            type="button"
            @click="typeFilter = opt.value"
          >{{ opt.label }} <span>{{ opt.count }}</span></button>
        </div>
        <div class="tm-tools">
          <button class="tm-chip tm-chip-own" :class="{ active: ownerOnly }" type="button" @click="ownerOnly = !ownerOnly">
            <Icon name="star" :size="13" /> 我创建的
          </button>
          <select v-model="sortBy" class="tm-select" aria-label="排序方式">
            <option value="created">最新创建</option>
            <option value="members">成员最多</option>
            <option value="name">按名称</option>
          </select>
        </div>
      </div>

      <div v-if="loadError" class="tm-alert err">
        <Icon name="alert-circle" :size="16" /> {{ loadError }}
        <button class="tm-alert-link" type="button" @click="fetchList">重试</button>
      </div>

      <div v-if="loading && !loaded" class="tm-grid">
        <div v-for="i in 6" :key="i" class="card tm-skeleton">
          <div class="sk-row"><span class="sk-avatar"></span><span class="sk-lines"><i></i><i></i></span></div>
          <div class="sk-p"></div>
          <div class="sk-p short"></div>
          <div class="sk-foot"></div>
        </div>
      </div>

      <div v-else-if="!filtered.length" class="card tm-empty">
        <div class="tm-empty-icon"><Icon name="users" :size="28" /></div>
        <h3>{{ teams.length ? '没有符合条件的团队' : '还没有加入任何团队' }}</h3>
        <p v-if="teams.length">换个关键词或筛选条件试试</p>
        <p v-else>在浏览器中打开新东方 OJ 加入团队后，点击右上角「刷新」即可读取。</p>
      </div>

      <div v-else class="tm-grid">
        <article
          v-for="t in filtered"
          :key="t.id"
          class="card tm-team"
          :class="['type-' + t.auth, { mine: isOwnTeam(t, ojAuth.user) }]"
          tabindex="0"
          role="button"
          @click="openTeam(t)"
          @keydown.enter="openTeam(t)"
        >
          <div class="tm-team-top">
            <div class="tm-avatar" :class="'bg-' + t.auth">
              <img v-if="t.avatar && !failedAvatars.has(t.id)" :src="t.avatar" alt="" loading="lazy" @error="failedAvatars.add(t.id)" />
              <span v-else>{{ initialOf(t.name) }}</span>
            </div>
            <div class="tm-team-titles">
              <h3 class="tm-name" :title="t.name">{{ t.name }}</h3>
              <div class="tm-sub">
                <span v-if="t.shortName" class="tm-short">{{ t.shortName }}</span>
                <span v-if="isOwnTeam(t, ojAuth.user)" class="tm-mine"><Icon name="star" :size="11" /> 我创建的</span>
              </div>
            </div>
            <span class="tm-type" :class="'t-' + t.auth">{{ teamType(t.auth).short }}</span>
          </div>
          <p class="tm-brief" :class="{ empty: !t.brief }">{{ t.brief || '这个团队还没有填写简介' }}</p>
          <div class="tm-team-foot">
            <div class="tm-owner">
              <span class="tm-owner-avatar">{{ initialOf(t.nickname || t.owner) }}</span>
              <span class="tm-owner-name">{{ t.nickname || t.owner || '未知队长' }}</span>
            </div>
            <div class="tm-meta">
              <span><Icon name="users" :size="13" /> {{ t.memberCount }} 人</span>
              <span v-if="t.gmtCreate"><Icon name="clock" :size="13" /> {{ fmtDate(t.gmtCreate) }}</span>
            </div>
          </div>
          <div class="tm-team-hover"><span>查看团队</span><Icon name="arrow-right" :size="15" /></div>
        </article>
      </div>

      <div v-if="loaded && teams.length" class="tm-count">
        显示 {{ filtered.length }} / {{ teams.length }} 个团队
      </div>
    </template>
  </div>
</template>

<style scoped>
.tm-page { max-width: 1520px; }
.tm-head { align-items: flex-start; }
.tm-head-actions { display: flex; gap: 8px; align-items: center; }

.tm-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  height: 36px; padding: 0 14px; border-radius: 10px; border: 1px solid var(--line, #e3e9f2);
  background: #fff; color: var(--ink, #17233d); font-weight: 600; font-size: 13.5px;
  cursor: pointer; text-decoration: none; white-space: nowrap;
  transition: background .15s, border-color .15s, box-shadow .15s, transform .15s;
}
.tm-btn:hover { border-color: #b9c8e2; background: #f7f9fd; }
.tm-btn:disabled { opacity: .55; cursor: not-allowed; }
.tm-btn-primary { background: linear-gradient(135deg, #2f6bff, #4b86ff); border-color: transparent; color: #fff; box-shadow: 0 4px 14px rgba(47, 107, 255, .28); }
.tm-btn-primary:hover { background: linear-gradient(135deg, #245ce6, #3f79f5); border-color: transparent; }
.tm-btn-soft { background: #eef4ff; border-color: transparent; color: #2559d6; }
.tm-btn-soft:hover { background: #e3edff; border-color: transparent; }
.tm-btn-ghost { color: #68758a; }
.tm-btn-lg { height: 44px; font-size: 14.5px; border-radius: 12px; width: 100%; }

.tm-state { display: flex; align-items: center; justify-content: center; gap: 10px; padding: 70px 24px; color: #68758a; font-size: 14px; }

/* ---------- 教师登录 ---------- */
.tm-login { display: grid; grid-template-columns: minmax(0, 1.08fr) minmax(0, .92fr); overflow: hidden; margin-top: 8px; border-radius: 20px; padding: 0; }
.tm-login-left {
  padding: 38px 40px 34px; color: #fff; position: relative; overflow: hidden;
  background: radial-gradient(900px 420px at -5% -10%, #7fb0ff 0%, transparent 55%), linear-gradient(135deg, #1d4ed8 0%, #2f6bff 45%, #4d8dff 100%);
}
.tm-login-left::after {
  content: ''; position: absolute; right: -70px; bottom: -110px; width: 300px; height: 300px; border-radius: 50%;
  background: rgba(255, 255, 255, .12); box-shadow: 0 0 0 36px rgba(255, 255, 255, .06), 0 0 0 76px rgba(255, 255, 255, .04);
}
.tm-login-badge { width: 54px; height: 54px; border-radius: 16px; display: flex; align-items: center; justify-content: center; background: rgba(255, 255, 255, .18); border: 1px solid rgba(255, 255, 255, .28); margin-bottom: 18px; }
.tm-login-left h2 { margin: 0 0 12px; font-size: 26px; font-weight: 800; letter-spacing: .3px; }
.tm-login-left p { margin: 0 0 20px; font-size: 14.5px; line-height: 1.85; color: rgba(255, 255, 255, .9); max-width: 500px; position: relative; z-index: 1; }
.tm-login-left ul { list-style: none; margin: 0 0 26px; padding: 0; display: flex; flex-direction: column; gap: 12px; position: relative; z-index: 1; }
.tm-login-left li { display: flex; gap: 9px; align-items: flex-start; font-size: 13.5px; line-height: 1.65; color: rgba(255, 255, 255, .94); }
.tm-login-left li :deep(svg) { flex-shrink: 0; margin-top: 2px; opacity: .9; }
.tm-login-left .tm-btn-soft { background: rgba(255, 255, 255, .16); border: 1px solid rgba(255, 255, 255, .32); color: #fff; position: relative; z-index: 1; backdrop-filter: blur(4px); }
.tm-login-left .tm-btn-soft:hover { background: rgba(255, 255, 255, .24); border-color: rgba(255, 255, 255, .32); }
.tm-login-right { padding: 38px 40px 34px; display: flex; flex-direction: column; justify-content: center; background: #fff; }
.tm-login-right h3 { margin: 0 0 8px; font-size: 20px; font-weight: 800; color: #17233d; }
.tm-login-tip { margin: 0 0 16px; color: #68758a; font-size: 13.5px; line-height: 1.7; }
.tm-login-note { margin-top: 10px; color: #93a0b4; font-size: 12px; line-height: 1.6; text-align: center; }
.tm-link-btn { margin: 16px auto 0; border: none; background: none; color: #2f6bff; font-size: 13px; font-weight: 600; cursor: pointer; padding: 4px 8px; }
.tm-link-btn:hover { text-decoration: underline; }
.tm-token-box { margin-top: 10px; display: flex; flex-direction: column; gap: 10px; }
.tm-textarea {
  width: 100%; box-sizing: border-box; resize: vertical; min-height: 78px; border: 1px solid #dfe6f0; border-radius: 10px;
  padding: 10px 12px; font-size: 12.5px; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; color: #26344d; outline: none; background: #fafbfe;
}
.tm-textarea:focus { border-color: #7ea6ff; box-shadow: 0 0 0 3px rgba(47, 107, 255, .12); }
.tm-token-help { font-size: 12px; line-height: 1.75; color: #7b8799; }
.tm-token-help code { background: #f1f5fb; border: 1px solid #e3eaf4; border-radius: 5px; padding: 0 4px; font-size: 11.5px; color: #3b4f73; }

.tm-alert { display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-radius: 11px; font-size: 13px; line-height: 1.6; margin-bottom: 14px; }
.tm-alert.warn { background: #fff7e8; border: 1px solid #ffe2ad; color: #a15c00; }
.tm-alert.err { background: #fff1f1; border: 1px solid #ffd2d2; color: #c22f2f; }
.tm-alert :deep(svg) { flex-shrink: 0; }
.tm-alert-link { margin-left: auto; border: none; background: none; color: #2f6bff; font-weight: 700; cursor: pointer; font-size: 13px; }

/* ---------- 统计 ---------- */
.tm-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; margin-bottom: 14px; }
.tm-stat { display: flex; align-items: center; gap: 13px; padding: 16px 18px; border-radius: 16px; }
.tm-stat-icon { width: 42px; height: 42px; border-radius: 12px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.tm-stat-icon.blue { background: #eaf1ff; color: #2f6bff; }
.tm-stat-icon.green { background: #e7f8ef; color: #16a05d; }
.tm-stat-icon.purple { background: #f0ecff; color: #7a5af8; }
.tm-stat-icon.orange { background: #fff2e3; color: #ee8614; }
.tm-stat b { display: block; font-size: 22px; font-weight: 800; color: #17233d; line-height: 1.15; font-variant-numeric: tabular-nums; }
.tm-stat span { font-size: 12.5px; color: #8793a6; }

/* ---------- 工具栏 ---------- */
.tm-toolbar { display: flex; align-items: center; gap: 14px; padding: 12px 14px; border-radius: 16px; margin-bottom: 16px; flex-wrap: wrap; }
.tm-search { display: flex; align-items: center; gap: 8px; height: 36px; padding: 0 12px; border-radius: 10px; background: #f5f7fb; border: 1px solid transparent; min-width: 240px; flex: 1 1 260px; max-width: 360px; color: #9aa6b8; }
.tm-search:focus-within { border-color: #9dbdff; background: #fff; box-shadow: 0 0 0 3px rgba(47, 107, 255, .1); }
.tm-search input { flex: 1; border: none; outline: none; background: transparent; font-size: 13.5px; color: #17233d; min-width: 0; }
.tm-types { display: flex; gap: 6px; flex-wrap: wrap; }
.tm-chip {
  display: inline-flex; align-items: center; gap: 5px; height: 32px; padding: 0 11px; border-radius: 9px; border: 1px solid transparent;
  background: #f5f7fb; color: #5d6b82; font-size: 13px; font-weight: 600; cursor: pointer; white-space: nowrap; transition: all .15s;
}
.tm-chip span { font-size: 11.5px; font-weight: 700; color: #96a2b4; font-variant-numeric: tabular-nums; }
.tm-chip:hover { background: #edf2fa; }
.tm-chip.active { background: #eaf1ff; color: #2559d6; border-color: #c9dcff; }
.tm-chip.active span { color: #2f6bff; }
.tm-chip-own.active { background: #fff6e5; color: #b46a00; border-color: #ffe0a6; }
.tm-tools { display: flex; align-items: center; gap: 8px; margin-left: auto; }
.tm-select {
  height: 32px; border-radius: 9px; border: 1px solid #e1e8f2; background: #fff; color: #3a4962; font-size: 13px; font-weight: 600;
  padding: 0 8px; outline: none; cursor: pointer;
}
.tm-select:focus { border-color: #9dbdff; }

/* ---------- 团队卡片 ---------- */
.tm-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
.tm-team {
  position: relative; display: flex; flex-direction: column; padding: 18px 18px 16px; border-radius: 18px; cursor: pointer; overflow: hidden;
  border: 1px solid #e7edf5; transition: transform .18s ease, box-shadow .18s ease, border-color .18s ease; outline: none; background: #fff;
}
.tm-team::before {
  content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 3px; opacity: .9;
  background: linear-gradient(180deg, #9bb9ff, #d6e4ff);
}
.tm-team.type-1::before { background: linear-gradient(180deg, #37c07a, #9ce6bc); }
.tm-team.type-2::before { background: linear-gradient(180deg, #ffaa3b, #ffd48f); }
.tm-team.type-3::before { background: linear-gradient(180deg, #8b6bff, #c6b4ff); }
.tm-team:hover, .tm-team:focus-visible { transform: translateY(-3px); border-color: #cfdcf2; box-shadow: 0 12px 30px rgba(31, 61, 122, .1); }
.tm-team-top { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 12px; }
.tm-avatar {
  width: 48px; height: 48px; border-radius: 14px; flex-shrink: 0; display: flex; align-items: center; justify-content: center;
  font-size: 19px; font-weight: 800; color: #fff; overflow: hidden; box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .25);
}
.tm-avatar img { width: 100%; height: 100%; object-fit: cover; }
.tm-avatar.bg-1 { background: linear-gradient(135deg, #25b36b, #59d392); }
.tm-avatar.bg-2 { background: linear-gradient(135deg, #f08a1a, #ffb84d); }
.tm-avatar.bg-3 { background: linear-gradient(135deg, #6b4df6, #9c83ff); }
.tm-avatar.bg-0, .tm-avatar.bg-other { background: linear-gradient(135deg, #2f6bff, #6b9cff); }
.tm-team-titles { min-width: 0; flex: 1; }
.tm-name {
  margin: 0 0 5px; font-size: 15.5px; font-weight: 800; color: #17233d; line-height: 1.42;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word;
}
.tm-sub { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-height: 18px; }
.tm-short { font-size: 11.5px; color: #7c8aa0; background: #f3f6fb; border-radius: 5px; padding: 1px 6px; max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tm-mine { display: inline-flex; align-items: center; gap: 3px; font-size: 11.5px; color: #b46a00; background: #fff5e2; border-radius: 5px; padding: 1px 6px; font-weight: 700; }
.tm-type { flex-shrink: 0; font-size: 11.5px; font-weight: 700; padding: 3px 8px; border-radius: 7px; white-space: nowrap; }
.tm-type.t-1 { background: #e8f8ef; color: #148a4f; }
.tm-type.t-2 { background: #fff3e2; color: #c06900; }
.tm-type.t-3 { background: #f0ecff; color: #6747e0; }
.tm-type.t-0 { background: #eef3fb; color: #506480; }
.tm-brief {
  margin: 0 0 14px; font-size: 13px; line-height: 1.7; color: #5c6b82; min-height: 44px;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word;
}
.tm-brief.empty { color: #a6b0bf; }
.tm-team-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding-top: 12px; border-top: 1px solid #f0f3f8; margin-top: auto; }
.tm-owner { display: flex; align-items: center; gap: 7px; min-width: 0; }
.tm-owner-avatar { width: 22px; height: 22px; border-radius: 50%; background: #eef3fb; color: #5b78b0; font-size: 11px; font-weight: 800; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.tm-owner-name { font-size: 12.5px; color: #5c6b82; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tm-meta { display: flex; align-items: center; gap: 10px; flex-shrink: 0; font-size: 12px; color: #8a97aa; }
.tm-meta span { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
.tm-team-hover {
  position: absolute; right: 16px; bottom: 14px; display: inline-flex; align-items: center; gap: 4px; font-size: 12.5px; font-weight: 700; color: #2f6bff;
  opacity: 0; transform: translateX(-4px); transition: opacity .18s, transform .18s; pointer-events: none; background: #fff;
}
.tm-team:hover .tm-team-hover { opacity: 1; transform: translateX(0); }
.tm-team:hover .tm-meta { opacity: 0; }

.tm-count { margin-top: 14px; text-align: center; font-size: 12.5px; color: #93a0b4; }

.tm-empty { text-align: center; padding: 60px 24px; border-radius: 18px; }
.tm-empty-icon { width: 64px; height: 64px; border-radius: 20px; background: #eef3fb; color: #6e8bbf; display: flex; align-items: center; justify-content: center; margin: 0 auto 14px; }
.tm-empty h3 { margin: 0 0 6px; font-size: 16px; color: #26344d; }
.tm-empty p { margin: 0; font-size: 13.5px; color: #8793a6; }

.tm-grid .tm-skeleton { height: 184px; border-radius: 18px; padding: 18px; border: 1px solid #e7edf5; background: #fff; }
.sk-row { display: flex; gap: 12px; margin-bottom: 14px; }
.sk-avatar { width: 48px; height: 48px; border-radius: 14px; background: #edf1f8; display: block; }
.sk-lines { flex: 1; display: flex; flex-direction: column; gap: 8px; padding-top: 4px; }
.sk-lines i { display: block; height: 12px; border-radius: 6px; background: #edf1f8; }
.sk-lines i:last-child { width: 45%; }
.sk-p { height: 11px; border-radius: 6px; background: #f1f4f9; margin-bottom: 8px; }
.sk-p.short { width: 65%; }
.sk-foot { height: 11px; border-radius: 6px; background: #f1f4f9; margin-top: 24px; }
.sk-row, .sk-p, .sk-foot { animation: tm-pulse 1.4s ease-in-out infinite; }
@keyframes tm-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .55; } }

@media (max-width: 1180px) {
  .tm-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 920px) {
  .tm-login { grid-template-columns: 1fr; }
  .tm-login-left { padding: 28px 26px; }
  .tm-login-right { padding: 26px; }
  .tm-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .tm-tools { margin-left: 0; }
}
@media (max-width: 640px) {
  .tm-grid { grid-template-columns: 1fr; }
  .tm-head { flex-direction: column; gap: 10px; }
  .tm-search { max-width: none; }
  .tm-team-hover { display: none; }
}
</style>