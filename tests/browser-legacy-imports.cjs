/**
 * 数据管理旧 Excel 导入流程回归：
 * 1) 简单格式：同教师/年度/维度重复行应更新而非新增；非团队教师跳过；维度别名归一；
 * 2) 团队标准格式：全量覆盖后年度总评按七维复算、role 恢复、旧绩效导入残留清空。
 * 运行：PUPPETEER_EXECUTABLE_PATH=... node tests/browser-legacy-imports.cjs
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
  results.push({ id, name, ok })
  console.log(`${ok ? '✅ PASS' : '❌ FAIL'}  ${id}  ${name}${detail ? '  — ' + detail : ''}`)
}
const sleep = ms => new Promise(r => setTimeout(r, ms))

function buildSimpleFile() {
  const rows = [
    ['姓名', '年度', '维度', '预期目标', '实际完成绩效', '团队贡献分'],
    ['赵莉', 2025, '专业建设', 10, 8, 90],
    ['赵莉', 2025, '专业建设', 10, 6, 90],
    ['王建林', 2025, '课程与教学改革方面', 10, 5, 80],
    ['非团队测试', 2025, '专业建设', 10, 10, 80]
  ]
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), '考核记录')
  const file = path.join(OUT, 'legacy-simple.xlsx')
  XLSX.writeFile(wb, file)
  return file
}

function buildTeamFile() {
  const wb = XLSX.utils.book_new()
  const task = [
    ['建设任务书'], ['序号', '建设任务名', '负责人', '团队成员', '2024年目标', '2025年目标', '2026年目标'],
    [1, '产教融合实训基地', '赵莉', '刘电威', '目标A', '目标B', '目标C']
  ]
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(task), '建设任务书')
  const plan = [
    ['个人规划书'], ['序号', '姓名', '职称', '专业建设方面', '课程与教学改革方面', '教材建设方面', '职业技能竞赛方面', '科研及社会服务方面', '个人培训及其他'],
    [], [],
    [1, '赵莉', '讲师', '2024：规划A；2025：规划B', '课程目标', '教材目标', '竞赛目标', '科研目标', '培训目标']
  ]
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(plan), '个人规划书')
  const assess = [
    ['2025考核成果'], ['序号', '姓名'],
    [],
    [1, '赵莉', '专业成果/ 80% / 8', '课程成果/ 70% / 7', '教材成果/ 60% / 6', '竞赛成果/ 90% / 9', '科研成果/ 50% / 5', '培训成果/ 40% / 4', '其他成果/ 30% / 3', '', 60]
  ]
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(assess), '2025考核成果')
  const file = path.join(OUT, 'legacy-team.xlsx')
  XLSX.writeFile(wb, file)
  return file
}

async function confirmBox(page, text) {
  await page.waitForSelector('.el-message-box', { timeout: 6000 })
  await page.evaluate(t => {
    const btn = Array.from(document.querySelectorAll('.el-message-box button'))
      .find(b => b.textContent.replace(/\s/g, '').includes(t))
    if (btn) btn.click()
  }, text.replace(/\s/g, ''))
}

async function alertTitle(page) {
  await sleep(1200)
  return page.evaluate(() => document.querySelector('.import-result .el-alert__title')?.textContent || '')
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

  await page.goto(BASE + '/#/login', { waitUntil: 'networkidle2' })
  await page.waitForSelector('input[placeholder="用户名"]')
  await page.type('input[placeholder="用户名"]', 'admin')
  await page.type('input[placeholder="密码"]', 'admin123')
  await page.click('.login-btn')
  await sleep(2000)
  log('SETUP', 'admin 登录', page.url().includes('/dashboard'), page.url())

  const simple = buildSimpleFile()
  const team = buildTeamFile()

  // ========= 简单格式 =========
  await page.goto(BASE + '/#/data-manager', { waitUntil: 'networkidle2' })
  await sleep(1200)
  const excelInput = await page.$('input[type="file"][accept=".xlsx,.xls"]')
  log('LEG-01', 'Excel 导入控件存在', !!excelInput)
  await excelInput.uploadFile(simple)
  const simpleTitle = await alertTitle(page)
  log('LEG-02', '简单格式导入成功提示', /导入成功/.test(simpleTitle), simpleTitle)

  const simpleCheck = await page.evaluate(async () => {
    const { db } = await import('/src/db/index.js?t=' + Date.now())
    const zhao = (await db.teachers.toArray()).find(t => t.name === '赵莉')
    const rows = await db.assessments.where('teacherId').equals(zhao.id).toArray()
    const dimRows = rows.filter(r => Number(r.year) === 2025 && r.dimension === '专业建设')
    const aliasRow = (await db.assessments.toArray()).find(r => r.teacherName === '王建林' && Number(r.year) === 2025 && r.actualAchievement === 5 && r.expectedTarget === 10)
    return {
      dupCount: dimRows.length,
      actual: dimRows[0]?.actualAchievement,
      aliasDimension: aliasRow?.dimension,
      extraTeacher: (await db.teachers.toArray()).some(t => t.name === '非团队测试'),
      annualOk: dimRows[0] ? Math.abs((dimRows[0].personalPerfScore * 0.7 + dimRows[0].teamContribScore * 0.3) - dimRows[0].overallTotal) < 0.11 : false
    }
  })
  log('LEG-03', '同教师/年度/维度重复行只保留一条并更新', simpleCheck.dupCount === 1 && simpleCheck.actual === 6, `行数=${simpleCheck.dupCount} 实际=${simpleCheck.actual}`)
  log('LEG-04', '维度别名「课程与教学改革方面」归一', simpleCheck.aliasDimension === '课程与教学改革', String(simpleCheck.aliasDimension))
  log('LEG-05', '非团队教师不会被静默建档', simpleCheck.extraTeacher === false)
  log('LEG-06', '年度总评按新口径复算', simpleCheck.annualOk)

  // ========= 团队标准格式（全量覆盖） =========
  await page.goto(BASE + '/#/data-manager', { waitUntil: 'networkidle2' })
  await sleep(1200)
  const excelInput2 = await page.$('input[type="file"][accept=".xlsx,.xls"]')
  await excelInput2.uploadFile(team)
  await confirmBox(page, '确定导入')
  const teamTitle = await alertTitle(page)
  log('LEG-07', '团队标准格式全量导入成功', /全量导入成功/.test(teamTitle), teamTitle)

  const teamCheck = await page.evaluate(async () => {
    const { db } = await import('/src/db/index.js?t=' + Date.now())
    const teachers = await db.teachers.toArray()
    const assessments = await db.assessments.toArray()
    const zhao = teachers.find(t => t.name === '赵莉')
    const rows = assessments.filter(a => a.teacherId === zhao?.id && Number(a.year) === 2025)
    return {
      teacherCount: teachers.length,
      teacherRole: zhao?.role,
      taskCount: await db.taskBooks.count(),
      planCount: await db.plans.count(),
      assessCount: assessments.length,
      dimCount: rows.length,
      annualOk: rows.length ? Math.abs((rows[0].personalPerfScore * 0.7 + rows[0].teamContribScore * 0.3) - rows[0].overallTotal) < 0.11 : false,
      hasTotals: rows.every(r => Number.isFinite(Number(r.personalPerfScore)) && Number.isFinite(Number(r.overallTotal))),
      perfLeft: await db.perfRecords.count()
    }
  })
  log('LEG-08', '全量覆盖：教师/任务/规划数量正确', teamCheck.teacherCount === 1 && teamCheck.taskCount === 1 && teamCheck.planCount === 21, `教师=${teamCheck.teacherCount} 任务=${teamCheck.taskCount} 规划=${teamCheck.planCount}`)
  log('LEG-09', '七维度考核共 7 行', teamCheck.assessCount === 7 && teamCheck.dimCount === 7, `考核=${teamCheck.assessCount} / 赵莉2025=${teamCheck.dimCount}`)
  log('LEG-10', '负责人的 role 恢复为 leader', teamCheck.teacherRole === 'leader', String(teamCheck.teacherRole))
  log('LEG-11', '年度总评已按七维复算且字段完整', teamCheck.annualOk && teamCheck.hasTotals)
  log('LEG-12', '旧的绩效导入残留被清理', teamCheck.perfLeft === 0, `perfRecords=${teamCheck.perfLeft}`)
  log('LEG-13', '页面无 JS 异常', errors.length === 0, errors.slice(0, 2).join(' | '))

  const passed = results.filter(r => r.ok).length
  console.log(`\n结果：${passed} PASS / ${results.length - passed} FAIL`)
  await browser.close()
  process.exit(passed === results.length ? 0 : 1)
})().catch(e => { console.error(e); process.exit(1) })
