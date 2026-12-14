/** 看板口径 + 存量重复数据自愈测试 */
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { db, DEFAULT_WEIGHTS } from '../src/db/index.js'
import { buildDashboardModel, annualScore } from '../src/services/dashboardData.js'
import { repairAssessmentData } from '../src/services/dataRepair.js'

let pass = 0
const failures = []
async function reset() {
  await db.open()
  await db.transaction('rw', db.tables, async () => { for (const t of db.tables) await t.clear() })
}
async function test(name, fn) {
  await reset()
  try { await fn(); pass++; console.log(`  ✅ ${name}`) }
  catch (e) { failures.push({ name, e }); console.log(`  ❌ ${name}\n     ${e.message}`) }
}

const zhao = { id: 1, name: '赵莉', code: '10431', role: 'leader' }
const liu = { id: 2, name: '刘电威', code: '', role: 'member' }
const out = { id: 3, name: '林佳林', code: '12070', role: undefined }

function row(teacher, dimension, actual, rate, extra = {}) {
  return {
    teacherId: teacher.id, teacherName: teacher.name, year: 2025, dimension,
    expectedTarget: 10, actualAchievement: actual, completionRate: rate,
    teamContribScore: 80, overallTotal: 94, ...extra
  }
}

console.log('\n【看板与数据自愈测试】')

await test('DASH-01/12 只统计在职团队，非团队、离队和孤儿记录全部排除', async () => {
  const model = buildDashboardModel({
    teachers: [zhao, liu, out, { ...zhao, id: 4, name: '离队成员', role: 'left' }],
    assessments: [
      row(zhao, '专业建设', 12, 100),
      row(out, '专业建设', 99, 100),
      { ...row({ id: 4, name: '离队成员' }, '专业建设', 50, 100) },
      { ...row({ id: 999, name: '孤儿' }, '专业建设', 88, 100) }
    ]
  })
  assert.equal(model.activeTeachers.length, 2)
  assert.equal(model.rows.length, 1)
  assert.equal(model.rows[0].teacherName, '赵莉')
})

await test('DASH-02/03/08 黄金数据：团队雷达 [100,40,80...]，赵莉年度总评按加权复算', async () => {
  const assessments = []
  const dims = Object.keys(DEFAULT_WEIGHTS)
  dims.forEach((d, i) => {
    if (i === 0) assessments.push(row(zhao, d, 12, 100))
    else assessments.push(row(zhao, d, 8, 80))
  })
  assessments.push(row(liu, dims[1], 8, 0, { expectedTarget: 0 }))
  const model = buildDashboardModel({ teachers: [zhao, liu], assessments })
  assert.equal(model.rows.length, 8)
  const zhaoAnnual = annualScore(model, 1, 2025)
  // 加权：100*15% + 80*85% = 83；personal=100；overall=94
  assert.equal(zhaoAnnual.overallCompletionRate, 83)
  assert.equal(zhaoAnnual.overallTotal, 94)
  const rates = dims.map(d => {
    const rows = model.rows.filter(r => r.year === 2025 && r.dimension === d)
    return Math.round(rows.reduce((s, r) => s + r.completionRate, 0) / rows.length)
  })
  assert.deepEqual(rates, [100, 40, 80, 80, 80, 80, 80])
})

await test('DASH-13 重复 assessment 不重复加权，年度总评只算一次', async () => {
  const dims = Object.keys(DEFAULT_WEIGHTS)
  const assessments = dims.map(d => row(zhao, d, 8, 80))
  assessments.push(row(zhao, dims[0], 100, 100, { id: 999 }))
  const model = buildDashboardModel({ teachers: [zhao], assessments })
  assert.equal(model.rows.length, 7)
  assert.equal(annualScore(model, 1, 2025).overallCompletionRate, 80)
})

await test('REPAIR 存量重复行去重 + 旧总评修复 + 不反向覆盖考核目标，可重复执行', async () => {
  await db.teachers.bulkAdd([zhao, liu])
  await db.plans.add({ teacherId: 1, year: 2025, dimension: '专业建设', expectedTarget: 20 })
  await db.assessments.bulkAdd([
    row(zhao, '专业建设', 10, 100, { overallTotal: 1 }),
    row(zhao, '专业建设', 10, 100, { overallTotal: 2 }),
    row(zhao, '课程与教学改革', 8, 80, { overallTotal: 3 })
  ])
  const first = await repairAssessmentData({ includeSealed: true })
  assert.equal(first.duplicatesRemoved, 1)
  const rows = await db.assessments.toArray()
  assert.equal(rows.length, 2)
  const d1 = rows.find(r => r.dimension === '专业建设')
  // 考核行自身的目标分是当年事实，repair 不得用后来的规划（20）反向覆盖（10）。
  assert.equal(d1.expectedTarget, 10)
  assert.equal(d1.completionRate, 100)
  assert.equal(new Set(rows.map(r => r.overallTotal)).size, 1)

  const second = await repairAssessmentData({ includeSealed: true })
  assert.equal(second.duplicatesRemoved, 0)
  assert.equal(await db.assessments.count(), 2)
})

await db.close()
console.log(`\n结果：${pass} PASS / ${failures.length} FAIL`)
if (failures.length) process.exitCode = 1
