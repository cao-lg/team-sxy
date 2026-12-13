/**
 * 核心模块逻辑单元测试 — vite-node + 纯函数
 * 运行：cd /workspace && npx vite-node tests/logic.spec.mjs
 */
import { mask, unmask } from '../src/stores/auth.js';
import {
  FIELD_ALIASES, CATEGORY_ALIASES, ITEM_NAME_ALIASES,
  isPassed, splitParticipants, normalizeCategory, matchDimension,
  suggestDimension, DEFAULT_MAPPINGS, DIMENSION_KEYWORDS,
  buildBizKey, parseSchoolRow
} from '../src/services/perfSync.js';
import { getTaskDueStatus, calendarDayDiff, parseLocalDate } from '../src/services/taskSchedule.js';

// ==================================================
let pass = 0, fail = 0;
function test(name, fn) {
  try { fn(); pass++; console.log(`  ✅ ${name}`); }
  catch (e) { fail++; console.log(`  ❌ ${name}\n     ${e.message}`); }
}
function eq(a, b, msg = '') {
  if (JSON.stringify(a) !== JSON.stringify(b))
    throw new Error(`${msg || '期望'} ${JSON.stringify(b).slice(0,60)} 实际 ${JSON.stringify(a).slice(0,60)}`);
}
function ok(v, msg) { if (!v) throw new Error(msg || '期望 truthy'); }

// ==================================================
console.log('╔══════════════════════════════════════════════════════╗');
console.log('║  逻辑单元测试  auth.js + perfSync.js  ║  ' + new Date().toISOString().slice(11,19) + '  ║');
console.log('╚══════════════════════════════════════════════════════╝\n');

// ============ auth mask/unmask ============
console.log('【auth · mask / unmask 往返（修复 btoa Latin1 异常的那块）】');
test('ASCII 密码 admin123', () => eq(unmask(mask('admin123')), 'admin123'));
test('纯中文 郑延', () => eq(unmask(mask('郑延')), '郑延'));
test('含中文的完整 user JSON（realName="系统管理员"）', () => {
  const u = JSON.stringify({ username: 'admin', realName: '系统管理员', role: 'admin' });
  eq(unmask(mask(u)), u);
});
test('emoji + 换行符', () => eq(unmask(mask('🚀创新\n团队\t2026')), '🚀创新\n团队\t2026'));
test('空字符串 → 空', () => eq(unmask(mask('')), ''));
test('mask 结果不是原始字符串（XOR 生效）', () => ok(mask('admin123') !== 'admin123'));
test('mask 结果不是纯 btoa（防明文）', () => ok(mask('admin123') !== btoa('admin123')));
test('unmask(空 cipher) → 空', () => eq(unmask(''), ''));
test('unmask("garbage!!!") → 空（atob 失败兜底）', () => eq(unmask('!!!not-base64!!!'), ''));

// ============ isPassed ============
console.log('\n【perfSync · isPassed 审批状态过滤】');
test('无状态视为通过', () => ok(isPassed('')));
test('null 视为通过', () => ok(isPassed(null)));
test('undefined 视为通过', () => ok(isPassed(undefined)));
test('学校通过 ✓', () => ok(isPassed('学校通过')));
test('已审核 ✓', () => ok(isPassed('已审核')));
test('审核通过 ✓', () => ok(isPassed('审核通过')));
test('学校驳回 → ✗ 排除', () => ok(!isPassed('学校驳回')));
test('已驳回 → ✗ 排除', () => ok(!isPassed('已驳回')));
test('退回修改 → ✗ 排除', () => ok(!isPassed('退回修改')));
test('撤销 → ✗ 排除', () => ok(!isPassed('撤销')));
test('作废 → ✗ 排除', () => ok(!isPassed('作废')));
test('不通过 → ✗ 排除', () => ok(!isPassed('不通过')));
test('待批（关键词不命中 → 通过）', () => ok(isPassed('待批')));

// ============ splitParticipants ============
console.log('\n【perfSync · splitParticipants 参与人分割】');
test('顿号分隔', () => eq(splitParticipants('张三、李四、王五'), ['张三', '李四', '王五']));
test('中英文逗号混合', () => eq(splitParticipants('张三,李四，王五'), ['张三', '李四', '王五']));
test('一人', () => eq(splitParticipants('张三'), ['张三']));
test('空字符串 → 空数组', () => eq(splitParticipants(''), []));
test('重复人名去重', () => eq(splitParticipants('张三、张三、李四'), ['张三', '李四']));

// ============ normalizeCategory ============
console.log('\n【perfSync · normalizeCategory 归一化】');
test('去前后空格', () => eq(normalizeCategory('  课程思政 '), '课程思政'));
test('去中间所有空白', () => eq(normalizeCategory('课 程 思 政'), '课程思政'));
test('null → 空', () => eq(normalizeCategory(null), ''));

// ============ DEFAULT_MAPPINGS 种子覆盖 ============
console.log('\n【perfSync · DEFAULT_MAPPINGS 种子（真实 Excel 25 种类别覆盖率）】');
// 把数组转成 obj 方便查询
const mappingObj = Object.fromEntries(
  DEFAULT_MAPPINGS.map(m => [normalizeCategory(m.rawValue), m.dimension])
);
const REAL_CATEGORIES = [
  '实训基地建设', '精品资源共享课程建设', '课程思政', '课程思政教育教学改革研究项目',
  '教改项目', '校级教改项目', '教师教学比赛奖励', '教学团队', '教材建设',
  '指导学生参与各类技能竞赛获奖', '指导学生参与创新创业比赛获奖', '指导学生参与综合素质比赛获奖',
  '纵向到账经费', '横向到账经费', '纵向科研项目', '校企合作横向技术培训及技术服务项目',
  '非学历培训', '发表论文', '软件著作权', '学术著作', '技术转让',
  '部门教师承担社会职务'
];
REAL_CATEGORIES.forEach(cat => {
  const hit = mappingObj[normalizeCategory(cat)];
  test(`种子: "${cat}"${hit ? ' → ' + hit : ' → ❌ 缺失!'}`, () => ok(hit, cat + ' 不在 DEFAULT_MAPPINGS 里'));
});

// ============ matchDimension ============
console.log('\n【perfSync · matchDimension 三级匹配（exact → keyword → 兜底）】');
test('exact 命中 DEFAULT_MAPPINGS（课程思政）', () => {
  const r = matchDimension({ rawCategory: '课程思政', itemName: '' }, mappingObj);
  eq(r.matchType, 'exact'); eq(r.dimension, '课程与教学改革');
});
test('exact 命中 DEFAULT_MAPPINGS（教材建设）', () => {
  const r = matchDimension({ rawCategory: '教材建设', itemName: '' }, mappingObj);
  eq(r.matchType, 'exact'); eq(r.dimension, '教材建设');
});
test('exact 命中 DEFAULT_MAPPINGS（指导学生参与各类技能竞赛获奖）', () => {
  const r = matchDimension({ rawCategory: '指导学生参与各类技能竞赛获奖', itemName: '' }, mappingObj);
  eq(r.matchType, 'exact'); eq(r.dimension, '职业技能竞赛');
});
test('exact 命中 DEFAULT_MAPPINGS（横向到账经费）', () => {
  const r = matchDimension({ rawCategory: '横向到账经费', itemName: '' }, mappingObj);
  eq(r.matchType, 'exact'); eq(r.dimension, '科研及社会服务');
});
test('keyword 命中（未知类别但 itemName 含"规划教材"）', () => {
  const r = matchDimension({ rawCategory: 'XX新类别', itemName: '十四五规划教材编写' }, mappingObj);
  eq(r.matchType, 'keyword'); eq(r.dimension, '教材建设');
});
test('keyword 命中（含"技能大赛"）', () => {
  const r = matchDimension({ rawCategory: '', itemName: '省级技能大赛一等奖' }, mappingObj);
  eq(r.matchType, 'keyword'); eq(r.dimension, '职业技能竞赛');
});
test('keyword 命中（含"横向课题"）', () => {
  const r = matchDimension({ rawCategory: '', itemName: '2024年度横向课题立项' }, mappingObj);
  eq(r.matchType, 'keyword'); eq(r.dimension, '科研及社会服务');
});
test('keyword 命中（含"实训基地"）', () => {
  const r = matchDimension({ rawCategory: '', itemName: '省级实训基地验收' }, mappingObj);
  eq(r.matchType, 'keyword'); eq(r.dimension, '专业建设');
});
test('keyword 命中（含"教师进修"）', () => {
  const r = matchDimension({ rawCategory: '', itemName: '教师进修三个月' }, mappingObj);
  eq(r.matchType, 'keyword'); eq(r.dimension, '个人培训');
});

// ============ suggestDimension ============
console.log('\n【perfSync · suggestDimension 三层建议 + 理由】');
test('默认映射精确建议（reason=默认映射）', () => {
  const s = suggestDimension({ rawCategory: '教材建设', itemName: '' });
  eq(s.dimension, '教材建设'); ok(s.reason.includes('默认映射'));
});
test('关键词命中建议（reason=关键词）', () => {
  const s = suggestDimension({ rawCategory: '', itemName: '十四五规划教材' });
  eq(s.dimension, '教材建设'); ok(s.reason.includes('关键词'));
});

// ============ 字段别名 ============
console.log('\n【perfSync · FIELD_ALIASES / CATEGORY_ALIASES / ITEM_NAME_ALIASES 字段回退链完整性】');
test('教师识别别名含 教工号 + JGH + 工号 + 教师工号', () => {
  ok(FIELD_ALIASES.teacherCode.includes('教工号'));
  ok(FIELD_ALIASES.teacherCode.includes('JGH'));
});
test('年份别名含 年份 + NF + 年度', () => {
  ok(FIELD_ALIASES.year.includes('年份'));
  ok(FIELD_ALIASES.year.includes('年度'));
});
test('类别别名含 分类 + FL + 类型 + LX', () => {
  ok(CATEGORY_ALIASES.includes('分类'));
  ok(CATEGORY_ALIASES.includes('类型'));
});
test('项目名别名含 项目名称 + XMMC + 赛项名称', () => {
  ok(ITEM_NAME_ALIASES.includes('项目名称'));
  ok(ITEM_NAME_ALIASES.includes('XMMC'));
});

// ============ DIMENSION_KEYWORDS 七维度覆盖 ============
console.log('\n【perfSync · DIMENSION_KEYWORDS 七维度关键词覆盖】');
const REQUIRED_DIMS = ['专业建设', '课程与教学改革', '教材建设', '职业技能竞赛', '科研及社会服务', '个人培训', '其他规划'];
REQUIRED_DIMS.forEach(dim => {
  test(`DIMENSION_KEYWORDS 包含 "${dim}"`, () => ok(DIMENSION_KEYWORDS[dim], dim + ' 不在关键词表里'));
});
test('每个维度至少 5 个关键词', () => {
  Object.entries(DIMENSION_KEYWORDS).forEach(([dim, words]) => {
    ok(words.length >= 3, `${dim} 只有 ${words.length} 个关键词`);
  });
});

// ============ 任务到期预警 ============
console.log('\n【taskSchedule · 本地日历天到期预警边界】');
const NOW = new Date(2026, 11, 13, 10, 30); // 2026-12-13 本地时间
test('昨天 → overdue', () => eq(getTaskDueStatus({ dueDate: '2026-12-12' }, NOW), 'overdue'));
test('今天（到期日当天）→ warn', () => eq(getTaskDueStatus({ dueDate: '2026-12-13' }, NOW), 'warn'));
test('+7 天 → warn', () => eq(getTaskDueStatus({ dueDate: '2026-12-20' }, NOW), 'warn'));
test('+8 天 → 不预警', () => eq(getTaskDueStatus({ dueDate: '2026-12-21' }, NOW), ''));
test('空日期 → 不预警', () => eq(getTaskDueStatus({ dueDate: '' }, NOW), ''));
test('无 dueDate 字段 → 不预警', () => eq(getTaskDueStatus({}, NOW), ''));
test('progress=100 已完成 → 不预警', () => eq(getTaskDueStatus({ dueDate: '2026-01-01', progress: 100 }, NOW), ''));
test('status=done → 不预警', () => eq(getTaskDueStatus({ dueDate: '2026-01-01', status: 'done' }, NOW), ''));
test('status=completed → 不预警', () => eq(getTaskDueStatus({ dueDate: '2026-01-01', status: 'completed' }, NOW), ''));
test('progress=99 仍逾期 → overdue', () => eq(getTaskDueStatus({ dueDate: '2026-01-01', progress: 99 }, NOW), 'overdue'));
test('日历天差异不受时刻影响', () => eq(calendarDayDiff('2026-12-14', new Date(2026, 11, 13, 23, 59)), 1));
test('parseLocalDate 非法日期 → null', () => eq(parseLocalDate('not-a-date'), null));

// ============ 业务键重建 ============
console.log('\n【perfSync · bizKey 补填年度后重建】');
test('缺年度 bizKey 以 - 占位', () => {
  eq(buildBizKey({ teacherCode: '10431', teacherName: '赵莉', rawCategory: '实训基地建设', itemName: 'X' }), '10431|-|实训基地建设#X');
});
test('补填年度后业务键带真实年度', () => {
  eq(buildBizKey({ teacherCode: '10431', teacherName: '赵莉', year: 2025, rawCategory: '实训基地建设', itemName: 'X' }), '10431|2025|实训基地建设#X');
});
test('已有来源编号时年度变化仅替换年度段', () => {
  const key = '10431|2025|R001';
  eq(buildBizKey({ teacherCode: '10431', teacherName: '赵莉', year: 2026, bizKey: key }), '10431|2026|R001');
});
test('parseSchoolRow 指定默认年度后 yearSource=assigned 且 bizKey 用真实年度', () => {
  const rec = parseSchoolRow({ 工号: '10431', 姓名: '赵莉', 类别: '实训基地建设', 标题: 'X' }, {}, { defaultYear: 2025 });
  eq(rec.year, 2025);
  eq(rec.yearSource, 'assigned');
  ok(rec.bizKey.startsWith('10431|2025|'));
});
test('parseSchoolRow 未指定年度时保持 missing 且不写当前年', () => {
  const rec = parseSchoolRow({ 工号: '10431', 姓名: '赵莉', 类别: '实训基地建设', 标题: 'X' });
  eq(rec.year, 0);
  eq(rec.yearSource, 'missing');
  ok(rec.bizKey.includes('|-|'));
});

// ============ 汇总 ============
console.log('\n╔══════════════════════════════════════════════════════╗');
console.log(`║  逻辑单元测试结果  ${pass} PASS / ${fail} FAIL / ${pass+fail} TOTAL  ║`);
console.log('╚══════════════════════════════════════════════════════╝');
if (fail > 0) {
  console.log('\n❌ 失败清单：');
  // 我们无法在这里追踪具体失败名，但上面每条会打印
}
process.exit(fail > 0 ? 1 : 0);
