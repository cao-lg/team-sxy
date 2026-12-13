<template>
  <div class="dashboard-page">
    <!-- 第一行：4 个统计卡片 -->
    <div class="stat-cards">
      <el-row :gutter="16">
        <el-col :span="6">
          <div class="stat-card">
            <div class="stat-icon teachers"><el-icon><User /></el-icon></div>
            <div class="stat-info">
              <div class="stat-value">{{ activeTeachersCount }}</div>
              <div class="stat-label">在职教师数{{ leftTeachersCount ? `（另 ${leftTeachersCount} 人已离队）` : '' }}</div>
            </div>
          </div>
        </el-col>
        <el-col :span="6">
          <div class="stat-card">
            <div class="stat-icon tasks"><el-icon><Document /></el-icon></div>
            <div class="stat-info">
              <div class="stat-value">{{ taskBooks.length }}</div>
              <div class="stat-label">团队建设任务</div>
            </div>
          </div>
        </el-col>
        <el-col :span="6">
          <div class="stat-card">
            <div class="stat-icon assessments"><el-icon><Histogram /></el-icon></div>
            <div class="stat-info">
              <div class="stat-value">{{ currentYearAvg }}%</div>
              <div class="stat-label">{{ currentYear }}年度考核平均完成率</div>
            </div>
          </div>
        </el-col>
        <el-col :span="6">
          <div class="stat-card">
            <div class="stat-icon dimensions"><el-icon><TrendCharts /></el-icon></div>
            <div class="stat-info">
              <div class="stat-value">7</div>
              <div class="stat-label">考核维度</div>
            </div>
          </div>
        </el-col>
      </el-row>
    </div>

    <!-- 第二行：三个图表 -->
    <el-row :gutter="16" class="chart-row">
      <el-col :span="8">
        <div class="chart-card">
          <div class="chart-title">团队 {{ currentYear }} 年度七维能力雷达（完成率 %）</div>
          <div ref="radarChartRef" class="chart radar-chart"></div>
        </div>
      </el-col>
      <el-col :span="8">
        <div class="chart-card">
          <div class="chart-title">
            个人 {{ currentYear }} 年度七维能力雷达（完成率 %）
            <el-select v-model="selectedTeacher" size="small" style="width: 120px" @change="updateTeacherCharts">
              <el-option v-for="t in activeTeachers" :key="t.id" :label="t.name" :value="t.name" />
            </el-select>
          </div>
          <div ref="teacherRadarChartRef" class="chart radar-chart"></div>
        </div>
      </el-col>
      <el-col :span="8">
        <div class="chart-card">
          <div class="chart-title">
            个人三年总评发展趋势
            <el-select v-model="selectedTeacher" size="small" style="width: 120px" @change="updateTeacherCharts">
              <el-option v-for="t in activeTeachers" :key="t.id" :label="t.name" :value="t.name" />
            </el-select>
          </div>
          <div ref="lineChartRef" class="chart line-chart"></div>
        </div>
      </el-col>
    </el-row>

    <!-- 第三行：三个图表 -->
    <el-row :gutter="16" class="chart-row">
      <el-col :span="8">
        <div class="chart-card">
          <div class="chart-title">{{ currentYear }} 年度考核完成状态分布</div>
          <div ref="progressChartRef" class="chart"></div>
        </div>
      </el-col>
      <el-col :span="8">
        <div class="chart-card">
          <div class="chart-title">
            {{ currentYear }} 年度各维度完成率
            <el-select v-model="selectedTeacher" size="small" style="width: 120px" @change="updateTeacherCharts">
              <el-option v-for="t in activeTeachers" :key="t.id" :label="t.name" :value="t.name" />
            </el-select>
          </div>
          <div ref="teacherBarChartRef" class="chart bar-chart"></div>
        </div>
      </el-col>
      <el-col :span="8">
        <div class="chart-card">
          <div class="chart-title">
            {{ currentYear }} 年度总评排名（综合分）
            <el-select v-model="currentYear" size="small" style="width: 100px" @change="updateYearCharts">
              <el-option :label="2024" :value="2024" />
              <el-option :label="2025" :value="2025" />
            </el-select>
          </div>
          <div ref="barChartRef" class="chart bar-chart"></div>
        </div>
      </el-col>
    </el-row>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import * as echarts from 'echarts'
import { useDataStore } from '@/stores/data'
import { DIMENSIONS, DEFAULT_WEIGHTS, db } from '@/db'
import { storeToRefs } from 'pinia'
import { buildDashboardModel, annualScore } from '@/services/dashboardData'

const dataStore = useDataStore()
const { teachers, taskBooks, assessments } = storeToRefs(dataStore)
const scoringWeights = ref({ ...DEFAULT_WEIGHTS })

// 所有图表共用同一份“团队内 + 联合键去重”的数据视图。
const dashboardModel = computed(() => buildDashboardModel({
  teachers: teachers.value,
  assessments: assessments.value,
  weights: scoringWeights.value
}))
const scopedAssessments = computed(() => dashboardModel.value.rows)

const radarChartRef = ref(null)
const teacherRadarChartRef = ref(null)
const lineChartRef = ref(null)
const progressChartRef = ref(null)
const teacherBarChartRef = ref(null)
const barChartRef = ref(null)

let radarChart = null, teacherRadarChart = null, lineChart = null
let progressChart = null, teacherBarChart = null, barChart = null

// —— 基础状态 ——
const selectedTeacher = ref('赵莉')
const currentYear = ref(2025)

// 只看在职教师（统一团队身份判断，含审批入队的新成员）
const activeTeachers = computed(() => dashboardModel.value.activeTeachers)
const activeTeachersCount = computed(() => activeTeachers.value.length)
const leftTeachersCount = computed(() => teachers.value.filter(t => t.role === 'left').length)

// —— 所有图表共用的数据源工具函数 ——

/** 取指定 year + teacher + dimension 的 assessment（找不到返回 null） */
function findAssessment(year, teacherName, dimension) {
  const teacher = activeTeachers.value.find(t => t.name === teacherName)
  return scopedAssessments.value.find(
    a => Number(a.year) === Number(year) &&
      a.dimension === dimension &&
      (teacher ? a.teacherId === teacher.id : a.teacherName === teacherName)
  ) || null
}

/** 安全取 completionRate，超 100 的 clamp 到 100 用于雷达/柱状图展示 */
function safeRate(a) {
  if (!a) return 0
  const r = a.completionRate ?? 0
  return Math.round(Math.min(r, 110))  // 雷达 max=110 能容纳 109
}

/** 安全取 actualAchievement / expectedTarget，expectedTarget 超 100 说明 seed 随机偏差，clamp */
function safeExpected(a) {
  if (!a) return 0
  return Math.round(Math.min(a.expectedTarget ?? 0, 100))
}
function safeActual(a) {
  if (!a) return 0
  return Math.round(a.actualAchievement ?? 0)
}

// —— 统计卡片数据 ——
const currentYearAvg = computed(() => {
  const ys = scopedAssessments.value.filter(a => Number(a.year) === Number(currentYear.value))
  if (ys.length === 0) return '—'
  const avg = ys.reduce((s, a) => s + (a.completionRate ?? 0), 0) / ys.length
  return avg.toFixed(1)
})

// —— 雷达图：团队七维平均完成率（量纲：%） ——
const radarData = computed(() => {
  const ys = scopedAssessments.value.filter(a => Number(a.year) === Number(currentYear.value))
  if (ys.length === 0) return DIMENSIONS.map(() => 0)
  return DIMENSIONS.map(dim => {
    const ds = ys.filter(a => a.dimension === dim)
    if (ds.length === 0) return 0
    const avg = ds.reduce((s, a) => s + safeRate(a), 0) / ds.length
    return Math.round(avg)
  })
})

// —— 个人雷达图 ——
const teacherRadarData = computed(() => {
  return DIMENSIONS.map(dim => {
    const a = findAssessment(currentYear.value, selectedTeacher.value, dim)
    return safeRate(a)
  })
})

// —— 三年发展趋势 ——
const lineData = computed(() => {
  const result = []
  const teacher = activeTeachers.value.find(t => t.name === selectedTeacher.value)
  for (const year of [2024, 2025, 2026]) {
    const ys = scopedAssessments.value.filter(
      a => Number(a.year) === year &&
        (teacher ? a.teacherId === teacher.id : a.teacherName === selectedTeacher.value)
    )
    if (ys.length === 0) { result.push(null); continue }
    const annual = teacher ? annualScore(dashboardModel.value, teacher.id, year) : null
    if (annual) {
      result.push(annual.overallTotal)
    } else {
      const avg = ys.reduce((s, a) => s + (a.totalScore ?? 0), 0) / ys.length
      result.push(Math.round(avg * 10) / 10)
    }
  }
  return result  // [2024, 2025, 2026]，无数据的年份填 null
})

// —— 考核完成状态分布（用 completionRate 阈值划分） ——
const progressData = computed(() => {
  const ys = scopedAssessments.value.filter(a => Number(a.year) === Number(currentYear.value))
  const total = ys.length
  if (total === 0) return { completed: 0, inProgress: 0, notStarted: 0, total: 0 }
  const completed = ys.filter(a => safeRate(a) >= 90).length
  const inProgress = ys.filter(a => safeRate(a) >= 60 && safeRate(a) < 90).length
  const notStarted = ys.filter(a => safeRate(a) < 60).length
  return { completed, inProgress, notStarted, total }
})

// —— 总评排名（用 overallTotal，seed 里按 personalPerfScore*0.7 + teamContribScore*0.3 算） ——
const barData = computed(() => {
  const yearRows = scopedAssessments.value.filter(a => Number(a.year) === Number(currentYear.value))
  if (yearRows.length === 0) return []

  const result = []
  for (const teacher of activeTeachers.value) {
    const annual = annualScore(dashboardModel.value, teacher.id, currentYear.value)
    if (!annual) continue
    result.push({ name: teacher.name, score: annual.overallTotal })
  }
  result.sort((a, b) => b.score - a.score)
  return result.slice(0, 10)
})

// —— 个人各维度完成率（百分比柱状图，统一量纲：%） ——
// 之前 actual 用 actualAchievement（分）、expected 用 expectedTarget（分），量纲不一致导致橙色条永远短半截
// 现在全部用 completionRate（%），灰色条=100% 基准线，橙色条=实际完成率
const teacherDimBarData = computed(() => {
  return DIMENSIONS.map(dim => {
    const a = findAssessment(currentYear.value, selectedTeacher.value, dim)
    const rate = safeRate(a)
    return {
      name: dim,
      rate,
      rateLabel: `${rate}%`,
      actualScore: safeActual(a),
      expectedScore: safeExpected(a),
      hasData: !!a
    }
  })
})

// ============================================================
// 图表初始化 & 更新
// ============================================================

function initRadarChart() {
  if (!radarChartRef.value) return
  radarChart = echarts.init(radarChartRef.value)
  updateRadarChart()
}
function updateRadarChart() {
  if (!radarChart) return
  const data = radarData.value
  // 动态 max：覆盖 100%，稍微留点余量
  const maxVal = Math.max(100, ...data) + 5
  radarChart.setOption({
    tooltip: {
      trigger: 'item',
      formatter: (params) => {
        let out = params.name + '<br/>'
        DIMENSIONS.forEach((dim, i) => { out += `${dim}：${params.value[i]}%<br/>` })
        return out
      }
    },
    radar: {
      indicator: DIMENSIONS.map(d => ({ name: d, max: maxVal })),
      shape: 'polygon',
      splitNumber: 5,
      axisName: { color: '#606266', fontSize: 11 },
      splitLine: { lineStyle: { color: ['#e4e7ed'] } },
      splitArea: { show: true, areaStyle: { color: ['rgba(64,158,255,0.02)', 'rgba(64,158,255,0.05)'] } }
    },
    series: [{
      type: 'radar',
      data: [{
        value: data,
        name: `${currentYear.value} 团队平均完成率`,
        areaStyle: { color: 'rgba(64,158,255,0.25)' },
        lineStyle: { color: '#409eff', width: 2 },
        itemStyle: { color: '#409eff' },
        label: { show: true, formatter: p => p.value + '%', fontSize: 10, color: '#409eff' }
      }]
    }]
  })
}

function initTeacherRadarChart() {
  if (!teacherRadarChartRef.value) return
  teacherRadarChart = echarts.init(teacherRadarChartRef.value)
  updateTeacherRadarChart()
}
function updateTeacherRadarChart() {
  if (!teacherRadarChart) return
  const data = teacherRadarData.value
  const maxVal = Math.max(100, ...data) + 5
  teacherRadarChart.setOption({
    tooltip: {
      trigger: 'item',
      formatter: (params) => {
        let out = params.name + '<br/>'
        DIMENSIONS.forEach((dim, i) => { out += `${dim}：${params.value[i]}%<br/>` })
        return out
      }
    },
    legend: { bottom: 5, data: [selectedTeacher.value] },
    radar: {
      indicator: DIMENSIONS.map(d => ({ name: d, max: maxVal })),
      shape: 'polygon',
      splitNumber: 5,
      axisName: { color: '#606266', fontSize: 11 },
      splitLine: { lineStyle: { color: ['#e4e7ed'] } },
      splitArea: { show: true, areaStyle: { color: ['rgba(103,194,58,0.02)', 'rgba(103,194,58,0.05)'] } }
    },
    series: [{
      type: 'radar',
      data: [{
        value: data,
        name: selectedTeacher.value,
        areaStyle: { color: 'rgba(103,194,58,0.25)' },
        lineStyle: { color: '#67c23a', width: 2 },
        itemStyle: { color: '#67c23a' },
        label: { show: true, formatter: p => p.value + '%', fontSize: 10, color: '#67c23a' }
      }]
    }]
  })
}

function initLineChart() {
  if (!lineChartRef.value) return
  lineChart = echarts.init(lineChartRef.value)
  updateLineChart()
}
function updateLineChart() {
  if (!lineChart) return
  const data = lineData.value  // [2024, 2025, 2026] 有数据为 number，无数据为 null
  const hasAny = data.some(v => v !== null)
  // Y 轴范围：根据实际数据动态
  const validVals = data.filter(v => v !== null)
  const yMin = hasAny ? Math.max(60, Math.min(...validVals) - 10) : 60
  const yMax = hasAny ? Math.min(100, Math.max(...validVals) + 5) : 100
  lineChart.setOption({
    tooltip: { trigger: 'axis', formatter: p => {
      const d = p[0]
      return d.value == null ? `${d.name}年：暂无数据` : `${d.name}年<br/>综合评分：${d.value}分`
    }},
    grid: { left: '3%', right: '4%', bottom: '3%', top: '10%', containLabel: true },
    xAxis: { type: 'category', boundaryGap: false, data: ['2024', '2025', '2026'],
      axisLine: { lineStyle: { color: '#dcdfe6' } }, axisLabel: { color: '#606266' } },
    yAxis: { type: 'value', min: yMin, max: yMax,
      axisLine: { show: false }, axisTick: { show: false },
      splitLine: { lineStyle: { color: '#f0f2f5' } }, axisLabel: { color: '#909399' } },
    series: [{
      name: '综合评分', type: 'line', smooth: true, connectNulls: false,
      data,
      lineStyle: { color: '#67c23a', width: 3 }, itemStyle: { color: '#67c23a' },
      areaStyle: { color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
        { offset: 0, color: 'rgba(103,194,58,0.3)' },
        { offset: 1, color: 'rgba(103,194,58,0.02)' }
      ]) },
      label: { show: true, formatter: p => p.value != null ? p.value + '' : '—', fontSize: 11, color: '#606266' }
    }]
  })
}

function initProgressChart() {
  if (!progressChartRef.value) return
  progressChart = echarts.init(progressChartRef.value)
  updateProgressChart()
}
function updateProgressChart() {
  if (!progressChart) return
  const { completed, inProgress, notStarted, total } = progressData.value
  const completedPct = total > 0 ? Math.round(completed / total * 100) : 0
  progressChart.setOption({
    tooltip: { trigger: 'item', formatter: '{b}: {c}条 ({d}%)' },
    legend: { orient: 'vertical', right: '5%', top: 'center',
      textStyle: { color: '#606266', fontSize: 13 }, itemGap: 16 },
    series: [{
      type: 'pie', radius: ['55%', '75%'], center: ['30%', '50%'],
      avoidLabelOverlap: false, label: { show: false },
      emphasis: { label: { show: true, fontSize: 14, fontWeight: 'bold' } },
      labelLine: { show: false },
      data: [
        { value: completed, name: '完成率≥90%', itemStyle: { color: '#67c23a' } },
        { value: inProgress, name: '完成率60-90%', itemStyle: { color: '#e6a23c' } },
        { value: notStarted, name: '完成率<60%', itemStyle: { color: '#f56c6c' } }
      ]
    }],
    graphic: [
      { type: 'text', left: '25%', top: '42%',
        style: { text: completedPct + '%', fontSize: 24, fontWeight: 'bold', fill: '#303133', textAlign: 'center' } },
      { type: 'text', left: '25%', top: '55%',
        style: { text: '≥90% 完成', fontSize: 11, fill: '#909399', textAlign: 'center' } }
    ]
  })
}

function initTeacherBarChart() {
  if (!teacherBarChartRef.value) return
  teacherBarChart = echarts.init(teacherBarChartRef.value)
  updateTeacherBarChart()
}
function updateTeacherBarChart() {
  if (!teacherBarChart) return
  const data = teacherDimBarData.value
  // 全部用 %，灰色参考线=100%
  const rates = data.map(d => d.rate)
  const names = data.map(d => d.name)
  teacherBarChart.setOption({
    tooltip: {
      trigger: 'axis', axisPointer: { type: 'shadow' },
      formatter: function(params) {
        const d = data.find(x => x.name === params[0].name)
        if (!d.hasData) return `${d.name}<br/>暂无考核数据`
        return `${d.name}<br/>完成率：<b>${d.rateLabel}</b><br/>实际得分：${d.actualScore} 分<br/>预期目标：${d.expectedScore} 分`
      }
    },
    grid: { left: '3%', right: '8%', bottom: '3%', top: '5%', containLabel: true },
    xAxis: { type: 'value', min: 0, max: 120,
      axisLine: { show: false }, axisTick: { show: false },
      splitLine: { lineStyle: { color: '#f0f2f5' } }, axisLabel: { color: '#909399', formatter: '{value}%' } },
    yAxis: { type: 'category', data: names, inverse: true,
      axisLine: { lineStyle: { color: '#dcdfe6' } }, axisLabel: { color: '#606266', fontSize: 11 } },
    series: [{
      name: '完成率', type: 'bar',
      data: rates.map(v => ({
        value: v,
        itemStyle: {
          borderRadius: [0, 4, 4, 0],
          color: new echarts.graphic.LinearGradient(0, 0, 1, 0, [
            { offset: 0, color: v >= 90 ? '#67c23a' : (v >= 60 ? '#e6a23c' : '#f56c6c') },
            { offset: 1, color: v >= 90 ? '#85ce61' : (v >= 60 ? '#f0c78a' : '#f89898') }
          ])
        }
      })),
      barWidth: 16,
      label: { show: true, position: 'right', color: '#606266', fontSize: 11,
        formatter: p => data[p.dataIndex].hasData ? data[p.dataIndex].rateLabel : '—' },
      markLine: { silent: true, symbol: 'none',
        data: [{ xAxis: 100, label: { show: true, formatter: '100%基准', position: 'insideEndTop', color: '#909399', fontSize: 10 },
          lineStyle: { color: '#c0c4cc', type: 'dashed', width: 1 } }] }
    }]
  })
}

function initBarChart() {
  if (!barChartRef.value) return
  barChart = echarts.init(barChartRef.value)
  updateBarChart()
}
function updateBarChart() {
  if (!barChart) return
  const data = barData.value
  const names = data.map(d => d.name).reverse()
  const scores = data.map(d => d.score).reverse()
  // Y 轴范围
  const maxScore = scores.length > 0 ? Math.max(...scores) : 100
  barChart.setOption({
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' },
      formatter: p => `${p[0].name}<br/>综合评分：${p[0].value} 分` },
    grid: { left: '3%', right: '8%', bottom: '3%', top: '5%', containLabel: true },
    xAxis: { type: 'value', min: 0, max: Math.max(100, maxScore + 5),
      axisLine: { show: false }, axisTick: { show: false },
      splitLine: { lineStyle: { color: '#f0f2f5' } }, axisLabel: { color: '#909399' } },
    yAxis: { type: 'category', data: names,
      axisLine: { lineStyle: { color: '#dcdfe6' } }, axisLabel: { color: '#606266', fontSize: 12 } },
    series: [{
      type: 'bar', data: scores, barWidth: 14,
      itemStyle: { borderRadius: [0, 4, 4, 0],
        color: new echarts.graphic.LinearGradient(0, 0, 1, 0, [
          { offset: 0, color: '#409eff' }, { offset: 1, color: '#66b1ff' }
        ]) },
      label: { show: true, position: 'right', color: '#606266', fontSize: 12, formatter: '{c} 分' }
    }]
  })
}

// —— 通用 ——
function handleResize() {
  radarChart?.resize(); teacherRadarChart?.resize(); lineChart?.resize()
  progressChart?.resize(); teacherBarChart?.resize(); barChart?.resize()
}
function updateTeacherCharts() {
  updateTeacherRadarChart(); updateLineChart(); updateTeacherBarChart()
}
function updateYearCharts() {
  updateRadarChart(); updateTeacherRadarChart(); updateTeacherBarChart(); updateBarChart(); updateProgressChart()
}

onMounted(async () => {
  const setting = await db.settings.where('key').equals('scoring_weights').first()
  scoringWeights.value = { ...DEFAULT_WEIGHTS, ...(setting?.value || {}) }
  await dataStore.loadAll()
  // 等 teacher select 填充后选第一个在职教师
  if (activeTeachers.value.length > 0 && !activeTeachers.value.find(t => t.name === selectedTeacher.value)) {
    selectedTeacher.value = activeTeachers.value[0].name
  }
  setTimeout(() => {
    initRadarChart(); initTeacherRadarChart(); initLineChart()
    initProgressChart(); initTeacherBarChart(); initBarChart()
  }, 50)
  window.addEventListener('resize', handleResize)
})
onBeforeUnmount(() => {
  window.removeEventListener('resize', handleResize)
  radarChart?.dispose(); teacherRadarChart?.dispose(); lineChart?.dispose()
  progressChart?.dispose(); teacherBarChart?.dispose(); barChart?.dispose()
})
</script>

<style scoped>
.dashboard-page { padding: 20px; }
.stat-cards { margin-bottom: 16px; }
.stat-card {
  background: #fff; border-radius: 8px; padding: 20px;
  display: flex; align-items: center; gap: 16px;
  box-shadow: 0 2px 8px rgba(0,0,0,0.06); transition: box-shadow 0.3s;
}
.stat-card:hover { box-shadow: 0 4px 16px rgba(0,0,0,0.1); }
.stat-icon {
  width: 56px; height: 56px; border-radius: 12px;
  display: flex; align-items: center; justify-content: center;
  font-size: 26px; color: #fff;
}
.stat-icon.teachers    { background: linear-gradient(135deg, #409eff, #66b1ff); }
.stat-icon.tasks       { background: linear-gradient(135deg, #67c23a, #85ce61); }
.stat-icon.assessments { background: linear-gradient(135deg, #e6a23c, #f0c78a); }
.stat-icon.dimensions  { background: linear-gradient(135deg, #f56c6c, #f89898); }
.stat-value { font-size: 28px; font-weight: 700; color: #303133; line-height: 1.2; }
.stat-label { font-size: 13px; color: #909399; margin-top: 4px; }
.chart-row { margin-bottom: 16px; }
.chart-card {
  background: #fff; border-radius: 8px; padding: 20px;
  box-shadow: 0 2px 8px rgba(0,0,0,0.06);
}
.chart-title {
  font-size: 14px; font-weight: 600; color: #303133;
  margin-bottom: 14px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
}
.chart { width: 100%; height: 280px; }
.bar-chart { height: 280px; }
.radar-chart { height: 260px; }
.line-chart { height: 260px; }
</style>
