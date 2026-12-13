/**
 * 容量与并发测试（真实 Dexie + fake-indexeddb）：
 * - 6000 条待确认记录导入/确认/写入的耗时与正确性
 * - 同一批次重复提交、并发提交保持幂等
 * 运行：npx vite-node tests/capacity.spec.mjs
 */
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { db, DIMENSIONS } from '../src/db/index.js'
import { createImportBatch, bulkSetDecision, commitConfirmed } from '../src/services/perfSync.js'

async function resetDb() {
  await db.open()
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) await table.clear()
  })
}

const rows = []
const teachers = [
  { name: '赵莉', code: '10431' },
  { name: '刘电威', code: '10432' }
]
for (const year of [2024, 2025]) {
  for (const t of teachers) {
    for (let i = 0; i < 1500; i++) {
      rows.push({
        工号: t.code,
        姓名: t.name,
        年度: year,
        状态: '学校通过',
        类别: DIMENSIONS[i % DIMENSIONS.length],
        标题: `${year}-${t.name}-项目${i}`,
        分数: (i % 20) + 0.5
      })
    }
  }
}

const started = Date.now()
await resetDb()
await db.teachers.bulkAdd(teachers.map(t => ({ ...t, role: 'member' })))
const plans = []
const ids = (await db.teachers.toArray()).map(t => t.id)
for (const id of ids) {
  for (const year of [2024, 2025]) {
    for (const dimension of DIMENSIONS) {
      plans.push({ teacherId: id, year, dimension, expectedTarget: 100, status: 'approved' })
    }
  }
}
await db.plans.bulkAdd(plans)

const parsed = await createImportBatch('capacity.xlsx', rows)
assert.equal(parsed.teamFilter.passed, rows.length, '全部为团队成员')
assert.equal(parsed.batch.acceptedCount, rows.length)
const pendingCount = await db.pendingRecords.count()
assert.equal(pendingCount, rows.length)
console.log(`  导入 ${rows.length} 条待确认，用时 ${Date.now() - started}ms`)

await bulkSetDecision(parsed.batchId, 'confirm')
const commitStart = Date.now()
const first = await commitConfirmed(parsed.batchId, {
  teachers: await db.teachers.toArray(),
  plans: await db.plans.toArray()
})
console.log(`  首次写入 ${first.written} 条，用时 ${Date.now() - commitStart}ms`)
assert.equal(first.written, rows.length)

const perfCount = await db.perfRecords.count()
assert.equal(perfCount, rows.length, '绩效记录数应与确认数一致')
const assessCount = await db.assessments.count()
assert.equal(assessCount, teachers.length * 2 * DIMENSIONS.length, '考核行按教师×年×维度唯一')

// 并发重复提交：两个标签页同时点“写入”
const [a, b] = await Promise.all([
  commitConfirmed(parsed.batchId, { teachers: await db.teachers.toArray(), plans: await db.plans.toArray() }),
  commitConfirmed(parsed.batchId, { teachers: await db.teachers.toArray(), plans: await db.plans.toArray() })
])
assert.equal(await db.perfRecords.count(), perfCount, '重复提交不得重复写入绩效')
assert.equal(await db.assessments.count(), assessCount, '重复提交不得重复生成考核行')
assert.ok(a.written === rows.length && b.written === rows.length)

const sample = await db.assessments.where('teacherId').equals(ids[0]).and(r => Number(r.year) === 2025).toArray()
assert.equal(sample.length, DIMENSIONS.length)
assert.ok(sample.every(r => Number.isFinite(Number(r.personalPerfScore)) && Number.isFinite(Number(r.overallTotal))))

const batch = await db.importBatches.get(parsed.batchId)
assert.equal(batch.status, 'confirmed')
console.log(`  重复/并发提交后：perfRecords=${perfCount}，assessments=${assessCount}，批次=${batch.status}`)
console.log(`\n结果：容量与并发 7 项断言全部通过，总用时 ${Date.now() - started}ms`)
process.exit(0)
