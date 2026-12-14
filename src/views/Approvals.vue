<template>
  <div class="page-container">
    <div class="page-header">
      <div class="page-title">审批中心</div>
      <div class="page-sub">教师入队 / 离队 / 规划审核 — 两级审批（团队负责人 → 系统管理员）</div>
      <div class="role-tip">
        当前身份：<el-tag size="small" :type="auth.isAdmin ? 'danger' : (auth.isLeader ? 'primary' : 'info')">{{ roleLabel }}</el-tag>
        <span class="role-tip-text">{{ dutyTip }}</span>
      </div>
    </div>

    <el-alert
      v-if="auth.isAdmin && leaderPendingCount"
      type="info"
      :closable="false"
      show-icon
      class="node-alert"
      :title="`另有 ${leaderPendingCount} 条事项仍在团队负责人审批节点，需团队负责人先通过后才会进入你的终审`"
    />

    <el-tabs v-model="tab" @tab-change="load">
      <el-tab-pane :label="`我的待审批（${pendingCount}）`" name="pending">
        <el-empty v-if="!pending.length" :description="emptyText">
          <el-button v-if="auth.isAdmin && leaderPendingCount" type="primary" plain @click="tab = 'all'">查看全部历史</el-button>
        </el-empty>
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
        <el-select v-model="filterType" placeholder="筛选类型" clearable style="width:180px;margin-bottom:10px">
          <el-option label="规划审核" value="PLAN_REVIEW" />
          <el-option label="教师入队" value="MEMBER_JOIN" />
          <el-option label="教师离队" value="MEMBER_LEAVE" />
          <el-option label="任务变更" value="TASK_CHANGE" />
        </el-select>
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
import { ElMessage, ElMessageBox } from 'element-plus'
import { Check, Close } from '@element-plus/icons-vue'
import { db } from '@/db'
import { useAuthStore } from '@/stores/auth'
import { logAudit } from '@/stores/auth'
import { decideApproval } from '@/services/approval'

const auth = useAuthStore()
const tab = ref('pending')
const filterType = ref('')
const all = ref([])

const pending = computed(() => all.value.filter(a => {
  if (a.status !== 'pending') return false
  if (auth.isAdmin) return a.node === 'admin'
  if (auth.isLeader) return a.node === 'leader'
  return false
}))
const pendingCount = computed(() => pending.value.length)
const leaderPendingCount = computed(() =>
  all.value.filter(a => a.status === 'pending' && a.node === 'leader').length)

const roleLabel = computed(() => {
  if (auth.isAdmin) return '系统管理员'
  if (auth.isLeader) return '团队负责人'
  return '普通教师'
})
const dutyTip = computed(() => {
  if (auth.isAdmin) return '你负责第二级终审；团队负责人通过后才进入你的待审批'
  if (auth.isLeader) return '你负责第一级初审；通过后自动转交系统管理员终审'
  return '普通教师无审批权限，审批由团队负责人和系统管理员完成'
})
const emptyText = computed(() => {
  if (auth.isAdmin && leaderPendingCount.value) {
    return `没有待你终审的事项；另有 ${leaderPendingCount.value} 条仍在团队负责人节点`
  }
  if (auth.isAdmin) return '暂无待你终审的事项'
  if (auth.isLeader) return '暂无待你初审的事项'
  return '没有待你审批的事项（当前身份无审批权限）'
})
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
  try {
    const result = await decideApproval(row.id, action, auth.user, comment)
    await logAudit({
      action: `APPROVAL_${action.toUpperCase()}`,
      actor: auth.user?.username,
      targetType: 'approval',
      targetId: row.id,
      detail: `${typeLabel(row.type)} · ${row.targetName || ''}`
    })
    ElMessage.success(action === 'reject' ? '已驳回，规划状态已同步' : (result.isFinal ? '已通过' : '已通过，进入下一审批节点'))
    await load()
  } catch (error) {
    ElMessage.error(error.message || '审批处理失败，数据已回滚')
    await load()
  }
}

onMounted(load)
</script>

<style scoped>
.page-container { padding: 20px 24px; }
.page-header { margin-bottom: 14px; }
.page-title { font-size: 20px; font-weight: 700; color: #111827; }
.page-sub { font-size: 13px; color: #6b7280; margin-top: 4px; }
.role-tip { margin-top: 8px; display: flex; align-items: center; gap: 8px; font-size: 13px; color: #374151; }
.role-tip-text { color: #6b7280; }
.node-alert { margin-bottom: 12px; }
</style>
