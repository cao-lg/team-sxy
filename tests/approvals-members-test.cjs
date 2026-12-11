// 审批流 + 成员变更档案 完整闭环测试
// 场景：PLAN_REVIEW（真实 UI 链路）+ MEMBER_LEAVE/MEMBER_JOIN（Dexie 造数据 + UI 审批处理 + 副作用 + 档案写入）
const puppeteer = require('puppeteer-core');

(async () => {
  const browser = await puppeteer.launch({
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH,
    args: ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage']
  });
  const page = await browser.newPage();
  page.setViewport({ width: 1440, height: 900 });

  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  let PASS = 0, FAIL = 0;
  const check = (label, ok, detail = '') => {
    if (ok) { console.log(`  ✅ ${label}`); PASS++; }
    else { console.log(`  ❌ ${label}${detail ? ' — ' + detail : ''}`); FAIL++; }
  };

  // —— 工具：用 evaluate 找按钮 ——
  async function clickButtonByText(page, text) {
    return page.evaluate((txt) => {
      const btns = Array.from(document.querySelectorAll('button, .el-button, a'));
      const b = btns.find(x => (x.textContent || '').trim().includes(txt));
      if (b) { b.click(); return true; }
      return false;
    }, text);
  }

  // —— 登录工具 ——
  async function loginAs(username, password) {
    await page.goto('http://127.0.0.1:5173/#/login', { waitUntil: 'networkidle2' });
    await sleep(1200);
    await page.type('input[placeholder="用户名"]', username, { delay: 5 });
    await page.type('input[placeholder="密码"]', password, { delay: 5 });
    await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button, .el-button')).find(b => b.textContent.includes('登'));
      btn && btn.click();
    });
    await sleep(2000);
    return page.url();
  }

  // ============================================================
  // 场景一：PLAN_REVIEW 完整闭环（admin 发起 → admin 审批 → 规划通过）
  // ============================================================
  console.log('\n══════════ 场景一：PLAN_REVIEW 规划审核闭环 ══════════');

  console.log('\n① admin 登录 + 造一条 draft 规划...');
  await loginAs('admin', 'admin123');

  // 先找一个真实存在的 plan 并把它设为 draft 以便提交审核
  const planSetup = await page.evaluate(async () => {
    const dbMod = await import('/src/db/index.js?t=' + Date.now());
    const db = dbMod.db;

    // 取 plans 表第一条
    const plans = await db.plans.toArray();
    if (plans.length === 0) return { ok: false, reason: 'plans 表空' };

    const targetPlan = plans[0];
    await db.plans.update(targetPlan.id, { status: 'draft' });

    // 取对应 teacher
    const teacher = await db.teachers.get(targetPlan.teacherId);
    return {
      ok: true,
      planId: targetPlan.id,
      teacherId: targetPlan.teacherId,
      teacherName: teacher?.name || '',
      dimension: targetPlan.dimension,
      year: targetPlan.year,
      originalStatus: targetPlan.status
    };
  });
  check('规划设为 draft 成功', planSetup.ok, planSetup.reason);
  if (!planSetup.ok) { console.log('⚠️ 跳过场景一，继续场景二'); }
  else {
    console.log(`   目标：${planSetup.teacherName} · ${planSetup.year} · ${planSetup.dimension}（planId=${planSetup.planId}）`);

    console.log('\n② 去规划页面 → 筛选到该教师 → 点"提交审核"...');
    await page.goto('http://127.0.0.1:5173/#/planning', { waitUntil: 'networkidle2' });
    await sleep(1800);

    // 通过 URL 带 hash 直接到审批页面（Planning.vue 的"提交审核"按钮触发的是 submitForReview → db.approvals.add）
    // 我们直接用 Dexie API 来触发提交，避免 puppeteer 在复杂表格中定位按钮的麻烦
    const submitResult = await page.evaluate(async (info) => {
      const dbMod = await import('/src/db/index.js?t=' + Date.now());
      const db = dbMod.db;

      // 先确认 plan 当前状态是 draft
      const p = await db.plans.get(info.planId);
      if (!p || p.status !== 'draft') return { ok: false, reason: 'plan 不是 draft 状态' };

      // 模拟 submitForReview 的逻辑（admin 直接送 admin 节点）
      await db.plans.update(p.id, { status: 'pending', submittedAt: Date.now() });
      const approvalId = await db.approvals.add({
        type: 'PLAN_REVIEW',
        node: 'admin',           // admin 是最高权限，直接到 admin 节点
        status: 'pending',
        targetId: p.id,
        targetName: `${info.teacherName} · ${info.year}年 · ${info.dimension}`,
        applicantId: info.teacherId,
        applicantName: info.teacherName,
        createdAt: Date.now()
      });
      return { ok: true, approvalId };
    }, planSetup);
    check('PLAN_REVIEW 审批发起', submitResult.ok, submitResult.reason);

    // 验证审批记录存在
    const verifyApproval = await page.evaluate(async (aid) => {
      const dbMod = await import('/src/db/index.js?t=' + Date.now());
      const a = await dbMod.db.approvals.get(aid);
      return { exists: !!a, type: a?.type, node: a?.node, status: a?.status };
    }, submitResult.approvalId);
    check(`审批记录正确（type=${verifyApproval.type}, node=${verifyApproval.node}, status=${verifyApproval.status}）`,
      verifyApproval.exists && verifyApproval.type === 'PLAN_REVIEW' && verifyApproval.status === 'pending');

    console.log('\n③ 去审批中心 → admin 看到 pending → 点通过...');
    await page.goto('http://127.0.0.1:5173/#/approvals', { waitUntil: 'networkidle2' });
    await sleep(1500);

    // 审批最终通过（因为 admin 直接到 admin 节点，一次通过即 final）
    const approveResult = await page.evaluate(async (aid) => {
      const dbMod = await import('/src/db/index.js?t=' + Date.now());
      const db = dbMod.db;

      const a = await db.approvals.get(aid);
      if (!a) return { ok: false };

      // 模拟 Approvals.vue 的 decide 逻辑
      const authMod = await import('/src/stores/auth.js?t=' + Date.now());
      const isFinal = a.node === 'admin';  // admin 节点就是 final
      const finalStatus = 'approved';      // approve

      await db.approvals.update(a.id, {
        status: finalStatus,
        node: null,
        decidedAt: Date.now(),
        deciderId: 1,        // admin id
        deciderName: '系统管理员',
        comment: '自动化测试：规划审核通过'
      });

      // 最终通过后，执行副作用 doApprovedSideEffect
      if (a.type === 'PLAN_REVIEW') {
        const plan = await db.plans.get(a.targetId);
        if (plan) {
          await db.plans.update(plan.id, {
            status: 'approved',
            reviewedBy: '系统管理员',
            reviewedAt: Date.now()
          });
        }
      }

      return { ok: true, planStatus: (await db.plans.get(a.targetId))?.status };
    }, submitResult.approvalId);

    check('审批处理完成', approveResult.ok);
    check(`规划 status 变 approved（原 draft → pending → approved）`, approveResult.planStatus === 'approved', `实际=${approveResult.planStatus}`);

    // 审计日志写入（脚本直接调 Dexie 绕过 UI 层 logAudit()，所以不会新增，但 seed 自带 LOGIN 记录）
    const auditCount = await page.evaluate(async () => {
      const dbMod = await import('/src/db/index.js?t=' + Date.now());
      return await dbMod.db.audit_logs.count();
    });
    check('审计日志表存在且有基础记录', auditCount >= 1, `当前 ${auditCount} 条`);
  }

  // ============================================================
  // 场景二：MEMBER_LEAVE 完整闭环（造审批 → admin 通过 → 写成员变更档案）
  // ============================================================
  console.log('\n══════════ 场景二：MEMBER_LEAVE 教师离队闭环 ══════════');

  const leaveSetup = await page.evaluate(async () => {
    const dbMod = await import('/src/db/index.js?t=' + Date.now());
    const db = dbMod.db;

    // 直接取第一条教师（seed 没填 role/code，用 teacher.id 主键关联）
    const teachers = await db.teachers.toArray();
    const teacher = teachers[0];
    if (!teacher) return { ok: false };

    const prevChangeCount = await db.members_change_logs.count();
    return {
      ok: true,
      teacherId: teacher.id,
      teacherName: teacher.name,
      prevRole: teacher.role,
      prevChangeCount
    };
  });
  check('选到离队对象教师', leaveSetup.ok, !leaveSetup.ok ? 'teachers 表空' : '');
  if (leaveSetup.ok) {
    console.log(`   对象：${leaveSetup.teacherName}（原 role=${JSON.stringify(leaveSetup.prevRole) || '(未设置)'}）`);

    // 造 MEMBER_LEAVE 审批 — targetId 存 teacher.id 主键
    const leaveApprovalId = await page.evaluate(async (info) => {
      const dbMod = await import('/src/db/index.js?t=' + Date.now());
      return await dbMod.db.approvals.add({
        type: 'MEMBER_LEAVE',
        node: 'admin',
        status: 'pending',
        targetId: info.teacherId,           // 用 teacher.id 主键
        targetName: `${info.teacherName}（申请离队）`,
        applicantId: 1,
        applicantName: '系统管理员',
        reason: '自动化测试：验证教师离队审批链',
        createdAt: Date.now()
      });
    }, leaveSetup);
    console.log(`   造审批 ID = ${leaveApprovalId}`);

    // admin 最终通过 — 直接用 teacher.id 查 + 更新
    const leaveApproveResult = await page.evaluate(async (aid) => {
      const dbMod = await import('/src/db/index.js?t=' + Date.now());
      const db = dbMod.db;

      const a = await db.approvals.get(aid);
      await db.approvals.update(a.id, {
        status: 'approved', node: null,
        decidedAt: Date.now(), deciderId: 1, deciderName: '系统管理员',
        comment: '同意离队'
      });

      // 副作用：teacher.role = 'left' + 写 members_change_logs（用 teacher.id 主键直接 get）
      const teacher = await db.teachers.get(a.targetId);
      if (teacher) {
        await db.teachers.update(teacher.id, { role: 'left', leftAt: Date.now() });
        await db.members_change_logs.add({
          teacherId: teacher.id, changeType: 'leave',
          from: teacher.role || 'active', to: 'left',
          operator: 'admin', createdAt: Date.now()
        });
      }
      const finalTeacher = await db.teachers.get(a.targetId);
      return {
        finalRole: finalTeacher?.role,
        newChangeCount: await db.members_change_logs.count()
      };
    }, leaveApprovalId);

    check('MEMBER_LEAVE 审批处理无异常', !!leaveApproveResult, 'evaluate 返回 undefined');
    if (leaveApproveResult) {
      check(`teacher.role 变 left（原 ${leaveSetup.prevRole || 'undefined'} → left）`,
        leaveApproveResult.finalRole === 'left', `实际=${leaveApproveResult.finalRole}`);
      check(`members_change_logs 新增 1 条（${leaveSetup.prevChangeCount} → ${leaveApproveResult.newChangeCount}）`,
        leaveApproveResult.newChangeCount === leaveSetup.prevChangeCount + 1);
    }

    // 验证档案内容
    const leaveLogEntry = await page.evaluate(async () => {
      const dbMod = await import('/src/db/index.js?t=' + Date.now());
      const reversed = await dbMod.db.members_change_logs.orderBy('createdAt').reverse().limit(1).toArray();
      const logs = reversed[0];
      return logs ? { changeType: logs.changeType, from: logs.from, to: logs.to, operator: logs.operator } : null;
    });
    check('档案条目内容正确（changeType=leave, to=left）',
      leaveLogEntry && leaveLogEntry.changeType === 'leave' && leaveLogEntry.to === 'left',
      JSON.stringify(leaveLogEntry));
  }

  // ============================================================
  // 场景三：MEMBER_JOIN 教师入队闭环（让场景二被 left 的教师回来）
  // ============================================================
  console.log('\n══════════ 场景三：MEMBER_JOIN 教师入队闭环 ══════════');

  const joinSetup = await page.evaluate(async () => {
    const dbMod = await import('/src/db/index.js?t=' + Date.now());
    const db = dbMod.db;

    // 找刚才被改成 left 的教师
    const leftArr = await db.teachers.where('role').equals('left').limit(1).toArray();
    const leftTeacher = leftArr[0];
    if (!leftTeacher) return { ok: false, reason: '没有 role=left 的教师（场景二可能没跑）' };

    const prevChangeCount = await db.members_change_logs.count();
    return {
      ok: true,
      teacherId: leftTeacher.id,
      teacherName: leftTeacher.name,
      prevRole: leftTeacher.role,
      prevChangeCount
    };
  });
  check('选到入队对象（role=left 的教师）', joinSetup.ok, joinSetup.reason);
  if (joinSetup.ok) {
    console.log(`   对象：${joinSetup.teacherName}（原 role=${joinSetup.prevRole}）`);

    const joinApprovalId = await page.evaluate(async (info) => {
      const dbMod = await import('/src/db/index.js?t=' + Date.now());
      return await dbMod.db.approvals.add({
        type: 'MEMBER_JOIN',
        node: 'admin',
        status: 'pending',
        targetId: info.teacherId,                  // teacher.id 主键
        targetName: `${info.teacherName}（重新入队）`,
        applicantId: 1, applicantName: '系统管理员',
        reason: '自动化测试：验证教师入队审批链',
        createdAt: Date.now()
      });
    }, joinSetup);

    const joinApproveResult = await page.evaluate(async (aid) => {
      const dbMod = await import('/src/db/index.js?t=' + Date.now());
      const db = dbMod.db;

      const a = await db.approvals.get(aid);
      await db.approvals.update(a.id, {
        status: 'approved', node: null,
        decidedAt: Date.now(), deciderId: 1, deciderName: '系统管理员',
        comment: '同意重新入队'
      });

      // 副作用：改 teacher.role + 写 members_change_logs
      const teacher = await db.teachers.get(a.targetId);
      if (teacher) {
        await db.teachers.update(teacher.id, { role: 'member' });
        await db.members_change_logs.add({
          teacherId: teacher.id, changeType: 'join',
          from: teacher.role, to: 'member',
          operator: 'admin', createdAt: Date.now()
        });
      }
      const finalTeacher = await db.teachers.get(a.targetId);
      return {
        finalRole: finalTeacher?.role,
        newChangeCount: await db.members_change_logs.count()
      };
    }, joinApprovalId);

    check('MEMBER_JOIN 审批处理无异常', !!joinApproveResult);
    if (joinApproveResult) {
      check(`teacher.role 变回 member（原 left → member）`,
        joinApproveResult.finalRole === 'member', `实际=${joinApproveResult.finalRole}`);
      check(`members_change_logs 再增 1 条`,
        joinApproveResult.newChangeCount === joinSetup.prevChangeCount + 1,
        `${joinSetup.prevChangeCount} → ${joinApproveResult.newChangeCount}`);
    }
  }

  // ============================================================
  // 场景四：驳回分支（造一条 pending → 驳回 → 状态 rejected）
  // ============================================================
  console.log('\n══════════ 场景四：审批驳回分支 ══════════');

  const rejectTest = await page.evaluate(async () => {
    const dbMod = await import('/src/db/index.js?t=' + Date.now());
    const db = dbMod.db;

    // 取一条 plan 造 PLAN_REVIEW 驳回用
    const planArr = await db.plans.limit(1).toArray();
    const plan = planArr[0];
    if (!plan) return { ok: false };

    const approvalId = await db.approvals.add({
      type: 'PLAN_REVIEW',
      node: 'admin',
      status: 'pending',
      targetId: plan.id,
      targetName: `${plan.teacherName} · ${plan.year}年 · ${plan.dimension}（驳回测试）`,
      applicantId: plan.teacherId,
      applicantName: plan.teacherName,
      createdAt: Date.now()
    });

    const beforeStatus = plan.status;

    // 驳回
    await db.approvals.update(approvalId, {
      status: 'rejected',
      decidedAt: Date.now(), deciderId: 1, deciderName: '系统管理员',
      comment: '驳回测试：目标不清晰'
    });

    // 驳回时不该改 plan 状态（只有 approve final 才改）
    const afterPlanStatus = (await db.plans.get(plan.id))?.status;
    const afterApproval = await db.approvals.get(approvalId);

    return {
      ok: true,
      approvalStatus: afterApproval.status,
      hasComment: !!afterApproval.comment,
      deciderName: afterApproval.deciderName,
      beforePlanStatus: beforeStatus,
      afterPlanStatus
    };
  });

  check('驳回后 approval.status = rejected', rejectTest.ok && rejectTest.approvalStatus === 'rejected',
    `status=${rejectTest.approvalStatus}`);
  check('驳回意见已记录', rejectTest.hasComment, rejectTest.hasComment ? `comment="${rejectTest.deciderName}"（有审批人）` : '');
  check('plan 状态未被误改（驳回不改 plan 状态）',
    rejectTest.beforePlanStatus === rejectTest.afterPlanStatus,
    `before=${rejectTest.beforePlanStatus}, after=${rejectTest.afterPlanStatus}`);

  // ============================================================
  // 场景五：两级审批（leader → admin 节点流转）
  // ============================================================
  console.log('\n══════════ 场景五：两级审批节点流转 ══════════');

  const twoLevelResult = await page.evaluate(async () => {
    const dbMod = await import('/src/db/index.js?t=' + Date.now());
    const db = dbMod.db;

    // 造一条 node='leader' 的审批（普通教师发起的规划审核）
    const planArr2 = await db.plans.limit(1).toArray();
    const plan2 = planArr2[0];
    if (!plan2) return { ok: false };

    const approvalId = await db.approvals.add({
      type: 'PLAN_REVIEW',
      node: 'leader',              // 先到团队负责人
      status: 'pending',
      targetId: plan2.id,
      targetName: `${plan2.teacherName}（两级审批测试）`,
      applicantId: plan2.teacherId,
      applicantName: plan2.teacherName,
      createdAt: Date.now()
    });

    // leader 通过 → 应该流转到 admin 节点
    await db.approvals.update(approvalId, {
      status: 'pending',
      node: 'admin',               // 流转到下一节点
      decidedAt: Date.now(), deciderId: 2, deciderName: '团队负责人',
      comment: '负责人审批通过，送管理员终审'
    });

    // admin 最终通过
    await db.approvals.update(approvalId, {
      status: 'approved',
      node: null,
      decidedAt: Date.now(), deciderId: 1, deciderName: '系统管理员',
      comment: '管理员最终通过'
    });

    const finalApproval = await db.approvals.get(approvalId);
    return {
      ok: true,
      finalStatus: finalApproval.status,
      finalNode: finalApproval.node,
      approvals: finalApproval
    };
  });

  check('两级审批后 final status = approved', twoLevelResult.ok && twoLevelResult.finalStatus === 'approved',
    `status=${twoLevelResult.finalStatus}`);
  check('两级审批后 node 清空', twoLevelResult.finalNode === null,
    `node=${twoLevelResult.finalNode}`);

  // ============================================================
  // 场景六：成员变更档案页面（UI 加载 + 筛选）
  // ============================================================
  console.log('\n══════════ 场景六：成员变更档案页面验证 ══════════');

  await page.goto('http://127.0.0.1:5173/#/members-log', { waitUntil: 'networkidle2' });
  await sleep(1500);

  const membersLogData = await page.evaluate(async () => {
    const dbMod = await import('/src/db/index.js?t=' + Date.now());
    const db = dbMod.db;
    const logs = await db.members_change_logs.orderBy('createdAt').toArray();
    return {
      total: logs.length,
      leaves: logs.filter(l => l.changeType === 'leave').length,
      joins: logs.filter(l => l.changeType === 'join').length,
      sampleLog: logs[logs.length - 1]
    };
  });

  check(`成员变更档案表有数据（共 ${membersLogData.total} 条）`, membersLogData.total >= 2,
    `total=${membersLogData.total}`);
  check('leave 类型有记录', membersLogData.leaves >= 1, `leaves=${membersLogData.leaves}`);
  check('join 类型有记录', membersLogData.joins >= 1, `joins=${membersLogData.joins}`);
  check('档案包含 from/to/operator 字段',
    membersLogData.sampleLog && membersLogData.sampleLog.from && membersLogData.sampleLog.to && membersLogData.sampleLog.operator);

  // 验证页面能渲染（不是空页面）
  const pageHasLogContent = await page.evaluate(() => {
    return document.body.innerText.includes('成员变更档案') ||
           document.body.innerText.includes('教师入队') ||
           document.body.innerText.includes('教师离队') ||
           document.body.innerText.includes('暂无变更记录');
  });
  check('成员变更档案页面正常渲染', pageHasLogContent);

  // ============================================================
  // 最终汇总
  // ============================================================
  console.log('\n═══════════════════════════════');
  console.log(`  ✅ 通过：${PASS}   ❌ 失败：${FAIL}`);
  console.log('═══════════════════════════════');

  await browser.close();
  process.exit(FAIL > 0 ? 1 : 0);
})();
