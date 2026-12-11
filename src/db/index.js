import Dexie from 'dexie'

export const db = new Dexie('TeamDatabase')

db.version(1).stores({
  teachers: '++id, name, title, department',
  taskBooks: '++id, taskName, leader, year, target',
  plans: '++id, teacherId, year, dimension, expectedTarget',
  assessments: '++id, teacherId, year, dimension, expectedTarget, actualAchievement, completionRate, selfScore, teamScore, totalScore, personalPerfScore, teamContribScore, overallTotal'
})

db.version(2).stores({
  teachers: '++id, name, code, title, department',
  taskBooks: '++id, taskName, leader, year, target',
  plans: '++id, teacherId, year, dimension, expectedTarget',
  assessments: '++id, teacherId, year, dimension, expectedTarget, actualAchievement, completionRate, selfScore, teamScore, totalScore, personalPerfScore, teamContribScore, overallTotal',
  perfRecords: '++id, &bizKey, teacherCode, teacherName, year, dimension, matchType, active',
  perfMappings: '++id, &rawValue, dimension',
  perfSyncLogs: '++id, year, syncedAt'
})

db.version(3).stores({
  teachers: '++id, name, code, title, department',
  taskBooks: '++id, taskName, leader, year, target',
  plans: '++id, teacherId, year, dimension, expectedTarget',
  assessments: '++id, teacherId, year, dimension, expectedTarget, actualAchievement, completionRate, selfScore, teamScore, totalScore, personalPerfScore, teamContribScore, overallTotal',
  perfRecords: '++id, &bizKey, teacherCode, teacherName, year, dimension, matchType, active',
  perfMappings: '++id, &rawValue, dimension',
  perfSyncLogs: '++id, year, syncedAt',
  importBatches: '++id, fileName, createdAt, status',
  pendingRecords: '++id, batchId, year, decision, dimension'
})

// v4：权限 / 审计 / 审批 / 设置 / 成员变更 / 计划审核 / 任务到期
db.version(4).stores({
  teachers: '++id, name, code, title, department, role',
  taskBooks: '++id, taskName, leader, year, target, dueDate, progress, status',
  plans: '++id, teacherId, year, dimension, expectedTarget, status, submittedAt, reviewedBy, reviewedAt',
  assessments: '++id, teacherId, year, dimension, expectedTarget, actualAchievement, completionRate, selfScore, teamScore, totalScore, personalPerfScore, teamContribScore, overallTotal',
  perfRecords: '++id, &bizKey, teacherCode, teacherName, year, dimension, matchType, active',
  perfMappings: '++id, &rawValue, dimension',
  perfSyncLogs: '++id, year, syncedAt',
  importBatches: '++id, fileName, createdAt, status',
  pendingRecords: '++id, batchId, year, decision, dimension',
  // —— 新增 ——
  users: '++id, username, &code, role',                   // role: admin / leader / member
  approvals: '++id, type, status, targetId, applicantId, createdAt, decidedAt, deciderId',
  members_change_logs: '++id, teacherId, changeType, from, to, operator, createdAt',
  audit_logs: '++id, action, actor, targetType, targetId, createdAt',
  settings: '++id, &key',                                 // key: perf_sync_config / scoring_weights / approval_flow / token
  backups: '++id, createdAt, size'
})

/**
 * 全量备份应覆盖的业务表（14 张，不含 backups 本身）
 * 两处复用：stores/app.js 的 exportAllData + AdminSettings.vue 的 triggerBackup
 * —— 保证 DataManager 一键导出 / AdminSettings 自动备份 / 恢复 三者完全一致
 */
export const ALL_BACKUP_TABLES = [
  'users',             // 登录账号（3 个 admin/leader/member，最关键）
  'teachers',          // 教师基础档案
  'taskBooks',         // 团队任务书（含到期/进度）
  'plans',             // 教师七维三年度规划
  'assessments',       // 年度考核
  'perfRecords',       // 学校绩效导入原始记录
  'perfMappings',       // 类别→维度 映射
  'perfSyncLogs',       // 同步批次日志
  'importBatches',      // Excel 导入批次
  'pendingRecords',     // 待确认原始行
  'approvals',          // 审批流
  'members_change_logs',// 成员变更历史
  'settings',           // 系统设置
  'audit_logs'          // 审计拦截器自动写入
]

export async function exportAllTables() {
  const out = {}
  for (const name of ALL_BACKUP_TABLES) {
    if (db[name]) out[name] = await db[name].toArray()
  }
  return out
}

export async function restoreAllTables(data) {
  await db.transaction('rw', ...ALL_BACKUP_TABLES.map(n => db[n]), async () => {
    for (const name of ALL_BACKUP_TABLES) {
      if (!db[name]) continue
      await db[name].clear()
      if (data[name]?.length) await db[name].bulkPut(data[name])
    }
  })
}

export const DIMENSIONS = [
  '专业建设',
  '课程与教学改革',
  '教材建设',
  '职业技能竞赛',
  '科研及社会服务',
  '个人培训',
  '其他规划'
]

export const DIMENSION_ALIASES = {
  '专业建设方面': '专业建设',
  '课程与教学改革方面': '课程与教学改革',
  '教材建设方面': '教材建设',
  '职业技能竞赛方面': '职业技能竞赛',
  '科研及社会服务方面': '科研及社会服务',
  '科研、社会服务方面': '科研及社会服务',
  '个人培训及其他': '个人培训',
  '个人参加培训方面': '个人培训',
  '其他规划': '其他规划'
}

export const TEACHER_NAMES = [
  '林佳林','赵亚杰','帅军','王钰奇','闫茹','张丹','黄波','倪志敏','徐婷婷','曹婷',
  '彭华','许金玲','陈萌梦','罗鹏','辛明','刘颖','刘祎','齐芯','白雪','刘凤梅',
  '张芳旭','邹小平','闫鑫','许芬艳','黄浩锋','徐文瑞','黄海琴','沈子杰','赵艺璇','吴泳成',
  '郑克俊','李忠芳','陈洁玲','左锋','朱菊秀','赵莉','朱海鹏','操龙国','熊义淇','骆建彬',
  '邓奔驰','李大铭','曾华声','文林莉','郑延','刘晓静','韩雪','翟小可'
]

// 与 TEACHER_NAMES 一一对应的教工号（从 Excel "审核数据 - 商学院.xlsx" 提取）
export const TEACHER_CODES = [
  '12070','10484','10566','12072','10489','12263','11953','10440','12212','11924',
  '10485','12239','11839','11407','10487','11745','11631','11795','10490','10511',
  '11955','10470','12230','11487','10483','10474','12298','12232','12308','10499',
  '10434','10495','10507','10432','11441','10431','10435','10493','11835','12272',
  '12071','12169','10492','10449','12210','12114','10468','10448'
]

export const TITLES = ['教授', '副教授', '讲师', '助教']
export const DEPARTMENTS = ['电子商务系', '数字商业学院', '经贸学院']

export const TASK_NAMES = [
  '教师能力提升',
  '团队建设',
  '科学研究',
  '课程体系建设与模块化教学',
  '团队协作共同体建设',
  '特色创新及成果推广',
  '社会服务'
]

export const TASK_LEADERS = ['郑延', '徐文瑞', '朱海鹏', '倪志敏', '左锋', '赵亚杰', '赵亚杰']

// 三角色定义
export const ROLES = {
  ADMIN: { key: 'admin', label: '系统管理员', weight: 3 },
  LEADER: { key: 'leader', label: '团队负责人', weight: 2 },
  MEMBER: { key: 'member', label: '普通教师', weight: 1 }
}

// 默认七维度权重（总和=100）
export const DEFAULT_WEIGHTS = {
  '专业建设': 15,
  '课程与教学改革': 20,
  '教材建设': 10,
  '职业技能竞赛': 15,
  '科研及社会服务': 25,
  '个人培训': 8,
  '其他规划': 7
}

export default db

