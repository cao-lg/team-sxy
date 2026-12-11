<template>
  <div class="page-container">
    <div class="page-header">
      <div class="page-title">成员变更档案</div>
      <div class="page-sub">入队 / 离队 / 角色变更 — 全量历史，永久可追溯</div>
    </div>

    <div class="toolbar">
      <el-input v-model="filterName" placeholder="按教师姓名筛选" clearable style="width: 180px" />
      <el-select v-model="filterType" placeholder="变更类型" clearable style="width: 160px">
        <el-option label="教师入队" value="join" />
        <el-option label="教师离队" value="leave" />
        <el-option label="角色变更" value="role_change" />
      </el-select>
      <el-input v-model="filterOperator" placeholder="按操作人筛选" clearable style="width: 160px" />
      <el-date-picker v-model="filterRange" type="datetimerange" range-separator="至"
        start-placeholder="开始" end-placeholder="结束时间" style="width: 340px" />
      <el-button :icon="Refresh" @click="load">刷新</el-button>
    </div>

    <el-empty v-if="!visible.length && !loading" description="暂无变更记录" />

    <el-table v-else :data="visible" border stripe size="small" height="560">
      <el-table-column prop="createdAt" label="变更时间" width="170" align="center">
        <template #default="{ row }">{{ fmt(row.createdAt) }}</template>
      </el-table-column>
      <el-table-column label="变更类型" width="110" align="center">
        <template #default="{ row }">
          <el-tag :type="typeTag(row.changeType)">{{ typeLabel(row.changeType) }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="teacherName" label="教师" width="120" />
      <el-table-column label="变更内容" min-width="240">
        <template #default="{ row }">
          <span class="from">{{ row.from || '—' }}</span>
          <span class="arrow"> → </span>
          <span class="to">{{ row.to || '—' }}</span>
        </template>
      </el-table-column>
      <el-table-column prop="operator" label="操作人" width="120" />
      <el-table-column prop="reason" label="说明" min-width="200" show-overflow-tooltip />
    </el-table>

    <div class="foot-tip">
      · 所有变更均由审批中心审批通过后自动写入此档案（入队 / 离队 / 角色变更）<br>
      · 手动通过管理员设置修改教师角色也会记录；底层表 <code>db.members_change_logs</code> 与操作日志独立存储
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { Refresh } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import { db } from '@/db'

const logs = ref([])
const loading = ref(false)
const filterName = ref('')
const filterType = ref('')
const filterOperator = ref('')
const filterRange = ref(null)

const visible = computed(() => {
  let arr = [...logs.value].reverse()
  if (filterType.value) arr = arr.filter(l => l.changeType === filterType.value)
  if (filterOperator.value) arr = arr.filter(l => (l.operator || '').includes(filterOperator.value))
  if (filterRange.value?.[0] && filterRange.value?.[1]) {
    const [a, b] = filterRange.value.map(d => new Date(d).getTime())
    arr = arr.filter(l => l.createdAt >= a && l.createdAt <= b)
  }
  // 按 teacherId 查姓名
  if (filterName.value) arr = arr.filter(l => (l.teacherName || '').includes(filterName.value))
  return arr
})

function typeLabel(t) { return { join: '教师入队', leave: '教师离队', role_change: '角色变更' }[t] || t }
function typeTag(t) { return { join: 'success', leave: 'danger', role_change: 'warning' }[t] || 'info' }
function fmt(t) {
  const d = new Date(t); const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

async function load() {
  loading.value = true
  try {
    logs.value = await db.members_change_logs.orderBy('createdAt').toArray()
  } finally { loading.value = false }
}

onMounted(load)
</script>

<style scoped>
.page-container { padding: 20px 24px; }
.page-header { margin-bottom: 14px; }
.page-title { font-size: 20px; font-weight: 700; color: #111827; }
.page-sub { font-size: 13px; color: #6b7280; margin-top: 4px; }
.toolbar { display: flex; gap: 10px; margin-bottom: 12px; flex-wrap: wrap; }
.from { color: #ef4444; text-decoration: line-through; }
.arrow { color: #9ca3af; margin: 0 4px; }
.to { color: #10b981; font-weight: 600; }
.foot-tip { margin-top: 12px; color: #9ca3af; font-size: 12px; line-height: 1.8; }
</style>
