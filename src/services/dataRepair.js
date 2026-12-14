import { db, DEFAULT_WEIGHTS } from '@/db'
import { buildAnnualScores, calcCompletionRate, toFiniteNumber } from './scoring'
import { isSealedYear } from './sealedYears'

/**
 * 一次性数据自愈（可重复执行）：
 * 1) 同教师/年/维度重复 assessment 合并为一条，避免重复计分；
 * 2) 按七维明细重算年度总评，修复旧版本遗留的 0/不一致总评；
 * 3) 考核行缺目标分时用规划补齐。
 *
 * 已盖章确认的 2024/2025 默认整体跳过：后台自动任务不得静默改动确认数据。
 * 仅在管理员显式操作（权重重算、标准数据校准）时传 { includeSealed: true }。
 */
export async function repairAssessmentData({ includeSealed = false } = {}) {
  const [all, plans, weightSetting] = await Promise.all([
    db.assessments.toArray(), db.plans.toArray(),
    db.settings.where('key').equals('scoring_weights').first()
  ])
  const weights = { ...DEFAULT_WEIGHTS, ...(weightSetting?.value || {}) }
  if (!all.length) return { duplicatesRemoved: 0, annualGroups: 0, sealedSkipped: 0 }

  const sealedSkipped = all.filter(row => !includeSealed && isSealedYear(row.year)).length
  const rowsToRepair = includeSealed ? all : all.filter(row => !isSealedYear(row.year))
  if (!rowsToRepair.length) return { duplicatesRemoved: 0, annualGroups: 0, sealedSkipped }

  const planMap = new Map()
  for (const p of plans) {
    planMap.set(`${p.teacherId}|${Number(p.year)}|${p.dimension}`, p)
  }

  const groups = new Map()
  for (const row of rowsToRepair) {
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
      // 考核行自身的预期目标才是当年的事实记录；规划可能已被后续年份改写，
      // 不能反向覆盖历史考核（曾导致 15/15 被改成 15/85 → 18%，面板全错）。
      if (!toFiniteNumber(row.expectedTarget) && plan) {
        row.expectedTarget = toFiniteNumber(plan.expectedTarget)
      }
      row.completionRate = calcCompletionRate(row.actualAchievement, row.expectedTarget)
      byDimension.set(dim, row)
    }

    const uniqueRows = [...byDimension.values()]
    const team = uniqueRows.map(r => r.teamContribScore).find(v => v != null && Number.isFinite(Number(v)))
    // 盖章确认年度保留表上的个人得分合计，避免被阶梯分覆盖。
    const stamped = uniqueRows.map(r => r.personalTotal).filter(v => v != null && Number.isFinite(Number(v)))
    const personalTotal = stamped.length === uniqueRows.length
      && new Set(stamped.map(Number)).size === 1 ? Number(stamped[0]) : null
    const annual = buildAnnualScores(uniqueRows, team == null ? 80 : toFiniteNumber(team, 80), weights, { personalTotal })
    for (const row of uniqueRows) {
      updates.push({ ...row, ...annual })
    }
    annualGroups++
  }

  await db.transaction('rw', db.assessments, async () => {
    if (duplicateIds.length) await db.assessments.bulkDelete(duplicateIds)
    if (updates.length) await db.assessments.bulkPut(updates)
  })

  return { duplicatesRemoved: duplicateIds.length, annualGroups, sealedSkipped }
}
