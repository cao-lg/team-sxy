import { db, DIMENSIONS, TEACHER_NAMES, TEACHER_CODES, TITLES, DEPARTMENTS, TASK_NAMES, TASK_LEADERS } from './index'

/** 按 name+code 自动补全 teachers 表，Excel 导入后会自动调用 */
export async function syncTeachersFromExcel(importedTeachers) {
  // importedTeachers: [{ teacherName, teacherCode }]
  if (!importedTeachers?.length) return { added: 0, updated: 0 }
  const existing = await db.teachers.toArray()
  const existingByName = new Map(existing.map(t => [t.name, t]))
  const existingByCode = new Map(existing.filter(t => t.code).map(t => [String(t.code), t]))

  let added = 0, updated = 0
  const bulk = []
  for (const t of importedTeachers) {
    const name = t.teacherName?.trim()
    const code = t.teacherCode?.trim()
    if (!name) continue
    // 已有教师 → 补 code
    const found = existingByName.get(name) || (code && existingByCode.get(String(code)))
    if (found) {
      const patch = {}
      if (code && !found.code) patch.code = code
      if (Object.keys(patch).length) {
        await db.teachers.update(found.id, patch)
        updated++
      }
    } else {
      // 新教师 → 追加
      bulk.push({
        name, code: code || '',
        title: TITLES[added % TITLES.length],
        department: DEPARTMENTS[added % DEPARTMENTS.length]
      })
    }
  }
  if (bulk.length) {
    await db.teachers.bulkAdd(bulk)
    added = bulk.length
  }
  return { added, updated }
}

/** 初始化时跑一次：给现有教师补 code，追加 TEACHER_NAMES 里有但 DB 里没有的 */
export async function ensureTeachersSynced() {
  const existing = await db.teachers.toArray()
  const existingNames = new Set(existing.map(t => t.name))
  const existingCodes = new Set(existing.filter(t => t.code).map(t => String(t.code)))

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

  // 2) 追加 DB 里没有的教师（新 seed + 老 seed 都覆盖）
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

  return { updated, added: missing.length }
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

  teacherIds.forEach((teacherId, tIdx) => {
    DIMENSIONS.forEach((dimension, dIdx) => {
      const baseTarget = 70 + Math.floor(Math.random() * 30)

      ;[2024, 2025, 2026].forEach((year, yIdx) => {
        const expectedTarget = baseTarget + yIdx * 5 + Math.floor(Math.random() * 5)
        plans.push({
          teacherId,
          teacherName: TEACHER_NAMES[tIdx],
          year,
          dimension,
          expectedTarget
        })

        if (year < 2026) {
          const completionRate = 60 + Math.floor(Math.random() * 50)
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
            teamContribScore: 70 + Math.floor(Math.random() * 25),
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
