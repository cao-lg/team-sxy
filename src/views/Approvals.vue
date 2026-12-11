<template>
  <div class="page-container">
    <div class="page-header">
      <div class="page-title">审批中心</div>
      <div class="page-sub">教师入队 / 离队 / 规划审核 — 两级审批（团队负责人 → 系统管理员）</div>
    </div>

    <el-tabs v-model="tab" @tab-change="load">
      <el-tab-pane label="我的待审批（{{ pendingCount }}）" name="pending">
        <el-empty v-if="!pending.length" description="暂无待审批事项" />
        <el-table v-else :data="pending" border stripe size="small" height="520">
          <el-table-column label="类型" width="120">
            <template #default="{ row }">
              <el-tag :type="typeTagType(row.type)">{{ typeLabel(row.type) }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="applicantName" label="申请人" width="120" />
          <el-table-column prop="targetName" label="对象" min-width="180" show-overflow-tooltip />
          <el-table-column label="申请说明" min-width="200" show-overflow-tooltip>
            <template #default="{ row }">{{ row.reason || row.detail || '—' }}</template>
          </el-table-column>
          <el-table-column prop="createdAt" label="提交时间" width="170">
            <template #default="{ row }">{{ fmt(row.createdAt) }}</template>
          </el-table-column>
          <el-table-column label="当前节点" width="160">
            <template #default="{ row }">
              <el-tag size="small" :type="row.node === 'leader' ? 'primary' : 'warning'">
                {{ row.node === 'leader' ? '团队负责人审批' : '系统管理员审批' }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="200" fixed="right">
            <template #default="{ row }">
              <el-button size="small" type="success" :icon="Check" @click="decide(row, 'approve')">通过</el-button>
              <el-button size="small" type="danger" plain :icon="Close" @click="decide(row, 'reject')">驳回</el-button>
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <el-tab-pane label="全部历史" name="all">
        <el-input v-model="filterType" placeholder="筛选类型" clearable style="width:160px;margin-bottom:10px" />
        <el-table :data="filteredAll" border stripe size="small" height="520">
          <el-table-column label="状态" width="100">
            <template #default="{ row }">
              <el-tag :type="statusTag(row.status)">{{ statusLabel(row.status) }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="类型" width="130">
            <template #default="{ row }">{{ typeLabel(row.type) }}</template>
          </el-table-column>
          <el-table-column prop="applicantName" label="申请人" width="120" />
          <el-table-column prop="targetName" label="对象" min-width="160" show-overflow-tooltip />
          <el-table-column prop="createdAt" label="提交时间" width="170"><template #default="{ row }">{{ fmt(row.createdAt) }}</template></el-table-column>
          <el-table-column prop="decidedAt" label="处理时间" width="170"><template #default="{ row }">{{ row.decidedAt ? fmt(row.decidedAt) : '—' }}</template></el-table-column>
          <el-table-column label="审批人" width="130"><template #default="{ row }">{{ row.deciderName || '—' }}</template></el-table-column>
          <el-table-column prop="comment" label="意见" min-width="160" show-overflow-tooltip />
        </el-table>
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { ElMessage, ElMessageBox, ElInput } from 'element-plus'
import { Check, Close } from '@element-plus/icons-vue'
import { db } from '@/db'
import { useAuthStore } from '@/stores/auth'
import { logAudit } from '@/stores/auth'

const auth = useAuthStore()
const tab = ref('pending')
const filterType = ref('')
const all = ref([])

const pending = computed(() => all.value.filter(a => a.status === 'pending'))
const pendingCount = computed(() => pending.value.length)
const filteredAll = computed(() => filterType.value
  ? all.value.filter(a => a.type === filterType.value)
  : all.value)

function typeLabel(t) {
  return { MEMBER_JOIN: '教师入队', MEMBER_LEAVE: '教师离队', PLAN_REVIEW: '规划审核', TASK_CHANGE: '任务变更' }[t] || t
}
function typeTagType(t) {
  return { MEMBER_JOIN: 'success', MEMBER_LEAVE: 'danger', PLAN_REVIEW: 'primary', TASK_CHANGE: 'warning' }[t] || 'info'
}
function statusLabel(s) {
  return { pending: '待审批', approved: '已通过', rejected: '已驳回' }[s] || s
}
function statusTag(s) {
  return { pending: 'warning', approved: 'success', rejected: 'danger' }[s] || 'info'
}
function fmt(t) {
  if (!t) return '—'
  const d = new Date(t); const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

async function load() {
  all.value = await db.approvals.orderBy('createdAt').reverse().toArray()
}

async function decide(row, action) {
  let comment = ''
  try {
    comment = await ElMessageBox.prompt(
      `确认${action === 'approve' ? '通过' : '驳回'}此审批？`,
      '审批',
      { inputPlaceholder: '可选：填写审批意见', inputType: 'textarea' }
    ).then(r => r.value || '').catch(() => null)
    if (comment === null) return
  } catch { return }

  const now = Date.now()
  const isFinal = row.node === 'admin' || (auth.isAdmin && row.node === 'admin')
  const nextNode = auth.isAdmin ? null : (row.node === 'leader' ? 'admin' : null)

  const finalStatus = action === 'reject' ? 'rejected' : (isFinal ? 'approved' : 'pending')
  await db.approvals.update(row.id, {
    status: finalStatus,
    node: nextNode || (action === 'approve' && !isFinal ? 'admin' : row.node),
    decidedAt: now,
    deciderId: auth.user?.id,
    deciderName: auth.user?.realName || auth.user?.username,
    comment
  })

  // 通过后执行实际业务（入队/离队/规划审核）
  if (action === 'approve' && isFinal) {
    await doApprovedSideEffect(row)
  }

  await logAudit({
    action: `APPROVAL_${action.toUpperCase()}`,
    actor: auth.user?.username,
    targetType: 'approval',
    targetId: row.id,
    detail: `${typeLabel(row.type)} · ${row.targetName || ''}`
  })

  ElMessage.success(finalStatus === 'approved' ? '已通过' : (nextNode ? '进入下一审批节点' : '已通过'))
  await load()
}

async function doApprovedSideEffect(row) {
  switch (row.type) {
    case 'MEMBER_LEAVE': {
      // 将教师 role 改为 'left'，不再显示在正常列表
      // targetId 存 teacher.id 主键（seed 未填 code，避免 where('code') 查不到）
      const teacher = await db.teachers.get(row.targetId)
      if (teacher) {
        await db.teachers.update(teacher.id, { role: 'left', leftAt: Date.now() })
        await db.members_change_logs.add({
          teacherId: teacher.id, changeType: 'leave',
          from: teacher.role || 'active', to: 'left',
          operator: auth.user?.username, createdAt: Date.now()
        })
      }
      break
    }
    case 'MEMBER_JOIN': {
      const teacher = await db.teachers.get(row.targetId)
      if (teacher) {
        const prevRole = teacher.role
        const newRole = row.data?.targetRole || 'member'
        await db.teachers.update(teacher.id, { role: newRole })
        await db.members_change_logs.add({
          teacherId: teacher.id, changeType: 'join',
          from: prevRole || 'out', to: newRole,
          operator: auth.user?.username, createdAt: Date.now()
        })
      }
      break
    }
    case 'PLAN_REVIEW': {
      const plan = await db.plans.get(row.targetId)
      if (plan) {
        await db.plans.update(plan.id, {
          status: 'approved',
          reviewedBy: auth.user?.realName,
          reviewedAt: Date.now()
        })
      }
      break
    }
  }
}

onMounted(load)
</script>

<style scoped>
.page-container { padding: 20px 24px; }
.page-header { margin-bottom: 14px; }
.page-title { font-size: 20px; font-weight: 700; color: #111827; }
.page-sub { font-size: 13px; color: #6b7280; margin-top: 4px; }
</style>
