import { createRouter, createWebHashHistory } from 'vue-router'
import Layout from '@/layout/Layout.vue'

const routes = [
  {
    path: '/login',
    name: 'Login',
    component: () => import('@/views/Login.vue'),
    meta: { title: '登录', public: true }
  },
  {
    path: '/',
    component: Layout,
    redirect: '/dashboard',
    children: [
      { path: 'dashboard',           name: 'Dashboard',     component: () => import('@/views/Dashboard.vue'),       meta: { title: '首页可视化看板', icon: 'DataBoard',    roles: ['admin','leader','member'] } },
      { path: 'task-book',           name: 'TaskBook',      component: () => import('@/views/TaskBook.vue'),       meta: { title: '团队任务书',     icon: 'Document',      roles: ['admin','leader'] } },
      { path: 'planning',            name: 'Planning',      component: () => import('@/views/Planning.vue'),        meta: { title: '教师个人规划',   icon: 'User',          roles: ['admin','leader','member'] } },
      { path: 'teachers',            name: 'Teachers',      component: () => import('@/views/Teachers.vue'),        meta: { title: '教师档案',       icon: 'Avatar',        roles: ['admin','leader','member'] } },
      { path: 'assessment',          name: 'Assessment',    component: () => import('@/views/Assessment.vue'),      meta: { title: '年度考核表',     icon: 'Histogram',     roles: ['admin','leader'] } },
      { path: 'performance-sync',    name: 'PerformanceSync',component: () => import('@/views/PerformanceSync.vue'), meta: { title: '学校绩效对接',   icon: 'Connection',   roles: ['admin'] } },
      { path: 'approvals',           name: 'Approvals',     component: () => import('@/views/Approvals.vue'),      meta: { title: '审批中心',       icon: 'Tickets',        roles: ['admin','leader'] } },
      { path: 'members-log',        name: 'MembersLog',    component: () => import('@/views/MembersLog.vue'),     meta: { title: '成员变更档案',   icon: 'UserFilled',     roles: ['admin','leader'] } },
      { path: 'data-manager',        name: 'DataManager',   component: () => import('@/views/DataManager.vue'),    meta: { title: '数据管理',       icon: 'Setting',       roles: ['admin','leader'] } },
      { path: 'admin-settings',      name: 'AdminSettings', component: () => import('@/views/AdminSettings.vue'),  meta: { title: '管理员设置',     icon: 'Tools',         roles: ['admin'] } },
      { path: 'audit-log',           name: 'AuditLog',      component: () => import('@/views/AuditLog.vue'),       meta: { title: '操作日志',       icon: 'Tickets',        roles: ['admin'] } },
      { path: 'self-check-report',   name: 'SelfCheckReport', component: () => import('@/views/SelfCheckReport.vue'), meta: { title: '功能自查报告', icon: 'InfoFilled',     roles: ['admin'] } }
    ]
  }
]

const router = createRouter({
  history: createWebHashHistory(),
  routes
})

// 全局守卫
router.beforeEach(async (to, from, next) => {
  const { useAuthStore } = await import('@/stores/auth')
  const auth = useAuthStore()
  await auth.bootstrap()

  if (to.meta.public) {
    if (auth.isLoggedIn && to.path === '/login') next('/dashboard')
    else next()
    return
  }
  if (!auth.isLoggedIn) { next({ path: '/login', query: { redirect: to.fullPath } }); return }

  // 角色过滤
  const roles = to.meta.roles || ['admin', 'leader', 'member']
  if (!roles.includes(auth.role)) { next('/dashboard'); return }

  next()
})

// 发布新版本后，旧页面按旧的 chunk 文件名加载会 404，表现为「菜单点了没反应」。
// 捕获动态导入失败并自动刷新一次，拿到新版本 index.html。
router.onError((error, to) => {
  const message = String(error?.message || error || '')
  if (!/Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk .* failed/i.test(message)) return
  const key = 'chunk_reload_at'
  const last = Number(sessionStorage.getItem(key) || 0)
  if (Date.now() - last < 10000) return
  sessionStorage.setItem(key, String(Date.now()))
  // 把目标路由写回地址栏，刷新后直接落到用户想打开的页面，而不是退回首页。
  if (to?.fullPath) history.replaceState(null, '', `#${to.fullPath}`)
  location.reload()
})

export default router
