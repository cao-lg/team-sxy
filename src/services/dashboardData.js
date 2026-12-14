import { db, isTeamTeacher, DEFAULT_WEIGHTS } from '@/db'
import { buildAnnualScores, toFiniteNumber } from './scoring'

/** 看板统一数据视图：只保留团队教师，按教师+年度+维度去重。 */
export function buildDashboardModel({ teachers, assessments, weights = DEFAULT_WEIGHTS }) {
  const teacherById = new Map((teachers || []).map(t => [t.id, t]))
  const activeTeachers = (teachers || []).filter(t => isTeamTeacher(t) && t.role !== 'left' && t.role !== 'out')
  const activeIds = new Set(activeTeachers.map(t => t.id))

  const seen = new Set()
  const rows = []
  for (const raw of assessments || []) {
    const teacher = teacherById.get(raw.teacherId)
    // id 关联优先；老数据只有 teacherName 时用姓名兜底，但必须属于当前在职团队。
    const allowed = teacher
      ? activeIds.has(teacher.id)
      : activeTeachers.some(t => t.name === raw.teacherName)
    if (!allowed) continue

    const teacherId = teacher?.id ?? raw.teacherId
    const key = `${teacherId}|${Number(raw.year)}|${raw.dimension}`
    if (seen.has(key)) continue
    seen.add(key)
    rows.push({ ...raw, teacherId })
  }

  const byTeacherYear = new Map()
  for (const row of rows) {
    const key = `${row.teacherId}|${Number(row.year)}`
    if (!byTeacherYear.has(key)) byTeacherYear.set(key, [])
    byTeacherYear.get(key).push(row)
  }

  const annualMap = new Map()
  for (const [key, group] of byTeacherYear) {
    const team = group.map(r => r.teamContribScore).find(v => v != null && Number.isFinite(Number(v)))
    // 已盖章年度以表上的个人得分合计为准，不能退回 100/80/60 阶梯。
    const stamped = group.map(r => r.personalTotal).find(v => v != null && Number.isFinite(Number(v)))
    annualMap.set(key, buildAnnualScores(group, team == null ? 80 : toFiniteNumber(team, 80), weights, { personalTotal: stamped ?? null }))
  }

  return { activeTeachers, rows, annualMap }
}

export function annualScore(model, teacherId, year) {
  return model.annualMap.get(`${teacherId}|${Number(year)}`) || null
}
