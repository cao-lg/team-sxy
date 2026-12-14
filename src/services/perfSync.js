/**
 * 学校绩效数据对接适配层 + 管理员确认工作流
 *
 * 工作流：
 *   Excel 上传 → 解析成 raw rows → 自动归类（映射表 + 关键词）→ 存入 importBatches + pendingRecords
 *   管理员进入「待确认数据」页面 → 可改维度/改分数/改教师 → 逐条或批量确认/驳回
 *   确认后 → 写入 perfRecords → 按年度聚合 → 更新 assessments
 */
import { db, DIMENSIONS, isTeamTeacher, DEFAULT_WEIGHTS } from '@/db'
import { syncTeachersFromExcel } from '@/db/seed'
import { calcCompletionRate, round1, buildAnnualScores, toFiniteNumber } from './scoring'
import { snapshotSealedAssessments, diffAssessmentSnapshots, recordSealedChanges } from './assessmentChangeLog'
import { isSealedYear } from './sealedYears'

/* ---------------- 字段适配 ---------------- */

export const FIELD_ALIASES = {
  teacherCode: ['教工号', 'JGH', '工号', '教师工号'],
  teacherName: ['姓名', 'XM', '教师姓名'],
  year: ['年份', 'NF', '年度', '学年', 'XN'],
  score: ['分数', 'FS', '得分', '分值'],
  status: ['审批状态', 'SPZT', '状态', 'ZT'],
  evidence: ['证明文件', 'ZMWJ', '佐证材料', '附件'],
  department: ['学院', 'XY', '部门'],
  recordId: ['ID', 'id', '业务编号']
}

// 项目名称：学校无统一字段，按优先级取第一个非空值
export const ITEM_NAME_ALIASES = [
  '项目名称', 'XMMC', '赛项名称', 'SXMC', '赛事名称', 'SSMC', '竞赛名字', 'JSMZ',
  '技术名称', 'JSMC', '课题名称', '课程名称', '教材名称', '专利名称', '培训名称',
  '标题', 'BT', '项目类别', 'XMLB'
]

// 绩效类别：按优先级取第一个非空值，作为归类依据
export const CATEGORY_ALIASES = [
  '分类', 'FL', '类型', 'LX', '项目类别', 'XMLB', '教材分类', 'JCFL', '教材类型', 'JCLX',
  '赛事类别', 'SSLB', '培训类别', 'PXLB', '获奖类别', 'HJLB', '获奖类型', 'HJLX',
  '类别'
]

// 描述信息：由多个业务字段拼接
export const DESC_ALIASES = [
  '获奖等级', 'HJDJ', '级别', 'JB', '项目排名', 'XMPM', '主办单位', 'ZBDW',
  '承办单位名称', 'CBDWMC', '出版单位', 'CBDW', '评分记录', 'PFJL', '建议', 'JY'
]

export const DATE_ALIASES = [
  '日期', '结项日期', '日期时间', '立项日期', '完成日期', '时间', '立项时间', '日期'
]

export const PARTICIPANT_ALIASES = ['参与教师', 'CYJS', '参赛学生姓名', 'CSXSXM']

function normalizeKey(key) {
  return String(key).replace(/\s+/g, '').toUpperCase()
}

function pickValue(row, aliases) {
  const keys = Object.keys(row || {})
  for (const alias of aliases) {
    const target = normalizeKey(alias)
    const hit = keys.find(k => normalizeKey(k) === target)
    if (hit === undefined) continue
    const value = row[hit]
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      return String(value).trim()
    }
  }
  return ''
}

function toNumber(value) {
  if (value === undefined || value === null) return 0
  const num = parseFloat(String(value).replace(/[^\d.\-]/g, ''))
  return Number.isFinite(num) ? num : 0
}

function parseYear(value) {
  if (!value) return 0
  const match = String(value).match(/(20\d{2})/)
  return match ? parseInt(match[1], 10) : 0
}

export function isPassed(status) {
  if (!status) return true
  return !/驳回|不通过|退回|撤销|作废|退回修改|删除/.test(status)
}

export function splitParticipants(text) {
  if (!text) return []
  return String(text)
    .split(/[、,，;；\/|\s]+/)
    .map(s => s.trim())
    .filter(s => s && s.length <= 20)
    .filter((s, i, arr) => arr.indexOf(s) === i)
}

function buildDescription(row) {
  const parts = DESC_ALIASES
    .map(alias => pickValue(row, [alias]))
    .filter(Boolean)
  return parts.filter((s, i, arr) => arr.indexOf(s) === i).slice(0, 4).join('；')
}

/* ---------------- 七维度归类 ---------------- */

export const DIMENSION_KEYWORDS = {
  '专业建设': ['专业群', '人才培养方案', '专业申报', '专业评估', '品牌专业', '产业学院', '实训基地', '专业建设'],
  '课程与教学改革': ['课程改革', '课程标准', '课程思政', '教学改革', '课堂革命', '精品课程', '资源库', '模块化', '教学能力', '教学成果'],
  '教材建设': ['规划教材', '校本教材', '教材编写', '教材出版', '主编', '副主编', '编著', '讲义', '教材'],
  '职业技能竞赛': ['技能竞赛', '技能大赛', '技能赛', '赛项', '赛事', '指导学生', '参赛获奖', '竞赛', '大赛', '国赛', '省赛', '世赛'],
  '科研及社会服务': ['社会培训', '技术服务', '横向课题', '纵向课题', '课题', '论文', '专利', '著作权', '科研', '立项', '期刊', '刊物', '成果转化'],
  '个人培训': ['进修', '访学', '研修', '培训', '学历提升', '证书', '派出'],
  '其他规划': ['学术交流', '团队协作', '荣誉', '讲座', '论坛', '其他']
}

const KEYWORD_INDEX = Object.entries(DIMENSION_KEYWORDS)
  .flatMap(([dimension, words]) => words.map(word => ({ word, dimension })))
  .sort((a, b) => b.word.length - a.word.length)

/* 默认类别映射种子（学校 Excel 实际出现的类别全覆盖） */
export const DEFAULT_MAPPINGS = [
  { rawValue: '实训基地建设', dimension: '专业建设' },
  { rawValue: '精品资源共享课程建设', dimension: '课程与教学改革' },
  { rawValue: '课程思政', dimension: '课程与教学改革' },
  { rawValue: '课程思政教育教学改革研究项目', dimension: '课程与教学改革' },
  { rawValue: '教改项目', dimension: '课程与教学改革' },
  { rawValue: '校级教改项目', dimension: '课程与教学改革' },
  { rawValue: '教学团队', dimension: '课程与教学改革' },
  { rawValue: '教师教学比赛奖励', dimension: '课程与教学改革' },
  { rawValue: '教材建设', dimension: '教材建设' },
  { rawValue: '指导学生参与各类技能竞赛获奖', dimension: '职业技能竞赛' },
  { rawValue: '指导学生参与创新创业比赛获奖', dimension: '职业技能竞赛' },
  { rawValue: '指导学生参与综合素质比赛获奖', dimension: '职业技能竞赛' },
  { rawValue: '纵向到账经费', dimension: '科研及社会服务' },
  { rawValue: '纵向科研项目', dimension: '科研及社会服务' },
  { rawValue: '横向到账经费', dimension: '科研及社会服务' },
  { rawValue: '校企合作横向技术培训及技术服务项目', dimension: '科研及社会服务' },
  { rawValue: '非学历培训', dimension: '科研及社会服务' },
  { rawValue: '软件著作权', dimension: '科研及社会服务' },
  { rawValue: '学术著作', dimension: '科研及社会服务' },
  { rawValue: '技术转让', dimension: '科研及社会服务' },
  { rawValue: '发表论文', dimension: '科研及社会服务' },
  { rawValue: '教师荣誉称号', dimension: '其他规划' },
  { rawValue: '部门教师承担社会职务', dimension: '其他规划' }
]

export function normalizeCategory(value) {
  return String(value || '').replace(/\s+/g, '').trim()
}

export function matchDimension(input, mapping = {}) {
  const raw = normalizeCategory(input.rawCategory)
  const defaultHit = raw ? DEFAULT_MAPPINGS.find(m => normalizeCategory(m.rawValue) === raw) : null
  if (raw && mapping[raw]) {
    return { dimension: mapping[raw], matchType: 'exact' }
  }
  if (defaultHit) {
    return { dimension: defaultHit.dimension, matchType: 'exact', source: 'default' }
  }
  const text = [input.rawCategory, input.itemName, input.description].join(' ')
  for (const item of KEYWORD_INDEX) {
    if (text.includes(item.word)) {
      return { dimension: item.dimension, matchType: 'keyword' }
    }
  }
  return { dimension: '', matchType: 'pending' }
}

/**
 * 给一条未归类记录生成系统建议（维度 + 命中关键词 + 建议理由）
 * 即使显式匹配和关键词都没命中也给个兜底建议
 */
export function suggestDimension(input) {
  // 1) 先查精确映射
  const raw = normalizeCategory(input.rawCategory)
  const mapping = {} // 建议函数不依赖数据库，纯本地
  if (raw && DEFAULT_MAPPINGS.find(m => normalizeCategory(m.rawValue) === raw)) {
    const hit = DEFAULT_MAPPINGS.find(m => normalizeCategory(m.rawValue) === raw)
    return { dimension: hit.dimension, reason: `默认映射：${hit.rawValue} → ${hit.dimension}`, source: 'exact' }
  }

  // 2) 在 类别值 + 项目名 + 描述 全文里扫关键词
  const text = [input.rawCategory, input.itemName, input.description].filter(Boolean).join(' ')
  for (const item of KEYWORD_INDEX) {
    if (text.includes(item.word)) {
      return { dimension: item.dimension, reason: `关键词命中「${item.word}」`, source: 'keyword' }
    }
  }

  // 3) 词频/规则兜底
  const cat = input.rawCategory || ''
  const name = input.itemName || ''
  if (/成果转化|知识产权|专利转化|技术落地/.test(text)) {
    return { dimension: '科研及社会服务', reason: '规则兜底：成果转化类归入 科研及社会服务', source: 'rule' }
  }
  if (/规划教材|校本教材|讲义|出版/.test(text)) {
    return { dimension: '教材建设', reason: '规则兜底：出版/教材类归入 教材建设', source: 'rule' }
  }
  if (/教学比赛|课堂革命|教学成果|示范课|精品课|资源库|在线课程/.test(text)) {
    return { dimension: '课程与教学改革', reason: '规则兜底：教学改革类归入 课程与教学改革', source: 'rule' }
  }
  if (/国赛|省赛|世赛|大赛|竞赛|技能赛|创新创业比赛/.test(text)) {
    return { dimension: '职业技能竞赛', reason: '规则兜底：竞赛类归入 职业技能竞赛', source: 'rule' }
  }
  if (/课题|项目|论文|期刊|经费|科研|著作|研究/.test(text)) {
    return { dimension: '科研及社会服务', reason: '规则兜底：科研/经费类归入 科研及社会服务', source: 'rule' }
  }
  if (/荣誉|称号|社会职务|大师工作室|名师|团队/.test(text)) {
    return { dimension: '其他规划', reason: '规则兜底：荣誉/称号/团队类归入 其他规划', source: 'rule' }
  }

  return { dimension: '', reason: '未命中任何规则，需要管理员判断', source: 'none' }
}

/* ---------------- 行解析 ---------------- */

export function buildBizKey({ teacherCode, teacherName, year, sourceRecordId, recordId, rawCategory, itemName, bizKey }) {
  let identity = sourceRecordId || recordId
  if (!identity && bizKey) {
    const parts = String(bizKey).split('|')
    if (parts.length >= 3) identity = parts.slice(2).join('|')
  }
  if (!identity) identity = `${rawCategory}#${itemName}`
  return [teacherCode || teacherName, year || '-', identity].join('|')
}

export function parseSchoolRow(row, mapping = {}, options = {}) {
  const teacherCode = pickValue(row, FIELD_ALIASES.teacherCode)
  const teacherName = pickValue(row, FIELD_ALIASES.teacherName)
  if (!teacherCode && !teacherName) return null

  let year = parseYear(pickValue(row, FIELD_ALIASES.year))
  if (!year) {
    const allKeys = Object.keys(row || {})
    for (const key of allKeys) {
      if (/日期|时间|年份|年月/.test(key)) {
        year = parseYear(row[key])
        if (year) break
      }
    }
  }

  const hasSourceYear = !!year
  const fallbackYear = Number(options.defaultYear) || null
  if (!year && fallbackYear) year = fallbackYear
  const yearSource = hasSourceYear ? 'source' : (year ? 'assigned' : 'missing')

  const status = pickValue(row, FIELD_ALIASES.status)
  const rawCategory = pickValue(row, CATEGORY_ALIASES)
  const itemName = pickValue(row, ITEM_NAME_ALIASES) || rawCategory || '未命名项目'
  const description = buildDescription(row)
  const score = toNumber(pickValue(row, FIELD_ALIASES.score))
  const evidence = pickValue(row, FIELD_ALIASES.evidence)
  const participants = splitParticipants(pickValue(row, PARTICIPANT_ALIASES))
  const recordId = pickValue(row, FIELD_ALIASES.recordId)
  const department = pickValue(row, FIELD_ALIASES.department)

  const bizKey = buildBizKey({ teacherCode, teacherName, year, sourceRecordId: recordId, rawCategory, itemName })
  const matched = matchDimension({ rawCategory, itemName, description }, mapping)

  return {
    bizKey,
    sourceRecordId: recordId,
    yearSource,
    teacherCode,
    teacherName,
    year,
    rawCategory,
    itemName,
    description,
    score,
    evidence,
    auditStatus: status,
    participants,
    department,
    dimension: matched.dimension,
    matchType: matched.matchType,
    confirmed: matched.matchType === 'exact',
    active: true
  }
}

export function parseSchoolRows(rows, mapping = {}, options = {}) {
  const records = []
  const skipped = { rejected: 0, invalid: 0, missingYear: 0 }
  const fallbackYear = Number(options.defaultYear) || null
  for (const row of rows) {
    const record = parseSchoolRow(row, mapping, { defaultYear: fallbackYear })
    if (!record) { skipped.invalid++; continue }
    if (record.yearSource !== 'source') skipped.missingYear++
    if (!isPassed(record.auditStatus)) { skipped.rejected++; continue }
    records.push(record)
  }
  return { records, skipped }
}

/* ---------------- 管理员确认工作流 ---------------- */

export async function createImportBatch(fileName, rows, mapping = {}, options = {}) {
  const parsed = parseSchoolRows(rows, mapping, options)

  // 1) 先给现有团队成员补 code 字段（不追加非团队教师）
  const syncResult = await syncTeachersFromExcel(
    parsed.records.map(r => ({ teacherName: r.teacherName, teacherCode: r.teacherCode }))
  )

  // 2) 团队过滤：以数据库中的正式教师身份为准（含审批入队的新成员），
  //    同时兼容固定名单；不能仅凭 Excel 中出现姓名就扩大团队。
  const teamTeachers = await db.teachers.toArray()
  const teamRecords = parsed.records.filter(r => {
    const teacher = teamTeachers.find(t =>
      (r.teacherCode && t.code && String(t.code) === String(r.teacherCode)) ||
      (r.teacherName && t.name === r.teacherName)
    )
    return teacher ? isTeamTeacher(teacher) : isTeamTeacher({ name: r.teacherName, code: r.teacherCode })
  })
  const nonTeamSkipped = parsed.records.length - teamRecords.length

  const batch = {
    fileName,
    createdAt: new Date().toISOString(),
    status: 'pending',
    totalCount: rows.length,
    acceptedCount: teamRecords.length,
    rejectedCount: parsed.skipped.rejected + nonTeamSkipped,
    invalidCount: parsed.skipped.invalid,
    teacherUpdated: syncResult.updated,
    nonTeamSkipped
  }
  const batchId = await db.transaction('rw', db.importBatches, db.pendingRecords, async () => {
    const id = await db.importBatches.add(batch)
    for (const rec of teamRecords) {
      await db.pendingRecords.add({ batchId: id, decision: 'pending', ...rec })
    }
    return id
  })
  return { batchId, batch, parsed, teacherSync: syncResult, teamFilter: { passed: teamRecords.length, skipped: nonTeamSkipped } }
}

export async function listBatches() {
  return db.importBatches.orderBy('createdAt').reverse().toArray()
}

export async function listPendingRecords(batchId, decisionFilter = 'pending') {
  let col = db.pendingRecords.where('batchId').equals(batchId)
  if (decisionFilter) col = col.and(item => item.decision === decisionFilter)
  return col.sortBy('id')
}

export async function countByDecision(batchId) {
  const list = await db.pendingRecords.where('batchId').equals(batchId).toArray()
  const result = { total: list.length, pending: 0, confirm: 0, reject: 0, skip: 0 }
  list.forEach(r => { if (result[r.decision] !== undefined) result[r.decision]++ })
  return result
}

export async function updatePendingRecord(id, patch) {
  const current = await db.pendingRecords.get(id)
  if (!current) throw new Error('待确认记录不存在，可能已被其他标签页删除')
  const next = { ...current, ...patch }
  // 年度、教师或来源编号变化后必须重建业务键，否则补填年度仍会保留“-”年度。
  const bizKey = buildBizKey(next)
  await db.pendingRecords.update(id, { ...patch, bizKey })
}

export async function bulkSetDecision(batchId, decision, recordIds = null) {
  await db.transaction('rw', db.pendingRecords, async () => {
    const all = await db.pendingRecords.where('batchId').equals(batchId).toArray()
    for (const r of all) {
      if (!recordIds || recordIds.includes(r.id)) {
        await db.pendingRecords.update(r.id, { decision })
      }
    }
  })
}

export async function commitConfirmed(batchId, { teachers, plans, actor = 'system' }) {
  const sealedBefore = await snapshotSealedAssessments()
  const confirmed = await db.pendingRecords
    .where('batchId').equals(batchId)
    .and(r => r.decision === 'confirm')
    .toArray()

  if (!confirmed.length) return { written: 0, skipped: [] }

  const skipped = []
  const deduped = []
  const seen = new Set()
  for (const rec of confirmed) {
    if (!rec.year) {
      skipped.push({ id: rec.id, reason: '缺少年份，请先在待确认列表补填' })
      continue
    }
    if (!rec.dimension) {
      skipped.push({ id: rec.id, reason: '未选择考核维度' })
      continue
    }
    if (!findTeacher(teachers || [], rec)) {
      skipped.push({ id: rec.id, reason: `未匹配到团队教师（${rec.teacherName || rec.teacherCode}）` })
      continue
    }
    if (seen.has(rec.bizKey)) continue
    seen.add(rec.bizKey)
    deduped.push({
      bizKey: rec.bizKey,
      teacherCode: rec.teacherCode,
      teacherName: rec.teacherName,
      year: rec.year,
      rawCategory: rec.rawCategory,
      itemName: rec.itemName,
      description: rec.description,
      score: rec.score,
      auditStatus: rec.auditStatus,
      evidence: rec.evidence,
      participants: rec.participants || [],
      department: rec.department,
      dimension: rec.dimension,
      matchType: rec.matchType || 'manual',
      confirmed: true,
      active: true
    })
  }

  const years = Array.from(new Set(deduped.map(r => r.year).filter(Boolean)))

  // 幂等写入：bizKey 是业务唯一键。重复提交同一批次时更新原记录并重新激活，
  // 不能再次 bulkAdd，也不能停用其他年度/其他批次的 active 绩效。
  await db.transaction('rw', db.perfRecords, db.perfSyncLogs, async () => {
    const keys = deduped.map(r => r.bizKey)
    const existing = await db.perfRecords.where('bizKey').anyOf(keys).toArray()
    const existingByKey = new Map(existing.map(r => [r.bizKey, r]))
    for (const record of deduped) {
      const old = existingByKey.get(record.bizKey)
      if (old?.id) await db.perfRecords.update(old.id, { ...record, active: true })
      else await db.perfRecords.add(record)
    }
    for (const year of years) {
      await db.perfSyncLogs.add({
        year, syncedAt: new Date().toISOString(),
        count: deduped.filter(r => r.year === year).length, batchId
      })
    }
  })

  // 只重算本次涉及年度；读取 active 时不能用 where('active').equals(1)，
  // 因为 IndexedDB 有效索引不包含 boolean，true/false 都无法这样命中。
  const allRecords = await db.perfRecords.toArray()
  const activeRecords = allRecords.filter(r => r.active !== false)
  const weightSetting = await db.settings.where('key').equals('scoring_weights').first()
  const weights = { ...DEFAULT_WEIGHTS, ...(weightSetting?.value || {}) }
  const aggregations = {}
  for (const year of years) {
    const result = aggregateRecords(activeRecords.filter(r => r.year === year), { teachers, plans, year })
    aggregations[year] = await writeToAssessments(result.rows, { plans, year, weights })
  }

  const counts = await countByDecision(batchId)
  const allDone = counts.pending === 0
  await db.importBatches.update(batchId, { status: allDone ? 'confirmed' : 'partial', committedAt: new Date().toISOString() })

  const sealedChanges = diffAssessmentSnapshots(sealedBefore, await snapshotSealedAssessments())
  await recordSealedChanges({
    actor,
    action: '绩效导入写入考核表',
    reason: `导入批次 ${batchId}`,
    changes: sealedChanges
  })

  return { written: deduped.length, years, aggregations, skipped, sealedChanges: sealedChanges.length }
}

/** 兼容旧流程：跳过管理员确认直接同步 */
export async function syncYear(year, records) {
  const deduped = []
  const seen = new Set()
  for (const record of records) {
    if (seen.has(record.bizKey)) continue
    seen.add(record.bizKey)
    deduped.push({ ...record, year })
  }
  await db.transaction('rw', db.perfRecords, db.perfSyncLogs, async () => {
    await db.perfRecords.where('year').equals(year).delete()
    if (deduped.length) await db.perfRecords.bulkAdd(deduped)
    await db.perfSyncLogs.add({ year, syncedAt: new Date().toISOString(), count: deduped.length })
  })
  return deduped.length
}

export async function loadMappings() {
  const list = await db.perfMappings.toArray()
  const map = {}
  list.forEach(item => { map[normalizeCategory(item.rawValue)] = item.dimension })
  return { list, map }
}

/* ---------------- 汇总与写入 ---------------- */

function findTeacher(teachers, record) {
  if (record.teacherCode) {
    const byCode = teachers.find(t => t.code && String(t.code) === String(record.teacherCode))
    if (byCode) return byCode
  }
  if (record.teacherName) {
    return teachers.find(t => t.name === record.teacherName) || null
  }
  return null
}

export function aggregateRecords(records, { teachers, plans, year }) {
  const buckets = new Map()
  const unmatched = []
  const pending = []

  for (const record of records) {
    if (!record.active) continue
    if (!record.dimension) { pending.push(record); continue }
    const teacher = findTeacher(teachers, record)
    if (!teacher) { unmatched.push(record); continue }
    const key = `${teacher.id}|${year}|${record.dimension}`
    if (!buckets.has(key)) {
      buckets.set(key, { teacherId: teacher.id, teacherName: teacher.name, teacherCode: teacher.code || record.teacherCode, year, dimension: record.dimension, score: 0, count: 0, items: [] })
    }
    const bucket = buckets.get(key)
    bucket.score += record.score || 0
    bucket.count++
    if (record.itemName) bucket.items.push(record.itemName)
  }

  const rows = Array.from(buckets.values()).map(bucket => {
    const plan = plans.find(p => p.teacherId === bucket.teacherId && p.year === year && p.dimension === bucket.dimension)
    const hasPlan = !!plan
    const expectedTarget = hasPlan ? toFiniteNumber(plan.expectedTarget) : 0
    const score = round1(bucket.score)
    const completionRate = calcCompletionRate(score, expectedTarget)
    return { ...bucket, score, expectedTarget, hasPlan, completionRate }
  }).sort((a, b) => a.teacherName.localeCompare(b.teacherName))

  return { rows, unmatched, pending }
}

export async function writeToAssessments(rows, { plans = [], year = null, weights = DEFAULT_WEIGHTS } = {}) {
  const existing = await db.assessments.toArray()
  const index = new Map()
  const duplicateIds = []

  // 同一教师/年/维度若历史上产生重复行，只保留最早的一条，避免看板重复加权。
  for (const item of existing) {
    const key = `${item.teacherId}|${item.year}|${item.dimension}`
    if (index.has(key)) {
      duplicateIds.push(item.id)
    } else {
      index.set(key, { ...item })
    }
  }

  let added = 0, updated = 0
  const affectedGroups = new Set()

  await db.transaction('rw', db.assessments, async () => {
    for (const row of rows) {
      const key = `${row.teacherId}|${row.year}|${row.dimension}`
      const old = index.get(key)
      const plan = plans.find(p => p.teacherId === row.teacherId && p.year === row.year && p.dimension === row.dimension)
      // 本次导入的维度以最新规划为目标；同组其他维度见下方“不得反向覆盖”。
      const expectedTarget = plan
        ? toFiniteNumber(plan.expectedTarget)
        : toFiniteNumber(old?.expectedTarget ?? row.expectedTarget)
      const actual = round1(toFiniteNumber(row.score))
      const record = {
        ...(old || {}),
        teacherId: row.teacherId,
        teacherName: row.teacherName || old?.teacherName,
        year: row.year,
        dimension: row.dimension,
        expectedTarget,
        actualAchievement: actual,
        completionRate: calcCompletionRate(actual, expectedTarget),
        actualText: row.items?.slice(0, 3).join('；') || old?.actualText || '',
        totalScore: actual,
        selfScore: round1(actual * 0.7),
        teamScore: round1(actual * 0.3)
      }
      if (!old) added++
      else updated++
      index.set(key, record)
      affectedGroups.add(`${row.teacherId}|${row.year}`)
    }

    // 年度总评必须基于该教师该年全部七个维度，而不是只基于本次导入的维度。
    for (const groupKey of affectedGroups) {
      const [teacherIdRaw, yearRaw] = groupKey.split('|')
      const teacherId = Number(teacherIdRaw)
      const groupYear = Number(yearRaw)
      const group = [...index.values()].filter(r => r.teacherId === teacherId && Number(r.year) === groupYear)
      if (!group.length) continue

      const oldTeam = group
        .map(r => r.teamContribScore)
        .find(v => v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v)))
      const teamContribScore = oldTeam === undefined ? 80 : toFiniteNumber(oldTeam, 80)

      for (const record of group) {
        const plan = plans.find(p => p.teacherId === teacherId && p.year === groupYear && p.dimension === record.dimension)
        if (plan && !toFiniteNumber(record.expectedTarget)) {
          record.expectedTarget = toFiniteNumber(plan.expectedTarget)
          record.completionRate = calcCompletionRate(record.actualAchievement, record.expectedTarget)
        }
      }

      // 只有已存在盖章个人合计的年度才沿用“个人合计”口径；
      // 新建/测试数据没有该字段时仍按阶梯分计算，避免影响普通年度。
      const hasStamped = group.some(row => row.personalTotal != null)
      const stamped = isSealedYear(groupYear) && hasStamped
        ? round1(group.reduce((sum, row) => sum + toFiniteNumber(row.actualAchievement), 0))
        : null
      const annual = buildAnnualScores(group, teamContribScore, weights, { personalTotal: stamped })
      for (const record of group) {
        Object.assign(record, annual)
        if (record.id) await db.assessments.put(record)
        else {
          const id = await db.assessments.add(record)
          record.id = id
        }
      }
    }

    if (duplicateIds.length) await db.assessments.bulkDelete(duplicateIds)
  })

  return { added, updated, duplicatesRemoved: duplicateIds.length, year }
}

export function summarize(records) {
  const result = { total: records.length, exact: 0, keyword: 0, pending: 0, manual: 0, score: 0 }
  records.forEach(item => {
    if (item.matchType === 'exact') result.exact++
    else if (item.matchType === 'keyword') result.keyword++
    else if (item.matchType === 'manual') result.manual++
    else result.pending++
    result.score += item.score || 0
  })
  return result
}

/* ---------------- 默认类别映射种子（已提升到文件顶部 export） ---------------- */

export async function seedDefaultMappings() {
  const existing = await db.perfMappings.toArray()
  const existingValues = new Set(existing.map(m => normalizeCategory(m.rawValue)))
  let added = 0
  for (const m of DEFAULT_MAPPINGS) {
    if (!existingValues.has(normalizeCategory(m.rawValue))) {
      await db.perfMappings.add(m)
      added++
    }
  }
  return added
}

export { DIMENSIONS }
