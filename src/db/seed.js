import { db, DIMENSIONS, TEACHER_NAMES, TEACHER_CODES, TITLES, DEPARTMENTS, TASK_NAMES, TASK_LEADERS } from './index'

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
 *  团队成员唯一真源 = TEACHER_NAMES（20 人）
 *  任何不在这个名单里的教师（上次错误 syncTeachersFromExcel 追加的商学院其他人）都要删掉
 */
export async function ensureTeachersSynced() {
  const existing = await db.teachers.toArray()
  const existingNames = new Set(existing.map(t => t.name))
  const teamNames = new Set(TEACHER_NAMES)

  // 0) 清脏数据：只删除不在固定名单、且没有任何成员角色的 Excel 误导入教师。
  // 通过“入队审批”加入的新成员 role=member/leader，必须保留；离队 left 也保留档案。
  let removed = 0
  const nonTeam = existing.filter(t => !teamNames.has(t.name) && !['member', 'leader', 'left'].includes(t.role))
  if (nonTeam.length > 0) {
    const nonTeamIds = nonTeam.map(t => t.id)
    await db.teachers.where('id').anyOf(nonTeamIds).delete()
    removed = nonTeam.length
    console.log(`[seed] 清理非团队教师 ${removed} 人（${nonTeam.map(t => t.name).join('、')}）`)
  }

  // 1) 给有 code 常量但 DB 里没 code 的老教师 update code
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

  // 2) 追加 DB 里没有的团队教师（seed 首次 + 迁移覆盖）
  const missing = []
  for (let i = 0; i < TEACHER_NAMES.length; i++) {
    const name = TEACHER_NAMES[i]
    const code = TEACHER_CODES[i]
    if (!existingNames.has(name)) {
      missing.push({
        name, code: code || '',
        title: TITLES[i % TITLES.length],
        department: DEPARTMENTS[i % DEPARTMENTS.length]
      })
    }
  }
  if (missing.length) await db.teachers.bulkAdd(missing)

  return { removed, updated, added: missing.length }
}

export async function seedDatabase() {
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
    title: TITLES[idx % TITLES.length],
    department: DEPARTMENTS[idx % DEPARTMENTS.length]
  }))

  const teacherIds = await db.teachers.bulkAdd(teachers, { allKeys: true })

  const taskBooks = TASK_NAMES.map((taskName, idx) => ({
    taskName,
    leader: TASK_LEADERS[idx] || TEACHER_NAMES[idx % TEACHER_NAMES.length],
    members: TEACHER_NAMES.slice(0, Math.min(7, TEACHER_NAMES.length)).join('、'),
    target2024: `完成${taskName}基础框架搭建，建立工作机制`,
    target2025: `深化${taskName}内涵建设，取得阶段性成果`,
    target2026: `全面完成${taskName}建设目标，形成品牌特色`
  }))

  await db.taskBooks.bulkAdd(taskBooks)

  const plans = []
  const assessments = []
  const rand = createRng()

  teacherIds.forEach((teacherId, tIdx) => {
    DIMENSIONS.forEach((dimension, dIdx) => {
      const baseTarget = 70 + Math.floor(rand() * 30)

      ;[2024, 2025, 2026].forEach((year, yIdx) => {
        const expectedTarget = baseTarget + yIdx * 5 + Math.floor(rand() * 5)
        plans.push({
          teacherId,
          teacherName: TEACHER_NAMES[tIdx],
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
            teacherName: TEACHER_NAMES[tIdx],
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
