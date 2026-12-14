import { db } from '@/db'

function assertCanDecide(row, actor) {
  if (!row || row.status !== 'pending') throw new Error('该审批已处理或已撤回，请刷新后查看')
  const role = actor?.role
  // 系统管理员可越级处理任一节点；团队负责人仅能处理第一级节点
  if (role === 'admin') return
  if (row.node === 'leader' && role !== 'leader') throw new Error('当前节点仅允许团队负责人审批')
  if (row.node === 'admin') throw new Error('当前节点仅允许系统管理员审批')
}

/**
 * 审批状态推进 + 业务副作用 + 审批历史在同一 Dexie 事务中完成。
 * action: approve | reject
 */
export async function decideApproval(approvalId, action, actor, comment = '') {
  if (!['approve', 'reject'].includes(action)) throw new Error('不支持的审批动作')
  const now = Date.now()

  return db.transaction('rw', db.approvals, db.plans, db.teachers, db.members_change_logs, async () => {
    const row = await db.approvals.get(approvalId)
    assertCanDecide(row, actor)

    const isFinal = action === 'reject' || row.node === 'admin' || actor?.role === 'admin'
    const nextNode = action === 'approve' && !isFinal ? 'admin' : row.node
    const history = Array.isArray(row.history) ? [...row.history] : []
    history.push({
      node: row.node,
      action,
      comment: comment || '',
      deciderId: actor?.id,
      deciderName: actor?.realName || actor?.username,
      decidedAt: now
    })

    await db.approvals.update(row.id, {
      status: action === 'reject' ? 'rejected' : (isFinal ? 'approved' : 'pending'),
      node: nextNode,
      decidedAt: now,
      deciderId: actor?.id,
      deciderName: actor?.realName || actor?.username,
      comment: comment || '',
      history
    })

    if (row.type === 'PLAN_REVIEW') {
      const plan = await db.plans.get(row.targetId)
      if (!plan) throw new Error('关联规划不存在，审批无法完成')
      if (action === 'reject') {
        await db.plans.update(plan.id, {
          status: 'rejected',
          reviewComment: comment || '',
          reviewedBy: actor?.realName || actor?.username,
          reviewedAt: now
        })
      } else if (isFinal) {
        await db.plans.update(plan.id, {
          status: 'approved',
          reviewComment: comment || '',
          reviewedBy: actor?.realName || actor?.username,
          reviewedAt: now
        })
      }
    }

    // 只有最终通过才执行成员变更；任何一步失败，事务整体回滚。
    if (action === 'approve' && isFinal) {
      if (row.type === 'MEMBER_LEAVE') {
        const teacher = await db.teachers.get(row.targetId)
        if (!teacher) throw new Error('关联教师不存在，离队审批无法完成')
        await db.teachers.update(teacher.id, { role: 'left', leftAt: now })
        await db.members_change_logs.add({
          teacherId: teacher.id, changeType: 'leave',
          from: teacher.role || 'active', to: 'left',
          operator: actor?.username, createdAt: now
        })
      } else if (row.type === 'MEMBER_JOIN') {
        const teacher = await db.teachers.get(row.targetId)
        if (!teacher) throw new Error('关联教师不存在，入队审批无法完成')
        const prevRole = teacher.role
        const newRole = row.data?.targetRole || 'member'
        await db.teachers.update(teacher.id, { role: newRole, leftAt: null })
        await db.members_change_logs.add({
          teacherId: teacher.id, changeType: 'join',
          from: prevRole || 'out', to: newRole,
          operator: actor?.username, createdAt: now
        })
      }
    }

    return { isFinal, nextNode, status: action === 'reject' ? 'rejected' : (isFinal ? 'approved' : 'pending') }
  })
}
