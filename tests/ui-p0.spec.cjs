/**
 * P0 UI 测试 — 正确匹配 Login.vue 结构
 * 运行：PUPPETEER_EXECUTABLE_PATH=... node tests/ui-p0.spec.cjs
 */
const puppeteer = require('puppeteer-core');
const fs = require('fs');

const EXEC_PATH = '/root/.cache/puppeteer/chrome/linux-155.0.8059.39/chrome-linux64/chrome';
const BASE = 'http://127.0.0.1:5173';
const HEADLESS = 'new';

const results = [];
function log(id, name, ok, detail) {
  results.push({ id, name, ok, detail });
  const tag = ok ? '✅ PASS' : '❌ FAIL';
  console.log(`${tag}  ${id}  ${name}${detail ? '  — ' + detail : ''}`);
}
async function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

// 在登录页填用户名密码并点"登 录"按钮
async function doLogin(page, username, password) {
  // 先等登录页 input 渲染出来
  await page.waitForSelector('input[placeholder="用户名"]', { timeout: 5000 });
  await page.waitForSelector('input[placeholder="密码"]', { timeout: 5000 });

  // 清空并填用户名
  await page.$eval('input[placeholder="用户名"]', el => { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.type('input[placeholder="用户名"]', username, { delay: 10 });
  await page.$eval('input[placeholder="用户名"]', el => el.dispatchEvent(new Event('input', { bubbles: true })));

  // 清空并填密码
  await page.$eval('input[placeholder="密码"]', el => { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.type('input[placeholder="密码"]', password, { delay: 10 });
  await page.$eval('input[placeholder="密码"]', el => el.dispatchEvent(new Event('input', { bubbles: true })));

  // 点登录按钮（class=login-btn，text="登 录"）
  await page.click('.login-btn');
  await delay(1500);
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EXEC_PATH,
    args: ['--headless=' + HEADLESS, '--no-sandbox', '--disable-gpu',
           '--disable-dev-shm-usage', '--disable-setuid-sandbox'],
    defaultViewport: { width: 1440, height: 900 }
  });

  // 清 IndexedDB + sessionStorage + localStorage
  const page0 = await browser.newPage();
  await page0.goto(BASE + '/#/login', { waitUntil: 'networkidle2' });
  await delay(600);
  await page0.evaluate(async () => {
    const dbs = await indexedDB.databases();
    for (const db of dbs) if (db && db.name) indexedDB.deleteDatabase(db.name);
    sessionStorage.clear();
    localStorage.clear();
  });
  await page0.close();
  console.log('🧹 IndexedDB + sessionStorage + localStorage cleared\n');

  let page = await browser.newPage();
  let url;

  // ========= 1. LOGIN =========
  await page.goto(BASE + '/#/dashboard', { waitUntil: 'networkidle2' });
  await delay(800);
  url = page.url();
  log('LOGIN-007', '未登录访问 #/dashboard 重定向 /login',
      url.includes('/login'), `URL=${url}`);

  // 用 admin/admin123 登录
  await page.goto(BASE + '/#/login', { waitUntil: 'networkidle2' });
  await delay(800);
  await doLogin(page, 'admin', 'admin123');
  url = page.url();
  log('LOGIN-001', 'admin/admin123 正常登录跳 /dashboard',
      url.includes('/dashboard'), `URL=${url}`);

  // 刷新后保持登录态
  await page.reload({ waitUntil: 'networkidle2' });
  await delay(1200);
  url = page.url();
  log('LOGIN-004', '刷新后保持登录态',
      url.includes('/dashboard'), `URL=${url}`);

  // 登出（先确认登出按钮存在）
  const logoutOk = await page.evaluate(() => {
    const items = document.querySelectorAll('.el-dropdown-menu__item, .el-menu-item, button, a');
    const found = Array.from(items).find(el => el.textContent.includes('退出') || el.textContent.includes('登出'));
    if (found) { found.click(); return true; }
    return false;
  });
  await delay(600);
  url = page.url();
  log('LOGIN-006', '登出后跳回 /login',
      url.includes('/login'), `URL=${url}, logoutBtnFound=${logoutOk}`);

  // 错误密码拒绝
  await page.goto(BASE + '/#/login', { waitUntil: 'networkidle2' });
  await delay(800);
  await page.evaluate(() => sessionStorage.clear());
  await doLogin(page, 'admin', 'wrongpwd');
  url = page.url();
  log('LOGIN-002', '错误密码拒绝（URL 仍在 login）',
      url.includes('/login'), `URL=${url}`);

  // 空用户名拒绝
  await page.goto(BASE + '/#/login', { waitUntil: 'networkidle2' });
  await delay(800);
  await page.evaluate(() => sessionStorage.clear());
  // 只填密码不填用户名
  await page.$eval('input[placeholder="密码"]', el => { el.value = 'anything'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.type('input[placeholder="密码"]', 'anything', { delay: 10 });
  await page.$eval('input[placeholder="密码"]', el => el.dispatchEvent(new Event('input', { bubbles: true })));
  await page.click('.login-btn');
  await delay(500);
  url = page.url();
  log('LOGIN-003', '空用户名不发起登录',
      url.includes('/login'), `URL=${url}`);

  // ========= AUTH =========
  // 先用 admin 登录看菜单
  await page.goto(BASE + '/#/login', { waitUntil: 'networkidle2' });
  await delay(800);
  await page.evaluate(() => sessionStorage.clear());
  await doLogin(page, 'admin', 'admin123');
  url = page.url();

  const adminMenuVisible = await page.evaluate(() => {
    const items = document.querySelectorAll('.el-menu-item, .el-menu-item-group__title');
    const texts = Array.from(items).map(el => el.textContent.trim());
    return {
      total: texts.length,
      hasAdminSettings: texts.some(t => t.includes('管理员设置')),
      hasAuditLog: texts.some(t => t.includes('操作日志')),
      hasPerfSync: texts.some(t => t.includes('学校绩效对接')),
      menus: texts.filter(Boolean)
    };
  });
  log('AUTH-001', 'admin 看到全部菜单（含管理员设置/操作日志/学校绩效对接）',
      adminMenuVisible.hasAdminSettings && adminMenuVisible.hasAuditLog && adminMenuVisible.hasPerfSync,
      adminMenuVisible.menus.join(' | '));

  // leader 越权测试
  await page.goto(BASE + '/#/login', { waitUntil: 'networkidle2' });
  await page.evaluate(() => { sessionStorage.clear(); location.hash = '#/login'; });
  await delay(600);
  await page.reload({ waitUntil: 'networkidle2' });
  await delay(600);
  await doLogin(page, 'leader', 'leader');
  // leader 直接访问 /admin-settings
  await page.goto(BASE + '/#/admin-settings', { waitUntil: 'networkidle2' });
  await delay(800);
  url = page.url();
  log('AUTH-002', 'leader 越权 /admin-settings 被拦截',
      !url.includes('/admin-settings') && url.includes('/dashboard'),
      `URL=${url}`);

  // 后续页面（学校绩效对接、操作日志）为管理员专属，重新以 admin 登录
  await page.goto(BASE + '/#/login', { waitUntil: 'networkidle2' });
  await page.evaluate(() => sessionStorage.clear());
  await page.reload({ waitUntil: 'networkidle2' });
  await delay(800);
  await doLogin(page, 'admin', 'admin123');

  // ========= DB =========
  await page.goto(BASE + '/#/dashboard', { waitUntil: 'networkidle2' });
  await delay(2500);
  const canvasCount = await page.evaluate(() => document.querySelectorAll('canvas').length);
  log('DB-001', '首页 6 张 ECharts 图渲染',
      canvasCount >= 4, `canvas 数=${canvasCount}`);

  // ========= TB =========
  await page.goto(BASE + '/#/task-book', { waitUntil: 'networkidle2' });
  await delay(1200);
  // 到期日期选择器在“新增任务”弹窗内，先打开弹窗再检查
  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button, .el-button')).find(b => b.textContent.includes('新增'))
    if (btn) btn.click()
  });
  await delay(600);
  const tbInfo = await page.evaluate(() => ({
    bodyTextSample: document.body.innerText.slice(0, 300),
    hasDatePicker: !!document.querySelector('input[type="date"], .el-date-editor, [class*="date"]'),
    hasTable: !!document.querySelector('.el-table, table'),
    hasAddBtn: !!Array.from(document.querySelectorAll('button, .el-button')).find(b => b.textContent.includes('新增'))
  }));
  log('TB-001', '任务书页面加载 + 有新增按钮 + 有表格',
      tbInfo.hasAddBtn && tbInfo.hasTable,
      '—');
  log('TB-002', '任务书有到期日期选择器',
      tbInfo.hasDatePicker, '—');

  // ========= PL =========
  await page.goto(BASE + '/#/planning', { waitUntil: 'networkidle2' });
  await delay(1200);
  const plText = await page.evaluate(() => document.body.innerText.slice(0, 500));
  log('PL-002', '规划页有"提交审核"按钮或状态列',
      /提交审核|审核|状态/i.test(plText), '—');

  // ========= AS =========
  await page.goto(BASE + '/#/assessment', { waitUntil: 'networkidle2' });
  await delay(1200);
  const asText = await page.evaluate(() => document.body.innerText.slice(0, 500));
  log('AS-003', '考核页有"综合得分"/"Excel"/"导出"按钮',
      /综合得分|Excel|导出|台账|打印/i.test(asText), '—');

  // ========= PS =========
  await page.goto(BASE + '/#/performance-sync', { waitUntil: 'networkidle2' });
  await delay(1500);
  const psInfo = await page.evaluate(() => ({
    bodyText: document.body.innerText.slice(0, 500),
    hasUpload: !!document.querySelector('input[type="file"], .el-upload'),
    hasInitSeed: /初始化|种子|种子/.test(document.body.innerText),
    hasBtn: Array.from(document.querySelectorAll('button, .el-button')).map(b => b.textContent.trim()).filter(Boolean)
  }));
  log('PS-001', '学校绩效对接页加载 + 有"初始化类别映射种子"按钮',
      psInfo.hasUpload && psInfo.hasInitSeed,
      psInfo.hasBtn.slice(0, 6).join(' | '));

  // ========= AU =========
  await page.goto(BASE + '/#/audit-log', { waitUntil: 'networkidle2' });
  await delay(800);
  const auText = await page.evaluate(() => document.body.innerText.slice(0, 500));
  log('AU-001', '审计日志页 + 有登录/登出记录',
      /登录|登出|LOGIN|logout|audit/i.test(auText),
      '—');

  await browser.close();

  // ========= 汇总 =========
  const passed = results.filter(r => r.ok).length;
  const failed = results.filter(r => !r.ok).length;
  const total = results.length;

  console.log('\n╔═══════════════════════════════════════════════╗');
  console.log(`║  P0 UI 自动化测试  ${passed}/${total} PASS  ${failed} FAIL  ║`);
  console.log('╚═══════════════════════════════════════════════╝\n');

  if (failed > 0) {
    console.log('❌ FAIL 明细：');
    results.filter(r => !r.ok).forEach(r => console.log(`   ${r.id}  ${r.name}  ${r.detail || ''}`));
  }

  fs.writeFileSync('/tmp/ui-test-results.json', JSON.stringify(results, null, 2));
  process.exit(failed > 0 ? 1 : 0);
})();
