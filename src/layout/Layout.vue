<template>
  <el-container class="layout-container">
    <el-aside width="220px" class="sidebar">
      <div class="logo">
        <el-icon size="24" color="#fff"><School /></el-icon>
        <span class="logo-text">教师团队发展管理系统</span>
      </div>
      <el-menu
        :default-active="activeMenu"
        class="sidebar-menu"
        router
        background-color="#1f2937"
        text-color="#cbd5e1"
        active-text-color="#ffffff"
      >
        <el-menu-item
          v-for="item in visibleMenu"
          :key="item.path"
          :index="item.path"
        >
          <el-icon><component :is="item.icon" /></el-icon>
          <span>{{ item.title }}</span>
        </el-menu-item>
      </el-menu>
      <div class="sidebar-foot">
        <div class="version">v2.0 · 教师创新团队</div>
      </div>
    </el-aside>
    <el-container>
      <el-header class="header">
        <div class="header-title">{{ currentTitle }}</div>

        <!-- 待审批角标（leader/admin 可见） -->
        <el-badge v-if="showApprovalBadge" :value="pendingCount" class="header-badge">
          <el-button link :icon="Bell" type="primary" @click="$router.push('/approvals')" />
        </el-badge>

        <!-- 任务到期告警角标 -->
        <el-badge v-if="taskWarnCount > 0" :value="taskWarnCount" class="header-badge">
          <el-button link :icon="Warning" type="warning" @click="$router.push('/task-book')" />
        </el-badge>

        <el-dropdown class="header-right" @command="handleCommand">
          <span class="user-info">
            <el-icon size="18" style="margin-right: 6px"><UserFilled /></el-icon>
            <span class="user-name">{{ auth.user?.realName || auth.user?.username || '未登录' }}</span>
            <el-tag size="small" :type="roleTagType(auth.role)" style="margin-left: 6px">{{ roleLabel(auth.role) }}</el-tag>
            <el-icon style="margin-left: 4px;color:#9ca3af"><ArrowDown /></el-icon>
          </span>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="profile">个人信息</el-dropdown-item>
              <el-dropdown-item v-if="auth.isAdmin" command="settings" divided>管理员设置</el-dropdown-item>
              <el-dropdown-item command="logout" divided>退出登录</el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </el-header>
      <el-main class="main-content">
        <router-view v-if="appStore.isDbReady && auth.isDbReady" />
        <div v-else class="loading-page">
          <el-icon class="is-loading" size="40"><Loading /></el-icon>
          <p style="margin-top: 16px; color: #909396">正在加载数据库与用户信息...</p>
        </div>
      </el-main>
    </el-container>
  </el-container>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { ElMessage } from 'element-plus'
import { Warning } from '@element-plus/icons-vue'
import { useAppStore } from '@/stores/app'
import { useAuthStore } from '@/stores/auth'
import { db } from '@/db'

const route = useRoute()
const router = useRouter()
const appStore = useAppStore()
const auth = useAuthStore()

const pendingCount = ref(0)
const taskWarnCount = ref(0)

const allMenuItems = [
  { path: '/dashboard',        title: '首页可视化看板', icon: 'DataBoard',     roles: ['admin','leader','member'] },
  { path: '/task-book',        title: '团队任务书',     icon: 'Document',       roles: ['admin','leader'] },
  { path: '/planning',         title: '教师个人规划',   icon: 'User',           roles: ['admin','leader','member'] },
  { path: '/teachers',         title: '教师档案',       icon: 'Avatar',         roles: ['admin','leader','member'] },
  { path: '/assessment',       title: '年度考核表',     icon: 'Histogram',      roles: ['admin','leader'] },
  { path: '/performance-sync', title: '学校绩效对接',   icon: 'Connection',     roles: ['admin'] },
  { path: '/approvals',        title: '审批中心',       icon: 'Tickets',        roles: ['admin','leader'] },
  { path: '/members-log',      title: '成员变更档案',   icon: 'UserFilled',     roles: ['admin','leader'] },
  { path: '/data-manager',     title: '数据管理',       icon: 'Setting',        roles: ['admin','leader'] },
  { path: '/admin-settings',   title: '管理员设置',     icon: 'Tools',          roles: ['admin'] },
  { path: '/audit-log',        title: '操作日志',       icon: 'Tickets',        roles: ['admin'] },
  { path: '/self-check-report',title: '功能自查报告',   icon: 'InfoFilled',     roles: ['admin'] }
]

const visibleMenu = computed(() => allMenuItems.filter(m => m.roles.includes(auth.role)))
const activeMenu = computed(() => route.path)
const currentTitle = computed(() => visibleMenu.value.find(m => m.path === route.path)?.title || '')

const showApprovalBadge = computed(() => ['admin', 'leader'].includes(auth.role))

function roleLabel(r) { return { admin: '管理员', leader: '团队负责人', member: '普通教师' }[r] || r }
function roleTagType(r) { return { admin: 'danger', leader: 'warning', member: 'info' }[r] || 'info' }

async function refreshPending() {
  try {
    pendingCount.value = await db.approvals.where('status').equals('pending').count()
    // 同时刷新到期任务角标
    const books = await db.taskBooks.toArray()
    const now = Date.now()
    taskWarnCount.value = books.filter(b => {
      if (!b.dueDate) return false
      const d = new Date(String(b.dueDate).slice(0, 10)).getTime()
      const diffDays = (d - now) / (1000 * 60 * 60 * 24)
      return diffDays <= 7  // 逾期 + 7 天内到期
    }).length
  } catch { pendingCount.value = 0; taskWarnCount.value = 0 }
}

async function handleCommand(cmd) {
  if (cmd === 'logout') {
    await auth.logout()
    router.replace('/login')
  } else if (cmd === 'settings') {
    router.push('/admin-settings')
  } else if (cmd === 'profile') {
    ElMessage.info(`当前账号：${auth.user?.username}（${roleLabel(auth.role)}）`)
  }
}

onMounted(async () => {
  await auth.bootstrap()
  refreshPending()
  setInterval(refreshPending, 30000)
})
</script>

<style scoped>
.layout-container { height: 100vh; }
.sidebar { background-color: #1f2937; display: flex; flex-direction: column; }
.logo {
  padding: 20px 16px; border-bottom: 1px solid #374151;
  display: flex; align-items: center; gap: 10px;
}
.logo-text { color: #fff; font-size: 14px; font-weight: 600; }
.sidebar-menu { flex: 1; border-right: none; }
.sidebar-menu .el-menu-item { height: 48px; line-height: 48px; }
.sidebar-menu .el-menu-item:hover { background-color: #374151; }
.sidebar-foot { padding: 12px 16px; color: #6b7280; font-size: 11px; border-top: 1px solid #374151; }
.header {
  background-color: #fff; border-bottom: 1px solid #e4e7ed;
  display: flex; align-items: center; justify-content: space-between;
  padding: 0 24px; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04); gap: 16px;
}
.header-title { font-size: 18px; font-weight: 600; color: #303133; }
.header-badge { margin-left: auto; margin-right: 16px; }
.header-right { display: flex; align-items: center; color: #606266; font-size: 14px; cursor: pointer; }
.user-info { display: flex; align-items: center; }
.user-name { font-weight: 500; }
.main-content { background-color: #f5f7fa; padding: 0; overflow-y: auto; }
.loading-page {
  height: 100%; display: flex; flex-direction: column;
  align-items: center; justify-content: center; color: #909399;
}
</style>
