/**
 * 新增覆盖：备份“部分表恢复”语义、坏包拒绝、权重变更后的存量重算、看板权重口径、
 * 确认写入时未匹配教师必须显式跳过。
 * 运行：npx vite-node tests/new-coverage.spec.mjs
 */
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { db, DEFAULT_WEIGHTS, restoreAllTables, saveSetting } from '../src/db/index.js'
import { repairAssessmentData } from '../src/services/dataRepair.js'
import { buildDashboardModel } from '../src/services/dashboardData.js'
import { commitConfirmed } from '../src/services/perfSync.js'

let pass = 0
async function ok(name, fn) {
  try { await fn(); pass++; console.log(`  ✅ ${name}`) }
  catch (e) { console.log(`  ❌ ${name}\n     ${e.message}`); process.exitCode = 1 }
}
async function resetDb() {
  await db.open()
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) await table.clear()
  })
}
async function count(table) { return db[table].count() }

console.log('【新增覆盖 · 备份恢复语义】')

await resetDb()
await db.users.bulkAdd([
  { username: 'admin', password: 'x', role: 'admin', code: 'A001' },
  { username: 'leader', password: 'x', role: 'leader', code: '12210' }
])
const teacherIds = await db.teachers.bulkAdd([
  { name: '赵莉', code: '10431', role: 'member' },
  { name: '刘电威', code: '10432', role: 'member' }
], { allKeys: true })
await saveSetting('scoring_weights', { 专业建设: 100 })
await db.plans.bulkAdd([{ teacherId: teacherIds[0], year: 2025, dimension: '专业建设', expectedTarget: 10 }])
await db.assessments.bulkAdd([{ teacherId: teacherIds[0], teacherName: '赵莉', year: 2025, dimension: '专业建设', actualAchievement: 8, expectedTarget: 10 }])
const backupLite = {
  users: [{ username: 'admin', password: 'x', role: 'admin', code: 'A001' }],
  teachers: [{ name: '赵莉', code: '10431', role: 'member' }]
}
await restoreAllTables(backupLite)
await ok('部分备份只恢复 users/teachers', async () => {
  assert.equal(await count('users'), 1)
  assert.equal(await count('teachers'), 1)
})
await ok('备份未包含的表保持原样（settings/plans/assessments）', async () => {
  assert.equal(await count('settings'), 1)
  assert.equal(await count('plans'), 1)
  assert.equal(await count('assessments'), 1)
  const w = await db.settings.where('key').equals('scoring_weights').first()
  assert.equal(w.value['专业建设'], 100)
})

const usersBefore = await count('users')
const teachersBefore = await count('teachers')
let nonArrayRejected = false
try {
  await restoreAllTables({ users: await db.users.toArray(), teachers: {} })
} catch (e) {
  nonArrayRejected = /teachers 必须是数组/.test(e.message)
}
await ok('非数组表被拒绝且原库不变', () => {
  assert.ok(nonArrayRejected, '应抛出 teachers 必须是数组')
})
await ok('拒绝后 users/teachers 数量不变', async () => {
  assert.equal(await count('users'), usersBefore)
  assert.equal(await count('teachers'), teachersBefore)
})

let emptyUsersRejected = false
try {
  await restoreAllTables({ users: [] })
} catch (e) {
  emptyUsersRejected = /users 为空/.test(e.message)
}
await ok('users 为空数组被拒绝', () => assert.ok(emptyUsersRejected))

console.log('\n【新增覆盖 · 权重变更后的存量重算】')
await resetDb()
const [tid] = await db.teachers.bulkAdd([{ name: '赵莉', code: '10431', role: 'member' }], { allKeys: true })
const rows = [
  { teacherId: tid, teacherName: '赵莉', year: 2025, dimension: '专业建设', expectedTarget: 10, actualAchievement: 10, teamContribScore: 80 },
  { teacherId: tid, teacherName: '赵莉', year: 2025, dimension: '个人培训', expectedTarget: 10, actualAchievement: 0, teamContribScore: 80 }
]
await db.assessments.bulkAdd(rows)
await saveSetting('scoring_weights', { ...DEFAULT_WEIGHTS })
const before = await repairAssessmentData({ includeSealed: true }).then(() => db.assessments.toArray())
const beforeRate = before[0].overallCompletionRate
// 默认权重下：100×15% + 0×8% 归一后约 65 分 → 个人档 80，总评 80×0.7+80×0.3=80
await ok('默认权重：加权完成率约 65、个人绩效 80', () => {
  assert.ok(beforeRate >= 60 && beforeRate < 70, `实际 ${beforeRate}`)
  assert.equal(before[0].personalPerfScore, 80)
  assert.equal(before[0].overallTotal, 80)
})

await saveSetting('scoring_weights', { 专业建设: 100, 课程与教学改革: 0, 教材建设: 0, 职业技能竞赛: 0, 科研及社会服务: 0, 个人培训: 0, 其他规划: 0 })
await repairAssessmentData({ includeSealed: true })
const after = await db.assessments.toArray()
await ok('权重改为只计专业建设后：完成率 100、个人绩效 100、总评 94', () => {
  after.forEach(r => assert.equal(r.overallCompletionRate, 100))
  after.forEach(r => assert.equal(r.personalPerfScore, 100))
  after.forEach(r => assert.equal(r.overallTotal, 94))
  assert.equal(after[0].overallTotal, after[1].overallTotal)
})

console.log('\n【新增覆盖 · 看板权重口径】')
const modelDefault = buildDashboardModel({
  teachers: await db.teachers.toArray(), assessments: after, weights: { ...DEFAULT_WEIGHTS }
})
const modelCustom = buildDashboardModel({
  teachers: await db.teachers.toArray(), assessments: after, weights: { 专业建设: 100 }
})
await ok('同一批考核在不同权重下年度完成率不同', () => {
  const a = modelDefault.annualMap.get(`${tid}|2025`).overallCompletionRate
  const b = modelCustom.annualMap.get(`${tid}|2025`).overallCompletionRate
  assert.ok(a < b, `默认 ${a} 应小于 100`)
  assert.equal(b, 100)
})

console.log('\n【新增覆盖 · 写入时未匹配教师显式跳过】')
await resetDb()
const [teamId] = await db.teachers.bulkAdd([{ name: '赵莉', code: '10431', role: 'member' }], { allKeys: true })
const batchId = await db.importBatches.add({ fileName: 'x.xlsx', status: 'pending', totalCount: 1, acceptedCount: 1 })
await db.pendingRecords.add({
  batchId, decision: 'confirm', bizKey: '查无此人|2025|R1',
  teacherName: '查无此人', teacherCode: '99999', year: 2025,
  dimension: '专业建设', score: 5, active: true
})
const result = await commitConfirmed(batchId, { teachers: await db.teachers.toArray(), plans: [] })
await ok('未匹配教师写入 skipped 且不落绩效', async () => {
  assert.equal(result.written, 0)
  assert.equal(await count('perfRecords'), 0)
  assert.ok(result.skipped.some(s => /未匹配到团队教师/.test(s.reason)), JSON.stringify(result.skipped))
})
await ok('已匹配团队成员仍可正常写入', async () => {
  const bid = await db.importBatches.add({ fileName: 'y.xlsx', status: 'pending', totalCount: 1, acceptedCount: 1 })
  await db.pendingRecords.add({
    batchId: bid, decision: 'confirm', bizKey: '10431|2025|R2',
    teacherName: '赵莉', teacherCode: '10431', year: 2025,
    dimension: '专业建设', score: 7, active: true
  })
  const res = await commitConfirmed(bid, { teachers: await db.teachers.toArray(), plans: [] })
  assert.equal(res.written, 1)
  assert.equal(await count('perfRecords'), 1)
})

console.log(`\n结果：新增覆盖 ${pass} PASS / ${process.exitCode ? 'FAIL' : '0 FAIL'}`)
