/**
 * 已盖章确认的考核年度。
 * 这些年度的考核表是纸质确认件，系统内可以修改（业务上允许），但必须：
 * 1) 修改前明确提醒；2) 记录修改日志；3) 同步更新所有派生分数与看板。
 * 后台自动任务（如启动自愈）不得静默改动这些年度。
 */
export const SEALED_YEARS = [2024, 2025]

export function isSealedYear(year) {
  return SEALED_YEARS.includes(Number(year))
}

export const SEALED_YEARS_LABEL = SEALED_YEARS.join('、')
