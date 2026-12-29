import { createRouter, createWebHistory } from 'vue-router'

const ProblemsView = () => import('./views/ProblemsView.vue')
const EditView = () => import('./views/EditView.vue')
const ExportView = () => import('./views/ExportView.vue')
const SettingsView = () => import('./views/SettingsView.vue')
const PrintView = () => import('./views/PrintView.vue')
const TeamsView = () => import('./views/TeamsView.vue')
const TeamDetailView = () => import('./views/TeamDetailView.vue')
const TrainingDetailView = () => import('./views/TrainingDetailView.vue')
const ContestDetailView = () => import('./views/ContestDetailView.vue')
const AiView = () => import('./views/AiView.vue')

const routes = [
  { path: '/', redirect: '/problems' },
  { path: '/problems', name: 'problems', component: ProblemsView, meta: { title: '题库' } },
  { path: '/problems/:id/edit', name: 'edit', component: EditView, meta: { title: '题解编辑', nav: 'edit' } },
  { path: '/teams', name: 'teams', component: TeamsView, meta: { title: '团队' } },
  { path: '/teams/:gid', name: 'teamDetail', component: TeamDetailView, meta: { title: '团队详情' } },
  { path: '/teams/:gid/trainings/:tid', name: 'teamTraining', component: TrainingDetailView, meta: { title: '团队训练' } },
  { path: '/teams/:gid/contests/:cid', name: 'teamContest', component: ContestDetailView, meta: { title: '团队比赛' } },
  { path: '/export', name: 'export', component: ExportView, meta: { title: '导出中心' } },
  { path: '/ai', name: 'ai', component: AiView, meta: { title: 'AI 生成' } },
  { path: '/data', redirect: (to) => ({ path: '/settings', query: { ...to.query, tab: to.query.tab || 'data' } }) },
  { path: '/settings', name: 'settings', component: SettingsView, meta: { title: '数据包与设置' } },
  { path: '/print', name: 'print', component: PrintView, meta: { bare: true, title: 'PDF 排版' } },
  { path: '/:pathMatch(.*)*', redirect: '/problems' }
]

const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) return savedPosition
    if (to.hash) return { el: to.hash, top: 90 }
    return { top: 0 }
  }
})

router.afterEach((to) => {
  document.title = `${to.meta.title || '题解工坊'} · 题解工坊`
})

export default router