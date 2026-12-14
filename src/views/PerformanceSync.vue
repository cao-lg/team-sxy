<template>
  <div class="page-container">
    <div class="page-header">
      <div class="page-title">学校绩效数据对接 · 管理员确认</div>
      <div class="page-subtitle">上传学校导出 Excel → 自动归类 → 管理员逐条/批量确认 → 写入年度考核表</div>
    </div>

    <el-tabs v-model="activeTab">
      <!-- ================ Tab 1: 批次列表 + 上传 ================ -->
      <el-tab-pane label="导入批次" name="batches">
        <div class="step-bar">
          <div class="step-item done"><span class="n">1</span><span>上传学校绩效 Excel</span></div>
          <div class="step-arrow">→</div>
          <div class="step-item"><span class="n">2</span><span>系统自动归类（95%+ 精确匹配）</span></div>
          <div class="step-arrow">→</div>
          <div class="step-item"><span class="n">3</span><span>管理员批量确认 / 驳回</span></div>
          <div class="step-arrow">→</div>
          <div class="step-item"><span class="n">4</span><span>写入年度考核表（聚合预览后二次确认）</span></div>
        </div>

        <el-alert type="info" :closable="false" show-icon class="tip-alert">
          <div class="tip-list">
            <div>· 支持 .xlsx / .xls / .csv / .json 文件，列名含 工号 / 姓名 / 类别 / 标题 / 分数 / 状态 / 日期 即可自动识别</div>
            <div>· 首次使用请先点下方「初始化类别映射种子」（一次性），之后自动归类率可达 95%+</div>
            <div>· 驳回/撤销/状态异常的行在导入阶段就会被自动排除，不会进入待确认池</div>
            <div>· 所有数据存于浏览器本地 IndexedDB，不会上传任何外部服务器</div>
          </div>
        </el-alert>

        <div class="toolbar">
          <el-upload :auto-upload="false" :show-file-list="false" accept=".xlsx,.xls,.csv,.json" :on-change="handleFile">
            <el-button type="primary" :icon="Upload" :loading="importing">上传学校绩效文件</el-button>
          </el-upload>
          <el-button :icon="RefreshRight" @click="refreshBatches">刷新列表</el-button>
          <el-button :icon="Plus" @click="handleSeedMappings" :loading="seeding">初始化类别映射种子</el-button>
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

      <!-- ================ Tab 2: 待确认 + 建议 + 批量 ================ -->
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

          <!-- 系统建议批量归类面板 -->
          <div v-if="suggestedCategories.length" class="suggest-panel">
            <div class="suggest-panel-header">
              <span class="suggest-title">🎯 系统建议（{{ suggestedCategories.length }} 个未归类类别，共 {{ suggestedTotalCount }} 条）</span>
              <div class="suggest-actions">
                <el-button size="small" type="primary" :icon="Promotion" @click="applyAllSuggestions" :loading="applySuggesting">
                  一键应用全部建议（{{ suggestedTotalCount }} 条）
                </el-button>
              </div>
            </div>
            <div class="suggest-cats">
              <div v-for="sc in suggestedCategories" :key="sc.rawCategory" class="suggest-cat">
                <div class="suggest-cat-head">
                  <span class="suggest-cat-name" :title="sc.rawCategory">{{ sc.rawCategory }}</span>
                  <el-tag size="small" type="info">×{{ sc.count }}</el-tag>
                </div>
                <div class="suggest-cat-body">
                  <span class="suggest-cat-reason">{{ sc.reason }}</span>
                  <el-select v-model="sc.target" size="small" placeholder="选择维度" style="width: 140px">
                    <el-option v-for="dim in dimensions" :key="dim" :label="dim" :value="dim" />
                  </el-select>
                  <el-button size="small" type="success" :icon="Check" @click="applyCategorySuggestion(sc)">应用</el-button>
                </div>
              </div>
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
            border size="small" height="520"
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
                <el-input-number size="small" v-model="row.year" :min="2020" :max="2030" :placeholder="'必填'" controls-position="right" @change="patchRow(row.id, { year: row.year })"/>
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
            <el-table-column label="系统建议" width="200">
              <template #default="{ row }">
                <template v-if="getSuggestion(row).dimension">
                  <div class="suggest-inline">
                    <el-tag size="small" :type="suggestTagType(getSuggestion(row).source)">{{ getSuggestion(row).dimension }}</el-tag>
                    <el-tooltip :content="getSuggestion(row).reason" placement="top">
                      <span class="suggest-reason">{{ getSuggestion(row).source === 'exact' ? '默认映射' : (getSuggestion(row).source === 'keyword' ? '关键词' : '规则') }}</span>
                    </el-tooltip>
                    <el-button v-if="!row.dimension" link type="primary" size="small" @click="applySuggestionToRow(row)">采纳</el-button>
                  </div>
                </template>
                <span v-else class="no-suggest">— 无建议 —</span>
              </template>
            </el-table-column>
            <el-table-column label="得分" width="90" align="center">
              <template #default="{ row }">
                <el-input-number size="small" v-model="row.score" :precision="1" :step="0.5" controls-position="right" @change="patchRow(row.id, { score: row.score })"/>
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
            💡 小贴士：① 顶部"系统建议"面板自动汇总所有未归类类别，一键批量采纳；② 表格里每条记录也能单独"采纳"建议；③ 采纳后建议去「类别映射配置」Tab 加一条永久映射，下次同类数据就自动精确匹配了。
          </div>
        </template>
      </el-tab-pane>

      <!-- ================ Tab 3: 类别映射 ================ -->
      <el-tab-pane label="类别映射配置" name="mapping">
        <div class="mapping-tip">
          <b>作用：</b>学校类别值（如"精品资源共享课程建设"）→ 本系统七维度（如"课程与教学改革"）。添加后永久生效：同一类别值的新导入数据走精确匹配，待确认记录也会批量回填。
          <br/><b>使用时机：</b>学校系统类别值变了 → 在这里加映射；或者"系统建议"面板里批量采纳后，建议顺手把这个类别固化进映射表。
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
                <el-button type="primary" :icon="Plus" @click="addMapping">添加映射（对当前批次未归类记录也会自动回填）</el-button>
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
import { useAuthStore } from '@/stores/auth'
import { isSealedYear, SEALED_YEARS_LABEL } from '@/services/sealedYears'
import {
  createImportBatch, listBatches, listPendingRecords, countByDecision, updatePendingRecord,
  bulkSetDecision, commitConfirmed, seedDefaultMappings, loadMappings, normalizeCategory,
  suggestDimension, DEFAULT_MAPPINGS, parseSchoolRows
} from '@/services/perfSync'

const dataStore = useDataStore()
const auth = useAuthStore()
const dimensions = DIMENSIONS
const activeTab = ref('batches')
const importing = ref(false)
const seeding = ref(false)
const committing = ref(false)
const applySuggesting = ref(false)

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

// 为每条记录算一次建议（缓存）
const suggestionCache = new Map()
function getSuggestion(row) {
  if (suggestionCache.has(row.id)) return suggestionCache.get(row.id)
  const s = suggestDimension({ rawCategory: row.rawCategory, itemName: row.itemName, description: row.description })
  suggestionCache.set(row.id, s)
  return s
}

const filteredRows = computed(() => {
  if (decisionFilter.value === 'all') return pendingRows.value
  return pendingRows.value.filter(r => r.decision === decisionFilter.value)
})

// 按类别值聚合的建议归类（仅针对 pending 且无 dimension 的记录）
const suggestedCategories = computed(() => {
  const groups = new Map()
  for (const row of pendingRows.value) {
    if (row.decision !== 'pending') continue
    if (row.dimension) continue // 已有归类就不用建议了
    if (!row.rawCategory) continue
    if (!groups.has(row.rawCategory)) {
      const suggestion = getSuggestion(row)
      groups.set(row.rawCategory, {
        rawCategory: row.rawCategory,
        count: 0,
        suggestion,
        dimension: suggestion.dimension,
        reason: suggestion.reason,
        target: suggestion.dimension || '',
        source: suggestion.source
      })
    }
    groups.get(row.rawCategory).count++
  }
  return Array.from(groups.values()).sort((a, b) => b.count - a.count)
})
const suggestedTotalCount = computed(() => suggestedCategories.value.reduce((s, c) => s + c.count, 0))

function matchLabel(type) { return { exact: '精确匹配', keyword: '关键词', manual: '人工', pending: '待确认' }[type] || '待确认' }
function matchTagType(type) { return { exact: 'success', keyword: 'warning', manual: 'primary', pending: 'danger' }[type] || 'danger' }
function suggestTagType(source) { return { exact: 'success', keyword: 'primary', rule: 'warning', none: 'info' }[source] || 'info' }
function batchStatusLabel(s) { return { pending: '待处理', partial: '部分确认', confirmed: '已写入', committed: '已写入' }[s] || s }
function batchStatusTag(s) { return { pending: 'warning', partial: '', confirmed: 'success', committed: 'success' }[s] || 'info' }
function formatTime(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/* ==================== 批次管理 ==================== */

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
  suggestionCache.clear()
  pendingRows.value = await listPendingRecords(currentBatchId.value, null)
  counts.value = await countByDecision(currentBatchId.value)
  await refreshBatches()
}

/* ==================== 文件导入 ==================== */

function readRowsFromWorkbook(workbook) {
  const sheet = workbook.Sheets[workbook.SheetNames[0]]
  const direct = XLSX.utils.sheet_to_json(sheet, { defval: '' })
  if (direct.length) return direct
  const aoa = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' })
  const headerIndex = aoa.findIndex(row =>
    row.some(cell => ['教工号','JGH','姓名','XM','工号'].includes(String(cell).trim().toUpperCase()))
  )
  if (headerIndex >= 0) {
    const headers = aoa[headerIndex].map(cell => String(cell).trim())
    return aoa.slice(headerIndex + 1).map(row => {
      const obj = {}; headers.forEach((h, i) => { if (h) obj[h] = row[i] })
      return obj
    })
  }
  return direct
}

async function handleFile(uploadFile) {
  const file = uploadFile?.raw
  if (!file) return

  let rows = []
  try {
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

    // 先预解析探测缺年度数量，绝不静默使用系统当前年。
    await refreshMappings()
    const probe = parseSchoolRows(rows, mappingMap.value)
    let defaultYear = null
    if (probe.skipped.missingYear > 0) {
      const currentYear = new Date().getFullYear()
      const { value } = await ElMessageBox.prompt(
        `有 ${probe.skipped.missingYear} 行未识别到年度（原表无“年度”或可用日期）。请明确选择这些记录归入的考核年度；也可留空，导入后逐条补填。`,
        '请选择无年度记录的归属年度',
        {
          confirmButtonText: '确定',
          cancelButtonText: '取消导入',
          inputValue: String(currentYear - 1),
          inputPattern: /^$|^20\d{2}$/,
          inputErrorMessage: '请输入 4 位年度（如 2025），或留空稍后逐条补填'
        }
      )
      defaultYear = String(value || '').trim() ? Number(value) : null
    }

    importing.value = true
    const { batchId, parsed, teamFilter } = await createImportBatch(file.name, rows, mappingMap.value, { defaultYear })
    await refreshBatches()

    let msg = `已创建批次 #${batchId}：团队成员接收 ${teamFilter.passed} 条`
    if (teamFilter.skipped) msg += `（非团队跳过 ${teamFilter.skipped} 条）`
    if (parsed.skipped.rejected) msg += `（学校驳回等排除 ${parsed.skipped.rejected} 条）`
    if (parsed.skipped.invalid) msg += `（无效 ${parsed.skipped.invalid} 无教师信息）`
    if (parsed.skipped.missingYear) {
      msg += defaultYear
        ? `（${parsed.skipped.missingYear} 条无年度，已按你的选择归入 ${defaultYear}）`
        : `（${parsed.skipped.missingYear} 条仍缺年度，写入前必须补填）`
    }
    const exact = parsed.records.filter(r => r.matchType === 'exact').length
    const pending = parsed.records.filter(r => !r.dimension).length
    msg += `，自动精确匹配 ${exact} 条，${pending} 条待确认`
    ElMessage.success({ message: msg, duration: 8000 })

    currentBatchId.value = batchId
    await reloadPending()
    activeTab.value = 'confirm'
  } catch (error) {
    if (error === 'cancel' || error === 'close') return
    ElMessage.error('导入失败：' + error.message)
  } finally { importing.value = false }
}

async function handleSeedMappings() {
  seeding.value = true
  try {
    const added = await seedDefaultMappings()
    await refreshMappings()
    ElMessage.success(added ? `已写入 ${added} 条默认类别映射（共 ${DEFAULT_MAPPINGS.length} 种学校导出类别）` : '默认类别映射已全部存在，无需重复初始化')
  } finally { seeding.value = false }
}

/* ==================== 建议归类 ==================== */

async function applyCategorySuggestion(sc) {
  if (!sc.target) { ElMessage.warning('请先选择目标维度'); return }
  let changed = 0
  for (const r of pendingRows.value) {
    if (r.decision === 'pending' && !r.dimension && r.rawCategory === sc.rawCategory) {
      await updatePendingRecord(r.id, { dimension: sc.target, matchType: sc.source === 'exact' ? 'exact' : 'manual', confirmed: true })
      changed++
    }
  }
  if (changed) {
    ElMessage.success(`已将类别「${sc.rawCategory}」的 ${changed} 条记录归入「${sc.target}」`)
    await reloadPending()
  }
}

async function applyAllSuggestions() {
  if (!suggestedCategories.value.length) return
  await ElMessageBox.confirm(
    `将 ${suggestedTotalCount.value} 条未归类记录按系统建议归类？\n\n${suggestedCategories.value.map(s => `· ${s.rawCategory} ×${s.count} → 建议「${s.target || '(空，请先选择)'}」`).join('\n').slice(0, 1200)}`,
    '批量应用建议',
    { confirmButtonText: '全部应用', cancelButtonText: '取消', type: 'warning' }
  )
  applySuggesting.value = true
  try {
    let totalChanged = 0
    for (const sc of suggestedCategories.value) {
      if (!sc.target) continue
      for (const r of pendingRows.value) {
        if (r.decision === 'pending' && !r.dimension && r.rawCategory === sc.rawCategory) {
          await updatePendingRecord(r.id, { dimension: sc.target, matchType: 'manual', confirmed: true })
          totalChanged++
        }
      }
    }
    await reloadPending()
    ElMessage.success(`已应用建议，共归类 ${totalChanged} 条`)
  } finally { applySuggesting.value = false }
}

async function applySuggestionToRow(row) {
  const s = getSuggestion(row)
  if (!s.dimension) { ElMessage.warning('此条无系统建议，请手动选择维度'); return }
  await updatePendingRecord(row.id, { dimension: s.dimension, matchType: s.source === 'exact' ? 'exact' : 'manual', confirmed: true })
  row.dimension = s.dimension; row.matchType = s.source === 'exact' ? 'exact' : 'manual'; row.confirmed = true
  ElMessage.success(`已采纳建议 → 「${s.dimension}」`)
}

/* ==================== 待确认操作 ==================== */

function onSelectionChange(rows) { selectedIds.value = rows.map(r => r.id) }
async function patchRow(id, patch) { await updatePendingRecord(id, patch) }

async function onDimensionChange(row, value) {
  const dimension = value || ''
  const matchType = dimension ? (row.matchType === 'exact' ? 'exact' : 'manual') : 'pending'
  await updatePendingRecord(row.id, { dimension, matchType, confirmed: !!dimension })
}

async function decide(row, decision) {
  if (decision === 'confirm' && !row.dimension) { ElMessage.warning('请先选择归类维度'); return }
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
  const validIds = selectedIds.value.filter(id => pendingRows.value.find(x => x.id === id)?.dimension)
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

  const invalidRows = pendingRows.value.filter(r => r.decision === 'confirm' && (!r.year || !r.dimension))
  if (invalidRows.length) {
    ElMessage.warning(`有 ${invalidRows.length} 条已确认记录缺少年份或考核维度，请先补填；这些记录不会写入`)
    return
  }

  const teachers = dataStore.activeTeachers, plans = dataStore.plans
  const years = Array.from(new Set(pendingRows.value.filter(r => r.decision === 'confirm' && r.dimension).map(r => r.year || new Date().getFullYear())))
  const rows = []; let unmatched = 0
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

  const sealedAffected = years.some(isSealedYear)

  await ElMessageBox.confirm(
    h('div', { class: 'confirm-body' }, [
      h('p', null, `将 ${counts.value.confirm} 条已确认记录写入考核表，汇总预览：`),
      h('pre', { class: 'confirm-detail' }, rows.join('\n').slice(0, 1200) || '（无数据）'),
      sealedAffected
        ? h('p', { class: 'confirm-warn' }, `⚠ 本次写入包含 ${SEALED_YEARS_LABEL} 年已盖章确认的考核数据，写入会同步重算个人绩效、年度总评与看板，并记录修改日志。`)
        : null,
      unmatched ? h('p', { class: 'confirm-warn' }, `⚠ 其中 ${unmatched} 条未能匹配到教师，将被跳过`) : null,
    ].filter(Boolean)),
    sealedAffected ? '修改已确认年度考核' : '执行写入',
    { confirmButtonText: '确认写入', cancelButtonText: '取消', type: 'warning' }
  )

  committing.value = true
  try {
    const result = await commitConfirmed(currentBatchId.value, { teachers: dataStore.activeTeachers, plans: dataStore.plans, actor: auth.user?.username })
    await dataStore.loadAssessments()
    await reloadPending()
    const skipReasons = {}
    for (const item of result.skipped || []) {
      const reason = String(item.reason || '其他原因').replace(/（.*?）/g, '')
      skipReasons[reason] = (skipReasons[reason] || 0) + 1
    }
    const skippedTip = Object.keys(skipReasons).length
      ? '，跳过 ' + Object.entries(skipReasons).map(([reason, count]) => `${count} 条${reason}`).join('、')
      : ''
    ElMessage.success(`已写入 ${result.written} 条，影响 ${result.years?.length || 0} 个年度${skippedTip}`)
  } catch (error) { ElMessage.error('写入失败：' + error.message) }
  finally { committing.value = false }
}

/* ==================== 类别映射 ==================== */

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
  newMapping.rawValue = ''; newMapping.dimension = ''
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
    if (changed) { ElMessage.success(`已添加映射，当前批次 ${changed} 条记录已自动归类`); await reloadPending(); return }
  }
  ElMessage.success('已添加映射')
}

async function updateMapping(row, value) {
  await db.perfMappings.update(row.id, { dimension: value })
  await refreshMappings(); ElMessage.success('已更新')
}
async function removeMapping(row) {
  await db.perfMappings.delete(row.id)
  await refreshMappings(); ElMessage.success('已删除')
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

/* 步骤条 */
.step-bar {
  display: flex; align-items: center; gap: 6px; margin-bottom: 14px;
  background: linear-gradient(135deg, #f4f8ff, #f0f5ff);
  border: 1px solid #dbe7ff; border-radius: 8px; padding: 10px 16px;
  font-size: 13px; color: #606266;
}
.step-item { display: inline-flex; align-items: center; gap: 6px; }
.step-item .n {
  display: inline-flex; align-items: center; justify-content: center;
  width: 20px; height: 20px; border-radius: 50%;
  background: #409eff; color: #fff; font-size: 11px; font-weight: 600;
}
.step-arrow { color: #c0c4cc; }
.step-item.done .n { background: #67c23a; }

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

/* 建议归类面板 */
.suggest-panel {
  background: #fff8e1; border: 1px solid #ffe082; border-radius: 8px;
  padding: 14px 18px; margin-bottom: 14px;
}
.suggest-panel-header {
  display: flex; justify-content: space-between; align-items: center;
  margin-bottom: 10px;
}
.suggest-title { font-weight: 600; color: #8b6914; font-size: 14px; }
.suggest-cats { display: grid; grid-template-columns: repeat(auto-fill, minmax(420px, 1fr)); gap: 8px; }
.suggest-cat {
  background: #fff; border: 1px solid #f0e0b0; border-radius: 6px;
  padding: 8px 12px;
}
.suggest-cat-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; }
.suggest-cat-name { font-size: 13px; font-weight: 600; color: #606266; }
.suggest-cat-body { display: flex; gap: 8px; align-items: center; font-size: 12px; color: #909399; flex-wrap: wrap; }
.suggest-cat-reason { flex: 1; min-width: 120px; }

/* 建议内联 */
.suggest-inline { display: inline-flex; gap: 6px; align-items: center; }
.suggest-reason { font-size: 11px; color: #909399; }
.no-suggest { color: #c0c4cc; font-size: 12px; }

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
