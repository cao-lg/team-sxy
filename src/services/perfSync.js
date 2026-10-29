/**
 * 学校绩效数据对接适配层
 *
 * 学校仅开放《教职工绩效考核信息（T_GXJG_JZGJXKHXX）》中已有字段时，
 * 本模块负责：字段适配（多字段回退）→ 七维度归类（精确/关键词/待确认）→ 汇总写入考核表。
 */
import { db, DIMENSIONS } from '@/db'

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
  '赛事类别', 'SSLB', '培训类别', 'PXLB', '获奖类别', 'HJLB', '获奖类型', 'HJLX'
]

// 描述信息：由多个业务字段拼接
export const DESC_ALIASES = [
  '获奖等级', 'HJDJ', '级别', 'JB', '项目排名', 'XMPM', '主办单位', 'ZBDW',
  '承办单位名称', 'CBDWMC', '出版单位', 'CBDW', '评分记录', 'PFJL', '建议', 'JY'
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
  const match = String(value || '').match(/(20\d{2})/)
  return match ? parseInt(match[1], 10) : 0
}

/** 使用状态文本判定是否为“已审核通过”，无状态视为通过，驳回类状态排除 */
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

export function normalizeCategory(value) {
  return String(value || '').replace(/\s+/g, '').trim()
}

/**
 * 三级匹配：映射表精确 → 关键词 → 待确认
 * @param {{rawCategory:string,itemName:string,description:string}} input
 * @param {Record<string,string>} mapping 归一化类别 → 维度
 */
export function matchDimension(input, mapping = {}) {
  const raw = normalizeCategory(input.rawCategory)
  if (raw && mapping[raw]) {
    return { dimension: mapping[raw], matchType: 'exact' }
  }
  const text = [input.rawCategory, input.itemName, input.description].join(' ')
  for (const item of KEYWORD_INDEX) {
    if (text.includes(item.word)) {
      return { dimension: item.dimension, matchType: 'keyword' }
    }
  }
  return { dimension: '', matchType: 'pending' }
}

/* ---------------- 行解析 ---------------- */

export function parseSchoolRow(row, mapping = {}) {
  const teacherCode = pickValue(row, FIELD_ALIASES.teacherCode)
  const teacherName = pickValue(row, FIELD_ALIASES.teacherName)
  if (!teacherCode && !teacherName) return null

  const year = parseYear(pickValue(row, FIELD_ALIASES.year))
  const status = pickValue(row, FIELD_ALIASES.status)
  const rawCategory = pickValue(row, CATEGORY_ALIASES)
  const itemName = pickValue(row, ITEM_NAME_ALIASES) || rawCategory || '未命名项目'
  const description = buildDescription(row)
  const score = toNumber(pickValue(row, FIELD_ALIASES.score))
  const evidence = pickValue(row, FIELD_ALIASES.evidence)
  const participants = splitParticipants(pickValue(row, PARTICIPANT_ALIASES))
  const recordId = pickValue(row, FIELD_ALIASES.recordId)
  const department = pickValue(row, FIELD_ALIASES.department)

  const bizKey = [teacherCode || teacherName, year || '-', recordId || `${rawCategory}#${itemName}`].join('|')

  const matched = matchDimension({ rawCategory, itemName, description }, mapping)

  return {
    bizKey,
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

export function parseSchoolRows(rows, mapping = {}) {
  const records = []
  const skipped = { rejected: 0, invalid: 0 }
  for (const row of rows) {
    const record = parseSchoolRow(row, mapping)
    if (!record) {
      skipped.invalid++
      continue
    }
    if (!isPassed(record.auditStatus)) {
      skipped.rejected++
      continue
    }
    records.push(record)
  }
  return { records, skipped }
}

/* ---------------- 全量年度同步 ---------------- */

/** 全量覆盖式同步：删除该年度旧记录，写入新记录，记一条日志 */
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
    await db.perfSyncLogs.add({
      year,
      syncedAt: new Date().toISOString(),
      count: deduped.length
    })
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

/**
 * 按 教师 + 年度 + 维度 汇总得分
 * 仅统计已归类（含人工确认）的记录
 */
export function aggregateRecords(records, { teachers, plans, year }) {
  const buckets = new Map()
  const unmatched = []
  const pending = []

  for (const record of records) {
    if (!record.active) continue
    if (!record.dimension) {
      pending.push(record)
      continue
    }
    const teacher = findTeacher(teachers, record)
    if (!teacher) {
      unmatched.push(record)
      continue
    }
    const key = `${teacher.id}|${year}|${record.dimension}`
    if (!buckets.has(key)) {
      buckets.set(key, {
        teacherId: teacher.id,
        teacherName: teacher.name,
        teacherCode: teacher.code || record.teacherCode,
        year,
        dimension: record.dimension,
        score: 0,
        count: 0,
        items: []
      })
    }
    const bucket = buckets.get(key)
    bucket.score += record.score || 0
    bucket.count++
    if (record.itemName) bucket.items.push(record.itemName)
  }

  const rows = Array.from(buckets.values()).map(bucket => {
    const plan = plans.find(p =>
      p.teacherId === bucket.teacherId && p.year === year && p.dimension === bucket.dimension
    )
    const expectedTarget = plan?.expectedTarget || 0
    const score = Math.round(bucket.score * 10) / 10
    const completionRate = expectedTarget > 0
      ? Math.min(100, Math.round((score / expectedTarget) * 100))
      : 0
    return { ...bucket, score, expectedTarget, completionRate }
  }).sort((a, b) => a.teacherName.localeCompare(b.teacherName))

  return { rows, unmatched, pending }
}

/** 将汇总结果写入（更新或新增）年度考核表 */
export async function writeToAssessments(rows) {
  const existing = await db.assessments.toArray()
  const index = new Map()
  existing.forEach(item => {
    index.set(`${item.teacherId}|${item.year}|${item.dimension}`, item)
  })

  let added = 0
  let updated = 0
  await db.transaction('rw', db.assessments, async () => {
    for (const row of rows) {
      const key = `${row.teacherId}|${row.year}|${row.dimension}`
      const actualText = row.items.slice(0, 3).join('；')
      const old = index.get(key)
      // 未配置个人规划时，沿用原考核记录的目标分，避免完成率被算成 0
      const expectedTarget = old?.expectedTarget || row.expectedTarget
      const completionRate = expectedTarget > 0
        ? Math.min(100, Math.round((row.score / expectedTarget) * 100))
        : 0
      const record = {
        teacherId: row.teacherId,
        teacherName: row.teacherName,
        year: row.year,
        dimension: row.dimension,
        expectedTarget,
        actualAchievement: row.score,
        completionRate,
        actualText,
        totalScore: row.score,
        selfScore: Math.round(row.score * 0.7 * 10) / 10,
        teamScore: Math.round(row.score * 0.3 * 10) / 10
      }
      if (old) {
        await db.assessments.update(old.id, record)
        updated++
      } else {
        await db.assessments.add(record)
        added++
      }
    }
  })
  return { added, updated }
}

/** 统计各归类方式的数量 */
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

export { DIMENSIONS }
