import { db, DEFAULT_WEIGHTS } from '@/db'
import { buildAnnualScores, round1, round2, toFiniteNumber } from './scoring'
import { isSealedYear } from './sealedYears'

/**
 * 保存一条手工考核，并同步该教师该年度所有维度的年度总评。
 * - 联合业务键 teacherId + year + dimension 不允许重复
 * - 0 分是合法值
 * - 年度总评由全部已有维度 + 本次表单统一复算
 */
export async function saveAssessment(form, editId = null) {
  if (!form.teacherId || !form.year || !form.dimension) {
    throw new Error('教师、年度和维度不能为空')
  }

  const teacherId = Number(form.teacherId)
  const year = Number(form.year)
  const duplicate = await db.assessments
    .where('teacherId').equals(teacherId)
    .and(a => Number(a.year) === year && a.dimension === form.dimension && a.id !== editId)
    .first()
  if (duplicate) {
    throw new Error(`${form.teacherName || '该教师'} ${year} 年「${form.dimension}」已有考核记录，请直接修改原记录，不能重复新增`)
  }

  const actual = toFiniteNumber(form.actualAchievement)
  const expectedTarget = toFiniteNumber(form.expectedTarget)
  const teamContribScore = toFiniteNumber(form.teamContribScore)
  const saveData = {
    teacherId,
    teacherName: form.teacherName,
    year,
    dimension: form.dimension,
    expectedTarget,
    actualText: form.actualText || '',
    actualAchievement: actual,
    completionRate: toFiniteNumber(form.completionRate),
    selfScore: round1(actual * 0.7),
    teamScore: round1(actual * 0.3),
    totalScore: actual,
    personalPerfScore: toFiniteNumber(form.personalPerfScore),
    teamContribScore,
    overallTotal: toFiniteNumber(form.overallTotal)
  }

  const setting = await db.settings.where('key').equals('scoring_weights').first()
  const weights = { ...DEFAULT_WEIGHTS, ...(setting?.value || {}) }

  return db.transaction('rw', db.assessments, async () => {
    const old = editId != null ? await db.assessments.get(editId) : null
    let id = editId
    if (editId) await db.assessments.update(editId, saveData)
    else id = await db.assessments.add(saveData)

    const group = await db.assessments
      .where('teacherId').equals(teacherId)
      .and(a => Number(a.year) === year)
      .toArray()

    // 防御历史重复行：同维度只保留当前编辑/最早的一条参与汇总。
    const byDimension = new Map()
    for (const row of group) {
      if (!byDimension.has(row.dimension) || row.id === id) byDimension.set(row.dimension, row)
    }
    const uniqueRows = [...byDimension.values()]
    // 盖章确认年度：以表上个人得分为基准，按本次编辑增减量调整；
    // 新增行则用同年度其他维度实际得分合计 + 本行得分。
    let personalTotal = null
    if (isSealedYear(year)) {
      if (old && old.personalTotal != null && Number(old.year) === year) {
        personalTotal = round2(toFiniteNumber(old.personalTotal) + actual - toFiniteNumber(old.actualAchievement))
      } else {
        personalTotal = round2(uniqueRows.reduce((sum, row) => sum + toFiniteNumber(row.actualAchievement), 0))
      }
    }
    const annual = buildAnnualScores(uniqueRows, teamContribScore, weights, { personalTotal })

    for (const row of uniqueRows) {
      await db.assessments.update(row.id, annual)
    }
    return id
  })
}
