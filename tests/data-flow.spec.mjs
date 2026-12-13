/**
 * 数据流与计算逻辑集成测试（真实 Dexie + fake-indexeddb）
 * 运行：npx vite-node tests/data-flow.spec.mjs
 */
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { db, DIMENSIONS, exportAllTables, restoreAllTables } from '../src/db/index.js'
import {
  createImportBatch, bulkSetDecision, commitConfirmed, listPendingRecords
} from '../src/services/perfSync.js'
import { saveAssessment } from '../src/services/assessment.js'
import {
  calcCompletionRate, calcOverallCompletionRate, calcPersonalPerfScore, calcOverallTotal
} from '../src/services/scoring.js'

let pass = 0
const failures = []

async function resetDb() {
  await db.open()
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) await table.clear()
  })
}

async function seedTeam({ t1Actual = 8, otherActual = 8, teamScore = 80 } = {}) {
  if (await db.users.count() === 0) {
    await db.users.add({ username: 'admin', code: 'A001', role: 'admin', password: 'test' })
  }
  const ids = await db.teachers.bulkAdd([
    { name: '赵莉', code: '10431', role: 'leader' },
    { name: '刘电威', code: '', role: 'member' }
  ], { allKeys: true })
  const t1 = ids[0]
  const plans = []
  const assessments = []
  for (const [i, dimension] of DIMENSIONS.entries()) {
    plans.push({ teacherId: t1, teacherName: '赵莉', year: 2025, dimension, expectedTarget: 10, status: 'approved' })
    const actual = i === 0 ? t1Actual : otherActual
    assessments.push({
      teacherId: t1, teacherName: '赵莉', year: 2025, dimension,
      expectedTarget: 10, actualAchievement: actual, completionRate: actual * 10,
      selfScore: actual * 0.7, teamScore: actual * 0.3, totalScore: actual,
      personalPerfScore: 100, teamContribScore: teamScore, overallTotal: 94
    })
  }
  await db.plans.bulkAdd(plans)
  await db.assessments.bulkAdd(assessments)
  return { t1, t2: ids[1], plans }
}

function goldRows() {
  return [
    { 工号: '10431', 姓名: '赵莉', 年度: 2025, 状态: '学校通过', 类别: '实训基地建设', 标题: '基地项目', 分数: 6.5 },
    { 工号: '10431', 姓名: '赵莉', 年度: 2025, 状态: '', 类别: '实训基地建设', 标题: '专业群项目', 分数: 5.5 },
    { 姓名: '刘电威', 年度: 2025, 状态: '学校通过', 类别: '课程思政', 标题: '课程项目', 分数: 8 },
    { 工号: '12070', 姓名: '林佳林', 年度: 2025, 状态: '学校通过', 类别: '发表论文', 标题: '非团队项目', 分数: 99 },
    { 工号: '10431', 姓名: '赵莉', 年度: 2025, 状态: '学校驳回', 类别: '教材建设', 标题: '驳回项目', 分数: 100 },
    { 年度: 2025, 状态: '学校通过', 类别: '任意', 标题: '无教师', 分数: 1 }
  ]
}

async function confirmedBatch(rows = goldRows()) {
  const result = await createImportBatch('gold.xlsx', rows)
  await bulkSetDecision(result.batchId, 'confirm')
  const teachers = await db.teachers.toArray()
  const plans = await db.plans.toArray()
  const commit = await commitConfirmed(result.batchId, { teachers, plans })
  return { ...result, commit }
}

async function test(name, fn) {
  await resetDb()
  try {
    await fn()
    pass++
    console.log(`  ✅ ${name}`)
  } catch (error) {
    failures.push({ name, error })
    console.log(`  ❌ ${name}\n     ${error.message}`)
  }
}

console.log('\n【数据流集成测试】')

await test('IMP-01 黄金批次：6 = 3 接收 + 2 排除 + 1 无效', async () => {
  await seedTeam()
  const { batchId, batch } = await createImportBatch('gold.xlsx', goldRows())
  assert.equal(batch.totalCount, 6)
  assert.equal(batch.acceptedCount, 3)
  assert.equal(batch.rejectedCount, 2)
  assert.equal(batch.invalidCount, 1)
  const pending = await listPendingRecords(batchId, null)
  assert.equal(pending.length, 3)
})

await test('AGG-01/02/03 确认后精确聚合：赵莉 D1=12，刘电威 D2=8/目标0', async () => {
  const { t1, t2 } = await seedTeam()
  await confirmedBatch()
  const rows = await db.assessments.where('year').equals(2025).toArray()
  const zhao = rows.find(r => r.teacherId === t1 && r.dimension === '专业建设')
  const liu = rows.find(r => r.teacherId === t2 && r.dimension === '课程与教学改革')
  assert.equal(zhao.actualAchievement, 12)
  assert.equal(zhao.completionRate, 100)
  assert.equal(zhao.selfScore, 8.4)
  assert.equal(zhao.teamScore, 3.6)
  assert.equal(liu.actualAchievement, 8)
  assert.equal(liu.expectedTarget, 0)
  assert.equal(liu.completionRate, 0)
})

await test('IMP-09/10 同一批次重复提交必须幂等，不能重复加分或唯一键报错', async () => {
  await seedTeam()
  const first = await confirmedBatch()
  const teachers = await db.teachers.toArray()
  const plans = await db.plans.toArray()
  await commitConfirmed(first.batchId, { teachers, plans })
  const records = await db.perfRecords.toArray()
  const d1 = (await db.assessments.toArray()).find(r => r.dimension === '专业建设')
  assert.equal(records.length, 3)
  assert.equal(d1.actualAchievement, 12)
})

await test('AGG-08 提交 2025 数据不得停用 2024 绩效或影响 2024 考核', async () => {
  const { t1 } = await seedTeam()
  await db.perfRecords.add({
    bizKey: '2024-old', teacherCode: '10431', teacherName: '赵莉', year: 2024,
    dimension: '教材建设', itemName: '2024项目', score: 4, active: true
  })
  await confirmedBatch()
  const old = await db.perfRecords.where('bizKey').equals('2024-old').first()
  assert.equal(old.active, true)
  const oldAssessment = (await db.assessments.toArray()).find(r => r.year === 2024 && r.teacherId === t1)
  assert.equal(oldAssessment, undefined)
})

await test('AGG-04 规划目标修改后，新导入应使用最新 plan 作为完成率分母', async () => {
  const { t1 } = await seedTeam()
  const plan = (await db.plans.toArray()).find(p => p.teacherId === t1 && p.dimension === '专业建设')
  await db.plans.update(plan.id, { expectedTarget: 20 })
  await confirmedBatch([goldRows()[0]])
  const d1 = (await db.assessments.toArray()).find(r => r.teacherId === t1 && r.dimension === '专业建设')
  assert.equal(d1.expectedTarget, 20)
  assert.equal(d1.actualAchievement, 6.5)
  assert.equal(d1.completionRate, 33)
})

await test('AGG-09 绩效变化后重算年度总评并同步七维，不保留旧档位', async () => {
  const { t1 } = await seedTeam({ t1Actual: 4, otherActual: 4, teamScore: 80 })
  await confirmedBatch([goldRows()[0], goldRows()[1]])
  const rows = (await db.assessments.toArray()).filter(r => r.teacherId === t1 && r.year === 2025)
  assert.equal(rows.length, 7)
  // 加权口径：D1 完成率封顶 100×15%，其余六维 40%×85% = 49%；personal=60；overall=66
  for (const row of rows) {
    assert.equal(row.overallCompletionRate, 49)
    assert.equal(row.personalPerfScore, 60)
    assert.equal(row.teamContribScore, 80)
    assert.equal(row.overallTotal, 66)
  }
})

await test('BAK-05 缺少 users 的部分备份必须在清库前拒绝', async () => {
  await seedTeam()
  const before = await db.users.count().catch(() => 0)
  const data = await exportAllTables()
  delete data.users
  await assert.rejects(() => restoreAllTables(data), /users|备份/)
  assert.equal(await db.teachers.count(), 2)
  assert.equal((await db.assessments.count()), 7)
})

await test('SCORE-01 档位边界：79.9/59.9/39.9 先四舍五入再分档', async () => {
  const cases = [
    [800, 1000, 80, 100], [799, 1000, 80, 100], [794, 1000, 79, 80],
    [600, 1000, 60, 80], [599, 1000, 60, 80], [594, 1000, 59, 60],
    [400, 1000, 40, 60], [399, 1000, 40, 60], [394, 1000, 39, 0]
  ]
  for (const [actual, expected, rate, personal] of cases) {
    assert.equal(calcOverallCompletionRate([{ actualAchievement: actual, expectedTarget: expected }]), rate)
    assert.equal(calcPersonalPerfScore(rate), personal)
  }
  assert.equal(calcOverallTotal(100, 80), 94)
  assert.equal(calcCompletionRate(12, 10), 100)
  assert.equal(calcCompletionRate(12, 10, { cap: false }), 120)
  assert.equal(calcCompletionRate(8, 0), 0)
})

await test('SCORE-03 新增同教师/年/维度重复考核被拒绝，且不会重复累加年度率', async () => {
  const { t1 } = await seedTeam()
  const before = await db.assessments.where('teacherId').equals(t1).count()
  const d1 = (await db.assessments.toArray()).find(a => a.teacherId === t1 && a.dimension === DIMENSIONS[0])
  await assert.rejects(() => saveAssessment({ ...d1, id: undefined }, null), /已有考核记录/)
  assert.equal(await db.assessments.where('teacherId').equals(t1).count(), before)
})

await test('SCORE-04 编辑 0 分考核：0 不被替换成 100/80，年度总评按 0 复算', async () => {
  const { t1 } = await seedTeam({ t1Actual: 0, otherActual: 0, teamScore: 0 })
  const d1 = (await db.assessments.toArray()).find(a => a.teacherId === t1 && a.dimension === DIMENSIONS[0])
  await saveAssessment({ ...d1, actualAchievement: 0, expectedTarget: 10, completionRate: 0, teamContribScore: 0 }, d1.id)
  const rows = await db.assessments.where('teacherId').equals(t1).toArray()
  assert.equal(rows.length, 7)
  for (const row of rows) {
    assert.equal(row.personalPerfScore, 0)
    assert.equal(row.teamContribScore, 0)
    assert.equal(row.overallTotal, 0)
  }
})

await test('BAK-03 完整备份恢复后逐表一致', async () => {
  await seedTeam()
  const data = await exportAllTables()
  await db.teachers.clear()
  await db.assessments.clear()
  await restoreAllTables(data)
  assert.equal(await db.teachers.count(), 2)
  assert.equal(await db.assessments.count(), 7)
  const after = await exportAllTables()
  for (const table of Object.keys(data)) {
    assert.deepEqual(after[table], data[table], `${table} 恢复不一致`)
  }
})

await db.close()
console.log(`\n结果：${pass} PASS / ${failures.length} FAIL`)
if (failures.length) process.exitCode = 1
