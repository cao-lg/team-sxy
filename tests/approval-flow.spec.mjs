/** 审批状态机 + 业务副作用集成测试 */
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { db } from '../src/db/index.js'
import { decideApproval } from '../src/services/approval.js'

let pass = 0
const failures = []
const admin = { id: 901, username: 'admin', realName: '系统管理员', role: 'admin' }
const leader = { id: 902, username: 'leader', realName: '郑延', role: 'leader' }

async function reset() {
  await db.open()
  await db.transaction('rw', db.tables, async () => {
    for (const t of db.tables) await t.clear()
  })
}

async function test(name, fn) {
  await reset()
  try { await fn(); pass++; console.log(`  ✅ ${name}`) }
  catch (e) { failures.push({ name, e }); console.log(`  ❌ ${name}\n     ${e.message}`) }
}

async function planApproval(node = 'leader') {
  const planId = await db.plans.add({ teacherId: 1, year: 2025, dimension: '专业建设', status: 'pending' })
  const id = await db.approvals.add({
    type: 'PLAN_REVIEW', node, status: 'pending', targetId: planId,
    targetName: '赵莉 · 2025 · 专业建设', applicantName: '赵莉', createdAt: Date.now()
  })
  return { id, planId }
}

console.log('\n【审批流集成测试】')

await test('FLOW-14 leader 不能终审 admin 节点，member 不能审批', async () => {
  const { id, planId } = await planApproval('admin')
  await assert.rejects(() => decideApproval(id, 'approve', leader), /仅允许系统管理员/)
  await assert.rejects(() => decideApproval(id, 'approve', { role: 'member' }), /仅允许系统管理员/)
  assert.equal((await db.approvals.get(id)).status, 'pending')
  assert.equal((await db.plans.get(planId)).status, 'pending')
})

await test('FLOW-07/08 两级通过：leader 后仍 pending，admin 后 approved，历史保留两级', async () => {
  const { id, planId } = await planApproval('leader')
  const first = await decideApproval(id, 'approve', leader, '负责人同意')
  assert.equal(first.isFinal, false)
  assert.equal((await db.approvals.get(id)).node, 'admin')
  assert.equal((await db.plans.get(planId)).status, 'pending')

  const second = await decideApproval(id, 'approve', admin, '管理员同意')
  assert.equal(second.isFinal, true)
  const approval = await db.approvals.get(id)
  assert.equal(approval.status, 'approved')
  assert.equal(approval.history.length, 2)
  assert.deepEqual(approval.history.map(h => h.node), ['leader', 'admin'])
  assert.deepEqual(approval.history.map(h => h.comment), ['负责人同意', '管理员同意'])
  assert.equal((await db.plans.get(planId)).status, 'approved')
})

await test('FLOW-09 驳回后 plan=rejected 且驳回原因、审批人完整', async () => {
  const { id, planId } = await planApproval('leader')
  await decideApproval(id, 'reject', leader, '目标需量化')
  const plan = await db.plans.get(planId)
  const approval = await db.approvals.get(id)
  assert.equal(plan.status, 'rejected')
  assert.equal(plan.reviewComment, '目标需量化')
  assert.equal(approval.status, 'rejected')
  assert.equal(approval.comment, '目标需量化')
})

await test('FLOW-17 重复审批被拒绝，不重复执行成员副作用', async () => {
  const teacherId = await db.teachers.add({ name: '赵莉', role: 'leader' })
  const id = await db.approvals.add({
    type: 'MEMBER_LEAVE', node: 'admin', status: 'pending', targetId: teacherId
  })
  await decideApproval(id, 'approve', admin)
  await assert.rejects(() => decideApproval(id, 'approve', admin), /已处理/)
  assert.equal((await db.teachers.get(teacherId)).role, 'left')
  assert.equal(await db.members_change_logs.count(), 1)
})

await test('FLOW-15/16 入队日志 from/out→目标角色，审批前不改角色', async () => {
  const teacherId = await db.teachers.add({ name: '陈萌梦', role: 'left' })
  const id = await db.approvals.add({
    type: 'MEMBER_JOIN', node: 'leader', status: 'pending', targetId: teacherId,
    data: { targetRole: 'member' }
  })
  // leader 通过第一级后仍 left
  await decideApproval(id, 'approve', leader)
  assert.equal((await db.teachers.get(teacherId)).role, 'left')
  await decideApproval(id, 'approve', admin)
  assert.equal((await db.teachers.get(teacherId)).role, 'member')
  const log = await db.members_change_logs.toArray().then(rows => rows[0])
  assert.equal(log.from, 'left')
  assert.equal(log.to, 'member')
  assert.equal(log.changeType, 'join')
})

await test('FLOW-20 关联规划不存在时整笔回滚：审批不能变 approved', async () => {
  const id = await db.approvals.add({
    type: 'PLAN_REVIEW', node: 'admin', status: 'pending', targetId: 999999
  })
  await assert.rejects(() => decideApproval(id, 'approve', admin), /关联规划不存在/)
  assert.equal((await db.approvals.get(id)).status, 'pending')
})

await test('FLOW-21 管理员可越级直接终审 leader 节点', async () => {
  const { id, planId } = await planApproval('leader')
  const result = await decideApproval(id, 'approve', admin, '管理员直接终审')
  assert.equal(result.isFinal, true)
  const approval = await db.approvals.get(id)
  assert.equal(approval.status, 'approved')
  assert.equal(approval.history.length, 1)
  assert.equal(approval.deciderName, '系统管理员')
  assert.equal((await db.plans.get(planId)).status, 'approved')
})

await db.close()
console.log(`\n结果：${pass} PASS / ${failures.length} FAIL`)
if (failures.length) process.exitCode = 1
