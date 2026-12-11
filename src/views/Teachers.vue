<template>
  <div class="page-container">
    <div class="page-header">
      <div class="page-title">教师档案</div>
      <div class="page-sub">团队成员基础信息 + 入队/离队申请 — 所有角色可查看，管理员/负责人可发起审批</div>
    </div>

    <div class="toolbar">
      <el-input v-model="filterName" placeholder="按姓名搜索" clearable style="width: 200px" :prefix-icon="Search" />
      <el-select v-model="filterRole" placeholder="按状态筛选" clearable style="width: 160px">
        <el-option label="在职教师" value="active" />
        <el-option label="已离队" value="left" />
        <el-option label="未设置" value="none" />
      </el-select>
      <el-tag type="info" size="large" effect="light">共 {{ filtered.length }} / {{ teachers.length }} 人</el-tag>
      <el-button :icon="Refresh" @click="load">刷新</el-button>
    </div>

    <el-table :data="filtered" border stripe size="small" height="600" style="margin-top:12px">
      <el-table-column type="index" label="序号" width="60" align="center" />
      <el-table-column prop="name" label="姓名" width="110" />
      <el-table-column prop="title" label="职称" width="100" align="center" />
      <el-table-column prop="department" label="所在部门" width="160" />
      <el-table-column label="团队状态" width="120" align="center">
        <template #default="{ row }">
          <el-tag :type="roleTag(row.role)" size="small">
            {{ roleLabel(row.role) }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="加入/离队时间" width="180" align="center">
        <template #default="{ row }">
          {{ row.leftAt ? fmt(row.leftAt) : '—' }}
        </template>
      </el-table-column>
      <el-table-column label="操作" width="260" fixed="right">
        <template #default="{ row }">
          <el-button
            v-if="row.role !== 'left'"
            size="small" type="danger" plain :icon="CircleClose"
            :disabled="!canAct"
            @click="requestLeave(row)"
          >申请离队</el-button>
          <el-button
            v-else
            size="small" type="success" plain :icon="CircleCheck"
            :disabled="!canAct"
            @click="requestJoin(row)"
          >申请重新入队</el-button>
          <el-button
            v-if="row.role !== 'left'"
            size="small" plain :icon="Document"
            @click="viewHistory(row)"
          >变更历史</el-button>
        </template>
      </el-table-column>
    </el-table>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { ElMessage, ElMessageBox, ElInput } from 'element-plus'
import { Search, Refresh, CircleClose, CircleCheck, Document } from '@element-plus/icons-vue'
import { db, TEACHER_NAMES } from '@/db'
import { useAuthStore } from '@/stores/auth'
import { logAudit } from '@/stores/auth'

const auth = useAuthStore()
const teachers = ref([])
const filterName = ref('')
const filterRole = ref('')

const canAct = computed(() => auth.isAdmin || auth.isLeader)

const filtered = computed(() => {
  let arr = teachers.value
  if (filterName.value) arr = arr.filter(t => t.name.includes(filterName.value))
  if (filterRole.value === 'active') arr = arr.filter(t => t.role !== 'left')
  if (filterRole.value === 'left') arr = arr.filter(t => t.role === 'left')
  if (filterRole.value === 'none') arr = arr.filter(t => !t.role)
  return arr
})

function roleLabel(r) {
  if (r === 'left') return '已离队'
  if (!r) return '在职'
  return '在职'
}
function roleTag(r) {
  return r === 'left' ? 'danger' : 'success'
}
function fmt(t) {
  if (!t) return '—'
  const d = new Date(t); const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`
}

async function load() {
  // 只加载团队成员（确保即使脏数据没清掉，UI 也只显示真团队）
  const teamSet = new Set(TEACHER_NAMES)
  const all = await db.teachers.toArray()
  teachers.value = all.filter(t => teamSet.has(t.name))
}

async function requestLeave(row) {
  try {
    const reason = await ElMessageBox.prompt(
      `为 ${row.name} 发起离队申请（需经审批中心通过后方可生效）`,
      '申请离队',
      { inputPlaceholder: '请输入离队原因（可选）', inputType: 'textarea' }
    ).then(r => r.value || '').catch(() => null)
    if (reason === null) return

    const node = auth.isAdmin ? 'admin' : 'leader'
    await db.approvals.add({
      type: 'MEMBER_LEAVE',
      node,
      status: 'pending',
      targetId: row.id,                   // teacher.id 主键
      targetName: `${row.name}（${row.title}）`,
      data: { teacherId: row.id, teacherName: row.name, fromRole: row.role },
      reason,
      applicantId: auth.user?.id,
      applicantName: auth.user?.realName || auth.user?.username,
      createdAt: Date.now()
    })

    await logAudit({
      action: 'MEMBER_LEAVE_APPLY',
      actor: auth.user?.username,
      targetType: 'teacher',
      targetId: row.id,
      detail: `${row.name} · 申请离队`
    })

    ElMessage.success(`已发起离队申请，等待${node === 'leader' ? '团队负责人' : '系统管理员'}审批`)
  } catch { /* cancel */ }
}

async function requestJoin(row) {
  try {
    const { value: newRole } = await ElMessageBox.prompt(
      `为 ${row.name} 发起重新入队申请`,
      '申请重新入队',
      {
        inputType: 'select',
        inputOptions: {
          member: '普通教师',
          leader: '团队负责人'
        },
        inputValue: 'member',
        inputPlaceholder: '选择目标角色'
      }
    ).catch(() => null)
    if (!newRole) return

    const node = auth.isAdmin ? 'admin' : 'leader'
    await db.approvals.add({
      type: 'MEMBER_JOIN',
      node,
      status: 'pending',
      targetId: row.id,
      targetName: `${row.name}（${row.title}）· 重新入队`,
      data: { teacherId: row.id, teacherName: row.name, targetRole: newRole },
      applicantId: auth.user?.id,
      applicantName: auth.user?.realName || auth.user?.username,
      createdAt: Date.now()
    })

    await logAudit({
      action: 'MEMBER_JOIN_APPLY',
      actor: auth.user?.username,
      targetType: 'teacher',
      targetId: row.id,
      detail: `${row.name} · 重新入队 → ${newRole}`
    })

    ElMessage.success(`已发起重新入队申请，等待${node === 'leader' ? '团队负责人' : '系统管理员'}审批`)
  } catch { /* cancel */ }
}

async function viewHistory(row) {
  const logs = await db.members_change_logs.where('teacherId').equals(row.id).toArray()
  if (!logs.length) return ElMessage.info(`${row.name} 暂无变更历史`)

  const lines = logs.map(l =>
    `【${fmt(l.createdAt)}】${label(l.changeType)}：${l.from || '—'} → ${l.to || '—'}（操作人：${l.operator || '—'}）`
  ).join('\n')

  ElMessageBox.alert(lines, `${row.name} · 变更历史`, { confirmButtonText: '关闭' })
}
function label(t) {
  return { join: '入队', leave: '离队', role_change: '角色变更' }[t] || t
}

onMounted(load)
</script>

<style scoped>
.page-container { padding: 20px 24px; }
.page-header { margin-bottom: 14px; }
.page-title { font-size: 20px; font-weight: 700; color: #111827; }
.page-sub { font-size: 13px; color: #6b7280; margin-top: 4px; }
.toolbar { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
</style>
