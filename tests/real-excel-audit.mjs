/** 真实 Excel 导入审计：只解析、建批次和 pending，不确认写 assessments */
import 'fake-indexeddb/auto'
import * as XLSX from 'xlsx'
import { readFileSync } from 'node:fs'
import { db } from '../src/db/index.js'
import { createImportBatch } from '../src/services/perfSync.js'

const file = process.argv[2] || '.uploads/d1d4784b-d105-4db7-8eef-9b3ec220238d_审核数据 - 商学院.xlsx'
const wb = XLSX.read(readFileSync(file), { type: 'buffer' })
const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' })

await db.open()
await db.transaction('rw', db.tables, async () => { for (const t of db.tables) await t.clear() })

const team = [
  ['赵莉', '10431'], ['刘电威', ''], ['左锋', '10432'], ['徐文瑞', '10474'], ['倪志敏', '10440'],
  ['朱海鹏', '10435'], ['赵亚杰', '10484'], ['郑延', '12210'], ['王建林', ''], ['齐芯', '11795'],
  ['张丹', '12263'], ['李大铭', '12169'], ['刘祎', '11631'], ['闫鑫', '12230'], ['黄波', '11953'],
  ['陈洁玲', '10507'], ['徐庆佳', ''], ['林良彬', ''], ['陈萌梦', '11839'], ['徐婷婷', '12212']
]
await db.teachers.bulkAdd(team.map(([name, code]) => ({ name, code, role: 'member' })))

const result = await createImportBatch('商学院真实数据.xlsx', rows, {}, { defaultYear: 2025 })
console.log('原始行数:', rows.length)
console.log('批次统计:', JSON.stringify(result.batch, null, 2))
console.log('解析跳过:', JSON.stringify(result.parsed.skipped, null, 2))
console.log('教师同步:', JSON.stringify(result.teacherSync))
console.log('团队过滤:', JSON.stringify(result.teamFilter))

const pending = await db.pendingRecords.toArray()
const byTeacher = {}
const byDimension = {}
const byYear = {}
for (const r of pending) {
  byTeacher[r.teacherName] = (byTeacher[r.teacherName] || 0) + 1
  byDimension[r.dimension || '(未识别)'] = (byDimension[r.dimension || '(未识别)'] || 0) + 1
  byYear[r.year] = (byYear[r.year] || 0) + 1
}
console.log('待确认按教师:', byTeacher)
console.log('待确认按维度:', byDimension)
console.log('待确认按年度:', byYear)
console.log('前 5 条:', pending.slice(0, 5).map(r => ({ name: r.teacherName, code: r.teacherCode, year: r.year, dim: r.dimension, score: r.score, status: r.schoolStatus })))
const unmatchedCategories = {}
for (const r of pending.filter(r => !r.dimension)) {
  unmatchedCategories[r.rawCategory] = (unmatchedCategories[r.rawCategory] || 0) + 1
}
console.log('未识别原始类别（团队待确认）:', unmatchedCategories)
await db.close()
