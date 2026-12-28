<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import Icon from '../components/Icon.vue'
import {
  ojAuth, fetchTeams, isOwnTeam, teamType, fmtDate, parseOjDate, initialOf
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

function openTeam(team) {
  router.push({ name: 'teamDetail', params: { gid: team.id } })
}

onMounted(async () => {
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
          {{ user.nickname || '教师' }}<template v-if="user.school"> · {{ user.school }}</template><template v-if="loaded"> · {{ teams.length }} 个团队</template>
        </div>
      </div>
    </div>

    <div class="tm-stats">
        <div class="card tm-stat">
          <div class="tm-stat-icon"><Icon name="layers" :size="20" /></div>
          <div><b>{{ teams.length }}</b><span>我的团队</span></div>
        </div>
        <div class="card tm-stat">
          <div class="tm-stat-icon"><Icon name="star" :size="20" /></div>
          <div><b>{{ createdCount }}</b><span>我创建的</span></div>
        </div>
        <div class="card tm-stat">
          <div class="tm-stat-icon"><Icon name="users" :size="20" /></div>
          <div><b>{{ joinedCount }}</b><span>我加入的</span></div>
        </div>
        <div class="card tm-stat">
          <div class="tm-stat-icon"><Icon name="user" :size="20" /></div>
          <div><b>{{ totalMembers }}</b><span>成员人次</span></div>
        </div>
      </div>

      <div class="tm-toolbar card">
        <div class="tm-search">
          <Icon name="search" :size="16" />
          <input v-model="keyword" type="search" placeholder="搜索团队 / 简称 / 队长" />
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
        <p v-if="teams.length">换个关键词或筛选条件</p>
        <p v-else>在新东方 OJ 加入团队后，重新打开本页。</p>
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
          <p class="tm-brief" :class="{ empty: !t.brief }">{{ t.brief || '暂无简介' }}</p>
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
  </div>
</template>

<style scoped>
.tm-page { max-width: 1520px; }
.tm-head { align-items: flex-start; }

.tm-alert { display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-radius: 11px; font-size: 13px; line-height: 1.6; margin-bottom: 14px; }
.tm-alert.err { background: #fff1f1; border: 1px solid #ffd2d2; color: #c22f2f; }
.tm-alert :deep(svg) { flex-shrink: 0; }
.tm-alert-link { margin-left: auto; border: none; background: none; color: #2f6bff; font-weight: 700; cursor: pointer; font-size: 13px; }

/* ---------- 统计 ---------- */
.tm-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; margin-bottom: 14px; }
.tm-stat { display: flex; align-items: center; gap: 13px; padding: 16px 18px; border-radius: 16px; }
.tm-stat-icon { width: 42px; height: 42px; border-radius: 12px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; background: #F2F4F8; color: #667085; }
.tm-stat:first-child .tm-stat-icon { background: var(--primary-50); color: var(--primary); }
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
.tm-chip.active { background: var(--primary-50); color: var(--primary); border-color: #D5E0FF; }
.tm-chip.active span { color: var(--primary); }
.tm-chip-own.active { background: #FFF4E5; color: #A35A0A; border-color: #F6E0BF; }
.tm-tools { display: flex; align-items: center; gap: 8px; margin-left: auto; }
.tm-select {
  height: 32px; border-radius: 9px; border: 1px solid #e1e8f2; background: #fff; color: #3a4962; font-size: 13px; font-weight: 600;
  padding: 0 8px; outline: none; cursor: pointer;
}
.tm-select:focus { border-color: #9dbdff; }

/* ---------- 团队卡片 ---------- */
.tm-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
.tm-team {
  position: relative; display: flex; flex-direction: column; padding: 18px 18px 16px; border-radius: 14px; cursor: pointer; overflow: hidden;
  border: 1px solid var(--line); transition: border-color .15s, background .15s; outline: none; background: #fff;
}
.tm-team:hover, .tm-team:focus-visible { border-color: #C7D4F5; background: #FBFCFE; }
.tm-team-top { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 12px; }
.tm-avatar {
  width: 48px; height: 48px; border-radius: 14px; flex-shrink: 0; display: flex; align-items: center; justify-content: center;
  font-size: 19px; font-weight: 800; color: #fff; overflow: hidden;
}
.tm-avatar img { width: 100%; height: 100%; object-fit: cover; }
.tm-avatar.bg-1 { background: #1D9B63; }
.tm-avatar.bg-2 { background: #E08A1E; }
.tm-avatar.bg-3 { background: #6D55E8; }
.tm-avatar.bg-0, .tm-avatar.bg-other { background: var(--primary); }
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