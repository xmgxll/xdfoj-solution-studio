<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Icon from '../components/Icon.vue'
import { renderMarkdown } from '../lib/markdown.js'
import {
  ojAuth, loadOjAuth, fetchTeam, fetchTeamMembers, fetchTeamAnnouncements,
  fetchTeamProblems, fetchTeamTrainings, fetchTeamContests,
  teamType, memberRole, fmtDate, fmtDateTime, fmtFullDateTime, fmtDuration,
  parseOjDate, plainText, initialOf
} from '../lib/teams.js'

const route = useRoute()
const router = useRouter()
const gid = computed(() => String(route.params.gid || ''))

const loading = ref(true)
const error = ref('')
const team = ref(null)
const userAuth = ref(0)
const access = ref(true)
const avatarFailed = ref(false)
const activeTab = ref('home')

const counts = reactive({ members: 0, announcements: 0, problems: 0, trainings: 0, contests: 0 })
const countsLoaded = ref(false)

const pages = reactive({ members: 1, announcements: 1, problems: 1, trainings: 1, contests: 1 })
const totals = reactive({ members: 0, announcements: 0, problems: 0, trainings: 0, contests: 0 })
const lists = reactive({ members: [], announcements: [], problems: [], trainings: [], contests: [] })
const loadedOnce = reactive({ members: false, announcements: false, problems: false, trainings: false, contests: false })
const tabLoading = reactive({ members: false, announcements: false, problems: false, trainings: false, contests: false })
const tabError = reactive({ members: '', announcements: '', problems: '', trainings: '', contests: '' })

const LIMITS = { members: 12, announcements: 5, problems: 20, trainings: 10, contests: 10 }

const tabs = computed(() => [
  { key: 'home', label: '团队主页', icon: 'book-open' },
  { key: 'members', label: '成员', icon: 'users', count: countsLoaded.value ? counts.members : null },
  { key: 'announcements', label: '公告', icon: 'megaphone', count: countsLoaded.value ? counts.announcements : null },
  { key: 'problems', label: '题目', icon: 'code', count: countsLoaded.value ? counts.problems : null },
  { key: 'trainings', label: '训练', icon: 'list', count: countsLoaded.value ? counts.trainings : null },
  { key: 'contests', label: '比赛', icon: 'trophy', count: countsLoaded.value ? counts.contests : null }
])

const ojTeamUrl = computed(() => `https://code.xdf.cn/oj/group/${gid.value}`)
const descHtml = computed(() => (team.value?.description ? renderMarkdown(team.value.description) : ''))
const typeInfo = computed(() => teamType(team.value?.auth))

function renderMd(text) {
  if (!text) return ''
  try { return renderMarkdown(String(text)) } catch { return plainText(text, 4000) }
}

function ojContestUrl(c) { return `https://code.xdf.cn/oj/contest/${c.id}/` }
function openTraining(t) {
  router.push({ name: 'teamTraining', params: { gid: gid.value, tid: t.id } })
}
function ojProblemUrl(p) {
  const pid = p.problemId || p.pid || p.id
  return `https://code.xdf.cn/oj/group/${gid.value}/problem/${encodeURIComponent(pid)}`
}

function contestStatus(c) {
  const now = Date.now()
  const s = parseOjDate(c.startTime)?.getTime() || 0
  const e = parseOjDate(c.endTime)?.getTime() || 0
  if (s && now < s) return { label: '未开始', cls: 'pending' }
  if (e && now > e) return { label: '已结束', cls: 'ended' }
  return { label: '进行中', cls: 'running' }
}

function totalPages(key) {
  return Math.max(1, Math.ceil((totals[key] || 0) / LIMITS[key]))
}

async function loadCounts() {
  const id = gid.value
  const reqs = [
    ['members', fetchTeamMembers(id, 1, 1)],
    ['announcements', fetchTeamAnnouncements(id, 1, 1)],
    ['problems', fetchTeamProblems(id, 1, 1)],
    ['trainings', fetchTeamTrainings(id, 1, 1)],
    ['contests', fetchTeamContests(id, 1, 1)]
  ]
  const results = await Promise.allSettled(reqs.map(([, p]) => p))
  results.forEach((r, i) => {
    if (r.status === 'fulfilled' && r.value) {
      const key = reqs[i][0]
      const n = Number(r.value.total) || 0
      counts[key] = n
      totals[key] = n
    }
  })
  if (team.value && !team.value.memberCount) team.value.memberCount = counts.members
  countsLoaded.value = true
}

async function loadTab(key, page) {
  if (key === 'home') return
  if (page) pages[key] = page
  const p = pages[key]
  const id = gid.value
  tabLoading[key] = true
  tabError[key] = ''
  try {
    let r
    if (key === 'members') r = await fetchTeamMembers(id, p, LIMITS.members)
    else if (key === 'announcements') r = await fetchTeamAnnouncements(id, p, LIMITS.announcements)
    else if (key === 'problems') r = await fetchTeamProblems(id, p, LIMITS.problems)
    else if (key === 'trainings') r = await fetchTeamTrainings(id, p, LIMITS.trainings)
    else if (key === 'contests') r = await fetchTeamContests(id, p, LIMITS.contests)
    lists[key] = r.records || []
    totals[key] = Number(r.total) || 0
    if (countsLoaded.value) counts[key] = totals[key]
    loadedOnce[key] = true
  } catch (e) {
    tabError[key] = e.message || '加载失败'
  } finally {
    tabLoading[key] = false
  }
}

function switchTab(key) {
  activeTab.value = key
  if (key !== 'home' && !loadedOnce[key] && !tabLoading[key]) loadTab(key, 1)
}

function onPager(key, delta) {
  const next = pages[key] + delta
  if (next < 1 || next > totalPages(key)) return
  loadTab(key, next)
}

async function loadDetail() {
  loading.value = true
  error.value = ''
  team.value = null
  for (const k of ['members', 'announcements', 'problems', 'trainings', 'contests']) {
    loadedOnce[k] = false
    pages[k] = 1
    totals[k] = 0
    counts[k] = 0
    lists[k] = []
    tabError[k] = ''
  }
  countsLoaded.value = false
  activeTab.value = 'home'
  try {
    const r = await fetchTeam(gid.value)
    team.value = r.team
    userAuth.value = r.userAuth || 0
    access.value = r.access !== false
    avatarFailed.value = false
    loadCounts()
    const qTab = String(route.query.tab || '')
    if (qTab && ['members', 'announcements', 'problems', 'trainings', 'contests'].includes(qTab)) {
      activeTab.value = qTab
      if (!loadedOnce[qTab]) loadTab(qTab, 1)
    }
  } catch (e) {
    error.value = e.message || '读取团队信息失败'
  } finally {
    loading.value = false
  }
}

function goTeams() {
  router.push({ name: 'teams' })
}

onMounted(async () => {
  if (!ojAuth.loaded) {
    try { await loadOjAuth() } catch { /* ignore */ }
  }
  if (ojAuth.loggedIn) loadDetail()
  else { loading.value = false; error.value = '' }
})

watch(() => ojAuth.loggedIn, (v) => {
  if (v && !team.value && !loading.value) loadDetail()
})

watch(gid, (v, old) => {
  if (v && v !== old && ojAuth.loggedIn) loadDetail()
})

watch(() => route.query.tab, (v) => {
  if (!team.value) return
  const tab = String(v || '')
  if (!tab || tab === 'home') { activeTab.value = 'home'; return }
  if (['members', 'announcements', 'problems', 'trainings', 'contests'].includes(tab)) switchTab(tab)
})
</script>

<template>
  <div class="page td-page">
    <div class="td-top">
      <button class="td-back" type="button" @click="goTeams"><Icon name="chevron-left" :size="17" /> 返回团队</button>
      <a v-if="team" class="tm-btn tm-btn-soft" :href="ojTeamUrl" target="_blank" rel="noopener">
        <Icon name="external" :size="14" /> 在 XDFOJ 打开团队
      </a>
    </div>

    <div v-if="!ojAuth.loaded" class="card td-state"><span class="spin"></span> 正在检查新东方 OJ 教师登录态…</div>

    <div v-else-if="!ojAuth.loggedIn" class="card td-state td-login-gate">
      <div class="td-gate-icon"><Icon name="users" :size="26" /></div>
      <h3>需要教师登录才能查看团队</h3>
      <p>{{ ojAuth.error || '新东方 OJ 教师登录已失效或尚未登录。' }}</p>
      <button class="tm-btn tm-btn-primary" type="button" @click="goTeams">去教师登录</button>
    </div>

    <div v-else-if="loading" class="card td-state"><span class="spin"></span> 正在读取团队信息…</div>

    <div v-else-if="error" class="card td-state td-login-gate">
      <div class="td-gate-icon err"><Icon name="alert-circle" :size="26" /></div>
      <h3>读取团队失败</h3>
      <p>{{ error }}</p>
      <div class="row" style="gap: 8px">
        <button class="tm-btn tm-btn-primary" type="button" @click="loadDetail">重试</button>
        <button class="tm-btn" type="button" @click="goTeams">返回团队列表</button>
      </div>
    </div>

    <template v-else-if="team">
      <!-- 团队头部 -->
      <div class="card td-hero">
        <div class="td-cover" :class="'cover-' + team.auth">
          <span class="td-cover-dot d1"></span><span class="td-cover-dot d2"></span><span class="td-cover-dot d3"></span>
        </div>
        <div class="td-hero-body">
          <div class="td-avatar" :class="'bg-' + team.auth">
            <img v-if="team.avatar && !avatarFailed" :src="team.avatar" alt="" @error="avatarFailed = true" />
            <span v-else>{{ initialOf(team.name) }}</span>
          </div>
          <div class="td-hero-main">
            <div class="td-title-row">
              <h1>{{ team.name }}</h1>
              <span class="td-type" :class="'t-' + team.auth">{{ typeInfo.label }}</span>
              <span v-if="userAuth" class="td-role"><Icon name="shield" :size="12" /> 我的身份：{{ memberRole(userAuth) }}</span>
            </div>
            <div class="td-under">
              <span v-if="team.shortName">简称「{{ team.shortName }}」</span>
              <span>团队编号 #{{ team.id }}</span>
              <span v-if="team.gmtCreate">创建于 {{ fmtDate(team.gmtCreate) }}</span>
            </div>
          </div>
          <div class="td-hero-stats">
            <div><b>{{ countsLoaded ? counts.members : '–' }}</b><span>成员</span></div>
            <div><b>{{ countsLoaded ? counts.trainings : '–' }}</b><span>训练</span></div>
            <div><b>{{ countsLoaded ? counts.contests : '–' }}</b><span>比赛</span></div>
            <div><b>{{ countsLoaded ? counts.problems : '–' }}</b><span>题目</span></div>
          </div>
        </div>
        <div class="td-brief-row">
          <p class="td-brief">{{ team.brief || '这个团队还没有填写简介' }}</p>
          <span v-if="team.nickname || team.owner" class="td-owner"><Icon name="user" :size="13" /> 队长 {{ team.nickname || team.owner }}</span>
        </div>
      </div>

      <!-- 标签页 -->
      <div class="td-tabs" role="tablist">
        <button
          v-for="t in tabs"
          :key="t.key"
          class="td-tab"
          :class="{ active: activeTab === t.key }"
          type="button"
          role="tab"
          @click="switchTab(t.key)"
        >
          <Icon :name="t.icon" :size="15" />
          <span>{{ t.label }}</span>
          <em v-if="t.count != null">{{ t.count }}</em>
        </button>
      </div>

      <!-- 团队主页 -->
      <div v-if="activeTab === 'home'" class="td-home">
        <div class="card td-card">
          <div class="td-card-head"><Icon name="book-open" :size="16" /> 团队简介</div>
          <div v-if="team.description" class="td-md md-body" v-html="descHtml"></div>
          <div v-else class="td-empty-inline">团队还没有填写详细简介。</div>
        </div>
        <div class="card td-card td-info-card">
          <div class="td-card-head"><Icon name="info" :size="16" /> 团队信息</div>
          <dl class="td-info-list">
            <div><dt>团队类型</dt><dd>{{ typeInfo.label }}</dd></div>
            <div><dt>队长</dt><dd>{{ team.nickname || team.owner || '—' }}</dd></div>
            <div><dt>团队成员</dt><dd>{{ team.memberCount }} 人</dd></div>
            <div><dt>创建时间</dt><dd>{{ fmtDate(team.gmtCreate) || '—' }}</dd></div>
            <div v-if="team.shortName"><dt>团队简称</dt><dd>{{ team.shortName }}</dd></div>
            <div><dt>我的身份</dt><dd>{{ memberRole(userAuth) }}</dd></div>
          </dl>
          <a class="tm-btn tm-btn-soft td-info-link" :href="ojTeamUrl" target="_blank" rel="noopener">
            <Icon name="external" :size="14" /> 在新东方 OJ 查看团队
          </a>
        </div>
      </div>

      <!-- 其他标签页 -->
      <div v-else class="card td-panel">
        <div v-if="tabError[activeTab]" class="tm-alert err">
          <Icon name="alert-circle" :size="16" /> {{ tabError[activeTab] }}
          <button class="tm-alert-link" type="button" @click="loadTab(activeTab, pages[activeTab])">重试</button>
        </div>

        <div v-if="tabLoading[activeTab] && !lists[activeTab].length" class="td-state" style="padding: 50px 20px">
          <span class="spin"></span> 正在加载{{ tabs.find((t) => t.key === activeTab)?.label }}…
        </div>

        <!-- 成员 -->
        <template v-else-if="activeTab === 'members'">
          <div v-if="!lists.members.length" class="td-empty-inline">暂无成员信息</div>
          <div v-else class="td-members" :class="{ dim: tabLoading[activeTab] }">
            <div v-for="m in lists.members" :key="m.id || m.uid || m.username" class="td-member">
              <div class="td-m-avatar">{{ initialOf(m.nickname || m.username) }}</div>
              <div class="td-m-main">
                <div class="td-m-name">{{ m.nickname || m.username || '未命名成员' }}</div>
                <div class="td-m-user">{{ m.username }}</div>
              </div>
              <span class="td-role-badge" :class="'r-' + m.auth">{{ memberRole(m.auth) }}</span>
              <span class="td-m-date">{{ m.gmtCreate ? '加入于 ' + fmtDate(m.gmtCreate) : '' }}</span>
            </div>
          </div>
        </template>

        <!-- 公告 -->
        <template v-else-if="activeTab === 'announcements'">
          <div v-if="!lists.announcements.length" class="td-empty-block">
            <div class="td-empty-icon"><Icon name="megaphone" :size="24" /></div>
            <h3>暂无团队公告</h3>
            <p>这个团队还没有发布公告。</p>
          </div>
          <div v-else class="td-anns" :class="{ dim: tabLoading[activeTab] }">
            <article v-for="a in lists.announcements" :key="a.id" class="td-ann">
              <div class="td-ann-head">
                <div class="td-ann-title"><Icon name="megaphone" :size="15" /> {{ a.title }}</div>
                <div class="td-ann-meta">{{ a.username || '团队' }} · {{ fmtFullDateTime(a.gmtCreate) }}</div>
              </div>
              <div class="td-md md-body" v-html="renderMd(a.content)"></div>
            </article>
          </div>
        </template>

        <!-- 题目 -->
        <template v-else-if="activeTab === 'problems'">
          <div v-if="!lists.problems.length" class="td-empty-block">
            <div class="td-empty-icon"><Icon name="code" :size="24" /></div>
            <h3>团队题库暂无题目</h3>
            <p>该团队的题目练习多在「训练」中，可切换上方「训练」查看。</p>
          </div>
          <div v-else class="td-table-wrap" :class="{ dim: tabLoading[activeTab] }">
            <table class="td-table">
              <thead><tr><th style="width: 120px">编号</th><th>题目</th><th style="width: 180px">标签</th><th style="width: 110px">操作</th></tr></thead>
              <tbody>
                <tr v-for="p in lists.problems" :key="p.id || p.pid">
                  <td><span class="td-pid">{{ p.problemId || p.pid || p.id }}</span></td>
                  <td><span class="td-ptitle">{{ p.title || '未命名题目' }}</span></td>
                  <td>
                    <span v-if="p.tags && p.tags.length" class="td-tags">
                      <span v-for="tag in p.tags.slice(0, 4)" :key="tag" class="td-tag">{{ tag }}</span>
                    </span>
                    <span v-else class="td-dash">—</span>
                  </td>
                  <td><a class="td-ext" :href="ojProblemUrl(p)" target="_blank" rel="noopener">去 OJ 查看 <Icon name="external" :size="12" /></a></td>
                </tr>
              </tbody>
            </table>
          </div>
        </template>

        <!-- 训练 -->
        <template v-else-if="activeTab === 'trainings'">
          <div v-if="!lists.trainings.length" class="td-empty-block">
            <div class="td-empty-icon"><Icon name="list" :size="24" /></div>
            <h3>暂无团队训练</h3>
            <p>这个团队还没有发布训练题单。</p>
          </div>
          <div v-else class="td-trainings" :class="{ dim: tabLoading[activeTab] }">
            <article
              v-for="t in lists.trainings"
              :key="t.id"
              class="td-training clickable"
              role="link"
              tabindex="0"
              :title="'进入团队训练：' + (t.title || '未命名训练')"
              @click="openTraining(t)"
              @keydown.enter.prevent="openTraining(t)"
            >
              <div class="td-training-main">
                <div class="td-training-title-row">
                  <h3>{{ t.title || '未命名训练' }}</h3>
                  <span v-if="t.categoryName" class="td-cat">{{ t.categoryName }}</span>
                </div>
                <p v-if="t.description" class="td-training-desc">{{ plainText(t.description, 150) }}</p>
                <div class="td-training-meta">
                  <span><Icon name="code" :size="13" /> 题目 {{ t.problemCount }} 道</span>
                  <span><Icon name="check-circle" :size="13" /> 完成 {{ t.acCount }} 人次</span>
                  <span v-if="t.nickname || t.author"><Icon name="user" :size="13" /> {{ t.nickname || t.author }}</span>
                  <span v-if="t.gmtModified"><Icon name="clock" :size="13" /> {{ fmtDateTime(t.gmtModified) }}</span>
                </div>
              </div>
              <button class="td-ext-btn" type="button" @click.stop="openTraining(t)">进入训练 <Icon name="arrow-right" :size="14" /></button>
            </article>
          </div>
        </template>

        <!-- 比赛 -->
        <template v-else-if="activeTab === 'contests'">
          <div v-if="!lists.contests.length" class="td-empty-block">
            <div class="td-empty-icon"><Icon name="trophy" :size="24" /></div>
            <h3>暂无团队比赛</h3>
            <p>这个团队还没有举办比赛。</p>
          </div>
          <div v-else class="td-contests" :class="{ dim: tabLoading[activeTab] }">
            <article v-for="c in lists.contests" :key="c.id" class="td-contest">
              <div class="td-contest-main">
                <div class="td-contest-title-row">
                  <span class="td-cstatus" :class="contestStatus(c).cls">{{ contestStatus(c).label }}</span>
                  <h3>{{ c.title || '未命名比赛' }}</h3>
                </div>
                <p v-if="c.description" class="td-training-desc">{{ plainText(c.description, 130) }}</p>
                <div class="td-training-meta">
                  <span><Icon name="clock" :size="13" /> {{ fmtDateTime(c.startTime) }} ~ {{ fmtDateTime(c.endTime) }}</span>
                  <span v-if="c.duration"><Icon name="refresh" :size="13" /> 时长 {{ fmtDuration(c.duration) }}</span>
                  <span v-if="c.nickname || c.author"><Icon name="user" :size="13" /> {{ c.nickname || c.author }}</span>
                </div>
              </div>
              <a class="td-ext-btn" :href="ojContestUrl(c)" target="_blank" rel="noopener">查看比赛 <Icon name="arrow-right" :size="14" /></a>
            </article>
          </div>
        </template>

        <!-- 分页 -->
        <div v-if="activeTab !== 'home' && totalPages(activeTab) > 1" class="td-pager">
          <button class="tm-btn" type="button" :disabled="pages[activeTab] <= 1 || tabLoading[activeTab]" @click="onPager(activeTab, -1)">上一页</button>
          <span>第 {{ pages[activeTab] }} / {{ totalPages(activeTab) }} 页 · 共 {{ totals[activeTab] }} 项</span>
          <button class="tm-btn" type="button" :disabled="pages[activeTab] >= totalPages(activeTab) || tabLoading[activeTab]" @click="onPager(activeTab, 1)">下一页</button>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.td-page { max-width: 1320px; }
.td-top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 14px; }
.td-back { display: inline-flex; align-items: center; gap: 3px; border: none; background: none; padding: 6px 10px 6px 2px; color: #4c5c76; font-size: 14px; font-weight: 700; cursor: pointer; border-radius: 8px; }
.td-back:hover { color: #2f6bff; }

.tm-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 36px; padding: 0 14px; border-radius: 10px;
  border: 1px solid var(--line, #e3e9f2); background: #fff; color: var(--ink, #17233d); font-weight: 600; font-size: 13.5px;
  cursor: pointer; text-decoration: none; white-space: nowrap; transition: background .15s, border-color .15s;
}
.tm-btn:hover { border-color: #b9c8e2; background: #f7f9fd; }
.tm-btn:disabled { opacity: .5; cursor: not-allowed; }
.tm-btn-primary { background: linear-gradient(135deg, #2f6bff, #4b86ff); border-color: transparent; color: #fff; box-shadow: 0 4px 14px rgba(47, 107, 255, .28); }
.tm-btn-soft { background: #eef4ff; border-color: transparent; color: #2559d6; }
.tm-btn-soft:hover { background: #e3edff; border-color: transparent; }

.tm-alert { display: flex; align-items: center; gap: 8px; padding: 10px 14px; border-radius: 11px; font-size: 13px; line-height: 1.6; margin-bottom: 14px; }
.tm-alert.err { background: #fff1f1; border: 1px solid #ffd2d2; color: #c22f2f; }
.tm-alert-link { margin-left: auto; border: none; background: none; color: #2f6bff; font-weight: 700; cursor: pointer; font-size: 13px; }

.td-state { display: flex; align-items: center; justify-content: center; gap: 10px; padding: 80px 24px; color: #68758a; font-size: 14px; border-radius: 18px; }
.td-login-gate { flex-direction: column; text-align: center; gap: 8px; }
.td-gate-icon { width: 60px; height: 60px; border-radius: 18px; background: #eaf1ff; color: #2f6bff; display: flex; align-items: center; justify-content: center; margin-bottom: 4px; }
.td-gate-icon.err { background: #fff0f0; color: #d64545; }
.td-login-gate h3 { margin: 0; font-size: 17px; color: #1e2b43; }
.td-login-gate p { margin: 0 0 12px; font-size: 13.5px; color: #7b8799; }

/* ---------- 团队头部 ---------- */
.td-hero { border-radius: 20px; overflow: hidden; margin-bottom: 14px; border: 1px solid #e7edf5; background: #fff; padding: 0; }
.td-cover { position: relative; height: 74px; overflow: hidden; background: linear-gradient(120deg, #1e4fd6 0%, #2f6bff 48%, #5a97ff 100%); }
.td-cover.cover-1 { background: linear-gradient(120deg, #0f8f58 0%, #22b573 48%, #62d69f 100%); }
.td-cover.cover-2 { background: linear-gradient(120deg, #d9740a 0%, #f3992b 48%, #ffc46b 100%); }
.td-cover.cover-3 { background: linear-gradient(120deg, #5537dc 0%, #7457f5 48%, #a48dff 100%); }
.td-cover-dot { position: absolute; border-radius: 50%; background: rgba(255, 255, 255, .13); }
.td-cover-dot.d1 { width: 180px; height: 180px; right: -30px; top: -90px; }
.td-cover-dot.d2 { width: 110px; height: 110px; right: 120px; top: -30px; background: rgba(255, 255, 255, .09); }
.td-cover-dot.d3 { width: 70px; height: 70px; left: 42%; top: 18px; background: rgba(255, 255, 255, .08); }
.td-hero-body { display: flex; align-items: flex-start; gap: 18px; padding: 0 24px; margin-top: -28px; position: relative; }
.td-avatar {
  width: 76px; height: 76px; border-radius: 20px; flex-shrink: 0; border: 4px solid #fff; overflow: hidden;
  display: flex; align-items: center; justify-content: center; font-size: 30px; font-weight: 800; color: #fff;
  box-shadow: 0 6px 18px rgba(24, 54, 112, .16); background: linear-gradient(135deg, #2f6bff, #6b9cff);
}
.td-avatar.bg-1 { background: linear-gradient(135deg, #25b36b, #59d392); }
.td-avatar.bg-2 { background: linear-gradient(135deg, #f08a1a, #ffb84d); }
.td-avatar.bg-3 { background: linear-gradient(135deg, #6b4df6, #9c83ff); }
.td-avatar img { width: 100%; height: 100%; object-fit: cover; }
.td-hero-main { flex: 1; min-width: 0; padding-top: 36px; }
.td-title-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.td-title-row h1 { margin: 0; font-size: 22px; font-weight: 800; color: #13203a; letter-spacing: .2px; line-height: 1.35; }
.td-type { font-size: 12px; font-weight: 700; padding: 3px 9px; border-radius: 7px; white-space: nowrap; }
.td-type.t-1 { background: #e8f8ef; color: #148a4f; }
.td-type.t-2 { background: #fff3e2; color: #c06900; }
.td-type.t-3 { background: #f0ecff; color: #6747e0; }
.td-type.t-0 { background: #eef3fb; color: #506480; }
.td-role { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: #5a6b85; background: #f3f6fb; padding: 3px 9px; border-radius: 7px; font-weight: 600; }
.td-under { margin-top: 7px; display: flex; gap: 14px; flex-wrap: wrap; font-size: 12.5px; color: #8491a5; }
.td-hero-stats { display: flex; gap: 8px; padding-top: 36px; flex-shrink: 0; }
.td-hero-stats > div { min-width: 68px; padding: 10px 12px; border-radius: 12px; background: #f7f9fd; text-align: center; }
.td-hero-stats b { display: block; font-size: 19px; font-weight: 800; color: #1c2c47; line-height: 1.15; font-variant-numeric: tabular-nums; }
.td-hero-stats span { font-size: 11.5px; color: #8b97a9; }
.td-brief-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 14px 24px 18px; }
.td-brief { margin: 0; font-size: 13.5px; line-height: 1.7; color: #55657e; }
.td-owner { display: inline-flex; align-items: center; gap: 5px; font-size: 12.5px; color: #7c8aa0; white-space: nowrap; flex-shrink: 0; }

/* ---------- 标签页 ---------- */
.td-tabs { display: flex; gap: 4px; padding: 4px; background: #f1f4fa; border-radius: 13px; margin-bottom: 16px; overflow-x: auto; }
.td-tab {
  flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 38px; padding: 0 14px; border-radius: 10px;
  border: none; background: transparent; color: #5e6d84; font-size: 13.5px; font-weight: 600; cursor: pointer; white-space: nowrap; transition: all .15s;
}
.td-tab:hover { color: #2f6bff; background: rgba(255, 255, 255, .65); }
.td-tab.active { background: #fff; color: #2257d3; box-shadow: 0 2px 8px rgba(36, 71, 142, .1); font-weight: 700; }
.td-tab em { font-style: normal; font-size: 11.5px; font-weight: 700; min-width: 20px; height: 18px; padding: 0 5px; border-radius: 9px; background: #e4e9f2; color: #69788f; display: inline-flex; align-items: center; justify-content: center; font-variant-numeric: tabular-nums; }
.td-tab.active em { background: #e7efff; color: #2f6bff; }

/* ---------- 主页 ---------- */
.td-home { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 16px; align-items: start; }
.td-card { border-radius: 18px; padding: 20px 22px; border: 1px solid #e7edf5; background: #fff; }
.td-card-head { display: flex; align-items: center; gap: 7px; font-size: 14px; font-weight: 800; color: #1c2b45; margin-bottom: 14px; }
.td-card-head :deep(svg) { color: #2f6bff; }
.td-empty-inline { padding: 26px 4px; color: #98a4b6; font-size: 13.5px; }
.td-info-card { padding-bottom: 18px; }
.td-info-list { margin: 0 0 14px; }
.td-info-list > div { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; padding: 9px 0; border-bottom: 1px dashed #edf1f7; font-size: 13px; }
.td-info-list > div:last-child { border-bottom: none; }
.td-info-list dt { color: #8793a6; flex-shrink: 0; }
.td-info-list dd { margin: 0; color: #26344d; font-weight: 600; text-align: right; word-break: break-word; }
.td-info-link { width: 100%; }

.td-md { font-size: 14px; line-height: 1.85; color: #3b4a62; word-break: break-word; overflow-x: auto; }
.td-md :deep(h1), .td-md :deep(h2), .td-md :deep(h3), .td-md :deep(h4) { color: #17233d; font-weight: 800; margin: 16px 0 8px; line-height: 1.45; }
.td-md :deep(h1) { font-size: 19px; } .td-md :deep(h2) { font-size: 17px; } .td-md :deep(h3) { font-size: 15.5px; }
.td-md :deep(p) { margin: 0 0 10px; }
.td-md :deep(ul), .td-md :deep(ol) { margin: 0 0 10px; padding-left: 22px; }
.td-md :deep(li) { margin: 3px 0; }
.td-md :deep(a) { color: #2f6bff; }
.td-md :deep(img) { max-width: 100%; border-radius: 8px; }
.td-md :deep(blockquote) { margin: 0 0 10px; padding: 8px 14px; border-left: 3px solid #9dbdff; background: #f6f9ff; color: #4c5f80; border-radius: 0 8px 8px 0; }
.td-md :deep(code) { background: #f2f5fb; border-radius: 5px; padding: 1px 5px; font-size: 12.5px; color: #354a70; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
.td-md :deep(pre) { background: #0f172a; color: #e2e8f0; padding: 14px 16px; border-radius: 10px; overflow-x: auto; }
.td-md :deep(pre code) { background: transparent; color: inherit; padding: 0; }
.td-md :deep(table) { border-collapse: collapse; width: 100%; margin: 0 0 12px; font-size: 13px; }
.td-md :deep(th), .td-md :deep(td) { border: 1px solid #e3e9f2; padding: 7px 10px; text-align: left; }
.td-md :deep(th) { background: #f5f8fd; }

/* ---------- 面板通用 ---------- */
.td-panel { border-radius: 18px; padding: 18px 20px; border: 1px solid #e7edf5; background: #fff; min-height: 240px; }
.dim { opacity: .55; pointer-events: none; }
.td-empty-block { text-align: center; padding: 42px 16px; }
.td-empty-icon { width: 54px; height: 54px; border-radius: 16px; background: #eef3fb; color: #6e8bbf; display: flex; align-items: center; justify-content: center; margin: 0 auto 12px; }
.td-empty-block h3 { margin: 0 0 5px; font-size: 15px; color: #26344d; }
.td-empty-block p { margin: 0; font-size: 13px; color: #8793a6; }

/* 成员 */
.td-members { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.td-member { display: flex; align-items: center; gap: 11px; padding: 11px 13px; border-radius: 13px; border: 1px solid #edf1f7; background: #fbfcfe; }
.td-m-avatar { width: 36px; height: 36px; border-radius: 50%; background: linear-gradient(135deg, #e8efff, #dbe7ff); color: #3c66c4; font-size: 14px; font-weight: 800; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.td-m-main { min-width: 0; flex: 1; }
.td-m-name { font-size: 13.5px; font-weight: 700; color: #22304a; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.td-m-user { font-size: 11.5px; color: #98a4b6; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 2px; }
.td-role-badge { flex-shrink: 0; font-size: 11.5px; font-weight: 700; padding: 3px 8px; border-radius: 7px; background: #eef3fb; color: #566a89; white-space: nowrap; }
.td-role-badge.r-5 { background: #fff3df; color: #b96a00; }
.td-role-badge.r-4 { background: #eaf1ff; color: #2f63d6; }
.td-role-badge.r-3 { background: #e8f8ef; color: #148a4f; }
.td-m-date { flex-shrink: 0; font-size: 11.5px; color: #98a4b6; white-space: nowrap; }

/* 公告 */
.td-anns { display: flex; flex-direction: column; gap: 14px; }
.td-ann { border: 1px solid #e9eef6; border-radius: 14px; padding: 16px 18px; background: #fcfdff; }
.td-ann-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; padding-bottom: 10px; margin-bottom: 10px; border-bottom: 1px dashed #e8edf5; }
.td-ann-title { display: flex; align-items: center; gap: 7px; font-size: 14.5px; font-weight: 800; color: #1b2a44; }
.td-ann-title :deep(svg) { color: #f08a1a; flex-shrink: 0; }
.td-ann-meta { font-size: 12px; color: #93a0b4; white-space: nowrap; padding-top: 2px; }

/* 表格（题目） */
.td-table-wrap { overflow-x: auto; }
.td-table { width: 100%; border-collapse: collapse; }
.td-table th { text-align: left; padding: 10px 12px; font-size: 12px; font-weight: 700; color: #7c8aa0; border-bottom: 1px solid #e9eef6; background: #f8fafd; white-space: nowrap; }
.td-table th:first-child { border-radius: 9px 0 0 9px; }
.td-table th:last-child { border-radius: 0 9px 9px 0; }
.td-table td { padding: 11px 12px; border-bottom: 1px solid #f0f3f8; font-size: 13px; vertical-align: middle; }
.td-table tbody tr:hover td { background: #fafcff; }
.td-pid { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12.5px; font-weight: 700; color: #2f5bc2; background: #edf3ff; border-radius: 6px; padding: 2px 7px; white-space: nowrap; }
.td-ptitle { font-weight: 600; color: #22304a; }
.td-tags { display: inline-flex; gap: 5px; flex-wrap: wrap; }
.td-tag { font-size: 11.5px; color: #5c6e8a; background: #f1f4fa; border-radius: 5px; padding: 1px 6px; }
.td-dash { color: #b6c0cf; }
.td-ext { display: inline-flex; align-items: center; gap: 3px; color: #2f6bff; font-size: 12.5px; font-weight: 600; text-decoration: none; white-space: nowrap; }
.td-ext:hover { text-decoration: underline; }

/* 训练 / 比赛 */
.td-trainings, .td-contests { display: flex; flex-direction: column; gap: 10px; }
.td-training, .td-contest { display: flex; align-items: center; gap: 16px; padding: 14px 16px; border: 1px solid #e9eef6; border-radius: 14px; background: #fcfdff; transition: border-color .15s, box-shadow .15s; }
.td-training:hover, .td-contest:hover { border-color: #cfdef7; box-shadow: 0 6px 18px rgba(38, 72, 140, .07); }
.td-training.clickable { cursor: pointer; }
.td-training.clickable:focus-visible { outline: 2px solid #2f6bff; outline-offset: 2px; }
.td-training-main, .td-contest-main { flex: 1; min-width: 0; }
.td-training-title-row, .td-contest-title-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 4px; }
.td-training h3, .td-contest h3 { margin: 0; font-size: 14.5px; font-weight: 800; color: #1c2b45; line-height: 1.45; }
.td-cat { font-size: 11.5px; font-weight: 700; color: #2f5bc2; background: #eaf1ff; border-radius: 6px; padding: 2px 7px; }
.td-training-desc { margin: 2px 0 8px; font-size: 12.5px; line-height: 1.65; color: #6e7d93; }
.td-training-meta { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; font-size: 12px; color: #8996aa; }
.td-training-meta span { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
.td-ext-btn { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; font-size: 12.5px; font-weight: 700; color: #2f6bff; text-decoration: none; padding: 7px 12px; border-radius: 9px; background: #eef4ff; white-space: nowrap; border: none; cursor: pointer; font-family: inherit; }
.td-ext-btn:hover { background: #e2edff; }
.td-cstatus { font-size: 11.5px; font-weight: 700; padding: 2px 8px; border-radius: 6px; white-space: nowrap; }
.td-cstatus.ended { background: #f0f3f8; color: #7c8aa0; }
.td-cstatus.running { background: #e8f8ef; color: #148a4f; }
.td-cstatus.pending { background: #fff3e2; color: #c06900; }

.td-pager { display: flex; align-items: center; justify-content: center; gap: 14px; padding-top: 16px; margin-top: 14px; border-top: 1px solid #f0f3f8; font-size: 12.5px; color: #7c8aa0; }

@media (max-width: 1100px) {
  .td-home { grid-template-columns: 1fr; }
  .td-hero-stats { display: none; }
}
@media (max-width: 760px) {
  .td-hero-body { flex-wrap: wrap; padding-bottom: 4px; }
  .td-brief-row { flex-direction: column; align-items: flex-start; gap: 6px; padding-top: 10px; }
  .td-members { grid-template-columns: 1fr; }
  .td-training, .td-contest { flex-direction: column; align-items: stretch; }
  .td-ext-btn { align-self: flex-start; }
  .td-tab { flex: 0 0 auto; }
  .td-m-date { display: none; }
}
</style>