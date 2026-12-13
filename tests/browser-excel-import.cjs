/** 真实浏览器 Excel 上传 → 批量确认 → 写入考核 → 看板联动 */
const puppeteer = require('puppeteer-core')
const path = require('path')
const CHROME = '/root/.cache/puppeteer/chrome/linux-155.0.8059.39/chrome-linux64/chrome'
const URL = 'http://127.0.0.1:5173'
const FILE = path.resolve('.uploads/d1d4784b-d105-4db7-8eef-9b3ec220238d_审核数据 - 商学院.xlsx')
const sleep = ms => new Promise(r => setTimeout(r, ms))

;(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  const page = await browser.newPage()
  await page.setViewport({ width: 1500, height: 1000 })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))

  async function login() {
    await page.goto(URL + '/#/login', { waitUntil: 'networkidle0' }); await sleep(300)
    const inputs = await page.$$('input')
    await inputs[0].type('admin'); await inputs[1].type('admin123')
    await page.evaluate(() => [...document.querySelectorAll('button')].find(b => /登\s*录/.test(b.innerText)).click())
    await sleep(1400)
  }

  await login()
  // 仅清空本次浏览器配置对应的测试库，随后重新 seed，保证可重复执行。
  await page.evaluate(async () => {
    await new Promise((resolve, reject) => {
      const r = indexedDB.deleteDatabase('TeamDatabase')
      r.onsuccess = resolve; r.onerror = reject; r.onblocked = resolve
    })
    sessionStorage.clear()
  })
  await page.reload({ waitUntil: 'networkidle0' }); await sleep(1800)
  if (page.url().includes('login')) {
    const inputs = await page.$$('input')
    await inputs[0].type('admin'); await inputs[1].type('admin123')
    await page.evaluate(() => [...document.querySelectorAll('button')].find(b => /登\s*录/.test(b.innerText)).click())
    await sleep(1600)
  }
  await page.goto(URL + '/#/performance-sync', { waitUntil: 'networkidle0' }); await sleep(1200)

  // 直接给隐藏 file input 上传，绕过 el-upload 点击。
  const input = await page.$('input[type=file]')
  if (!input) throw new Error('找不到文件输入框')
  await input.uploadFile(FILE)
  await sleep(1800)

  // 缺年度时应出现明确的年度选择提示，而不是静默导入。
  const prompt = await page.$('.el-message-box')
  if (prompt) {
    const text = await page.evaluate(() => document.querySelector('.el-message-box')?.innerText || '')
    console.log('年度弹窗:', text.slice(0, 180).replace(/\n/g, ' '))
    const clickedOk = await page.evaluate(() => {
      const box = document.querySelector('.el-message-box')
      const b = [...box.querySelectorAll('button')].find(x => /确\s*定/.test(x.innerText))
      if (!b) return false
      b.click(); return true
    })
    if (!clickedOk) throw new Error('年度弹窗确定按钮未点击')
    await sleep(2500)
  } else {
    console.log('未出现年度弹窗（可能预解析未检测到缺年度，需检查）')
  }

  const body = await page.evaluate(() => document.body.innerText)
  const batchLine = body.split('\n').filter(x => /接收|批次|待确认|精确匹配/.test(x)).slice(-8)
  console.log('导入提示/页面摘要:', batchLine.join(' | ').slice(0, 900))

  // 进入待确认页，选择全部当前记录，批量确认。
  const tabClicked = await page.evaluate(() => [...document.querySelectorAll('.el-tabs__item')].find(e => /待确认/.test(e.innerText))?.click())
  await sleep(1000)

  // 决策筛选改为 all，确保所有记录可见；点击“全选/批量确认”。
  const buttons = await page.$$eval('button', bs => bs.map(b => b.innerText.trim()).filter(Boolean))
  console.log('可见按钮:', [...new Set(buttons)].slice(0, 30).join(' / '))

  // 点击表头全选当前页，再批量确认。
  await page.evaluate(() => document.querySelector('.el-table__header-wrapper .el-checkbox')?.click())
  await sleep(500)
  const confirmAll = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => /^批量确认/.test(x.innerText.trim()))
    if (b) { b.click(); return b.innerText.trim() }
    return null
  })
  console.log('批量确认按钮:', confirmAll)
  await sleep(1000)

  // 若有确认对话框，点确定。
  await page.evaluate(() => {
    const box = document.querySelector('.el-message-box')
    if (box) [...box.querySelectorAll('button')].find(b => /确定|确认/.test(b.innerText))?.click()
  })
  await sleep(1200)

  const commit = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find(x => /确认写入|写入考核|聚合写入|提交写入/.test(x.innerText))
    if (b) { b.click(); return b.innerText.trim() }
    return null
  })
  console.log('写入按钮:', commit)
  await sleep(1000)
  await page.evaluate(() => {
    const box = document.querySelector('.el-message-box')
    if (box) [...box.querySelectorAll('button')].find(b => /确定|确认/.test(b.innerText))?.click()
  })
  await sleep(3000)

  const messages = await page.$$eval('.el-message', els => els.map(e => e.innerText))
  console.log('操作消息:', messages.join(' | '))

  // 直接读 IndexedDB 验证结果。
  const dbStats = await page.evaluate(async () => {
    const req = indexedDB.open('TeamDatabase')
    const db = await new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error) })
    const getAll = store => new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readonly'); const r = tx.objectStore(store).getAll()
      r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error)
    })
    const [pending, perf, assessments, batches] = await Promise.all([
      getAll('pendingRecords'), getAll('perfRecords'), getAll('assessments'), getAll('importBatches')
    ])
    return {
      pending: pending.length,
      confirmed: pending.filter(r => r.decision === 'confirm').length,
      missingYear: pending.filter(r => !r.year).length,
      missingDimension: pending.filter(r => !r.dimension).length,
      perf: perf.length,
      activePerf: perf.filter(r => r.active !== false).length,
      assessments: assessments.length,
      batches: batches.map(b => ({ id: b.id, accepted: b.acceptedCount, rejected: b.rejectedCount, invalid: b.invalidCount, status: b.status })).slice(-2)
    }
  })
  console.log('DB 统计:', JSON.stringify(dbStats, null, 2))

  await page.screenshot({ path: '/tmp/team-browser-test/perf-sync.png', fullPage: true })
  console.log('页面异常:', errors.length ? errors : '无')
  await browser.close()
})().catch(e => { console.error(e); process.exit(1) })
