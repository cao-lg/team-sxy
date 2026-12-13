/**
 * 考核评分统一口径（唯一真源）
 * 所有导入聚合、手工考核、年度汇总都应复用这里的函数，禁止各页面各写一套。
 */

export function round1(value) {
  return Math.round((Number(value) + Number.EPSILON) * 10) / 10
}

export function toFiniteNumber(value, fallback = 0) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

/** 完成率：导入/聚合默认封顶 100；手工编辑可传 cap=false */
export function calcCompletionRate(actual, expected, { cap = true } = {}) {
  const a = toFiniteNumber(actual)
  const e = toFiniteNumber(expected)
  if (e <= 0) return 0
  const rate = Math.round((a / e) * 100)
  return cap ? Math.min(100, rate) : rate
}

/** 年度整体完成率：总实际 / 总目标；传入 weights 时使用各维度完成率加权。 */
export function calcOverallCompletionRate(rows, weights = null) {
  if (weights && typeof weights === 'object') {
    let weightedRate = 0
    let totalWeight = 0
    for (const row of rows) {
      const weight = toFiniteNumber(weights[row.dimension])
      if (weight <= 0) continue
      const expected = Math.max(0, toFiniteNumber(row.expectedTarget))
      const actual = Math.max(0, toFiniteNumber(row.actualAchievement))
      const rate = expected > 0 ? Math.min(100, (actual / expected) * 100) : 0
      weightedRate += rate * weight
      totalWeight += weight
    }
    return totalWeight > 0 ? Math.round(weightedRate / totalWeight) : 0
  }
  const totalExpected = rows.reduce((sum, r) => sum + Math.max(0, toFiniteNumber(r.expectedTarget)), 0)
  const totalActual = rows.reduce((sum, r) => sum + Math.max(0, toFiniteNumber(r.actualAchievement)), 0)
  return calcCompletionRate(totalActual, totalExpected, { cap: false })
}

/** 个人绩效阶梯：先对整体率四舍五入，再判断档位 */
export function calcPersonalPerfScore(overallRate) {
  const rate = Math.round(toFiniteNumber(overallRate))
  if (rate >= 80) return 100
  if (rate >= 60) return 80
  if (rate >= 40) return 60
  return 0
}

export function calcOverallTotal(personalPerfScore, teamContribScore) {
  return round1(toFiniteNumber(personalPerfScore) * 0.7 + toFiniteNumber(teamContribScore) * 0.3)
}

/**
 * 根据同教师同年度的维度考核行，计算年度总评字段。
 * teamContribScore 必须显式传入；0 是合法值，不能用 || 回退。
 */
export function buildAnnualScores(rows, teamContribScore, weights = null) {
  const overallCompletionRate = calcOverallCompletionRate(rows, weights)
  const personalPerfScore = calcPersonalPerfScore(overallCompletionRate)
  const team = toFiniteNumber(teamContribScore, 0)
  return {
    overallCompletionRate,
    personalPerfScore,
    teamContribScore: team,
    overallTotal: calcOverallTotal(personalPerfScore, team)
  }
}
