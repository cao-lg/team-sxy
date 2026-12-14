/**
 * 已确认年度（2024/2025）保护：默认自愈不得改动，显式修改必须留痕。
 * 运行：npx vite-node tests/sealed-years.spec.mjs
 */
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { db } from '../src/db/index.js'
import { repairAssessmentData } from '../src/services/dataRepair.js'
import {
  snapshotSealedAssessments,
  diffAssessmentSnapshots,
  recordSealedChanges
} from '../src/services/assessmentChangeLog.js'

let pass = 0
async function ok(name, fn) {
  try { await fn(); pass++; console.log(`  ✅ ${name}`) }
  catch (e) { console.log(`  ❌ ${name}\n     ${e.message}`); process.exitCode = 1 }
}
async function resetDb() {
  await db.open()
  await db.transaction('rw', db.tables, async () => { for (const t of db.tables) await t.clear() })
}

function row(teacherId, year, dimension, expected, actual) {
  return {
    teacherId, teacherName: '赵莉', year, dimension,
    expectedTarget: expected, actualAchievement: actual,
    completionRate: 18, personalPerfScore: 0, teamContribScore: 80, overallTotal: 24
  }
}

console.log('【已确认年度 · 自动任务不得改动】')

await ok('默认 repair 完全跳过 2024/2025，连重复行也不删', async () => {
  await resetDb()
  const teacherId = await db.teachers.add({ name: '赵莉', role: 'member' })
  await db.assessments.bulkAdd([
    row(teacherId, 2025, '专业建设', 15, 15),
    row(teacherId, 2025, '专业建设', 15, 15),
    row(teacherId, 2026, '专业建设', 15, 0)
  ])
  const result = await repairAssessmentData()
  assert.equal(result.sealedSkipped, 2)
  const sealed = await db.assessments.where('year').equals(2025).toArray()
  assert.equal(sealed.length, 2)
  sealed.forEach(r => {
    assert.equal(r.completionRate, 18)
    assert.equal(r.overallTotal, 24)
  })
  const open = await db.assessments.where('year').equals(2026).first()
  assert.equal(open.completionRate, 0)
})

await ok('显式 includeSealed 才允许校准已确认年度', async () => {
  const result = await repairAssessmentData({ includeSealed: true })
  assert.equal(result.duplicatesRemoved, 1)
  const sealed = await db.assessments.where('year').equals(2025).toArray()
  assert.equal(sealed.length, 1)
  assert.equal(sealed[0].completionRate, 100)
})

console.log('【已确认年度 · 修改留痕】')

await ok('快照对比能识别修改 / 新增 / 删除，并带出前后值', async () => {
  await resetDb()
  const teacherId = await db.teachers.add({ name: '赵莉', role: 'member' })
  await db.assessments.bulkAdd([
    row(teacherId, 2024, '专业建设', 15, 15),
    row(teacherId, 2024, '教材建设', 15, 10)
  ])
  const before = await snapshotSealedAssessments()
  const target = await db.assessments.where('year').equals(2024)
    .and(r => r.dimension === '专业建设').first()
  await db.assessments.update(target.id, { actualAchievement: 12, completionRate: 80 })
  const removed = await db.assessments.where('year').equals(2024)
    .and(r => r.dimension === '教材建设').first()
  await db.assessments.delete(removed.id)
  await db.assessments.add(row(teacherId, 2025, '个人培训', 16, 16))
  const changes = diffAssessmentSnapshots(before, await snapshotSealedAssessments())

  assert.equal(changes.length, 3)
  const updated = changes.find(c => c.type === 'update')
  assert.equal(updated.dimension, '专业建设')
  assert.deepEqual(updated.fields.actualAchievement, { before: 15, after: 12 })
  assert.equal(changes.filter(c => c.type === 'delete').length, 1)
  assert.equal(changes.filter(c => c.type === 'add').length, 1)
})

await ok('修改日志写入 audit_logs，含操作者、原因和明细', async () => {
  const changes = diffAssessmentSnapshots(new Map(), new Map([
    [`1|2025|专业建设`, row(1, 2025, '专业建设', 15, 15)]
  ]))
  await recordSealedChanges({ actor: 'admin', action: '单元测试修改', reason: '验证留痕', changes })
  const logs = await db.audit_logs.where('action').equals('SEALED_ASSESSMENT_CHANGE').toArray()
  assert.equal(logs.length, 1, `logs=${logs.length}`)
  assert.equal(logs[0].actor, 'admin')
  assert.ok(logs[0].detail.includes('单元测试修改'), `detail=${logs[0]?.detail}`)
  assert.ok(logs[0].detail.includes('验证留痕'), `detail=${logs[0]?.detail}`)
  assert.ok(logs[0].detail.includes('赵莉'), `detail=${logs[0]?.detail}`)
  assert.ok(logs[0].detail.includes('目标分'), `detail=${logs[0]?.detail}`)
})

await ok('无实际变化时不写日志', async () => {
  const before = await snapshotSealedAssessments()
  const changes = diffAssessmentSnapshots(before, before)
  const beforeCount = await db.audit_logs.count()
  await recordSealedChanges({ actor: 'admin', action: '空操作', changes })
  assert.equal(changes.length, 0)
  assert.equal(await db.audit_logs.count(), beforeCount)
})

console.log(`\n通过 ${pass} 项已确认年度保护断言`)
