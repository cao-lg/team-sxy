import { db } from '@/db'
import { repairAssessmentData } from './dataRepair'
import { snapshotSealedAssessments, diffAssessmentSnapshots, recordSealedChanges } from './assessmentChangeLog'

/**
 * 按系统内置的标准数据（团队数据.xlsx 解析结果）校准规划与考核。
 * 只更新标准数据中存在的 教师+年度+维度 行，其他业务数据保持不动。
 * 用于修复历史遗留：规划目标被随机种子改写、考核目标被规划反向覆盖、
 * 个别教师按百分制录入（100）导致与团队分制（15/18/10…）混用。
 */
export async function calibrateBusinessData(fetchImpl = fetch, { actor = 'system' } = {}) {
  const res = await fetchImpl('/import-data.json', { cache: 'no-store' })
  if (!res.ok) throw new Error('无法读取内置标准数据')
  const data = await res.json()
  const sealedBefore = await snapshotSealedAssessments()

  const teachers = await db.teachers.toArray()
  const byName = new Map(teachers.map(t => [t.name, t]))

  let planWrites = 0
  let assessmentWrites = 0
  let skipped = 0

  await db.transaction('rw', db.plans, db.assessments, async () => {
    const existingPlans = await db.plans.toArray()
    const planIndex = new Map(existingPlans.map(p => [`${p.teacherId}|${Number(p.year)}|${p.dimension}`, p]))
    for (const p of data.plans || []) {
      const teacher = byName.get(p.teacherName)
      if (!teacher) { skipped++; continue }
      const key = `${teacher.id}|${Number(p.year)}|${p.dimension}`
      const old = planIndex.get(key)
      const row = {
        teacherId: teacher.id,
        teacherName: p.teacherName,
        year: Number(p.year),
        dimension: p.dimension,
        expectedTarget: Number(p.expectedTarget) || 0,
        targetText: p.targetText || ''
      }
      if (old?.id != null) {
        await db.plans.update(old.id, row)
      } else {
        const id = await db.plans.add(row)
        planIndex.set(key, { ...row, id })
      }
      planWrites++
    }

    const existingAssessments = await db.assessments.toArray()
    const assessIndex = new Map(existingAssessments.map(a => [`${a.teacherId}|${Number(a.year)}|${a.dimension}`, a]))
    for (const a of data.assessments || []) {
      const teacher = byName.get(a.teacherName)
      if (!teacher) { skipped++; continue }
      const key = `${teacher.id}|${Number(a.year)}|${a.dimension}`
      const old = assessIndex.get(key)
      const row = {
        teacherId: teacher.id,
        teacherName: a.teacherName,
        year: Number(a.year),
        dimension: a.dimension,
        expectedTarget: Number(a.expectedTarget) || 0,
        actualText: a.actualText || '',
        actualAchievement: Number(a.actualAchievement) || 0,
        completionRate: Number(a.completionRate) || 0,
        selfScore: Number(a.selfScore) || 0,
        teamScore: Number(a.teamScore) || 0,
        totalScore: Number(a.totalScore) || 0,
        personalPerfScore: Number(a.personalPerfScore) || 0,
        ...(a.personalTotal != null ? { personalTotal: Number(a.personalTotal) } : {}),
        teamContribScore: Number(a.teamContribScore) || 0,
        overallTotal: Number(a.overallTotal) || 0
      }
      if (old?.id != null) {
        await db.assessments.update(old.id, row)
      } else {
        const id = await db.assessments.add(row)
        assessIndex.set(key, { ...row, id })
      }
      assessmentWrites++
    }
  })

  const repair = await repairAssessmentData({ includeSealed: true })
  const sealedChanges = diffAssessmentSnapshots(sealedBefore, await snapshotSealedAssessments())
  await recordSealedChanges({
    actor,
    action: '标准数据校准',
    reason: '按团队数据重新校准规划与考核',
    changes: sealedChanges
  })
  return { planWrites, assessmentWrites, skipped, sealedChanges: sealedChanges.length, ...repair }
}
