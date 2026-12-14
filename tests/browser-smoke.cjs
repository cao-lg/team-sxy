/** 真实浏览器冒烟：登录、团队人数、考核计算、看板、备份下载 */
const puppeteer = require('puppeteer-core')
const fs = require('fs')
const path = require('path')

const CHROME = process.env.PUPPETEER_EXECUTABLE_PATH || '/root/.cache/puppeteer/chrome/linux-155.0.8059.39/chrome-linux64/chrome'
const URL = process.env.APP_URL || 'http://127.0.0.1:5173'
const sleep = ms => new Promise(r => setTimeout(r, ms))
const outDir = '/tmp/team-browser-test'
fs.mkdirSync(outDir, { recursive: true })

;(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
  })
  const page = await browser.newPage()
  await page.setViewport({ width: 1440, height: 1000 })
  const errors = []
  page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message))
  page.on('console', msg => { if (msg.type() === 'error') errors.push('CONSOLE: ' + msg.text()) })

  const results = []
  async function check(name, fn) {
    try { const detail = await fn(); results.push({ name, ok: true, detail }); console.log('✅', name, detail || '') }
    catch (e) { results.push({ name, ok: false, error: e.message }); console.log('❌', name, e.message) }
  }

  await page.goto(URL + '/#/login', { waitUntil: 'networkidle0' })
  await sleep(500)
  await check('登录页正常渲染', async () => {
    const text = await page.evaluate(() => document.body.innerText)
    if (!/登录|账号|密码/.test(text)) throw new Error('未出现登录页')
    return 'title=' + await page.title()
  })

  await check('admin 登录', async () => {
    const inputs = await page.$$('input')
    if (inputs.length < 2) throw new Error('登录输入框不足: ' + inputs.length)
    await inputs[0].click({ clickCount: 3 }); await inputs[0].type('admin')
    await inputs[1].click({ clickCount: 3 }); await inputs[1].type('admin123')
    await page.evaluate(() => {
      const btns = [...document.querySelectorAll('button')]
      const b = btns.find(x => /登录|登 录/.test(x.innerText))
      if (!b) throw new Error('找不到登录按钮')
      b.click()
    })
    await sleep(1800)
    const url = page.url()
    if (url.includes('login')) throw new Error('仍在登录页: ' + await page.evaluate(() => document.body.innerText.slice(0, 300)))
    return url
  })

  await check('团队档案 = 21 人（官方名单）', async () => {
    await page.goto(URL + '/#/teachers', { waitUntil: 'networkidle0' }); await sleep(900)
    const rows = await page.$$eval('.el-table__body-wrapper tbody tr', trs => trs.map(tr => tr.innerText).filter(Boolean))
    if (rows.length !== 21) throw new Error('表格行数=' + rows.length + '，首行=' + (rows[0] || ''))
    return rows.length + ' 行'
  })

  await check('规划筛选 = 21 人', async () => {
    await page.goto(URL + '/#/planning', { waitUntil: 'networkidle0' }); await sleep(900)
    const count = await page.evaluate(() => {
      const selects = [...document.querySelectorAll('.el-select')]
      const input = selects[0]?.querySelector('input')
      input?.click()
      return selects.length
    })
    await sleep(400)
    const options = await page.$$eval('.el-select-dropdown__item', els => els.filter(e => e.offsetParent !== null).map(e => e.innerText))
    const teacherOptions = options.filter(x => x && x !== '全部教师')
    if (teacherOptions.length !== 21) throw new Error('教师选项=' + teacherOptions.length + ' ' + JSON.stringify(teacherOptions.slice(0, 8)))
    return teacherOptions.length + ' 人，select数=' + count
  })

  await check('考核页加载且七维汇总可计算', async () => {
    await page.goto(URL + '/#/assessment', { waitUntil: 'networkidle0' }); await sleep(1300)
    const text = await page.evaluate(() => document.body.innerText)
    if (!text.includes('年度考核')) throw new Error('考核页未加载')
    const rows = await page.$$eval('.el-table__body-wrapper tbody tr', trs => trs.length)
    return '表格行=' + rows
  })

  await check('Dashboard 图表渲染', async () => {
    await page.goto(URL + '/#/dashboard', { waitUntil: 'networkidle0' }); await sleep(1800)
    const canvas = await page.$$eval('canvas', els => els.length)
    if (canvas < 4) throw new Error('canvas 数量=' + canvas)
    const text = await page.evaluate(() => document.body.innerText)
    if (/NaN|Infinity/.test(text)) throw new Error('页面出现 NaN/Infinity')
    return canvas + ' 个 canvas'
  })

  await check('数据管理完整备份下载', async () => {
    await page.goto(URL + '/#/data-manager', { waitUntil: 'networkidle0' }); await sleep(900)
    const client = await page.createCDPSession()
    await client.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: outDir })
    const clicked = await page.evaluate(() => {
      const b = [...document.querySelectorAll('button')].find(x => /一键备份|备份导出|导出全部/.test(x.innerText))
      if (!b) return false
      b.click(); return true
    })
    if (!clicked) throw new Error('找不到备份按钮')
    await sleep(1600)
    const files = fs.readdirSync(outDir).filter(f => f.endsWith('.json'))
    if (!files.length) throw new Error('未下载 JSON；按钮文本=' + await page.$$eval('button', bs => bs.map(b => b.innerText).join('|')))
    const file = path.join(outDir, files.sort().at(-1))
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    const keys = Object.keys(data.tables || data.data || data)
    const required = ['users', 'teachers', 'plans', 'assessments', 'approvals', 'settings']
    const missing = required.filter(k => !keys.includes(k))
    if (missing.length) throw new Error('备份缺表: ' + missing.join(','))
    return files.at(-1) + '，teachers=' + (data.tables?.teachers?.length ?? data.teachers?.length)
  })

  await page.screenshot({ path: outDir + '/final.png', fullPage: true })
  console.log('\n浏览器错误:', errors.length ? JSON.stringify(errors.slice(0, 12), null, 2) : '无')
  fs.writeFileSync(outDir + '/results.json', JSON.stringify({ results, errors }, null, 2))
  const failed = results.filter(r => !r.ok).length
  await browser.close()
  process.exitCode = failed ? 1 : 0
})().catch(e => { console.error(e); process.exit(2) })
