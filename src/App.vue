<script setup>
import { computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { state, loadAll, toast } from './lib/store'
import { loadServerSettings, testOjConnection } from './lib/api'
import { readLS } from './lib/utils'
import Icon from './components/Icon.vue'
import ToastHost from './components/ToastHost.vue'

const route = useRoute()
const router = useRouter()

const bare = computed(() => !!route.meta.bare)

const teacherName = computed(() => state.settings.teacherName || '方老师')
const avatarChar = computed(() => teacherName.value.slice(0, 1) || '师')

const connOk = computed(() => state.serverOnline && state.connection.ok)
const connLabel = computed(() => {
  if (!state.serverOnline) return '服务未连接'
  if (!state.connection.ok) return 'API 未连接'
  return state.connection.mode === 'demo' ? '演示模式 · 已连接' : 'API 已连接'
})

const editTargetId = computed(() => {
  const last = readLS('studio:lastProblemId', '')
  if (last && state.problems.some((p) => p.id === last)) return last
  return state.problems[0]?.id || ''
})

function navActive(key) {
  if (key === 'problems') return route.name === 'problems'
  if (key === 'edit') return route.name === 'edit'
  if (key === 'export') return route.name === 'export'
  if (key === 'data') return route.name === 'settings' && route.query.tab === 'data'
  if (key === 'settings') return route.name === 'settings' && route.query.tab !== 'data'
  return false
}

function goEdit() {
  if (editTargetId.value) router.push(`/problems/${editTargetId.value}/edit`)
  else router.push('/problems')
}

onMounted(async () => {
  await loadAll()
  const s = await loadServerSettings()
  if (!s) return
  if (s.demoMode) {
    state.connection = { ok: true, checked: true, mode: 'demo', latency: 0, message: '演示模式 · 使用内置示例题面' }
  } else if (s.token) {
    await testOjConnection()
  }
  if (s.autoSync && s.lastSyncAt) {
    const diff = Date.now() - new Date(s.lastSyncAt).getTime()
    if (diff > 24 * 3600 * 1000) {
      setTimeout(() => toast('距上次刷新题面已超过 24 小时；题面在打开页面时实时获取，也可到题库点击「刷新全部题面」', 'info', 4500), 1200)
    }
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
        <a href="#" class="nav-item" :class="{ active: navActive('edit'), disabled: !editTargetId }" @click.prevent="goEdit">
          <Icon name="edit" /> 题解编辑
        </a>
        <router-link to="/export" class="nav-item" :class="{ active: navActive('export') }">
          <Icon name="download" /> 导出中心
        </router-link>
        <router-link to="/settings?tab=data" class="nav-item" :class="{ active: navActive('settings') }">
          <Icon name="package" /> 数据包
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
        <div class="user-box">
          <div class="avatar">{{ avatarChar }}</div>
          <div>
            <div class="user-name">{{ teacherName }}</div>
            <div class="user-role">授课教师</div>
          </div>
        </div>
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
.nav-item.disabled { opacity: .45; cursor: not-allowed; }
main { min-height: calc(100vh - 64px); }
@media (max-width: 1100px) {
  .topbar { gap: 12px; padding: 0 16px; }
  .brand-text, .brand-sub { display: none; }
  .nav-item { padding: 0 10px; }
  .user-box > div:last-child { display: none; }
}
</style>