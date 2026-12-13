/**
 * 新增浏览器覆盖：
 * 1) member 角色菜单与直接 URL 越权拦截；
 * 2) admin 在 UI 修改权重 → 保存 → 存量年度总评立即重算；
 * 3) 连续第二次保存设置不再报 ConstraintError（settings.key 唯一索引 upsert）。
 * 运行：PUPPETEER_EXECUTABLE_PATH=... node tests/browser-settings-permissions.cjs
 */
const puppeteer = require('puppeteer-core')

const EXEC = process.env.PUPPETEER_EXECUTABLE_PATH
const BASE = 'http://127.0.0.1:5173'
const results = []
function log(id, name, ok, detail = '') {
  results.push({ id, ok })
  console.log(`${ok ? '✅ PASS' : '❌ FAIL'}  ${id}  ${name}${detail ? '  — ' + detail : ''}`)
}
const sleep = ms => new Promise(r => setTimeout(r, ms))

async function login(page, username, password) {
  await page.goto(BASE + '/#/login', { waitUntil: 'networkidle2' })
  await page.evaluate(() => sessionStorage.clear())
  await page.reload({ waitUntil: 'networkidle2' })
  await page.waitForSelector('input[placeholder="用户名"]', { timeout: 6000 })
  await page.type('input[placeholder="用户名"]', username, { delay: 8 })
  await page.type('input[placeholder="密码"]', password, { delay: 8 })
  await page.click('.login-btn')
  await sleep(1800)
}

async function setWeights(page, values) {
  await page.evaluate(async vals => {
    const inputs = Array.from(document.querySelectorAll('.el-input-number input'))
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
    for (let i = 0; i < inputs.length && i < vals.length; i++) {
      const el = inputs[i]
      setter.call(el, String(vals[i]))
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
      el.dispatchEvent(new Event('blur', { bubbles: true }))
      await new Promise(r => setTimeout(r, 60))
    }
  }, values)
  await sleep(500)
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EXEC,
    args: ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
    defaultViewport: { width: 1440, height: 900 }
  })
  const page0 = await browser.newPage()
  const errors = []
  await page0.goto(BASE + '/#/login', { waitUntil: 'networkidle2' })
  await sleep(400)
  await page0.evaluate(async () => {
    const dbs = await indexedDB.databases()
    for (const d of dbs) if (d && d.name) indexedDB.deleteDatabase(d.name)
    sessionStorage.clear(); localStorage.clear()
  })
  await page0.close()
  const page = await browser.newPage()
  page.on('pageerror', e => errors.push(e.message))

  // ===== member 权限 =====
  await login(page, 'member', 'member')
  log('PERM-01', 'member 正常登录', page.url().includes('/dashboard'), page.url())

  const menus = await page.evaluate(() => Array.from(document.querySelectorAll('.el-menu-item')).map(e => e.textContent.trim()))
  log('PERM-02', 'member 菜单不含管理类入口', !menus.some(m => /管理员设置|操作日志|学校绩效对接|数据管理|年度考核表|审批中心|成员变更|团队任务书/.test(m)), menus.join(' | '))
  log('PERM-03', 'member 可见看板/规划/教师档案', ['首页可视化看板', '教师个人规划', '教师档案'].every(x => menus.some(m => m.includes(x))), menus.join(' | '))

  const denied = ['admin-settings', 'performance-sync', 'audit-log', 'task-book', 'assessment', 'approvals', 'data-manager']
  for (const route of denied) {
    await page.goto(`${BASE}/#/${route}`, { waitUntil: 'networkidle2' })
    await sleep(500)
    log(`PERM-04:${route}`, `member 直接访问 #/${route} 被拦截`, page.url().includes('/dashboard'), page.url())
  }

  // ===== admin 权重保存与重算 =====
  await login(page, 'admin', 'admin123')
  await page.goto(BASE + '/#/admin-settings', { waitUntil: 'networkidle2' })
  await sleep(1500)
  log('WG-01', 'admin 进入管理员设置', page.url().includes('/admin-settings'))

  // 只保留专业建设权重 100，其余 0
  await setWeights(page, [100, 0, 0, 0, 0, 0, 0])
  const sumText = await page.evaluate(() => {
    const el = Array.from(document.querySelectorAll('.tip b')).find(b => /^\d+$/.test(b.textContent.trim()))
    return el ? el.textContent.trim() : ''
  })
  log('WG-02', '权重合计 UI 显示 100', sumText === '100', `合计=${sumText}`)

  const saveDisabled = await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('保存权重'))
    return btn ? btn.disabled : null
  })
  log('WG-03', '保存按钮可用', saveDisabled === false, `disabled=${saveDisabled}`)

  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('保存权重'))
    if (btn) btn.click()
  })
  await sleep(2500)
  const savedMsg = await page.evaluate(() => Array.from(document.querySelectorAll('.el-message')).map(e => e.textContent.trim()).join(' | '))
  log('WG-04', '首次保存成功并提示已重算', /已保存并重算年度总评/.test(savedMsg), savedMsg)

  const dbCheck = await page.evaluate(async () => {
    const { db } = await import('/src/db/index.js?t=' + Date.now())
    const setting = await db.settings.where('key').equals('scoring_weights').first()
    const settingsCount = await db.settings.where('key').equals('scoring_weights').count()
    const zhao = (await db.teachers.toArray()).find(t => t.name === '赵莉')
    const rows = await db.assessments.where('teacherId').equals(zhao.id).and(r => Number(r.year) === 2025).toArray()
    const zj = rows.find(r => r.dimension === '专业建设')
    const expectedRate = zj && zj.expectedTarget > 0 ? Math.min(100, Math.round(zj.actualAchievement / zj.expectedTarget * 100)) : null
    return {
      settingsCount,
      weights: setting?.value,
      rowCount: rows.length,
      rates: [...new Set(rows.map(r => r.overallCompletionRate))],
      totals: [...new Set(rows.map(r => r.overallTotal))],
      expectedRate,
      annualFormulaOk: rows.every(r => Math.abs(Math.round((r.personalPerfScore * 0.7 + r.teamContribScore * 0.3) * 10) / 10 - r.overallTotal) < 0.11)
    }
  })
  log('WG-05', '设置表只有一条 scoring_weights', dbCheck.settingsCount === 1, `count=${dbCheck.settingsCount}`)
  log('WG-06', '权重已按 UI 输入保存', dbCheck.weights?.['专业建设'] === 100 && dbCheck.weights?.['个人培训'] === 0, JSON.stringify(dbCheck.weights))
  log('WG-07', '年度完成率按新权重即时重算', dbCheck.rates.length === 1 && dbCheck.rates[0] === dbCheck.expectedRate, `rates=${JSON.stringify(dbCheck.rates)} 期望=${dbCheck.expectedRate}`)
  log('WG-08', '同教师年度内总评一致且符合 70/30 公式', dbCheck.totals.length === 1 && dbCheck.annualFormulaOk, `totals=${JSON.stringify(dbCheck.totals)}`)

  // 第二次保存：回归 settings.key 唯一索引 ConstraintError
  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('保存权重'))
    if (btn) btn.click()
  })
  await sleep(2000)
  const secondMsg = await page.evaluate(() => Array.from(document.querySelectorAll('.el-message')).map(e => e.textContent.trim()).join(' | '))
  const settingCountAfter = await page.evaluate(async () => {
    const { db } = await import('/src/db/index.js?t=' + Date.now())
    return db.settings.where('key').equals('scoring_weights').count()
  })
  log('WG-09', '连续第二次保存设置成功（无 ConstraintError）', /已保存并重算年度总评/.test(secondMsg) && settingCountAfter === 1, `${secondMsg} / count=${settingCountAfter}`)

  // 对接配置连续保存两次
  await page.evaluate(() => {
    const tab = Array.from(document.querySelectorAll('.el-tabs__item')).find(t => t.textContent.includes('人事绩效系统对接'))
    if (tab) tab.click()
  })
  await sleep(600)
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('保存对接配置'))
      if (btn) btn.click()
    })
    await sleep(900)
  }
  const syncState = await page.evaluate(() => document.querySelector('.save-state')?.textContent || '')
  const configCount = await page.evaluate(async () => {
    const { db } = await import('/src/db/index.js?t=' + Date.now())
    return db.settings.where('key').equals('perf_sync_config').count()
  })
  log('WG-10', '对接配置连续保存两次成功且仅一条', /已保存/.test(syncState) && configCount === 1, `${syncState} / count=${configCount}`)

  log('WG-11', '页面无 JS 异常', errors.length === 0, errors.slice(0, 2).join(' | '))

  const passed = results.filter(r => r.ok).length
  console.log(`\n结果：${passed} PASS / ${results.length - passed} FAIL`)
  await browser.close()
  process.exit(passed === results.length ? 0 : 1)
})().catch(e => { console.error(e); process.exit(1) })
