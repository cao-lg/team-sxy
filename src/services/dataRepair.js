import { db, DEFAULT_WEIGHTS } from '@/db'
import { buildAnnualScores, toFiniteNumber } from './scoring'

/**
 * 一次性数据自愈（可重复执行）：
 * 1) 同教师/年/维度重复 assessment 合并为一条，避免重复计分；
 * 2) 按七维明细重算年度总评，修复旧版本遗留的 0/不一致总评；
 * 3) 以最新 plan 校准 completionRate。
 * 不删除任何教师、规划或绩效原始记录。
 */
export async function repairAssessmentData() {
  const [all, plans, weightSetting] = await Promise.all([
    db.assessments.toArray(), db.plans.toArray(),
    db.settings.where('key').equals('scoring_weights').first()
  ])
  const weights = { ...DEFAULT_WEIGHTS, ...(weightSetting?.value || {}) }
  if (!all.length) return { duplicatesRemoved: 0, annualGroups: 0 }

  const planMap = new Map()
  for (const p of plans) {
    planMap.set(`${p.teacherId}|${Number(p.year)}|${p.dimension}`, p)
  }

  const groups = new Map()
  for (const row of all) {
    const key = `${row.teacherId}|${Number(row.year)}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  }

  const duplicateIds = []
  const updates = []
  let annualGroups = 0

  for (const group of groups.values()) {
    const byDimension = new Map()
    // 保留 id 最小的一条；若存在多条，actual 不累加，避免把重复行当成多次绩效。
    group.sort((a, b) => (a.id || 0) - (b.id || 0))
    for (const row of group) {
      const dim = row.dimension
      if (byDimension.has(dim)) {
        duplicateIds.push(row.id)
        continue
      }
      const plan = planMap.get(`${row.teacherId}|${Number(row.year)}|${dim}`)
      if (plan) {
        row.expectedTarget = toFiniteNumber(plan.expectedTarget)
        const expected = row.expectedTarget
        row.completionRate = expected > 0 ? Math.min(100, Math.round((toFiniteNumber(row.actualAchievement) / expected) * 100)) : 0
      }
      byDimension.set(dim, row)
    }

    const uniqueRows = [...byDimension.values()]
    const team = uniqueRows.map(r => r.teamContribScore).find(v => v != null && Number.isFinite(Number(v)))
    const annual = buildAnnualScores(uniqueRows, team == null ? 80 : toFiniteNumber(team, 80), weights)
    for (const row of uniqueRows) {
      updates.push({ ...row, ...annual })
    }
    annualGroups++
  }

  await db.transaction('rw', db.assessments, async () => {
    if (duplicateIds.length) await db.assessments.bulkDelete(duplicateIds)
    if (updates.length) await db.assessments.bulkPut(updates)
  })

  return { duplicatesRemoved: duplicateIds.length, annualGroups }
}
