<template>
  <div class="page-container">
    <div class="page-header">
      <div class="page-title">年度考核表</div>
      <div class="header-actions">
        <el-radio-group v-model="viewMode" size="default">
          <el-radio-button value="summary">汇总视图</el-radio-button>
          <el-radio-button value="detail">明细视图</el-radio-button>
        </el-radio-group>
        <el-button type="primary" :icon="Plus" @click="handleAdd">新增考核记录</el-button>
        <el-button :icon="Download" @click="exportExcel">📊 导出 Excel 台账</el-button>
        <el-button :icon="Printer" plain @click="handlePrint">🖨 打印 / 另存为 PDF</el-button>
      </div>
    </div>

    <div class="filter-bar">
      <span class="filter-label">筛选条件：</span>
      <el-select v-model="filterYear" placeholder="选择年度" style="width: 120px" @change="loadData">
        <el-option :label="2024" :value="2024" />
        <el-option :label="2025" :value="2025" />
        <el-option :label="2026" :value="2026" />
      </el-select>
      <el-select v-model="filterTeacher" placeholder="选择教师" clearable style="width: 140px">
        <el-option
          v-for="t in teachers"
          :key="t.id"
          :label="t.name"
          :value="t.name"
        />
      </el-select>
      <el-button type="primary" plain :icon="Search" @click="loadData">查询</el-button>
      <el-button :icon="Refresh" @click="handleReset">重置</el-button>
    </div>

    <!-- 汇总视图 -->
    <el-table
      v-if="viewMode === 'summary'"
      :data="summaryData"
      border
      stripe
      style="width: 100%"
      v-loading="loading"
      height="calc(100vh - 260px)"
    >
      <el-table-column prop="teacherName" label="姓名" width="90" align="center" fixed="left" />
      <el-table-column
        v-for="dim in DIMENSIONS"
        :key="dim"
        :label="dim"
        width="100"
        align="center"
        show-overflow-tooltip
      >
        <template #default="{ row }">
          <span :style="{ color: getScoreColor(row.dimScores[dim]) }">
            {{ row.dimScores[dim] || '-' }}
          </span>
        </template>
      </el-table-column>
      <el-table-column label="个人绩效分" width="110" align="center">
        <template #default="{ row }">
          <el-tag :type="getPerfTagType(row.personalPerfScore)" size="small">
            {{ row.personalPerfScore || '-' }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="团队贡献分" width="110" align="center">
        <template #default="{ row }">
          <span :style="{ color: getScoreColor(row.teamContribScore) }">
            {{ row.teamContribScore || '-' }}
          </span>
        </template>
      </el-table-column>
      <el-table-column label="总评分" width="100" align="center" fixed="right">
        <template #default="{ row }">
          <span class="total-score" :style="{ color: getScoreColor(row.overallTotal) }">
            {{ row.overallTotal }}
          </span>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="100" align="center" fixed="right">
        <template #default="{ row }">
          <el-button type="primary" link size="small" @click="viewDetail(row)">查看明细</el-button>
        </template>
      </el-table-column>
    </el-table>

    <!-- 明细视图 -->
    <el-table
      v-else
      :data="tableData"
      border
      stripe
      style="width: 100%"
      v-loading="loading"
      height="calc(100vh - 260px)"
    >
      <el-table-column prop="teacherName" label="姓名" width="90" align="center" fixed="left" />
      <el-table-column prop="year" label="年度" width="80" align="center" />
      <el-table-column prop="dimension" label="维度" width="110" align="center" />
      <el-table-column prop="expectedTarget" label="预期目标(分)" width="110" align="center" />
      <el-table-column label="实际完成绩效" min-width="200">
        <template #default="{ row }">
          <div class="actual-text">{{ row.actualText || row.actualAchievement }}</div>
        </template>
      </el-table-column>
      <el-table-column label="任务完成率(%)" width="120" align="center">
        <template #default="{ row }">
          <el-tag
            :type="getRateTagType(row.completionRate)"
            size="small"
          >
            {{ row.completionRate }}%
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="actualAchievement" label="维度得分" width="100" align="center" />
      <el-table-column label="操作" width="100" align="center" fixed="right">
        <template #default="{ row }">
          <el-button type="primary" link size="small" @click="handleEdit(row)">修改</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog
      v-model="dialogVisible"
      :title="dialogTitle"
      width="560px"
      @close="resetForm"
    >
      <el-form :model="form" :rules="rules" ref="formRef" label-width="130px">
        <el-form-item label="教师" prop="teacherId">
          <el-select v-model="form.teacherId" placeholder="请选择教师" style="width: 100%" @change="handleTeacherChange">
            <el-option
              v-for="t in teachers"
              :key="t.id"
              :label="t.name"
              :value="t.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="年度" prop="year">
          <el-select v-model="form.year" placeholder="请选择年度" style="width: 100%">
            <el-option :label="2024" :value="2024" />
            <el-option :label="2025" :value="2025" />
            <el-option :label="2026" :value="2026" />
          </el-select>
        </el-form-item>
        <el-form-item label="维度" prop="dimension">
          <el-select v-model="form.dimension" placeholder="请选择维度" style="width: 100%">
            <el-option
              v-for="d in DIMENSIONS"
              :key="d"
              :label="d"
              :value="d"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="预期目标分" prop="expectedTarget">
          <el-input-number v-model="form.expectedTarget" :min="0" :max="200" :precision="1" style="width: 100%" @change="recalculateFromRate" />
          <div class="form-tip">该维度的权重/满分值</div>
        </el-form-item>
        <el-form-item label="实际绩效描述" prop="actualText">
          <el-input
            v-model="form.actualText"
            type="textarea"
            :rows="3"
            placeholder="请输入实际完成绩效描述"
          />
        </el-form-item>
        <el-form-item label="任务完成率(%)" prop="completionRate">
          <el-input-number
            v-model="form.completionRate"
            :min="0"
            :max="200"
            style="width: 100%"
            @change="recalculateFromRate"
          />
        </el-form-item>
        <el-form-item label="维度实际得分" prop="actualAchievement">
          <el-input-number
            v-model="form.actualAchievement"
            :min="0"
            :max="200"
            :precision="1"
            style="width: 100%"
            @change="recalculate"
          />
          <div class="form-tip">= 预期目标分 × 完成率（线性计算）</div>
        </el-form-item>

        <el-divider content-position="left">年度汇总（自动计算）</el-divider>

        <el-form-item label="整体完成率">
          <span class="summary-value">{{ overallCompletionRate }}%</span>
        </el-form-item>
        <el-form-item :label="isSealedYear(form.year) ? '个人得分合计（盖章表）' : '个人绩效分(阶梯)'">
          <el-tag :type="getPerfTagType(form.personalPerfScore)" size="default">
            {{ form.personalPerfScore }} 分
          </el-tag>
          <div v-if="isSealedYear(form.year)" class="form-tip">2024/2025 按盖章表个人得分合计计，总评 = 个人合计×70% + 团队贡献分×30%</div>
          <div v-else class="form-tip">≥80%得100分 | 60-80%得80分 | 40-60%得60分 | <40%得0分</div>
        </el-form-item>
        <el-form-item label="团队贡献分">
          <el-input-number
            v-model="form.teamContribScore"
            :min="0"
            :max="100"
            :precision="1"
            style="width: 60%"
            @change="updateOverallTotal"
          />
          <div class="form-tip">学院学术委员会评定</div>
        </el-form-item>
        <el-form-item label="年度总评分">
          <span class="total-score-display">{{ form.overallTotal }}</span>
          <span class="score-formula">= 个人绩效分 × 70% + 团队贡献分 × 30%</span>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" @click="handleSubmit">确定</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Plus, Search, Refresh, Download, Printer } from '@element-plus/icons-vue'
import * as XLSX from 'xlsx'
import { db, DIMENSIONS, DEFAULT_WEIGHTS, isTeamTeacher } from '@/db'
import { useDataStore } from '@/stores/data'
import { useAuthStore } from '@/stores/auth'
import { storeToRefs } from 'pinia'
import { saveAssessment } from '@/services/assessment'
import { buildAnnualScores, calcCompletionRate, calcPersonalPerfScore, calcOverallTotal, calcSealedOverallTotal, round2, toFiniteNumber } from '@/services/scoring'
import { isSealedYear } from '@/services/sealedYears'
import { snapshotSealedAssessments, diffAssessmentSnapshots, recordSealedChanges, sealedChangeWarning } from '@/services/assessmentChangeLog'

const dataStore = useDataStore()
const auth = useAuthStore()
const { assessments, teachers } = storeToRefs(dataStore)
const scoringWeights = ref({ ...DEFAULT_WEIGHTS })

const loading = ref(false)
const filterYear = ref(2025)
const filterTeacher = ref('')
const dialogVisible = ref(false)
const formRef = ref(null)
const isEdit = ref(false)
const editId = ref(null)
const viewMode = ref('summary')

const dialogTitle = computed(() => isEdit.value ? '修改考核记录' : '新增考核记录')

const tableData = computed(() => {
  const allowedIds = new Set(teachers.value.filter(t => isTeamTeacher(t) && t.role !== 'left' && t.role !== 'out').map(t => t.id))
  let data = assessments.value.filter(a =>
    Number(a.year) === Number(filterYear.value) &&
    (a.teacherId != null ? allowedIds.has(a.teacherId) : teachers.value.some(t => t.name === a.teacherName && allowedIds.has(t.id)))
  )
  if (filterTeacher.value) {
    data = data.filter(a => a.teacherName === filterTeacher.value)
  }
  return data
})

const summaryData = computed(() => {
  const allowedIds = new Set(teachers.value.filter(t => isTeamTeacher(t) && t.role !== 'left' && t.role !== 'out').map(t => t.id))
  const yearAssess = assessments.value.filter(a =>
    Number(a.year) === Number(filterYear.value) &&
    (a.teacherId != null ? allowedIds.has(a.teacherId) : teachers.value.some(t => t.name === a.teacherName && allowedIds.has(t.id)))
  )
  const teacherMap = {}
  yearAssess.forEach(a => {
    if (!teacherMap[a.teacherId]) {
      teacherMap[a.teacherId] = {
        teacherId: a.teacherId,
        teacherName: a.teacherName,
        overallTotal: 0,
        personalPerfScore: 0,
        teamContribScore: toFiniteNumber(a.teamContribScore),
        dimScores: {},
        rows: []
      }
    }
    teacherMap[a.teacherId].dimScores[a.dimension] = a.actualAchievement
    teacherMap[a.teacherId].rows.push(a)
  })
  let result = Object.values(teacherMap).map(item => {
    // 汇总页实时复算，避免同一年七行旧总评不一致或合法 0 分被 || 忽略。
    const uniqueRows = []
    const seen = new Set()
    for (const row of item.rows) {
      if (!seen.has(row.dimension)) { seen.add(row.dimension); uniqueRows.push(row) }
    }
    const stamped = uniqueRows.map(r => r.personalTotal).find(v => v != null && Number.isFinite(Number(v)))
    const annual = buildAnnualScores(uniqueRows, item.teamContribScore, scoringWeights.value, { personalTotal: stamped ?? null })
    return { ...item, ...annual }
  })
  if (filterTeacher.value) {
    result = result.filter(r => r.teacherName === filterTeacher.value)
  }
  result.sort((a, b) => b.overallTotal - a.overallTotal)
  return result
})

const form = reactive({
  teacherId: null,
  teacherName: '',
  year: 2025,
  dimension: '',
  expectedTarget: 15,
  actualText: '',
  actualAchievement: 15,
  completionRate: 100,
  personalPerfScore: 100,
  personalTotal: null,
  teamContribScore: 80,
  overallTotal: 94
})

const rules = {
  teacherId: [{ required: true, message: '请选择教师', trigger: 'change' }],
  year: [{ required: true, message: '请选择年度', trigger: 'change' }],
  dimension: [{ required: true, message: '请选择维度', trigger: 'change' }]
}

function getRateTagType(rate) {
  if (rate >= 100) return 'success'
  if (rate >= 80) return 'warning'
  return 'danger'
}

function getPerfTagType(score) {
  if (score >= 100) return 'success'
  if (score >= 80) return 'warning'
  if (score >= 60) return 'info'
  return 'danger'
}

function getScoreColor(score) {
  if (score >= 85) return '#67c23a'
  if (score >= 70) return '#e6a23c'
  return '#f56c6c'
}

async function loadData() {
  loading.value = true
  try {
    const weightSetting = await db.settings.where('key').equals('scoring_weights').first()
    scoringWeights.value = { ...DEFAULT_WEIGHTS, ...(weightSetting?.value || {}) }
    await dataStore.loadAssessments()
    await dataStore.loadTeachers()
  } finally {
    loading.value = false
  }
}

function handleTeacherChange(teacherId) {
  const teacher = teachers.value.find(t => t.id === teacherId)
  if (teacher) {
    form.teacherName = teacher.name
  }
}

const overallCompletionRate = computed(() => {
  if (!form.teacherId || !form.year) return 0
  // 当前表单值替换同教师/年/维度旧行，其他维度只计一次；新增也不重复累加。
  const otherDimensions = assessments.value.filter(a =>
    a.teacherId === form.teacherId &&
    a.year === form.year &&
    a.dimension !== form.dimension
  )
  const rows = [
    ...otherDimensions,
    { expectedTarget: form.expectedTarget, actualAchievement: form.actualAchievement }
  ]
  return buildAnnualScores(rows, form.teamContribScore, scoringWeights.value).overallCompletionRate
})

function calcPersonalPerf(rate) {
  if (rate >= 80) return 100
  if (rate >= 60) return 80
  if (rate >= 40) return 60
  return 0
}

function viewDetail(row) {
  filterTeacher.value = row.teacherName
  viewMode.value = 'detail'
}

function recalculate() {
  form.completionRate = calcCompletionRate(form.actualAchievement, form.expectedTarget, { cap: false })
  updateAnnualSummary()
}

function recalculateFromRate() {
  form.actualAchievement = Math.round(form.expectedTarget * form.completionRate / 100 * 10) / 10
  updateAnnualSummary()
}

function updateAnnualSummary() {
  if (isSealedYear(form.year)) {
    // 盖章确认年度：以表上个人得分为基准，仅按本次编辑的增减量调整；
    // 新增行则用该年度其他维度的实际得分合计 + 本行得分。
    const original = editId.value != null ? assessments.value.find(a => a.id === editId.value) : null
    let total
    if (original && original.personalTotal != null && Number(original.year) === Number(form.year)) {
      total = toFiniteNumber(original.personalTotal)
        + (toFiniteNumber(form.actualAchievement) - toFiniteNumber(original.actualAchievement))
    } else {
      const others = assessments.value.filter(a =>
        a.teacherId === form.teacherId &&
        Number(a.year) === Number(form.year) &&
        a.dimension !== form.dimension
      )
      total = others.reduce((sum, a) => sum + toFiniteNumber(a.actualAchievement), 0)
        + toFiniteNumber(form.actualAchievement)
    }
    form.personalTotal = round2(total)
    form.personalPerfScore = form.personalTotal
  } else {
    form.personalTotal = null
    form.personalPerfScore = calcPersonalPerfScore(overallCompletionRate.value)
  }
  updateOverallTotal()
}

function updateOverallTotal() {
  form.overallTotal = isSealedYear(form.year) && form.personalTotal != null
    ? calcSealedOverallTotal(form.personalTotal, form.teamContribScore)
    : calcOverallTotal(form.personalPerfScore, form.teamContribScore)
}

function handleAdd() {
  isEdit.value = false
  editId.value = null
  form.year = filterYear.value
  dialogVisible.value = true
  updateAnnualSummary()
}

function handleEdit(row) {
  isEdit.value = true
  editId.value = row.id
  Object.assign(form, {
    teacherId: row.teacherId,
    teacherName: row.teacherName,
    year: row.year,
    dimension: row.dimension,
    expectedTarget: row.expectedTarget,
    actualText: row.actualText || '',
    actualAchievement: row.actualAchievement,
    completionRate: row.completionRate,
    personalPerfScore: toFiniteNumber(row.personalPerfScore, 0),
    personalTotal: row.personalTotal ?? null,
    teamContribScore: toFiniteNumber(row.teamContribScore, 0),
    overallTotal: toFiniteNumber(row.overallTotal, 0)
  })
  dialogVisible.value = true
}

function resetForm() {
  formRef.value?.resetFields()
  Object.assign(form, {
    teacherId: null,
    teacherName: '',
    year: filterYear.value || 2025,
    dimension: '',
    expectedTarget: 15,
    actualText: '',
    actualAchievement: 15,
    completionRate: 100,
    personalPerfScore: 100,
    personalTotal: null,
    teamContribScore: 80,
    overallTotal: 94
  })
  isEdit.value = false
  editId.value = null
}

async function handleSubmit() {
  if (!formRef.value) return
  await formRef.value.validate(async (valid) => {
    if (!valid) return
    try {
      updateAnnualSummary()
      const old = editId.value != null ? await db.assessments.get(editId.value) : null
      const touchedSealed = isSealedYear(form.year) || (old && isSealedYear(old.year))
      const changed = !old
        || Number(old.year) !== Number(form.year)
        || old.dimension !== form.dimension
        || String(old.expectedTarget ?? '') !== String(form.expectedTarget ?? '')
        || String(old.actualAchievement ?? '') !== String(form.actualAchievement ?? '')
        || String(old.teamContribScore ?? '') !== String(form.teamContribScore ?? '')
        || String(old.actualText ?? '') !== String(form.actualText ?? '')

      if (touchedSealed && changed) {
        try {
          await ElMessageBox.confirm(
            `${sealedChangeWarning([{ name: form.teacherName }])} 本次保存：${form.dimension}（${form.year} 年）。`,
            '修改已确认年度考核',
            { confirmButtonText: '确认修改', cancelButtonText: '取消', type: 'warning' }
          )
        } catch { return }
      }

      const sealedBefore = touchedSealed && changed ? await snapshotSealedAssessments() : null
      await saveAssessment({ ...form }, editId.value)
      if (sealedBefore) {
        const changes = diffAssessmentSnapshots(sealedBefore, await snapshotSealedAssessments())
        await recordSealedChanges({ actor: auth.user?.username, action: '手工修改考核表', changes })
      }
      ElMessage.success(isEdit.value ? '修改成功，年度总评已同步' : '新增成功，年度总评已同步')
      dialogVisible.value = false
      await dataStore.loadAssessments()
    } catch (error) {
      ElMessage.error('操作失败：' + error.message)
    }
  })
}

function handleReset() {
  filterTeacher.value = ''
  loadData()
}

/* —— 导出 Excel 验收台账（标准格式） —— */
function exportExcel() {
  const year = filterYear.value
  // 标准三行表头：标题 / 分组 / 真实字段名。数据从第 4 行开始，避免合并覆盖维度列名。
  const headers = ['教师姓名', ...DIMENSIONS, '个人绩效分(70%)', '团队贡献分(30%)', '年度总评分']
  const aoa = [
    [`国家级职业教育教师创新团队成员考核验收台账（${year}年度）`],
    ['基本信息', '七维度实际得分', '', '', '', '', '', '', '年度综合评定'],
    headers,
    ...summaryData.value.map(r => headers.map(h => {
      if (h === '教师姓名') return r.teacherName
      if (h === '个人绩效分(70%)') return r.personalPerfScore ?? ''
      if (h === '团队贡献分(30%)') return r.teamContribScore ?? ''
      if (h === '年度总评分') return r.overallTotal ?? ''
      return r.dimScores?.[h] ?? '-'
    }))
  ]
  const ws1 = XLSX.utils.aoa_to_sheet(aoa)
  ws1['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: headers.length - 1 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 0 } },
    { s: { r: 1, c: 1 }, e: { r: 1, c: 7 } },
    { s: { r: 1, c: 8 }, e: { r: 1, c: 10 } }
  ]
  ws1['!cols'] = [
    { wch: 10 },
    ...DIMENSIONS.map(() => ({ wch: 14 })),
    { wch: 14 }, { wch: 14 }, { wch: 12 }
  ]

  // Sheet2：明细表
  const detail = tableData.value.map(a => ({
    '教师姓名': a.teacherName,
    '年度': a.year,
    '考核维度': a.dimension,
    '预期目标(分)': a.expectedTarget,
    '实际绩效描述': a.actualText || '',
    '实际得分': a.actualAchievement,
    '完成率(%)': a.completionRate,
    '个人绩效分': a.personalPerfScore,
    '团队贡献分': a.teamContribScore,
    '总评分': a.overallTotal
  }))
  const ws2 = XLSX.utils.json_to_sheet(detail)
  ws2['!cols'] = [
    { wch: 10 }, { wch: 8 }, { wch: 12 }, { wch: 12 }, { wch: 40 },
    { wch: 10 }, { wch: 10 }, { wch: 12 }, { wch: 12 }, { wch: 10 }
  ]

  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws1, '年度汇总表')
  XLSX.utils.book_append_sheet(wb, ws2, '考核明细表')
  XLSX.writeFile(wb, `教师团队考核台账_${year}年度_${new Date().toISOString().slice(0, 10)}.xlsx`)
  ElMessage.success('Excel 台账已下载')
}

/* —— 打印 / 另存为 PDF —— */
function handlePrint() {
  window.print()
}

onMounted(() => {
  loadData()
})
</script>

<style scoped>
.page-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.header-actions {
  display: flex;
  gap: 12px;
  align-items: center;
}

.total-score {
  font-weight: 700;
  font-size: 15px;
}

.total-score-display {
  font-size: 22px;
  font-weight: 700;
  color: #409eff;
}

.score-formula {
  font-size: 12px;
  color: #909399;
  margin-left: 10px;
}

.actual-text {
  font-size: 13px;
  color: #303133;
  line-height: 1.5;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.form-tip {
  font-size: 12px;
  color: #909399;
  margin-top: 4px;
}

.summary-value {
  font-size: 16px;
  font-weight: 600;
  color: #409eff;
}
</style>
