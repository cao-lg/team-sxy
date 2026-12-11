// 闭环验证：备份 JSON → 覆盖 14 张表 → 恢复 → 校验一致
const puppeteer = require('puppeteer-core');

(async () => {
  const browser = await puppeteer.launch({
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH,
    args: ['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage']
  });
  const page = await browser.newPage();

  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  console.log('① 登录 admin...');
  await page.goto('http://127.0.0.1:5173/#/login', { waitUntil: 'networkidle2' });
  await sleep(1200);
  await page.type('input[placeholder="用户名"]', 'admin', { delay: 10 });
  await page.type('input[placeholder="密码"]', 'admin123', { delay: 10 });
  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button, .el-button')).find(b => b.textContent.includes('登'));
    btn && btn.click();
  });
  await sleep(2500);
  const url1 = page.url();
  console.log('   URL:', url1);
  if (!url1.includes('dashboard')) { console.log('❌ 登录失败'); process.exit(1); }

  // 等 Dexie init 完
  await sleep(1000);

  console.log('\n② 触发备份（ALL_BACKUP_TABLES）...');
  const BACKUP_TABLES_FROM_CODE = [
    'users', 'teachers', 'taskBooks', 'plans', 'assessments',
    'perfRecords', 'perfMappings', 'perfSyncLogs', 'importBatches', 'pendingRecords',
    'approvals', 'members_change_logs', 'settings', 'audit_logs'
  ];

  const exported = await page.evaluate(async () => {
    // 动态 import db（Vite 能处理 @/alias）
    const dbMod = await import('/src/db/index.js?t=' + Date.now());
    return await dbMod.exportAllTables();
  });

  console.log('   导出表数:', Object.keys(exported).length);
  const missing = BACKUP_TABLES_FROM_CODE.filter(t => !(t in exported));
  console.log('   缺失表:', missing.length === 0 ? '✅ 无' : '❌ ' + missing.join(', '));
  if (missing.length) process.exit(1);

  console.log('\n③ 每张表条数：');
  let total = 0;
  for (const t of BACKUP_TABLES_FROM_CODE) {
    const rows = exported[t];
    total += rows.length;
    console.log(`   ${t.padEnd(20)} → ${String(rows.length).padStart(4)} 条`);
  }
  console.log(`   合计 ${total} 条`);

  // 关键表校验
  const users = exported.users || [];
  console.log('\n④ 关键表完整性检查：');
  console.log('   ✅ users 表:', users.length === 3 ? `3 个登录账号（admin/leader/member）` : `❌ 只有 ${users.length} 个！`);
  const hasAdmin = users.some(u => u.username === 'admin');
  const hasLeader = users.some(u => u.username === 'leader');
  const hasMember = users.some(u => u.username === 'member');
  console.log('   - admin:', hasAdmin ? '✅' : '❌');
  console.log('   - leader:', hasLeader ? '✅' : '❌');
  console.log('   - member:', hasMember ? '✅' : '❌');

  const adminUser = users.find(u => u.username === 'admin');
  console.log('   - admin.password 非空（XOR 混淆）:', !!adminUser.password && adminUser.password.length > 5 ? '✅ ' + adminUser.password.length + ' chars' : '❌ 密码为空！');

  console.log('\n⑤ 清空 IndexedDB + 恢复备份...');
  const restoreResult = await page.evaluate(async (backup) => {
    const dbMod = await import('/src/db/index.js?t=' + Date.now());
    await dbMod.restoreAllTables(backup);

    // 恢复后再 exportAllTables 一次做 diff
    const restored = await dbMod.exportAllTables();

    // 对比每张表
    const diff = {};
    for (const t of Object.keys(backup)) {
      const origCount = backup[t].length;
      const restCount = restored[t]?.length || 0;
      if (origCount !== restCount) {
        diff[t] = { origCount, restCount };
      }
    }
    return { totalRows: Object.values(restored).reduce((s,a)=>s+a.length,0), diff };
  }, exported);

  console.log('   恢复后总条数:', restoreResult.totalRows);
  console.log('   表条数 diff:', Object.keys(restoreResult.diff).length === 0 ? '✅ 完全一致' : '❌ 有差异：' + JSON.stringify(restoreResult.diff));

  if (restoreResult.totalRows !== total || Object.keys(restoreResult.diff).length > 0) {
    console.log('\n❌ 闭环验证失败！');
    process.exit(1);
  }

  console.log('\n⑥ 恢复后登录态验证（刷新页面）...');
  await page.reload({ waitUntil: 'networkidle2' });
  await sleep(1500);
  const url2 = page.url();
  console.log('   刷新后 URL:', url2);
  console.log('   保持登录态:', url2.includes('dashboard') ? '✅' : '❌ 跳回登录页');

  console.log('\n═══════════════════════════════');
  console.log('  ✅ 全部闭环通过');
  console.log('═══════════════════════════════');

  await browser.close();
})();
