/**
 * 云端同步（Cloudflare D1）核心逻辑测试：
 * 自然键、外键换键、增量 diff、远端应用与幂等。
 * 运行：npx vite-node tests/cloud-sync.spec.mjs
 */
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { db, saveSetting } from '../src/db/index.js'
import {
  naturalKey,
  serializeRow,
  buildContext,
  diffSnapshot,
  stableStringify
} from '../src/services/syncCore.js'
import cloudSync, { applyRemoteChanges, localSnapshot, loadConfig, saveConfig, resolveEndpoint } from '../src/services/cloudSync.js'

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

console.log('【云端同步 · 自然键与序列化】')

await ok('教师/规划/绩效/设置的跨设备自然键稳定', () => {
  assert.equal(naturalKey('teachers', { name: '赵莉', code: '10431' }), '赵莉')
  assert.equal(naturalKey('teachers', { name: '', code: '10431' }), '#10431')
  assert.equal(naturalKey('plans', { teacherId: 7, year: 2025, dimension: '专业建设' }, { teacherNameById: { 7: '赵莉' } }), '赵莉|2025|专业建设')
  assert.equal(naturalKey('assessments', { teacherName: '刘电威', year: 2026, dimension: '科研及社会服务' }), '刘电威|2026|科研及社会服务')
  assert.equal(naturalKey('perfRecords', { bizKey: '10431|2025|论文' }), '10431|2025|论文')
  assert.equal(naturalKey('settings', { key: 'scoring_weights' }), 'scoring_weights')
  assert.equal(naturalKey('users', { username: 'admin' }), 'admin')
  assert.equal(naturalKey('taskBooks', { taskName: '团队建设' }), '团队建设')
})

await ok('外键换键：plan.teacherId → _teacherKey，且不携带本机 id', () => {
  const ctx = buildContext({ teachers: [{ id: 3, name: '赵莉' }], plans: [], batches: [] })
  const data = serializeRow('plans', { id: 9, teacherId: 3, year: 2025, dimension: '专业建设' }, ctx)
  assert.equal(data._teacherKey, '赵莉')
  assert.equal(data.id, undefined)
  assert.equal(data.teacherId, 3)
})

await ok('审批/成员日志/导入批次的外键换键', () => {
  const ctx = buildContext({
    teachers: [{ id: 1, name: '赵莉' }],
    plans: [{ id: 2, teacherId: 1, year: 2025, dimension: '专业建设' }],
    batches: [{ id: 4, fileName: 'a.xlsx', createdAt: '2026-01-01T00:00:00.000Z' }]
  })
  assert.equal(serializeRow('approvals', { id: 1, type: 'PLAN_REVIEW', targetId: 2, createdAt: 1 }, ctx)._targetKey, '赵莉|2025|专业建设')
  assert.equal(serializeRow('members_change_logs', { id: 1, teacherId: 1, changeType: 'leave', createdAt: 2 }, ctx)._teacherKey, '赵莉')
  assert.equal(serializeRow('pendingRecords', { id: 1, batchId: 4, bizKey: 'b' }, ctx)._batchKey, 'a.xlsx|2026-01-01T00:00:00.000Z')
})

await ok('稳定序列化与键序无关', () => {
  assert.equal(stableStringify({ b: 1, a: { d: 2, c: 3 } }), stableStringify({ a: { c: 3, d: 2 }, b: 1 }))
})

console.log('【云端同步 · 增量 diff】')

await ok('新增 / 修改 / 删除都能产出操作，且教师排在规划前', () => {
  const prev = { teachers: { 赵莉: { data: { name: '赵莉', title: '讲师' } } }, plans: {} }
  const current = {
    teachers: { 赵莉: { data: { name: '赵莉', title: '副教授' } }, 刘电威: { data: { name: '刘电威' } } },
    plans: { '赵莉|2025|专业建设': { data: { year: 2025 } } }
  }
  const ops = diffSnapshot(prev, current)
  assert.equal(ops.length, 3)
  assert.equal(ops[0].table, 'teachers')
  assert.equal(ops[0].deleted, false)
  assert.equal(ops.find(o => o.table === 'teachers' && o.key === '赵莉').data.title, '副教授')
  assert.equal(ops.at(-1).table, 'plans')
})

await ok('本地删除会生成墓碑操作', () => {
  const prev = { settings: { scoring_weights: { data: { a: 1 } } } }
  const ops = diffSnapshot(prev, { settings: {} })
  assert.deepEqual(ops, [{ table: 'settings', key: 'scoring_weights', deleted: true }])
})

console.log('【云端同步 · 远端应用到本地】')

await resetDb()
// 本机已有一位教师（id=1），保证远端赵莉落地后 id 不同，验证换键。
await db.teachers.add({ name: '刘电威', code: '10432', role: 'member' })

const remoteChanges = [
  { table: 'teachers', key: '赵莉', deleted: 0, seq: 1, data: { name: '赵莉', code: '10431', role: 'member' } },
  { table: 'plans', key: '赵莉|2025|专业建设', deleted: 0, seq: 2, data: { teacherId: 99, _teacherKey: '赵莉', year: 2025, dimension: '专业建设', expectedTarget: 12 } },
  { table: 'assessments', key: '赵莉|2025|专业建设', deleted: 0, seq: 3, data: { _teacherKey: '赵莉', teacherName: '赵莉', year: 2025, dimension: '专业建设', actualAchievement: 10 } },
  { table: 'settings', key: 'scoring_weights', deleted: 0, seq: 4, data: { value: { 专业建设: 100 } } },
  { table: 'users', key: 'leader', deleted: 0, seq: 5, data: { username: 'leader', password: 'x', role: 'leader', code: '12210' } },
  { table: 'importBatches', key: 'a.xlsx|2026-01-01T00:00:00.000Z', deleted: 0, seq: 6, data: { fileName: 'a.xlsx', createdAt: '2026-01-01T00:00:00.000Z', status: 'pending' } },
  { table: 'pendingRecords', key: 'a.xlsx|2026-01-01T00:00:00.000Z|b1|2025', deleted: 0, seq: 7, data: { _batchKey: 'a.xlsx|2026-01-01T00:00:00.000Z', bizKey: 'b1', year: 2025, decision: 'pending' } },
  { table: 'approvals', key: 'PLAN_REVIEW|赵莉|2025|专业建设|100', deleted: 0, seq: 8, data: { type: 'PLAN_REVIEW', _targetKey: '赵莉|2025|专业建设', targetId: 99, status: 'pending', createdAt: 100 } }
]

await ok('远端教师 + 规划 + 考核按姓名换回本机 teacherId', async () => {
  await applyRemoteChanges(remoteChanges)
  const zhao = await db.teachers.where('name').equals('赵莉').first()
  assert.ok(zhao)
  const plan = await db.plans.where('teacherId').equals(zhao.id).first()
  assert.ok(plan, '规划应挂到本机教师 id')
  assert.equal(plan.expectedTarget, 12)
  const assessment = await db.assessments.where('teacherId').equals(zhao.id).first()
  assert.equal(assessment.actualAchievement, 10)
})

await ok('设置 / 用户 / 导入批次 / 待确认记录 / 审批全部落地', async () => {
  const weights = await db.settings.where('key').equals('scoring_weights').first()
  assert.equal(weights.value['专业建设'], 100)
  assert.ok(await db.users.where('username').equals('leader').first())
  const batch = await db.importBatches.filter(b => b.fileName === 'a.xlsx').first()
  assert.ok(batch)
  const pending = await db.pendingRecords.where('batchId').equals(batch.id).first()
  assert.equal(pending.bizKey, 'b1')
  const plan = await db.plans.filter(p => p.dimension === '专业建设').first()
  const approval = await db.approvals.toArray()
  assert.equal(approval.length, 1)
  assert.equal(approval[0].targetId, plan.id)
})

await ok('重复应用同一批变更保持幂等（不产生重复行）', async () => {
  const before = {
    teachers: await db.teachers.count(),
    plans: await db.plans.count(),
    approvals: await db.approvals.count(),
    pending: await db.pendingRecords.count()
  }
  await applyRemoteChanges(remoteChanges)
  assert.equal(await db.teachers.count(), before.teachers)
  assert.equal(await db.plans.count(), before.plans)
  assert.equal(await db.approvals.count(), before.approvals)
  assert.equal(await db.pendingRecords.count(), before.pending)
})

await ok('删除墓碑会删除本地对应记录', async () => {
  await applyRemoteChanges([{ table: 'plans', key: '赵莉|2025|专业建设', deleted: 1, seq: 9, data: null }])
  assert.equal(await db.plans.count(), 0)
})

console.log('【云端同步 · 本地快照与配置】')

await ok('本地快照排除 api_token，并保持自然键', async () => {
  await saveSetting('api_token', { cipher: 'x', masked: true })
  await saveSetting('auto_backup', { enabled: false })
  const snapshot = await cloudSync.localSnapshot()
  assert.equal(Object.keys(snapshot.settings).includes('api_token'), false)
  assert.equal(Object.keys(snapshot.settings).includes('auto_backup'), true)
})

await ok('配置保存 / 读取 / 端点解析', () => {
  const memory = new Map()
  globalThis.localStorage = {
    getItem: k => (memory.has(k) ? memory.get(k) : null),
    setItem: (k, v) => memory.set(k, String(v)),
    removeItem: k => memory.delete(k),
    clear: () => memory.clear()
  }
  saveConfig({ enabled: true, url: 'https://team-sxy.pages.dev/', token: 'secret' })
  const cfg = loadConfig()
  assert.equal(cfg.enabled, true)
  assert.equal(cfg.token, 'secret')
  assert.equal(resolveEndpoint(cfg), 'https://team-sxy.pages.dev/api/sync')
})

console.log(`\n通过 ${pass} 项云端同步断言`)
