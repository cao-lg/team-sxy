/** 任务到期预警：按本地日历天，完成后不预警 */
export function parseLocalDate(value) {
  if (!value) return null
  const text = String(value).slice(0, 10)
  const [y, m, d] = text.split('-').map(Number)
  if (!y || !m || !d) return null
  return new Date(y, m - 1, d)
}

export function calendarDayDiff(dueDate, now = new Date()) {
  const due = parseLocalDate(dueDate)
  if (!due) return null
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((due.getTime() - today.getTime()) / 86400000)
}

export function getTaskDueStatus(task, now = new Date()) {
  if (!task?.dueDate || Number(task.progress) >= 100 || task.status === 'done' || task.status === 'completed') return ''
  const diff = calendarDayDiff(task.dueDate, now)
  if (diff == null) return ''
  if (diff < 0) return 'overdue'
  if (diff <= 7) return 'warn'
  return ''
}
