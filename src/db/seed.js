import { db, DIMENSIONS, ASSESSED_TEACHER_NAMES, TEACHER_NAMES, TEACHER_CODES, TEACHER_TITLES, TITLES } from './index'
import { TASK_BOOKS } from './taskBookSeed'

/** 已移除的历史教师（当前无）：保留清理逻辑，便于后续名单调整。 */
export const RETIRED_TEACHER_NAMES = []

/** 固定种子的伪随机数：保证每台设备首次生成的演示数据完全一致，
 *  避免出现「同一教师在不同人电脑上分数不一样」。 */
function createRng(seed = 20260101) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6D2B79F5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 给现有教师补 code 字段，Excel 导入时自动调用
 *  注意：不追加 Excel 里有但团队没有的新教师！
 *  团队成员唯一真源 = TEACHER_NAMES（= taskBooks leader + members 反推）
 *  Excel 里其他人的绩效应被跳过（不是团队成员）
 */
export async function syncTeachersFromExcel(importedTeachers) {
  if (!importedTeachers?.length) return { added: 0, updated: 0, skippedNonTeam: 0 }
  const existing = await db.teachers.toArray()
  const existingByName = new Map(existing.map(t => [t.name, t]))
  const existingByCode = new Map(existing.filter(t => t.code).map(t => [String(t.code), t]))

  let updated = 0, skippedNonTeam = 0
  for (const t of importedTeachers) {
    const name = t.teacherName?.trim()
    const code = t.teacherCode?.trim()
    if (!name) continue
    // 只给团队成员补 code，跳过非团队成员
    const found = existingByName.get(name) || (code && existingByCode.get(String(code)))
    if (found) {
      if (code && !found.code) {
        await db.teachers.update(found.id, { code })
        updated++
      }
    } else {
      skippedNonTeam++
    }
  }
  return { added: 0, updated, skippedNonTeam }
}

/** 初始化时跑一次：清理脏数据 + 补 code + 追加缺失教师
 *  团队成员唯一真源 = TEACHER_NAMES（考核表 21 人 + 任务书独有 8 人）
 */
export async function ensureTeachersSynced() {
  let existing = await db.teachers.toArray()
  let existingNames = new Set(existing.map(t => t.name))
  const teamNames = new Set(TEACHER_NAMES)

  // 0) 按官方名单移除历史遗留教师（含其规划与考核），避免出现官方表里没有的成绩。
  let removed = 0
  const retired = existing.filter(t => RETIRED_TEACHER_NAMES.includes(t.name))
  if (retired.length > 0) {
    const retiredIds = retired.map(t => t.id)
    await db.transaction('rw', db.teachers, db.plans, db.assessments, async () => {
      await db.plans.where('teacherId').anyOf(retiredIds).delete()
      await db.assessments.where('teacherId').anyOf(retiredIds).delete()
      await db.teachers.where('id').anyOf(retiredIds).delete()
    })
    removed = retired.length
    console.log(`[seed] 按官方名单移除教师 ${removed} 人（${retired.map(t => t.name).join('、')}）及其规划/考核`)
    existing = await db.teachers.toArray()
    existingNames = new Set(existing.map(t => t.name))
  }

  // 1) 清其他脏数据：不在固定名单、且没有任何成员角色的 Excel 误导入教师。
  // 通过“入队审批”加入的新成员 role=member/leader，必须保留；离队 left 也保留档案。
  const nonTeam = existing.filter(t => !teamNames.has(t.name) && !['member', 'leader', 'left'].includes(t.role))
  if (nonTeam.length > 0) {
    const nonTeamIds = nonTeam.map(t => t.id)
    await db.teachers.where('id').anyOf(nonTeamIds).delete()
    removed += nonTeam.length
    console.log(`[seed] 清理非团队教师 ${nonTeam.length} 人（${nonTeam.map(t => t.name).join('、')}）`)
  }

  // 2) 给有 code 常量但 DB 里没 code 的老教师 update code
  let updated = 0
  for (let i = 0; i < TEACHER_NAMES.length; i++) {
    const name = TEACHER_NAMES[i]
    const code = TEACHER_CODES[i]
    const t = existing.find(x => x.name === name)
    if (t && code && !t.code) {
      await db.teachers.update(t.id, { code })
      updated++
    }
  }

  // 3) 追加 DB 里没有的官方教师（seed 首次 + 迁移覆盖）
  const missing = []
  for (let i = 0; i < TEACHER_NAMES.length; i++) {
    const name = TEACHER_NAMES[i]
    const code = TEACHER_CODES[i]
    if (!existingNames.has(name)) {
      missing.push({
        name, code: code || '',
        title: TEACHER_TITLES[i] || TITLES[i % TITLES.length],
        department: '数字商业学院'
      })
    }
  }
  if (missing.length) await db.teachers.bulkAdd(missing)

  return { removed, updated, added: missing.length }
}

/** 任务书改名后的本地清理：旧键与新键同时存在时删除旧键，
 *  避免此前已同步过的设备残留一条重复任务书。 */
const RENAMED_TASK_BOOKS = [
  ['特色创新及成果推广', '特色创新及成果推广（含国际交流合作）']
]

async function repairRenamedTaskBooks() {
  for (const [oldName, newName] of RENAMED_TASK_BOOKS) {
    const oldRow = await db.taskBooks.where('taskName').equals(oldName).first()
    if (!oldRow) continue
    const newRow = await db.taskBooks.where('taskName').equals(newName).first()
    if (newRow) await db.taskBooks.delete(oldRow.id)
  }
}

/** 读取内置的标准数据（教师规划书/考核表整理结果）。
 *  首次初始化或重置后优先用它，保证每台设备默认看到同一份个人规划。 */
async function loadCanonicalData() {
  try {
    if (typeof fetch !== 'function' || typeof location === 'undefined') return null
    const res = await fetch(new URL('/import-data.json', location.origin), { cache: 'no-store' })
    if (!res.ok) return null
    const data = await res.json()
    return Array.isArray(data?.plans) && data.plans.length ? data : null
  } catch {
    return null
  }
}

export async function seedDatabase() {
  await repairRenamedTaskBooks()
  const teacherCount = await db.teachers.count()
  if (teacherCount > 0) {
    // 已经有数据了 —— 补 code + 追加缺失教师即可，不重建
    const synced = await ensureTeachersSynced()
    if (synced.updated > 0 || synced.added > 0) {
      console.log(`[seed] 教师同步完成：补 code ${synced.updated} 人，追加 ${synced.added} 人`)
    }
    return
  }

  // 全量首次 seed — 带 code
  const teachers = TEACHER_NAMES.map((name, idx) => ({
    name,
    code: TEACHER_CODES[idx] || '',
    title: TEACHER_TITLES[idx] || TITLES[idx % TITLES.length],
    department: '数字商业学院'
  }))

  const teacherIds = await db.teachers.bulkAdd(teachers, { allKeys: true })

  const taskBooks = TASK_BOOKS.map(book => ({ ...book }))
  await db.taskBooks.bulkAdd(taskBooks)

  // 优先使用内置标准数据（个人规划书 + 已确认考核表），保证重置后仍是真实数据
  const canonical = await loadCanonicalData()
  if (canonical) {
    const idByName = new Map(TEACHER_NAMES.map((name, idx) => [name, teacherIds[idx]]))
    const plans = (canonical.plans || [])
      .filter(p => idByName.has(p.teacherName))
      .map(p => ({
        teacherId: idByName.get(p.teacherName),
        teacherName: p.teacherName,
        year: Number(p.year),
        dimension: p.dimension,
        expectedTarget: Number(p.expectedTarget) || 0,
        targetText: p.targetText || ''
      }))
    const assessments = (canonical.assessments || [])
      .filter(a => idByName.has(a.teacherName))
      .map(a => ({ ...a, teacherId: idByName.get(a.teacherName), year: Number(a.year) }))
    if (plans.length) await db.plans.bulkAdd(plans)
    if (assessments.length) await db.assessments.bulkAdd(assessments)
    return
  }

  // 兜底：标准数据不可用时生成固定种子的演示数据
  const plans = []
  const assessments = []
  const rand = createRng()

  // 只有官方考核表 21 人生成演示规划/考核；任务书独有成员仅建档案，不生成假成绩
  teacherIds.slice(0, ASSESSED_TEACHER_NAMES.length).forEach((teacherId, tIdx) => {
    DIMENSIONS.forEach((dimension) => {
      const baseTarget = 70 + Math.floor(rand() * 30)

      ;[2024, 2025, 2026].forEach((year, yIdx) => {
        const expectedTarget = baseTarget + yIdx * 5 + Math.floor(rand() * 5)
        plans.push({
          teacherId,
          teacherName: ASSESSED_TEACHER_NAMES[tIdx],
          year,
          dimension,
          expectedTarget
        })

        if (year < 2026) {
          const completionRate = 60 + Math.floor(rand() * 50)
          const actualAchievement = Math.round(expectedTarget * completionRate / 100 * 10) / 10
          const selfScore = Math.round(actualAchievement * 0.7 * 10) / 10
          const teamScore = Math.round(actualAchievement * 0.3 * 10) / 10
          const totalScore = actualAchievement

          assessments.push({
            teacherId,
            teacherName: ASSESSED_TEACHER_NAMES[tIdx],
            year,
            dimension,
            expectedTarget,
            actualAchievement,
            completionRate,
            selfScore,
            teamScore,
            totalScore,
            personalPerfScore: 100,
            teamContribScore: 70 + Math.floor(rand() * 25),
            overallTotal: 0
          })
        }
      })
    })
  })

  // 计算总分
  const yearTeacherMap = {}
  assessments.forEach(a => {
    const key = a.teacherId + '_' + a.year
    if (!yearTeacherMap[key]) {
      yearTeacherMap[key] = { totalExpected: 0, totalActual: 0, teamContribScore: a.teamContribScore }
    }
    yearTeacherMap[key].totalExpected += a.expectedTarget
    yearTeacherMap[key].totalActual += a.actualAchievement
  })
  assessments.forEach(a => {
    const key = a.teacherId + '_' + a.year
    const data = yearTeacherMap[key]
    const overallRate = data.totalExpected > 0 ? (data.totalActual / data.totalExpected) * 100 : 0
    let personalPerfScore = 0
    if (overallRate >= 80) personalPerfScore = 100
    else if (overallRate >= 60) personalPerfScore = 80
    else if (overallRate >= 40) personalPerfScore = 60
    a.personalPerfScore = personalPerfScore
    a.overallTotal = Math.round((personalPerfScore * 0.7 + data.teamContribScore * 0.3) * 10) / 10
  })

  await db.plans.bulkAdd(plans)
  await db.assessments.bulkAdd(assessments)
}
