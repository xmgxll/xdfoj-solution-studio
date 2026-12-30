<script setup>
import { computed, onMounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import { state, loadAll } from './lib/store'
import { ojAuth, loadOjAuth } from './lib/teams'
import Icon from './components/Icon.vue'
import ToastHost from './components/ToastHost.vue'
import LoginGate from './components/LoginGate.vue'

const route = useRoute()

const bare = computed(() => !!route.meta.bare)

const teacherName = computed(() => {
  const u = ojAuth.user || {}
  return u.nickname || u.realname || u.username || '教师'
})
const teacherRole = computed(() => {
  const school = ojAuth.user?.school
  return school ? `${school} · 教师` : '新东方 OJ 教师'
})
const avatarChar = computed(() => teacherName.value.slice(0, 1) || '师')
const ojAvatar = computed(() => (ojAuth.loggedIn && ojAuth.user?.avatar ? ojAuth.user.avatar : ''))

let loadingData = false
async function loadAppData() {
  if (loadingData) return
  loadingData = true
  try { await loadAll() } finally { loadingData = false }
}

function navActive(key) {
  if (key === 'problems') return route.name === 'problems' || route.name === 'edit'
  if (key === 'teams') return ['teams', 'teamDetail', 'teamTraining', 'teamContest'].includes(route.name)
  if (key === 'export') return route.name === 'export'
  if (key === 'ai') return route.name === 'ai'
  if (key === 'settings') return route.name === 'settings'
  return false
}

onMounted(async () => {
  await loadOjAuth()
})

watch(() => ojAuth.loggedIn, (v) => {
  if (v) loadAppData()
  else state.ready = false
})
</script>

<template>
  <!-- 检查教师登录态 -->
  <div v-if="!ojAuth.loaded" class="gate-boot">
    <div class="boot-brand">
      <div class="brand-logo">解</div>
      <div>
        <div class="brand-name">题解工坊</div>
        <div class="brand-sub">XDFOJ 题解系统</div>
      </div>
    </div>
    <div class="boot-status"><span class="boot-spin"></span> 正在检查教师登录态…</div>
  </div>

  <!-- 未登录：全站只显示教师账号登录门（含打印页） -->
  <LoginGate v-else-if="!ojAuth.loggedIn" />

  <!-- 打印页：已登录后不带应用外壳 -->
  <template v-else-if="bare">
    <router-view />
  </template>

  <template v-else>
    <header class="topbar">
      <router-link to="/problems" class="brand" title="题解工坊">
        <div class="brand-logo">解</div>
        <div>
          <div class="brand-name">题解工坊</div>
          <div class="brand-sub">XDFOJ 题解系统</div>
        </div>
      </router-link>

      <nav class="nav">
        <router-link to="/problems" class="nav-item" :class="{ active: navActive('problems') }">
          <Icon name="book-open" /> 题库
        </router-link>
        <router-link to="/teams" class="nav-item" :class="{ active: navActive('teams') }">
          <Icon name="users" /> 团队
        </router-link>
        <router-link to="/export" class="nav-item" :class="{ active: navActive('export') }">
          <Icon name="download" /> 导出中心
        </router-link>
        <router-link to="/ai" class="nav-item" :class="{ active: navActive('ai') }">
          <Icon name="sparkles" /> AI 生成
        </router-link>
        <router-link to="/settings" class="nav-item" :class="{ active: navActive('settings') }">
          <Icon name="sliders" /> 设置
        </router-link>
      </nav>

      <div class="topbar-right">
        <router-link to="/settings" class="api-pill" title="新东方 OJ 教师账号已登录">
          <span class="dot" style="background: var(--green)"></span>
          账号已登录
        </router-link>
        <router-link to="/settings" class="user-box" title="查看教师账号信息">
          <div class="avatar">
            <img v-if="ojAvatar" :src="ojAvatar" alt="" class="avatar-img" />
            <template v-else>{{ avatarChar }}</template>
          </div>
          <div>
            <div class="user-name">{{ teacherName }}</div>
            <div class="user-role">{{ teacherRole }}</div>
          </div>
        </router-link>
      </div>
    </header>

    <main>
      <router-view v-slot="{ Component }">
        <transition name="page-fade" mode="out-in">
          <component :is="Component" />
        </transition>
      </router-view>
    </main>

    <ToastHost />
  </template>
</template>

<style scoped>
main { min-height: calc(100vh - 64px); }
a.user-box { text-decoration: none; color: inherit; cursor: pointer; border-radius: 10px; padding: 4px 8px 4px 14px; transition: background .15s; }
a.user-box:hover { background: #F5F8FD; }
.avatar-img { width: 100%; height: 100%; object-fit: cover; border-radius: 50%; display: block; }

.gate-boot {
  min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 18px; background: var(--bg, #F5F6F9);
}
.boot-brand { display: flex; align-items: center; gap: 11px; }
.boot-brand .brand-logo {
  width: 38px; height: 38px; border-radius: 10px; background: var(--primary, #3D63F5);
  color: #fff; display: flex; align-items: center; justify-content: center; font-size: 18px; font-weight: 800;
}
.boot-brand .brand-name { font-size: 17px; font-weight: 800; line-height: 1.25; color: var(--ink, #1B2437); }
.boot-brand .brand-sub { font-size: 11.5px; color: var(--ink-3, #8E97AB); line-height: 1.45; margin-top: 1px; }
.boot-status { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; color: var(--ink-2, #5C6780); }
.boot-spin {
  width: 14px; height: 14px; border-radius: 50%; display: inline-block;
  border: 2px solid #D7DEEA; border-top-color: var(--primary, #3D63F5);
  animation: boot-rotate .7s linear infinite;
}
@keyframes boot-rotate { to { transform: rotate(360deg); } }

@media (max-width: 1100px) {
  .topbar { gap: 12px; padding: 0 16px; }
  .brand-text, .brand-sub { display: none; }
  .nav-item { padding: 0 10px; }
  .user-box > div:last-child { display: none; }
}
@media (max-width: 760px) {
  .topbar { height: 56px; padding: 0 10px; gap: 8px; }
  .brand { display: none; }
  .nav { flex: 1; min-width: 0; margin-left: 0; gap: 2px; overflow-x: auto; scrollbar-width: none; }
  .nav::-webkit-scrollbar { display: none; }
  .nav-item { height: 34px; padding: 0 9px; font-size: 13px; gap: 5px; flex: none; border-radius: 8px; }
  .nav-item .ic { width: 15px; height: 15px; }
  .topbar-right { margin-left: 0; gap: 0; flex: none; }
  .api-pill { display: none; }
  .user-box { border-left: 0; padding: 0; gap: 0; }
  .avatar { width: 30px; height: 30px; font-size: 13px; }
  main { min-height: calc(100vh - 56px); }
}
@media (max-width: 520px) {
  .topbar { padding: 0 8px; gap: 6px; }
  .nav-item { padding: 0 6px; font-size: 12px; gap: 3px; }
  .nav-item .ic { width: 14px; height: 14px; }
  .avatar { width: 28px; height: 28px; font-size: 12px; }
}
</style>