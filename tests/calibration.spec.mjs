/**
 * 数据校准测试：考核目标不被规划反向覆盖；标准数据校准修复混用分制。
 * 运行：npx vite-node tests/calibration.spec.mjs
 */
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { db } from '../src/db/index.js'
import { repairAssessmentData } from '../src/services/dataRepair.js'
import { writeToAssessments } from '../src/services/perfSync.js'
import { calibrateBusinessData } from '../src/services/dataCalibration.js'

const canonical = JSON.parse(readFileSync(new URL('../import-data.json', import.meta.url)))

let pass = 0
async function ok(name, fn) {
  try { await fn(); pass++; console.log(`  ✅ ${name}`) }
  catch (e) { console.log(`  ❌ ${name}\n     ${e.message}`); process.exitCode = 1 }
}
async function resetDb() {
  await db.open()
  await db.transaction('rw', db.tables, async () => { for (const t of db.tables) await t.clear() })
}

console.log('【数据校准 · 目标分不被规划反向覆盖】')

await resetDb()
await ok('repair 保留考核行自身目标：15/15 不被规划 85 改成 18%', async () => {
  const teacherId = await db.teachers.add({ name: '赵莉', role: 'member' })
  await db.plans.add({ teacherId, year: 2025, dimension: '专业建设', expectedTarget: 85 })
  await db.assessments.add({
    teacherId, teacherName: '赵莉', year: 2025, dimension: '专业建设',
    expectedTarget: 15, actualAchievement: 15, completionRate: 18
  })
  await repairAssessmentData({ includeSealed: true })
  const row = await db.assessments.where('teacherId').equals(teacherId).first()
  assert.equal(row.expectedTarget, 15)
  assert.equal(row.completionRate, 100)
  assert.equal(row.personalPerfScore, 100)
})

await ok('repair 仅在考核缺目标时用规划补齐', async () => {
  await resetDb()
  const teacherId = await db.teachers.add({ name: '赵莉', role: 'member' })
  await db.plans.add({ teacherId, year: 2025, dimension: '专业建设', expectedTarget: 20 })
  await db.assessments.add({
    teacherId, teacherName: '赵莉', year: 2025, dimension: '专业建设',
    expectedTarget: 0, actualAchievement: 12, completionRate: 0
  })
  await repairAssessmentData({ includeSealed: true })
  const row = await db.assessments.where('teacherId').equals(teacherId).first()
  assert.equal(row.expectedTarget, 20)
  assert.equal(row.completionRate, 60)
  assert.equal(row.personalPerfScore, 80)
})

await ok('绩效导入重算年度总评时不改动其他维度的既有目标', async () => {
  await resetDb()
  const teacherId = await db.teachers.add({ name: '赵莉', role: 'member' })
  const plans = [{ teacherId, year: 2025, dimension: '专业建设', expectedTarget: 85 }]
  await db.plans.add(plans[0])
  await db.assessments.add({
    teacherId, teacherName: '赵莉', year: 2025, dimension: '课程与教学改革',
    expectedTarget: 15, actualAchievement: 5, completionRate: 33
  })
  await writeToAssessments(
    [{ teacherId, teacherName: '赵莉', year: 2025, dimension: '专业建设', score: 10, items: [] }],
    { plans, year: 2025 }
  )
  const other = await db.assessments.where('teacherId').equals(teacherId)
    .and(r => r.dimension === '课程与教学改革').first()
  assert.equal(other.expectedTarget, 15)
  assert.equal(other.completionRate, 33)
})

console.log('【数据校准 · 标准团队数据】')

await ok('按标准数据校准后，刘祎 2025 与团队分制一致且完成率 100%', async () => {
  await resetDb()
  await db.teachers.bulkAdd(canonical.teachers.map(t => ({ name: t.name, code: t.code || '', role: 'member' })))
  const result = await calibrateBusinessData(async () => ({ ok: true, json: async () => canonical }))
  assert.ok(result.planWrites > 0)
  assert.ok(result.assessmentWrites > 0)
  // 校准会改 2024/2025 已确认数据，必须留下修改日志
  assert.ok(result.sealedChanges > 0)
  assert.ok(await db.audit_logs.where('action').equals('SEALED_ASSESSMENT_CHANGE').count() >= 1)

  const liu = await db.teachers.where('name').equals('刘祎').first()
  const rows = await db.assessments.where('teacherId').equals(liu.id).and(r => r.year === 2025).toArray()
  assert.equal(rows.length, 7)
  const byDim = new Map(rows.map(r => [r.dimension, r]))
  assert.equal(byDim.get('专业建设').expectedTarget, 15)
  assert.equal(byDim.get('专业建设').actualAchievement, 15)
  assert.equal(byDim.get('专业建设').completionRate, 100)
  assert.equal(byDim.get('课程与教学改革').expectedTarget, 20)
  assert.equal(byDim.get('个人培训').expectedTarget, 16)
  // 职业技能竞赛：有目标但 2025 无成果 → 0 分，显示 '-'
  assert.equal(byDim.get('职业技能竞赛').expectedTarget, 15)
  assert.equal(byDim.get('职业技能竞赛').actualAchievement, 0)
  assert.equal(byDim.get('职业技能竞赛').completionRate, 0)

  const plan = await db.plans.where('teacherId').equals(liu.id)
    .and(p => p.year === 2025 && p.dimension === '专业建设').first()
  assert.equal(plan.expectedTarget, 15)

  const zhao = await db.teachers.where('name').equals('赵莉').first()
  const zhaoRow = await db.assessments.where('teacherId').equals(zhao.id)
    .and(r => r.year === 2025 && r.dimension === '专业建设').first()
  assert.equal(zhaoRow.expectedTarget, 15)
  assert.equal(zhaoRow.completionRate, 100)
})

await ok('校准幂等：重复执行不产生重复规划/考核行', async () => {
  const before = { plans: await db.plans.count(), assessments: await db.assessments.count() }
  await calibrateBusinessData(async () => ({ ok: true, json: async () => canonical }))
  assert.equal(await db.plans.count(), before.plans)
  assert.equal(await db.assessments.count(), before.assessments)
})

console.log(`\n通过 ${pass} 项数据校准断言`)
