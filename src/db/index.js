import Dexie from 'dexie'
import { TASK_BOOKS } from './taskBookSeed'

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

/** 设置项按 key upsert：settings.key 是唯一索引，直接 put 缺主键会在第二次保存时报 ConstraintError。 */
export async function saveSetting(key, value) {
  const existing = await db.settings.where('key').equals(key).first()
  if (existing?.id != null) return db.settings.update(existing.id, { key, value })
  return db.settings.add({ key, value })
}

export async function restoreAllTables(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('备份格式无效：顶层必须是表名到记录数组的对象')
  }
  if (!Array.isArray(data.users) || data.users.length === 0) {
    throw new Error('已拒绝恢复：备份缺少 users 登录账号表，或 users 为空。为避免恢复后无法登录，原数据未做任何修改。')
  }

  // 先完整校验，再开事务；只清空并恢复备份中实际存在的表。
  // 旧版本/部分备份没有的表保持原样，绝不能按空数组清空。
  const tablesToRestore = []
  for (const name of ALL_BACKUP_TABLES) {
    if (!(name in data)) continue
    if (!Array.isArray(data[name])) {
      throw new Error(`备份格式无效：${name} 必须是数组，原数据未做修改`)
    }
    tablesToRestore.push(name)
  }
  if (!tablesToRestore.includes('users')) throw new Error('备份缺少 users 表，已取消恢复')

  await db.transaction('rw', ...tablesToRestore.map(n => db[n]), async () => {
    for (const name of tablesToRestore) {
      await db[name].clear()
      if (data[name].length) await db[name].bulkPut(data[name])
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

// 官方 2024/2025 考核表 21 人（考核与绩效数据的口径）
export const ASSESSED_TEACHER_NAMES = [
  '赵莉', '刘电威', '左锋', '郑延', '朱海鹏',
  '徐文瑞', '赵亚杰', '倪志敏', '李大铭', '黄浩锋',
  '刘祎', '王钰奇', '闫鑫', '沈子杰', '齐芯',
  '陈萌梦', '曹婷', '丁立强', '朱思因', '廖建飞',
  '黄波'
]

// 仅出现在盖章任务书成员中、不在 21 人考核表里的成员
export const EXTRA_TEACHER_NAMES = [
  '陈洁玲', '徐庆佳', '林良彬', '王建林', '徐婷婷', '张丹', '骆建彬', '叶志祥'
]

// 团队教师全集（29 人）= 考核表 21 人 + 任务书独有成员 8 人
export const TEACHER_NAMES = [...ASSESSED_TEACHER_NAMES, ...EXTRA_TEACHER_NAMES]

const ASSESSED_TEACHER_CODES = [
  '10431', '', '10432', '12210', '10435',
  '10474', '10484', '10440', '12169', '',
  '11631', '', '12230', '', '11795',
  '11839', '', '', '', '',
  '11953'
]

// 与 TEACHER_NAMES 一一对应的教工号（官方表无工号，沿用历史匹配到的工号）
// 用途：导入 Excel 绩效记录时优先按 code 精确匹配团队成员
export const TEACHER_CODES = [
  ...ASSESSED_TEACHER_CODES,
  '10507', '', '', '', '12212', '12263', '', ''
]

// 官方表的职称（顺序与 TEACHER_NAMES 一致）
export const TEACHER_TITLES = [
  '教授', '教授', '副教授', '教授', '副教授',
  '副教授', '副教授', '副教授', '副研究员', '讲师',
  '讲师', '无', '无', '专任教师', '副教授',
  '讲师', '讲师', '工程师', '副教授', '副教授',
  '讲师',
  '无', '无', '无', '无', '无', '无', '无', '无'
]

export const TITLES = ['教授', '副教授', '讲师', '助教']
export const DEPARTMENTS = ['电子商务系', '数字商业学院', '经贸学院']

// 任务书名称/负责人唯一真源 = 盖章任务书
export const TASK_NAMES = TASK_BOOKS.map(book => book.taskName)
export const TASK_LEADERS = TASK_BOOKS.map(book => book.leader)

/** 团队成员 Set — 任何页面判断"某人是不是团队教师"都用这个
 *  唯一真源 = TEACHER_NAMES（由 taskBooks leader + members 反推）
 */
export const TEAM_SET = new Set(TEACHER_NAMES)

/** 判断教师是否属于团队（name 或 code 匹配）
 *  所有页面的教师过滤统一走这个函数，禁止各处自己写一套
 */
export function isTeamTeacher({ name, code, role } = {}) {
  // 已通过成员审批获得正式角色的教师属于团队（支持动态入队）。
  if (['member', 'leader'].includes(role)) return true
  if (name && TEAM_SET.has(name)) return true
  if (code && TEACHER_CODES.includes(String(code))) return true
  return false
}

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

