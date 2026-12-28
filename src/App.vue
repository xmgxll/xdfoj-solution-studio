<script setup>
import { computed, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { state, loadAll } from './lib/store'
import { loadServerSettings, testOjConnection } from './lib/api'
import { ojAuth, loadOjAuth } from './lib/teams'
import Icon from './components/Icon.vue'
import ToastHost from './components/ToastHost.vue'

const route = useRoute()

const bare = computed(() => !!route.meta.bare)

const ojTeacherName = computed(() => {
  if (!ojAuth.loggedIn) return ''
  return ojAuth.user?.nickname || ojAuth.user?.realname || '新东方 OJ 教师'
})
const teacherName = computed(() => ojTeacherName.value || state.settings.teacherName || '方老师')
const teacherRole = computed(() => {
  if (!ojAuth.loggedIn) return '授课教师'
  const school = ojAuth.user?.school
  return school ? `${school} · 教师` : '新东方 OJ 教师'
})
const avatarChar = computed(() => teacherName.value.slice(0, 1) || '师')
const ojAvatar = computed(() => (ojAuth.loggedIn && ojAuth.user?.avatar ? ojAuth.user.avatar : ''))

const connOk = computed(() => state.serverOnline && state.connection.ok)
const connLabel = computed(() => {
  if (!state.serverOnline) return '服务未连接'
  if (!state.connection.ok) return 'API 未连接'
  return state.connection.mode === 'demo' ? '演示模式 · 已连接' : 'API 已连接'
})

function navActive(key) {
  if (key === 'problems') return route.name === 'problems'
  if (key === 'teams') return route.name === 'teams' || route.name === 'teamDetail' || route.name === 'teamTraining'
  if (key === 'export') return route.name === 'export'
  if (key === 'settings') return route.name === 'settings'
  return false
}

onMounted(async () => {
  loadOjAuth().catch(() => {})
  await loadAll()
  const s = await loadServerSettings()
  if (!s) return
  if (s.demoMode) {
    state.connection = { ok: true, checked: true, mode: 'demo', latency: 0, message: '演示模式 · 使用内置示例题面' }
  } else if (s.token) {
    await testOjConnection()
  }
})
</script>

<template>
  <template v-if="bare">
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
        <router-link to="/settings" class="nav-item" :class="{ active: navActive('settings') }">
          <Icon name="sliders" /> 设置
        </router-link>
      </nav>

      <div class="topbar-right">
        <router-link to="/settings" class="api-pill" :class="{ off: !connOk }" :title="state.connection.message">
          <span class="dot" :style="{ background: connOk ? 'var(--green)' : 'var(--orange)' }"></span>
          {{ connLabel }}
        </router-link>
        <router-link to="/teams" class="user-box" :title="ojAuth.loggedIn ? '新东方 OJ 教师登录态已连接，点击查看团队' : '点击查看新东方 OJ 教师团队'">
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
@media (max-width: 1100px) {
  .topbar { gap: 12px; padding: 0 16px; }
  .brand-text, .brand-sub { display: none; }
  .nav-item { padding: 0 10px; }
  .user-box > div:last-child { display: none; }
}
</style>