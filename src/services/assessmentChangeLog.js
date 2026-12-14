import { db } from '@/db'
import { logAudit } from '@/stores/auth'
import { isSealedYear } from './sealedYears'

/** 需要留痕的考核字段（含派生分数，保证“所有地方同步更新”可追溯）。 */
const TRACKED_FIELDS = [
  'expectedTarget',
  'actualAchievement',
  'actualText',
  'completionRate',
  'personalPerfScore',
  'teamContribScore',
  'overallTotal'
]

const FIELD_LABELS = {
  expectedTarget: '目标分',
  actualAchievement: '实际得分',
  actualText: '成果说明',
  completionRate: '完成率',
  personalPerfScore: '个人绩效',
  teamContribScore: '团队贡献',
  overallTotal: '年度总评'
}

function keyOf(row) {
  return `${row.teacherId}|${Number(row.year)}|${row.dimension}`
}

function norm(value) {
  if (value === null || value === undefined || value === '') return ''
  const num = Number(value)
  return Number.isFinite(num) && String(value).trim() !== '' ? num : String(value)
}

/** 快照已确认年度的考核行：key → row。 */
export async function snapshotSealedAssessments() {
  const rows = await db.assessments.toArray()
  const map = new Map()
  for (const row of rows) {
    if (isSealedYear(row.year)) map.set(keyOf(row), row)
  }
  return map
}

/** 对比两份快照，返回新增 / 修改 / 删除明细。 */
export function diffAssessmentSnapshots(before, after) {
  const changes = []
  const keys = new Set([...before.keys(), ...after.keys()])
  for (const key of keys) {
    const b = before.get(key)
    const a = after.get(key)
    if (!a && b) {
      changes.push({
        key, type: 'delete', teacherName: b.teacherName, year: Number(b.year), dimension: b.dimension,
        fields: Object.fromEntries(TRACKED_FIELDS.map(f => [f, { before: norm(b[f]), after: null }]))
      })
      continue
    }
    if (!b && a) {
      changes.push({
        key, type: 'add', teacherName: a.teacherName, year: Number(a.year), dimension: a.dimension,
        fields: Object.fromEntries(TRACKED_FIELDS.map(f => [f, { before: null, after: norm(a[f]) }]))
      })
      continue
    }
    const fields = {}
    for (const field of TRACKED_FIELDS) {
      const bv = norm(b[field])
      const av = norm(a[field])
      if (bv !== av) fields[field] = { before: bv, after: av }
    }
    if (Object.keys(fields).length) {
      changes.push({
        key, type: 'update', teacherName: a.teacherName || b.teacherName,
        year: Number(a.year), dimension: a.dimension, fields
      })
    }
  }
  return changes
}

function describeChange(change) {
  const pairs = (valueKey, skipEmpty) => Object.entries(change.fields)
    .filter(([, v]) => !skipEmpty || (v[valueKey] !== null && v[valueKey] !== ''))
    .map(([field, v]) => `${FIELD_LABELS[field] || field} ${v.before ?? '—'}→${v.after ?? '—'}`)
  if (change.type === 'add') {
    return `新增 ${change.teacherName}·${change.dimension}(${change.year}) ${pairs('after', true).join('，')}`
  }
  if (change.type === 'delete') {
    return `删除 ${change.teacherName}·${change.dimension}(${change.year}) ${pairs('before', true).join('，')}`
  }
  return `${change.teacherName}·${change.dimension}(${change.year}) ${pairs('after', false).join('，')}`
}

/** 写审计日志；detail 里保留前 60 行明细，避免单条日志过大。 */
export async function recordSealedChanges({ actor, action, reason = '', changes = [] }) {
  if (!changes.length) return null
  const shown = changes.slice(0, 60).map(describeChange)
  const rest = changes.length > shown.length ? `；其余 ${changes.length - shown.length} 行略` : ''
  const detail = `${action}${reason ? `（${reason}）` : ''}：修改已确认年度考核 ${changes.length} 行。${shown.join('；')}${rest}`
  await logAudit({
    action: 'SEALED_ASSESSMENT_CHANGE',
    actor: actor || 'system',
    targetType: 'assessment',
    targetId: changes.length <= 3 ? changes.map(c => `${c.teacherName}/${c.dimension}`).join('、') : `${changes.length} 行`,
    detail: detail.slice(0, 4000)
  })
  return detail
}

/** 修改前提醒文案。 */
export function sealedChangeWarning(rows) {
  const names = [...new Set(rows.map(r => r.name).filter(Boolean))]
  return `2024、2025 年度考核表是已盖章确认的数据。本次操作会修改${names.length ? ` ${names.join('、')} ` : '相关'}的已确认考核，并同步重算个人绩效、团队贡献、年度总评与看板。系统会记录修改日志。`
}
