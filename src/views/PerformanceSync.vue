<template>
  <div class="page-container">
    <div class="page-header">
      <div class="page-title">学校绩效数据对接 · 管理员确认</div>
      <div class="page-subtitle">导入学校导出的 Excel → 自动归类 → 管理员逐条/批量确认 → 写入考核表</div>
    </div>

    <el-tabs v-model="activeTab">
      <!-- ================ Tab 1: 上传 + 批次列表 ================ -->
      <el-tab-pane label="导入批次" name="batches">
        <el-alert type="info" :closable="false" show-icon class="tip-alert">
          <div class="tip-list">
            <div>· 支持学校导出的 .xlsx / .xls / .csv / .json 文件</div>
            <div>· 首次使用请先点「初始化类别映射种子」，之后自动归类率可达 95%+</div>
            <div>· 导入后数据存于浏览器本地 IndexedDB，写入考核表前需管理员在「待确认数据」页确认</div>
          </div>
        </el-alert>

        <div class="toolbar">
          <el-upload :auto-upload="false" :show-file-list="false" accept=".xlsx,.xls,.csv,.json" :on-change="handleFile">
            <el-button type="primary" :icon="Upload" :loading="importing">上传学校绩效文件</el-button>
          </el-upload>
          <el-button :icon="RefreshRight" @click="refreshBatches">刷新列表</el-button>
          <el-button :icon="Plus" @click="handleSeedMappings" :loading="seeding">初始化类别映射种子</el-button>
          <span class="toolbar-hint">文件仅含：教师工号、姓名、项目类别、项目名称、日期、分数、审批状态 即可自动识别</span>
        </div>

        <el-empty v-if="!batches.length" description="尚无导入批次，请上传学校绩效文件" />

        <el-table v-else :data="batches" border size="small">
          <el-table-column label="批次 ID" prop="id" width="80" />
          <el-table-column label="文件名" prop="fileName" min-width="240" show-overflow-tooltip />
          <el-table-column label="创建时间" width="170">
            <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
          </el-table-column>
          <el-table-column label="原始" width="70" align="center">
            <template #default="{ row }">{{ row.totalCount }}</template>
          </el-table-column>
          <el-table-column label="已接收" width="80" align="center">
            <template #default="{ row }">
              <span class="ok">{{ row.acceptedCount }}</span>
            </template>
          </el-table-column>
          <el-table-column label="驳回/无效" width="110" align="center">
            <template #default="{ row }">
              <span v-if="row.rejectedCount" class="danger">{{ row.rejectedCount }}</span>
              <span v-else class="muted">0</span>
              <span v-if="row.invalidCount" class="danger"> / {{ row.invalidCount }}</span>
            </template>
          </el-table-column>
          <el-table-column label="状态" width="110" align="center">
            <template #default="{ row }">
              <el-tag :type="batchStatusTag(row.status)" size="small">{{ batchStatusLabel(row.status) }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="160" align="center">
            <template #default="{ row }">
              <el-button link type="primary" size="small" @click="openBatch(row.id)">查看并确认</el-button>
              <el-button link type="danger" size="small" @click="removeBatch(row.id)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <!-- ================ Tab 2: 待确认列表 ================ -->
      <el-tab-pane label="待确认数据" name="confirm">
        <div v-if="!currentBatchId" class="empty-wrapper">
          <el-empty description="请在上方「导入批次」页面选择一个批次">
            <el-button type="primary" @click="activeTab = 'batches'">去选择批次</el-button>
          </el-empty>
        </div>

        <template v-else>
          <div class="batch-header">
            <div class="batch-info">
              <el-tag size="small" type="info">批次 #{{ currentBatchId }}</el-tag>
              <span class="batch-file">{{ currentBatch?.fileName }}</span>
              <span class="batch-meta">创建于 {{ formatTime(currentBatch?.createdAt) }}</span>
            </div>
            <div class="batch-actions">
              <el-button :icon="ArrowLeft" @click="currentBatchId = null; refreshBatches()">返回批次列表</el-button>
              <el-button :icon="RefreshRight" @click="reloadPending">刷新</el-button>
            </div>
          </div>

          <div class="decision-tabs">
            <el-radio-group v-model="decisionFilter" size="small">
              <el-radio-button label="pending">待确认（{{ counts.pending }}）</el-radio-button>
              <el-radio-button label="confirm">已确认（{{ counts.confirm }}）</el-radio-button>
              <el-radio-button label="reject">已驳回（{{ counts.reject }}）</el-radio-button>
              <el-radio-button label="all">全部（{{ counts.total }}）</el-radio-button>
            </el-radio-group>
            <div class="decision-batch-ops">
              <el-button size="small" :icon="Check" type="success" :disabled="!filteredRows.length" @click="batchConfirm">批量确认</el-button>
              <el-button size="small" :icon="Close" type="danger" :disabled="!filteredRows.length" @click="batchReject">批量驳回</el-button>
              <el-button size="small" :icon="Promotion" type="primary" :disabled="!counts.confirm" :loading="committing" @click="handleCommit">
                写入考核表（{{ counts.confirm }} 条已确认）
              </el-button>
            </div>
          </div>

          <el-table
            ref="tableRef"
            :data="filteredRows"
            border size="small" height="460"
            @selection-change="onSelectionChange"
          >
            <el-table-column type="selection" width="40" />
            <el-table-column label="教师" width="150">
              <template #default="{ row }">
                <el-input size="small" v-model="row.teacherName" @change="patchRow(row.id, { teacherName: row.teacherName })">
                  <template #append>
                    <span style="padding: 0 6px; font-size: 11px; color:#909399">{{ row.teacherCode }}</span>
                  </template>
                </el-input>
              </template>
            </el-table-column>
            <el-table-column label="年度" width="80" align="center">
              <template #default="{ row }">
                <el-input-number size="small" v-model="row.year" :min="2020" :max="2030" controls-position="right" @change="patchRow(row.id, { year: row.year })"/>
              </template>
            </el-table-column>
            <el-table-column prop="rawCategory" label="原始类别" width="180" show-overflow-tooltip />
            <el-table-column prop="itemName" label="项目名称" min-width="220" show-overflow-tooltip />
            <el-table-column label="归类维度" width="160">
              <template #default="{ row }">
                <el-select :model-value="row.dimension" size="small" clearable placeholder="待确认" @change="v => onDimensionChange(row, v)">
                  <el-option v-for="dim in dimensions" :key="dim" :label="dim" :value="dim" />
                </el-select>
              </template>
            </el-table-column>
            <el-table-column label="匹配方式" width="100" align="center">
              <template #default="{ row }">
                <el-tag :type="matchTagType(row.matchType)" size="small">{{ matchLabel(row.matchType) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="得分" width="90" align="center">
              <template #default="{ row }">
                <el-input-number size="small" v-model="row.score" :precision="1" :step="0.5" controls-position="right" @change="patchRow(row.id, { score: row.score })"/>
              </template>
            </el-table-column>
            <el-table-column prop="auditStatus" label="状态" width="100" align="center">
              <template #default="{ row }">
                <span v-if="row.auditStatus === '学校驳回'" class="danger">{{ row.auditStatus }}</span>
                <span v-else>{{ row.auditStatus || '已通过' }}</span>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="180" fixed="right">
              <template #default="{ row }">
                <el-button link type="success" size="small" @click="decide(row, 'confirm')" :disabled="!row.dimension">确认</el-button>
                <el-button link type="danger" size="small" @click="decide(row, 'reject')">驳回</el-button>
                <el-button link size="small" @click="decide(row, 'pending')">还原</el-button>
              </template>
            </el-table-column>
          </el-table>

          <div class="hint-bar">
            提示：无维度的记录会阻塞"确认"操作。若同一类别值有大量待确认项，可切到「类别映射」Tab 添加一条映射，再回到本页点「刷新」即可批量自动匹配。
          </div>
        </template>
      </el-tab-pane>

      <!-- ================ Tab 3: 类别映射 ================ -->
      <el-tab-pane label="类别映射配置" name="mapping">
        <div class="mapping-tip">
          学校类别值（如"精品资源共享课程建设"）→ 本系统七维度（如"课程与教学改革"）。添加映射后，同一类别值的新导入数据将自动精确匹配，历史待确认记录也会批量更新。
        </div>
        <el-row :gutter="16">
          <el-col :span="14">
            <div class="panel">
              <div class="panel-title">已配置映射（{{ mappingList.length }}）</div>
              <el-table :data="mappingList" size="small" border max-height="460">
                <el-table-column prop="rawValue" label="学校类别值" min-width="220" show-overflow-tooltip />
                <el-table-column label="归类维度" width="200">
                  <template #default="{ row }">
                    <el-select :model-value="row.dimension" size="small" @change="value => updateMapping(row, value)">
                      <el-option v-for="dim in dimensions" :key="dim" :label="dim" :value="dim" />
                    </el-select>
                  </template>
                </el-table-column>
                <el-table-column label="操作" width="80" align="center">
                  <template #default="{ row }">
                    <el-button link type="danger" :icon="Delete" @click="removeMapping(row)" />
                  </template>
                </el-table-column>
              </el-table>
            </div>
          </el-col>
          <el-col :span="10">
            <div class="panel">
              <div class="panel-title">新增映射</div>
              <el-form label-width="86px" label-position="top">
                <el-form-item label="学校类别值">
                  <el-input v-model="newMapping.rawValue" placeholder="如：精品资源共享课程建设" />
                </el-form-item>
                <el-form-item label="归类维度">
                  <el-select v-model="newMapping.dimension" placeholder="选择维度" style="width: 100%">
                    <el-option v-for="dim in dimensions" :key="dim" :label="dim" :value="dim" />
                  </el-select>
                </el-form-item>
                <el-button type="primary" :icon="Plus" @click="addMapping">添加映射</el-button>
              </el-form>
            </div>
          </el-col>
        </el-row>
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, h, nextTick } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Upload, RefreshRight, Check, Delete, Plus, Close, ArrowLeft, Promotion } from '@element-plus/icons-vue'
import * as XLSX from 'xlsx'
import { db, DIMENSIONS } from '@/db'
import { useDataStore } from '@/stores/data'
import {
  createImportBatch,
  listBatches,
  listPendingRecords,
  countByDecision,
  updatePendingRecord,
  bulkSetDecision,
  commitConfirmed,
  seedDefaultMappings,
  loadMappings,
  normalizeCategory,
  parseSchoolRows
} from '@/services/perfSync'

const dataStore = useDataStore()
const dimensions = DIMENSIONS
const activeTab = ref('batches')
const importing = ref(false)
const seeding = ref(false)
const committing = ref(false)

const batches = ref([])
const currentBatchId = ref(null)
const currentBatch = computed(() => batches.value.find(b => b.id === currentBatchId.value))
const counts = ref({ total: 0, pending: 0, confirm: 0, reject: 0, skip: 0 })
const decisionFilter = ref('pending')
const pendingRows = ref([])
const selectedIds = ref([])
const tableRef = ref(null)

const mappingList = ref([])
const mappingMap = ref({})
const newMapping = reactive({ rawValue: '', dimension: '' })

const filteredRows = computed(() => {
  if (decisionFilter.value === 'all') return pendingRows.value
  return pendingRows.value.filter(r => r.decision === decisionFilter.value)
})

function matchLabel(type) {
  return { exact: '精确匹配', keyword: '关键词', manual: '人工', pending: '待确认' }[type] || '待确认'
}
function matchTagType(type) {
  return { exact: 'success', keyword: 'warning', manual: 'primary', pending: 'danger' }[type] || 'danger'
}
function batchStatusLabel(s) {
  return { pending: '待处理', partial: '部分确认', confirmed: '已写入', committed: '已写入' }[s] || s
}
function batchStatusTag(s) {
  return { pending: 'warning', partial: '', confirmed: 'success', committed: 'success' }[s] || 'info'
}
function formatTime(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

async function refreshBatches() { batches.value = await listBatches() }

async function removeBatch(id) {
  await ElMessageBox.confirm('删除该导入批次及其所有待确认记录？已写入考核表的数据不会被回滚。', '确认删除', { type: 'warning' })
  await db.transaction('rw', db.importBatches, db.pendingRecords, async () => {
    await db.pendingRecords.where('batchId').equals(id).delete()
    await db.importBatches.delete(id)
  })
  if (currentBatchId.value === id) currentBatchId.value = null
  await refreshBatches()
  ElMessage.success('已删除')
}

async function openBatch(id) {
  currentBatchId.value = id
  activeTab.value = 'confirm'
  await reloadPending()
}

async function reloadPending() {
  if (!currentBatchId.value) return
  pendingRows.value = await listPendingRecords(currentBatchId.value, null)
  counts.value = await countByDecision(currentBatchId.value)
  await refreshBatches()
}

function readRowsFromWorkbook(workbook) {
  const sheet = workbook.Sheets[workbook.SheetNames[0]]
  const direct = XLSX.utils.sheet_to_json(sheet, { defval: '' })
  if (direct.length) return direct
  const aoa = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' })
  const headerIndex = aoa.findIndex(row =>
    row.some(cell => ['教工号', 'JGH', '姓名', 'XM', '工号'].includes(String(cell).trim().toUpperCase()))
  )
  if (headerIndex >= 0) {
    const headers = aoa[headerIndex].map(cell => String(cell).trim())
    return aoa.slice(headerIndex + 1).map(row => {
      const obj = {}
      headers.forEach((h, i) => { if (h) obj[h] = row[i] })
      return obj
    })
  }
  return direct
}

async function handleFile(uploadFile) {
  const file = uploadFile?.raw
  if (!file) return
  importing.value = true
  try {
    let rows = []
    if (/\.json$/i.test(file.name)) {
      const text = await file.text()
      const data = JSON.parse(text)
      rows = Array.isArray(data) ? data : (data.records || data.data || data.items || [])
    } else {
      const buffer = await file.arrayBuffer()
      const workbook = XLSX.read(buffer, { type: 'array' })
      rows = readRowsFromWorkbook(workbook)
    }
    if (!rows.length) throw new Error('文件中没有可解析的数据行')

    await refreshMappings()
    const { batchId, parsed } = await createImportBatch(file.name, rows, mappingMap.value)
    await refreshBatches()

    let msg = `已创建批次 #${batchId}：接收 ${parsed.records.length} 条`
    if (parsed.skipped.rejected) msg += `（驳回 ${parsed.skipped.rejected}）`
    if (parsed.skipped.invalid) msg += `（无效 ${parsed.skipped.invalid}）`
    if (parsed.skipped.missingYear) msg += `（无年份 ${parsed.skipped.missingYear}）`
    const autoConfirmed = parsed.records.filter(r => r.matchType === 'exact').length
    msg += `，自动精确匹配 ${autoConfirmed} 条`
    ElMessage.success(msg)

    currentBatchId.value = batchId
    await reloadPending()
    activeTab.value = 'confirm'
  } catch (error) {
    ElMessage.error('导入失败：' + error.message)
  } finally { importing.value = false }
}

async function handleSeedMappings() {
  seeding.value = true
  try {
    const added = await seedDefaultMappings()
    await refreshMappings()
    ElMessage.success(added ? `已写入 ${added} 条默认类别映射` : '默认类别映射已存在，无需重复初始化')
  } finally { seeding.value = false }
}

function onSelectionChange(rows) { selectedIds.value = rows.map(r => r.id) }
async function patchRow(id, patch) { await updatePendingRecord(id, patch) }

async function onDimensionChange(row, value) {
  const dimension = value || ''
  const matchType = dimension ? (row.matchType === 'exact' ? 'exact' : 'manual') : 'pending'
  await updatePendingRecord(row.id, { dimension, matchType, confirmed: !!dimension })
}

async function decide(row, decision) {
  if (decision === 'confirm' && !row.dimension) {
    ElMessage.warning('请先选择归类维度')
    return
  }
  await updatePendingRecord(row.id, { decision })
  await reloadPending()
  await nextTick()
  tableRef.value?.clearSelection()
}

async function batchConfirm() {
  if (!selectedIds.value.length) { ElMessage.warning('请先在当前表格勾选记录'); return }
  const withoutDim = pendingRows.value.filter(r => selectedIds.value.includes(r.id) && !r.dimension)
  if (withoutDim.length) {
    await ElMessageBox.confirm(`选中项中有 ${withoutDim.length} 条尚未归类维度，这些会被跳过。继续执行？`, '提示', { type: 'warning' })
  }
  const validIds = selectedIds.value.filter(id => {
    const r = pendingRows.value.find(x => x.id === id)
    return r?.dimension
  })
  if (!validIds.length) { ElMessage.warning('选中项中没有可确认的记录（都缺少维度）'); return }
  await bulkSetDecision(currentBatchId.value, 'confirm', validIds)
  await reloadPending()
  await nextTick()
  tableRef.value?.clearSelection()
  ElMessage.success(`已确认 ${validIds.length} 条`)
}

async function batchReject() {
  if (!selectedIds.value.length) { ElMessage.warning('请先在当前表格勾选记录'); return }
  await ElMessageBox.confirm(`确定驳回选中的 ${selectedIds.value.length} 条记录？`, '确认驳回', { type: 'warning' })
  await bulkSetDecision(currentBatchId.value, 'reject', selectedIds.value)
  await reloadPending()
  await nextTick()
  tableRef.value?.clearSelection()
  ElMessage.success('已驳回')
}

async function handleCommit() {
  if (!counts.value.confirm) { ElMessage.warning('暂无已确认记录'); return }

  const teachers = dataStore.teachers
  const plans = dataStore.plans
  const years = Array.from(new Set(pendingRows.value.filter(r => r.decision === 'confirm' && r.dimension).map(r => r.year || new Date().getFullYear())))
  const rows = []
  let unmatched = 0
  for (const year of years) {
    const yearRecords = pendingRows.value.filter(r => r.decision === 'confirm' && r.dimension && (r.year || new Date().getFullYear()) === year)
    const buckets = new Map()
    for (const rec of yearRecords) {
      const teacher = rec.teacherCode
        ? teachers.find(t => t.code && String(t.code) === String(rec.teacherCode))
        : teachers.find(t => t.name === rec.teacherName)
      if (!teacher) { unmatched++; continue }
      const key = `${teacher.id}|${year}|${rec.dimension}`
      if (!buckets.has(key)) buckets.set(key, { teacher, dimension: rec.dimension, year, score: 0 })
      buckets.get(key).score += rec.score || 0
    }
    for (const [, b] of buckets) rows.push(`${b.teacher.name} · ${b.dimension}：${Math.round(b.score*10)/10} 分（${year}）`)
  }

  await ElMessageBox.confirm(
    h('div', { class: 'confirm-body' }, [
      h('p', null, `将 ${counts.value.confirm} 条已确认记录写入考核表，汇总预览：`),
      h('pre', { class: 'confirm-detail' }, rows.join('\n').slice(0, 1200) || '（无数据）'),
      unmatched ? h('p', { class: 'confirm-warn' }, `⚠ 其中 ${unmatched} 条未能匹配到教师，将被跳过`) : null,
    ].filter(Boolean)),
    '执行写入',
    { confirmButtonText: '确认写入', cancelButtonText: '取消', type: 'warning' }
  )

  committing.value = true
  try {
    const result = await commitConfirmed(currentBatchId.value, { teachers: dataStore.teachers, plans: dataStore.plans })
    await dataStore.loadAssessments()
    await reloadPending()
    ElMessage.success(`已写入 ${result.written} 条，影响 ${result.years?.length || 0} 个年度`)
  } catch (error) {
    ElMessage.error('写入失败：' + error.message)
  } finally { committing.value = false }
}

async function refreshMappings() {
  const { list, map } = await loadMappings()
  mappingList.value = list
  mappingMap.value = map
}

async function addMapping() {
  const rawValue = newMapping.rawValue.trim()
  if (!rawValue || !newMapping.dimension) { ElMessage.warning('请填写学校类别值并选择归类维度'); return }
  if (mappingList.value.find(m => normalizeCategory(m.rawValue) === normalizeCategory(rawValue))) {
    ElMessage.warning('该类别值已存在映射'); return
  }
  const dimension = newMapping.dimension
  await db.perfMappings.add({ rawValue, dimension })
  newMapping.rawValue = ''
  newMapping.dimension = ''
  await refreshMappings()
  if (currentBatchId.value) {
    const batchRows = await listPendingRecords(currentBatchId.value, null)
    let changed = 0
    for (const r of batchRows) {
      if (normalizeCategory(r.rawCategory) === normalizeCategory(rawValue) && !r.dimension) {
        await updatePendingRecord(r.id, { dimension, matchType: 'exact', confirmed: true })
        changed++
      }
    }
    if (changed) {
      ElMessage.success(`已添加映射，当前批次 ${changed} 条记录已自动归类`)
      await reloadPending()
      return
    }
  }
  ElMessage.success('已添加映射')
}

async function updateMapping(row, value) {
  await db.perfMappings.update(row.id, { dimension: value })
  await refreshMappings()
  ElMessage.success('已更新')
}

async function removeMapping(row) {
  await db.perfMappings.delete(row.id)
  await refreshMappings()
  ElMessage.success('已删除')
}

onMounted(async () => {
  await refreshMappings()
  await refreshBatches()
})
</script>

<style scoped>
.page-container { padding: 20px 24px 32px; }
.page-header { margin-bottom: 16px; }
.page-title { font-size: 20px; font-weight: 600; color: #303133; }
.page-subtitle { margin-top: 4px; font-size: 13px; color: #909399; }
.tip-alert { margin-bottom: 14px; }
.tip-list { font-size: 12.5px; line-height: 1.9; color: #606266; }
.toolbar { display: flex; align-items: center; gap: 12px; margin-bottom: 16px; flex-wrap: wrap; }
.toolbar-hint { font-size: 12px; color: #909399; }

.empty-wrapper { padding: 40px 0; }

.batch-header {
  display: flex; justify-content: space-between; align-items: center;
  background: #f4f8ff; border: 1px solid #dbe7ff; border-radius: 6px;
  padding: 10px 14px; margin-bottom: 14px;
}
.batch-info { display: flex; align-items: center; gap: 12px; font-size: 13px; }
.batch-file { font-weight: 600; color: #303133; }
.batch-meta { color: #909399; }
.batch-actions { display: flex; gap: 8px; }

.decision-tabs {
  display: flex; justify-content: space-between; align-items: center;
  margin-bottom: 12px; flex-wrap: wrap; gap: 10px;
}
.decision-batch-ops { display: flex; gap: 8px; }

.ok { color: #67c23a; }
.danger { color: #f56c6c; }
.muted { color: #c0c4cc; }

.hint-bar {
  margin-top: 10px; font-size: 12px; color: #909399;
  background: #f9fafc; border-left: 3px solid #dcdfe6; padding: 8px 12px; border-radius: 0 4px 4px 0;
}

.mapping-tip {
  font-size: 13px; color: #606266; line-height: 1.8;
  background: #f4f8ff; border-left: 3px solid #409eff;
  padding: 10px 14px; margin-bottom: 16px;
}
.panel {
  background: #fff; border-radius: 8px; padding: 18px 20px;
  box-shadow: 0 2px 8px rgba(0,0,0,0.06);
}
.panel-title { font-size: 14px; font-weight: 600; color: #303133; margin-bottom: 12px; }
</style>

<style>
.confirm-body { font-size: 13px; line-height: 1.8; }
.confirm-detail {
  background: #f7f8fa; border: 1px solid #ebeef5; border-radius: 4px;
  padding: 8px 10px; max-height: 220px; overflow: auto;
  font-size: 12px; white-space: pre-wrap; margin: 8px 0;
}
.confirm-warn { color: #e6a23c; margin: 6px 0 0; }
</style>
