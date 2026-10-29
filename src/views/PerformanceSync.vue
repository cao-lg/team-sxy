<template>
  <div class="page-container">
    <div class="page-header">
      <div class="page-title">学校绩效系统对接</div>
      <div class="page-subtitle">按学校现有字段适配 → 七维度归类 → 写入年度考核表</div>
    </div>

    <el-tabs v-model="activeTab">
      <!-- ================= 同步与归类 ================= -->
      <el-tab-pane label="数据同步与归类" name="sync">
        <el-alert type="info" :closable="false" show-icon title="仅使用学校现有字段的适配规则" class="tip-alert">
          <div class="tip-list">
            <div>· 教师归属：教工号（JGH），缺失时按姓名匹配</div>
            <div>· 类别：按 分类 → 类型 → 项目类别 → 教材/赛事/培训类别 依次取第一个非空值</div>
            <div>· 项目名称：按 项目名称 → 赛项名称 → 赛事名称 → 竞赛名字 → 标题 等字段回退</div>
            <div>· 同步方式：按年度全量覆盖（以 ID 去重），不依赖增量时间戳</div>
          </div>
        </el-alert>

        <div class="toolbar">
          <span class="toolbar-label">年度</span>
          <el-select v-model="year" style="width: 110px" @change="loadRecords">
            <el-option :label="2024" :value="2024" />
            <el-option :label="2025" :value="2025" />
            <el-option :label="2026" :value="2026" />
          </el-select>

          <el-upload
            :auto-upload="false"
            :show-file-list="false"
            accept=".xlsx,.xls,.csv,.json"
            :on-change="handleFile"
          >
            <el-button type="primary" :icon="Upload" :loading="importing">导入学校绩效文件</el-button>
          </el-upload>

          <el-button :icon="RefreshRight" :disabled="!records.length" :loading="reclassifying" @click="reclassify">
            重新自动归类
          </el-button>

          <el-button type="success" :icon="Check" :disabled="!records.length" :loading="writing" @click="handleWrite">
            写入年度考核表
          </el-button>

          <span class="toolbar-hint">支持 .xlsx / .xls / .csv / .json</span>
        </div>

        <el-row :gutter="16" class="stat-row">
          <el-col :span="6">
            <div class="stat-box">
              <div class="stat-value">{{ stats.total }}</div>
              <div class="stat-label">本年度记录</div>
            </div>
          </el-col>
          <el-col :span="6">
            <div class="stat-box">
              <div class="stat-value ok">{{ stats.exact }}</div>
              <div class="stat-label">精确匹配</div>
            </div>
          </el-col>
          <el-col :span="6">
            <div class="stat-box">
              <div class="stat-value warn">{{ stats.keyword + stats.manual }}</div>
              <div class="stat-label">关键词 / 人工归类</div>
            </div>
          </el-col>
          <el-col :span="6">
            <div class="stat-box">
              <div class="stat-value danger">{{ stats.pending }}</div>
              <div class="stat-label">待确认</div>
            </div>
          </el-col>
        </el-row>

        <el-empty v-if="!records.length" description="尚未导入数据，请先导入学校绩效文件" />

        <el-table v-else :data="records" height="460" border size="small" class="data-table">
          <el-table-column label="教师" width="130">
            <template #default="{ row }">
              <div class="teacher-cell">{{ row.teacherName || '—' }}</div>
              <div class="code-cell">{{ row.teacherCode || '无工号' }}</div>
            </template>
          </el-table-column>
          <el-table-column prop="rawCategory" label="原始类别" width="140" show-overflow-tooltip />
          <el-table-column prop="itemName" label="项目名称" min-width="180" show-overflow-tooltip />
          <el-table-column prop="description" label="描述" min-width="180" show-overflow-tooltip />
          <el-table-column prop="score" label="得分" width="80" align="center" />
          <el-table-column label="归类维度" width="180">
            <template #default="{ row }">
              <el-select
                :model-value="row.dimension"
                placeholder="待确认"
                size="small"
                clearable
                @change="value => changeDimension(row, value)"
              >
                <el-option v-for="dim in dimensions" :key="dim" :label="dim" :value="dim" />
              </el-select>
            </template>
          </el-table-column>
          <el-table-column label="匹配方式" width="100" align="center">
            <template #default="{ row }">
              <el-tag :type="matchTagType(row.matchType)" size="small">{{ matchLabel(row.matchType) }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column prop="auditStatus" label="审批状态" width="100" align="center">
            <template #default="{ row }">
              <span>{{ row.auditStatus || '未标注' }}</span>
            </template>
          </el-table-column>
          <el-table-column label="佐证" width="70" align="center">
            <template #default="{ row }">
              <el-icon v-if="row.evidence" color="#67c23a"><Paperclip /></el-icon>
              <span v-else class="muted">—</span>
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <!-- ================= 类别映射 ================= -->
      <el-tab-pane label="类别映射配置" name="mapping">
        <div class="mapping-tip">
          学校分类字段的取值（如“教学建设与改革”“技能竞赛获奖”）在此一次性映射到七个考核维度。配置后，同一类别值将走精确匹配，不再需要人工确认。
        </div>

        <el-row :gutter="16">
          <el-col :span="14">
            <div class="panel">
              <div class="panel-title">已配置映射（{{ mappingList.length }}）</div>
              <el-table :data="mappingList" size="small" border max-height="420">
                <el-table-column prop="rawValue" label="学校类别值" min-width="180" show-overflow-tooltip />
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
                  <el-input v-model="newMapping.rawValue" placeholder="如：教学建设与改革" />
                </el-form-item>
                <el-form-item label="归类维度">
                  <el-select v-model="newMapping.dimension" placeholder="选择维度" style="width: 100%">
                    <el-option v-for="dim in dimensions" :key="dim" :label="dim" :value="dim" />
                  </el-select>
                </el-form-item>
                <el-button type="primary" :icon="Plus" @click="addMapping">添加映射</el-button>
              </el-form>

              <div class="panel-title" style="margin-top: 22px">待确认类别（来自已导入数据）</div>
              <el-empty v-if="!pendingCategories.length" description="暂无待确认类别" :image-size="60" />
              <div v-for="item in pendingCategories" :key="item" class="pending-item">
                <span class="pending-name" :title="item">{{ item }}</span>
                <el-select v-model="pendingTarget[item]" size="small" placeholder="选择维度" style="width: 130px">
                  <el-option v-for="dim in dimensions" :key="dim" :label="dim" :value="dim" />
                </el-select>
                <el-button link type="primary" @click="savePending(item)">保存</el-button>
              </div>
            </div>
          </el-col>
        </el-row>
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, h } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Upload, RefreshRight, Check, Delete, Plus, Paperclip } from '@element-plus/icons-vue'
import * as XLSX from 'xlsx'
import { db, DIMENSIONS } from '@/db'
import { useDataStore } from '@/stores/data'
import {
  parseSchoolRows,
  syncYear,
  loadMappings,
  matchDimension,
  aggregateRecords,
  writeToAssessments,
  summarize,
  normalizeCategory
} from '@/services/perfSync'

const dataStore = useDataStore()

const activeTab = ref('sync')
const year = ref(2025)
const records = ref([])
const mappingList = ref([])
const mappingMap = ref({})
const dimensions = DIMENSIONS

const importing = ref(false)
const reclassifying = ref(false)
const writing = ref(false)

const newMapping = reactive({ rawValue: '', dimension: '' })
const pendingTarget = reactive({})

const stats = computed(() => summarize(records.value))

const pendingCategories = computed(() => {
  const set = new Set()
  records.value.forEach(item => {
    if (!item.dimension && item.rawCategory) set.add(item.rawCategory)
  })
  return Array.from(set)
})

function matchLabel(type) {
  return { exact: '精确匹配', keyword: '关键词', manual: '人工', pending: '待确认' }[type] || '待确认'
}

function matchTagType(type) {
  return { exact: 'success', keyword: 'warning', manual: 'primary', pending: 'danger' }[type] || 'danger'
}

async function loadRecords() {
  records.value = await db.perfRecords.where('year').equals(year.value).toArray()
  records.value.sort((a, b) => String(a.teacherName).localeCompare(String(b.teacherName)))
}

async function refreshMappings() {
  const { list, map } = await loadMappings()
  mappingList.value = list
  mappingMap.value = map
}

/* ---------------- 导入 ---------------- */

function readRowsFromWorkbook(workbook) {
  const sheet = workbook.Sheets[workbook.SheetNames[0]]
  const direct = XLSX.utils.sheet_to_json(sheet, { defval: '' })
  if (direct.length) return direct

  const aoa = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' })
  const headerIndex = aoa.findIndex(row =>
    row.some(cell => ['教工号', 'JGH', '姓名', 'XM'].includes(String(cell).trim().toUpperCase()))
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
    const { records: parsed, skipped } = parseSchoolRows(rows, mappingMap.value)

    // 年份纠正：文件中年度与选择的年度不一致时，以选择的年度为准
    parsed.forEach(item => { item.year = year.value })

    const count = await syncYear(year.value, parsed)
    await loadRecords()
    await autoBindCodes()

    let message = `已导入 ${count} 条记录`
    if (skipped.rejected) message += `，已排除驳回/撤销 ${skipped.rejected} 条`
    if (skipped.invalid) message += `，跳过无教师信息 ${skipped.invalid} 条`
    const pending = parsed.filter(item => !item.dimension).length
    if (pending) message += `，其中 ${pending} 条待确认`
    ElMessage.success(message)
  } catch (error) {
    ElMessage.error('导入失败：' + error.message)
  } finally {
    importing.value = false
  }
}

/** 姓名匹配成功且教师无工号时，自动回填工号 */
async function autoBindCodes() {
  const teachers = await db.teachers.toArray()
  let bound = 0
  for (const record of records.value) {
    if (!record.teacherCode) continue
    const teacher = teachers.find(t => t.name === record.teacherName && !t.code)
    if (teacher) {
      await db.teachers.update(teacher.id, { code: record.teacherCode })
      teacher.code = record.teacherCode
      bound++
    }
  }
  if (bound) {
    await dataStore.loadTeachers()
    ElMessage.info(`已为 ${bound} 位教师回填工号`)
  }
}

/* ---------------- 归类 ---------------- */

async function reclassify() {
  reclassifying.value = true
  try {
    await refreshMappings()
    const list = records.value.map(item => ({ ...item }))
    let changed = 0
    for (const record of list) {
      if (record.matchType === 'manual' || record.confirmed) continue
      const matched = matchDimension(record, mappingMap.value)
      if (matched.dimension !== record.dimension || matched.matchType !== record.matchType) changed++
      record.dimension = matched.dimension
      record.matchType = matched.matchType
    }
    for (const record of list) {
      if (record.id) await db.perfRecords.update(record.id, {
        dimension: record.dimension,
        matchType: record.matchType,
        confirmed: record.confirmed
      })
    }
    await loadRecords()
    ElMessage.success(changed ? `重新归类完成，${changed} 条结果有变化` : '重新归类完成，结果无变化')
  } catch (error) {
    ElMessage.error('归类失败：' + error.message)
  } finally {
    reclassifying.value = false
  }
}

async function changeDimension(row, value) {
  const dimension = value || ''
  await db.perfRecords.update(row.id, {
    dimension,
    matchType: dimension ? 'manual' : 'pending',
    confirmed: !!dimension
  })
  await loadRecords()
}

/* ---------------- 映射配置 ---------------- */

async function addMapping() {
  const rawValue = newMapping.rawValue.trim()
  if (!rawValue || !newMapping.dimension) {
    ElMessage.warning('请填写学校类别值并选择归类维度')
    return
  }
  const exists = mappingList.value.find(item => normalizeCategory(item.rawValue) === normalizeCategory(rawValue))
  if (exists) {
    ElMessage.warning('该类别值已存在映射')
    return
  }
  const dimension = newMapping.dimension
  await db.perfMappings.add({ rawValue, dimension })
  newMapping.rawValue = ''
  newMapping.dimension = ''
  await refreshMappings()
  await applyMappingToRecords(rawValue, dimension)
  ElMessage.success('映射已添加')
}

async function updateMapping(row, value) {
  await db.perfMappings.update(row.id, { dimension: value })
  await refreshMappings()
  await applyMappingToRecords(row.rawValue, value)
}

async function removeMapping(row) {
  await db.perfMappings.delete(row.id)
  await refreshMappings()
  ElMessage.success('映射已删除')
}

async function savePending(category) {
  const dimension = pendingTarget[category]
  if (!dimension) {
    ElMessage.warning('请选择归类维度')
    return
  }
  newMapping.rawValue = category
  newMapping.dimension = dimension
  await addMapping()
  delete pendingTarget[category]
}

/** 映射变化后，将已导入数据中相同类别值的记录同步更新 */
async function applyMappingToRecords(rawValue, dimension) {
  const target = normalizeCategory(rawValue)
  const affected = records.value.filter(item =>
    normalizeCategory(item.rawCategory) === target && item.matchType !== 'manual'
  )
  for (const item of affected) {
    await db.perfRecords.update(item.id, { dimension, matchType: 'exact', confirmed: true })
  }
  if (affected.length) await loadRecords()
}

/* ---------------- 写入考核表 ---------------- */

async function handleWrite() {
  const { rows, unmatched, pending } = aggregateRecords(records.value, {
    teachers: await db.teachers.toArray(),
    plans: await db.plans.toArray(),
    year: year.value
  })

  if (!rows.length) {
    ElMessage.warning(pending.length
      ? `暂无可写入数据，${pending.length} 条记录待确认归类`
      : '暂无可写入数据，请检查教师是否匹配')
    return
  }

  const detail = rows.map(row =>
    `${row.teacherName} · ${row.dimension}：${row.score} 分 / 目标 ${row.expectedTarget}（完成率 ${row.completionRate}%）`
  ).join('\n')

  await ElMessageBox.confirm(
    h('div', { class: 'confirm-body' }, [
      h('p', null, `将按 教师 + 年度 + 维度 汇总，写入/更新 ${rows.length} 条考核记录：`),
      h('pre', { class: 'confirm-detail' }, detail.slice(0, 1200)),
      pending.length ? h('p', { class: 'confirm-warn' }, `另有 ${pending.length} 条待确认记录不参与汇总。`) : null,
      unmatched.length ? h('p', { class: 'confirm-warn' }, `另有 ${unmatched.length} 条记录未能匹配到教师。`) : null
    ].filter(Boolean)),
    `${year.value} 年度考核汇总`,
    { confirmButtonText: '确认写入', cancelButtonText: '取消', type: 'warning' }
  )

  writing.value = true
  try {
    const result = await writeToAssessments(rows)
    await dataStore.loadAssessments()
    ElMessage.success(`写入完成：新增 ${result.added} 条，更新 ${result.updated} 条`)
  } catch (error) {
    ElMessage.error('写入失败：' + error.message)
  } finally {
    writing.value = false
  }
}

onMounted(async () => {
  await refreshMappings()
  await loadRecords()
})
</script>

<style scoped>
.page-container {
  padding: 20px 24px 32px;
}

.page-header {
  margin-bottom: 16px;
}

.page-title {
  font-size: 20px;
  font-weight: 600;
  color: #303133;
}

.page-subtitle {
  margin-top: 4px;
  font-size: 13px;
  color: #909399;
}

.tip-alert {
  margin-bottom: 14px;
}

.tip-list {
  font-size: 12.5px;
  line-height: 1.9;
  color: #606266;
}

.toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
  flex-wrap: wrap;
}

.toolbar-label {
  font-size: 14px;
  color: #606266;
}

.toolbar-hint {
  font-size: 12px;
  color: #909399;
}

.stat-row {
  margin-bottom: 16px;
}

.stat-box {
  background: #fff;
  border-radius: 8px;
  padding: 16px 20px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);
}

.stat-value {
  font-size: 24px;
  font-weight: 700;
  color: #303133;
}

.stat-value.ok { color: #67c23a; }
.stat-value.warn { color: #e6a23c; }
.stat-value.danger { color: #f56c6c; }

.stat-label {
  margin-top: 4px;
  font-size: 12px;
  color: #909399;
}

.data-table {
  background: #fff;
  border-radius: 8px;
}

.teacher-cell {
  font-size: 13px;
  color: #303133;
}

.code-cell {
  font-size: 11px;
  color: #909399;
}

.muted {
  color: #c0c4cc;
}

.mapping-tip {
  font-size: 13px;
  color: #606266;
  line-height: 1.8;
  background: #f4f8ff;
  border-left: 3px solid #409eff;
  padding: 10px 14px;
  margin-bottom: 16px;
}

.panel {
  background: #fff;
  border-radius: 8px;
  padding: 18px 20px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.06);
}

.panel-title {
  font-size: 14px;
  font-weight: 600;
  color: #303133;
  margin-bottom: 12px;
}

.pending-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 0;
  border-bottom: 1px dashed #ebeef5;
}

.pending-name {
  flex: 1;
  font-size: 12.5px;
  color: #606266;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>

<style>
.confirm-body {
  font-size: 13px;
  line-height: 1.8;
}

.confirm-detail {
  background: #f7f8fa;
  border: 1px solid #ebeef5;
  border-radius: 4px;
  padding: 8px 10px;
  max-height: 220px;
  overflow: auto;
  font-size: 12px;
  white-space: pre-wrap;
  margin: 8px 0;
}

.confirm-warn {
  color: #e6a23c;
  margin: 6px 0 0;
}
</style>
