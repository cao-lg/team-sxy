<template>
  <div class="page-container">
    <div class="page-header">
      <div class="page-title">操作审计日志</div>
      <div class="page-sub">全系统动作追踪，时间 / 操作者 / 目标对象 / 行为类型</div>
    </div>

    <div class="toolbar">
      <el-input v-model="filterActor" placeholder="按操作者筛选" clearable style="width: 160px" />
      <el-input v-model="filterAction" placeholder="按动作筛选（如 LOGIN / CREATE）" clearable style="width: 200px" />
      <el-input v-model="filterTarget" placeholder="按目标对象筛选（类型或 ID）" clearable style="width: 180px" />
      <el-date-picker v-model="filterRange" type="datetimerange" range-separator="至"
        start-placeholder="开始时间" end-placeholder="结束时间" style="width: 360px" />
      <el-button :icon="Delete" type="danger" plain :disabled="!logs.length" @click="clearAll">清空全部</el-button>
    </div>

    <el-empty v-if="!visible.length && !loading" description="暂无审计日志" />

    <el-table v-else :data="visible" border stripe size="small" height="560">
      <el-table-column prop="createdAt" label="时间" width="170" align="center">
        <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
      </el-table-column>
      <el-table-column prop="actor" label="操作者" width="140">
        <template #default="{ row }">
          <el-tag v-if="row.actor === 'SYSTEM'" size="small" type="info">系统</el-tag>
          <span v-else>{{ row.actor || '—' }}</span>
        </template>
      </el-table-column>
      <el-table-column prop="action" label="动作" width="170">
        <template #default="{ row }">
          <el-tag :type="actionTagType(row.action)" effect="light" size="small">{{ row.action }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="targetType" label="目标类型" width="140" />
      <el-table-column prop="targetId" label="目标 ID" width="110" />
      <el-table-column prop="detail" label="详情" min-width="240" show-overflow-tooltip />
    </el-table>

    <div class="foot-tip">
      · 所有写入 Dexie 表的重要操作都会自动记录（登录登出、创建、更新、删除、审核、导入同步等）<br>
      · 最多保留 5000 条，超出自动淘汰最旧记录
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { ElMessageBox, ElMessage } from 'element-plus'
import { Delete } from '@element-plus/icons-vue'
import { db } from '@/db'

const logs = ref([])
const loading = ref(false)
const filterActor = ref('')
const filterAction = ref('')
const filterTarget = ref('')
const filterRange = ref(null)

const visible = computed(() => {
  let arr = [...logs.value].reverse()
  if (filterActor.value) arr = arr.filter(l => (l.actor || '').includes(filterActor.value))
  if (filterAction.value) arr = arr.filter(l => (l.action || '').toUpperCase().includes(filterAction.value.toUpperCase()))
  if (filterTarget.value) arr = arr.filter(l =>
    (l.targetType || '').includes(filterTarget.value) || String(l.targetId || '').includes(filterTarget.value) ||
    (l.detail || '').includes(filterTarget.value))
  if (filterRange.value?.[0] && filterRange.value?.[1]) {
    const [a, b] = filterRange.value.map(d => new Date(d).getTime())
    arr = arr.filter(l => l.createdAt >= a && l.createdAt <= b)
  }
  return arr
})

function actionTagType(a) {
  if (/LOGIN|CONFIRM|APPROVE|CREATE|IMPORT|SYNC/i.test(a)) return 'success'
  if (/LOGOUT|REJECT|RESET|DELETE|CLEAR/i.test(a)) return 'danger'
  if (/UPDATE|EDIT|EXPORT|AUTO/i.test(a)) return 'warning'
  return 'info'
}
function formatTime(t) {
  const d = new Date(t)
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

async function load() {
  loading.value = true
  try {
    logs.value = await db.audit_logs.orderBy('createdAt').toArray()
  } finally { loading.value = false }
}

async function clearAll() {
  try {
    await ElMessageBox.confirm('确认清空全部审计日志？此操作不可恢复', '危险操作', { type: 'warning' })
    await db.audit_logs.clear()
    logs.value = []
    ElMessage.success('已清空')
  } catch { /* cancel */ }
}

onMounted(load)
const refreshTimer = setInterval(load, 8000)
</script>

<style scoped>
.page-container { padding: 20px 24px; }
.page-header { margin-bottom: 16px; }
.page-title { font-size: 20px; font-weight: 700; color: #111827; }
.page-sub { font-size: 13px; color: #6b7280; margin-top: 4px; }
.toolbar { display: flex; gap: 10px; margin-bottom: 14px; flex-wrap: wrap; }
.foot-tip { margin-top: 14px; color: #9ca3af; font-size: 12px; line-height: 1.8; }
</style>
