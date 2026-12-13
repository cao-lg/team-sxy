/**
 * 浏览器闭环：
 * 1) 考核台账 Excel 导出 → 用 xlsx 重新读取校验三行表头/七维列/明细表；
 * 2) 数据管理 JSON 导出 → 通过 UI 导入恢复 → 表条数一致、登录态保持；
 * 3) 缺 users 的坏备份 → UI 明确失败且原库不被清空。
 * 运行：PUPPETEER_EXECUTABLE_PATH=... node tests/browser-export-restore.cjs
 */
const puppeteer = require('puppeteer-core')
const fs = require('fs')
const path = require('path')
const XLSX = require('xlsx')

const EXEC = process.env.PUPPETEER_EXECUTABLE_PATH
const BASE = 'http://127.0.0.1:5173'
const OUT = '/tmp/team-browser-test'
fs.mkdirSync(OUT, { recursive: true })

const results = []
function log(id, name, ok, detail = '') {
  results.push({ id, name, ok, detail })
  console.log(`${ok ? '✅ PASS' : '❌ FAIL'}  ${id}  ${name}${detail ? '  — ' + detail : ''}`)
}
const sleep = ms => new Promise(r => setTimeout(r, ms))

async function loginAdmin(page) {
  await page.goto(BASE + '/#/login', { waitUntil: 'networkidle2' })
  await page.waitForSelector('input[placeholder="用户名"]', { timeout: 6000 })
  await page.type('input[placeholder="用户名"]', 'admin', { delay: 10 })
  await page.type('input[placeholder="密码"]', 'admin123', { delay: 10 })
  await page.click('.login-btn')
  await sleep(2000)
}

async function confirmBox(page, buttonText) {
  await page.waitForSelector('.el-message-box', { timeout: 6000 })
  await page.evaluate(text => {
    const btn = Array.from(document.querySelectorAll('.el-message-box button'))
      .find(b => b.textContent.replace(/\s/g, '').includes(text))
    if (btn) btn.click()
  }, buttonText.replace(/\s/g, ''))
}

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EXEC,
    args: ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
    defaultViewport: { width: 1440, height: 900 }
  })
  const page0 = await browser.newPage()
  const errors = []
  page0.on('pageerror', e => errors.push('PAGEERROR: ' + e.message))

  // 干净环境：清库后必须关闭页面，避免旧 Dexie 连接阻塞删除
  await page0.goto(BASE + '/#/login', { waitUntil: 'networkidle2' })
  await sleep(500)
  await page0.evaluate(async () => {
    const dbs = await indexedDB.databases()
    for (const d of dbs) if (d && d.name) indexedDB.deleteDatabase(d.name)
    sessionStorage.clear()
    localStorage.clear()
  })
  await page0.close()
  const page = await browser.newPage()
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message))

  await loginAdmin(page)
  log('SETUP', '全新库 admin 登录', page.url().includes('/dashboard'), page.url())

  // ============ 1. Excel 导出结构 ============
  const client = await page.createCDPSession()
  await client.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: OUT })
  for (const f of fs.readdirSync(OUT)) if (f.endsWith('.xlsx')) fs.unlinkSync(path.join(OUT, f))

  await page.goto(BASE + '/#/assessment', { waitUntil: 'networkidle2' })
  await sleep(1800)
  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button'))
      .find(b => b.textContent.includes('导出 Excel 台账'))
    if (btn) btn.click()
  })
  let file = null
  for (let i = 0; i < 40 && !file; i++) {
    await sleep(250)
    const hit = fs.readdirSync(OUT).find(f => f.startsWith('教师团队考核台账') && f.endsWith('.xlsx'))
    if (hit) file = path.join(OUT, hit)
  }
  log('EXP-01', '考核台账 Excel 下载成功', !!file, file ? path.basename(file) : '未发现文件')

  if (file) {
    const wb = XLSX.readFile(file)
    const ws1 = wb.Sheets['年度汇总表']
    const ws2 = wb.Sheets['考核明细表']
    const aoa = ws1 ? XLSX.utils.sheet_to_json(ws1, { header: 1, defval: '' }) : []
    const headers = aoa[2] || []
    const expected = ['教师姓名', '专业建设', '课程与教学改革', '教材建设', '职业技能竞赛', '科研及社会服务', '个人培训', '其他规划', '个人绩效分(70%)', '团队贡献分(30%)', '年度总评分']
    log('EXP-02', 'Sheet 名称完整', !!ws1 && !!ws2, wb.SheetNames.join(' / '))
    log('EXP-03', '第 3 行为完整 11 列表头（七维 + 三项总评）', JSON.stringify(headers) === JSON.stringify(expected), headers.join(' | '))
    const dataRows = aoa.slice(3).filter(r => r[0])
    log('EXP-04', '汇总数据从第 4 行开始且姓名非空', dataRows.length > 0, `数据行=${dataRows.length}`)
    const dupNames = dataRows.map(r => r[0]).filter((n, i, a) => a.indexOf(n) !== i)
    log('EXP-05', '汇总表无重复教师', dupNames.length === 0, dupNames.slice(0, 3).join(',') || '无')
    const detail = ws2 ? XLSX.utils.sheet_to_json(ws2, { defval: '' }) : []
    const detailCols = detail.length ? Object.keys(detail[0]) : []
    log('EXP-06', '明细表含教师/年度/维度/得分字段', ['教师姓名', '年度', '考核维度', '实际得分'].every(k => detailCols.includes(k)), `明细 ${detail.length} 行`)
    // 汇总中每个有分数的教师，年度总评应等于 个人×0.7 + 团队×0.3
    const bad = dataRows.filter(r => {
      const personal = Number(r[8]), team = Number(r[9]), total = Number(r[10])
      if (![personal, team, total].every(Number.isFinite)) return false
      return Math.abs(Math.round((personal * 0.7 + team * 0.3) * 10) / 10 - total) > 0.11
    })
    log('EXP-07', '年度总评 = 个人绩效×70% + 团队贡献×30%', bad.length === 0, bad.length ? `${bad.length} 行不一致，如 ${bad[0][0]}` : '全部一致')
  }

  // ============ 2. JSON 备份导出 → UI 导入恢复 ============
  await page.goto(BASE + '/#/data-manager', { waitUntil: 'networkidle2' })
  await sleep(1500)
  const countsBefore = await page.evaluate(async () => {
    const { db } = await import('/src/db/index.js?t=' + Date.now())
    const tables = ['users', 'teachers', 'taskBooks', 'plans', 'assessments', 'settings', 'audit_logs']
    const out = {}
    for (const t of tables) out[t] = await db[t].count()
    return out
  })
  const backup = await page.evaluate(async () => {
    const { exportAllTables } = await import('/src/db/index.js?t=' + Date.now())
    return await exportAllTables()
  })
  const backupPath = path.join(OUT, 'ui-restore-backup.json')
  fs.writeFileSync(backupPath, JSON.stringify(backup, null, 2))
  log('BAK-UI-01', 'UI 数据管理导出 14 张表', Object.keys(backup).length === 14, `${Object.keys(backup).length} 表`)

  const jsonInput = await page.$('input[type="file"][accept=".json"]')
  log('BAK-UI-02', 'JSON 导入控件存在', !!jsonInput)
  if (jsonInput) {
    await jsonInput.uploadFile(backupPath)
    await confirmBox(page, '确定导入')
    await sleep(2500)
    const title = await page.evaluate(() => document.querySelector('.import-result .el-alert__title')?.textContent || '')
    log('BAK-UI-03', '导入成功提示出现', /导入成功/.test(title), title)
    const countsAfter = await page.evaluate(async () => {
      const { db } = await import('/src/db/index.js?t=' + Date.now())
      const tables = ['users', 'teachers', 'taskBooks', 'plans', 'assessments', 'settings', 'audit_logs']
      const out = {}
      for (const t of tables) out[t] = await db[t].count()
      return out
    })
    const diff = Object.keys(countsBefore).filter(k => countsBefore[k] !== countsAfter[k])
    log('BAK-UI-04', '恢复后各表条数与导出前一致', diff.length === 0, diff.map(k => `${k}:${countsBefore[k]}→${countsAfter[k]}`).join(',') || '全部一致')
    await page.reload({ waitUntil: 'networkidle2' })
    await sleep(1500)
    log('BAK-UI-05', '恢复后刷新仍保持登录', page.url().includes('/dashboard') || !page.url().includes('/login'), page.url())
  }

  // ============ 3. 坏备份：缺 users 必须拒绝且不清库 ============
  const badPath = path.join(OUT, 'ui-bad-backup.json')
  fs.writeFileSync(badPath, JSON.stringify({ teachers: [] }, null, 2))
  await page.goto(BASE + '/#/data-manager', { waitUntil: 'networkidle2' })
  await sleep(1200)
  const badInput = await page.$('input[type="file"][accept=".json"]')
  if (badInput) {
    await badInput.uploadFile(badPath)
    await confirmBox(page, '确定导入')
    await sleep(1500)
    const badTitle = await page.evaluate(() => document.querySelector('.import-result .el-alert__title')?.textContent || '')
    log('BAK-UI-06', '缺 users 的备份被明确拒绝', /失败/.test(badTitle), badTitle)
    const teacherCount = await page.evaluate(async () => {
      const { db } = await import('/src/db/index.js?t=' + Date.now())
      return db.teachers.count()
    })
    log('BAK-UI-07', '坏备份拒绝后原库未被清空', teacherCount === countsBefore.teachers, `teachers=${teacherCount}`)
  }

  log('EXP-ERR', '页面无 JS 异常', errors.length === 0, errors.slice(0, 2).join(' | '))

  const passed = results.filter(r => r.ok).length
  console.log(`\n结果：${passed} PASS / ${results.length - passed} FAIL`)
  await browser.close()
  process.exit(passed === results.length ? 0 : 1)
})().catch(e => { console.error(e); process.exit(1) })
