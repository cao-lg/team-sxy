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
  '赵莉', '刘电威', '左锋', '徐文瑞', '倪志敏',
  '朱海鹏', '赵亚杰', '郑延', '王建林', '齐芯',
  '张丹', '李大铭', '刘祎', '闫鑫', '黄波',
  '陈洁玲', '徐庆佳', '林良彬', '陈萌梦', '徐婷婷'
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
