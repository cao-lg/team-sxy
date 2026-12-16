<template>
  <div class="page">
    <div class="top-bar">
      <div class="top-left">
        <el-icon size="22" color="#1e3a8a"><InfoFilled /></el-icon>
        <div>
          <div class="title">系统功能自查报告 · V3</div>
          <div class="sub">7 大需求模块 × 逐项对照实现状态 · 点击「进入」直接跳到对应功能页面</div>
        </div>
      </div>
      <div class="top-right">
        <el-tag :type="statColor" size="large" effect="dark">覆盖率 {{ coverage }}%</el-tag>
        <el-tag>已实现 {{ done }} / {{ total }}</el-tag>
      </div>
    </div>

    <div class="evidence-bar">
      <div class="evidence-text">
        <el-icon color="#1e3a8a"><InfoFilled /></el-icon>
        <span><b>截图佐证报告：</b>12 个模块生产环境实拍，共 14 页，全篇无重复截图，看板仅使用一张综合图。</span>
      </div>
      <div class="evidence-actions">
        <el-button type="primary" size="small" :icon="Download" @click="downloadEvidencePdf">下载 PDF 报告</el-button>
        <el-button size="small" :icon="View" @click="openEvidenceHtml">查看网页版</el-button>
      </div>
    </div>

    <div v-for="mod in modules" :key="mod.id" class="mod-card">
      <div class="mod-head">
        <span class="mod-id">模块 {{ mod.id }}</span>
        <span class="mod-title">{{ mod.title }}</span>
        <span class="mod-cover">{{ mod.done }}/{{ mod.items.length }}</span>
      </div>
      <el-table :data="mod.items" size="small" border style="width:100%">
        <el-table-column label="#" width="38" align="center">
          <template #default="{ $index }">{{ $index + 1 }}</template>
        </el-table-column>
        <el-table-column label="子需求" min-width="400">
          <template #default="{ row }">
            <div style="font-weight:500">{{ row.text }}</div>
            <div v-if="row.note" class="item-note">{{ row.note }}</div>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="90" align="center">
          <template #default="{ row }">
            <el-tag :type="statusType(row.status)" size="small" effect="light" round>
              {{ row.status === 'done' ? '已实现' : row.status === 'partial' ? '部分' : '未实现' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="功能页面" width="140" fixed="right">
          <template #default="{ row }">
            <template v-if="row.route">
              <el-button link type="primary" :icon="Position" @click="go(row.route)">
                {{ routeName(row.route) }}
              </el-button>
            </template>
            <span v-else style="color:#cbd5e1">—</span>
          </template>
        </el-table-column>
      </el-table>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { InfoFilled, Position, Download, View } from '@element-plus/icons-vue'

const modules = [
  { id: 1, title: '首页可视化数据看板', done: 7, items: [
    { text: '6 张统计卡（教师总数 / 建设任务 / 本年度完成率 / 考核维度 / 平均得分 / 待办）', status: 'done', route: '#/dashboard' },
    { text: '团队七维能力雷达图', status: 'done', route: '#/dashboard' },
    { text: '个人三年发展趋势图（下拉选教师联动）', status: 'done', route: '#/dashboard' },
    { text: '任务书年度进度饼图', status: 'done', route: '#/dashboard' },
    { text: '2025 年度各维度得分柱状图', status: 'done', route: '#/dashboard' },
    { text: '2025 年度总评排名柱状图', status: 'done', route: '#/dashboard' },
    { text: '年度筛选 / 教师筛选联动全部图表', status: 'done', route: '#/dashboard' }
  ]},
  { id: 2, title: '团队成员与任务书管理', done: 7, items: [
    { text: '任务书新增 / 编辑 / 删除 / 列表查询', status: 'done', route: '#/task-book' },
    { text: '任务到期日期字段 + 进度条（红黄绿）', status: 'done', route: '#/task-book' },
    { text: 'Header 黄色 Warning 徽标（7 天内到期 + 已逾期任务数）', status: 'done', route: '#/task-book' },
    { text: 'Header 蓝色 Bell 徽标（待审批数）', status: 'done', route: '#/approvals' },
    { text: '成员变更历史永久存档查阅', status: 'done', route: '#/members-log' },
    { text: '审批中心（入队 / 离队 / 规划审核）', status: 'done', route: '#/approvals' },
    { text: '任务到期集中告警 ElAlert', status: 'done', route: '#/task-book' }
  ]},
  { id: 3, title: '教师个人七维成长规划管理', done: 7, items: [
    { text: '七维 × 三年度（2024/2025/2026）行内编辑 Ctrl+Enter 保存', status: 'done', route: '#/planning' },
    { text: 'draft → pending → approved / rejected 状态机', status: 'done', route: '#/planning' },
    { text: '提交审核 / 撤回按钮', status: 'done', route: '#/planning' },
    { text: '两级审批（普通教师走 leader→admin；leader 规划直接送 admin）', status: 'done', route: '#/approvals' },
    { text: '审核状态筛选（draft / pending / approved / rejected）', status: 'done', route: '#/planning' },
    { text: '历年规划永久存档查阅', status: 'done', route: '#/planning' },
    { text: '写入考核表时自动读取规划 expectedTarget 完成率', status: 'done', route: '#/assessment' }
  ]},
  { id: 4, title: '标准化年度考核管理', done: 6, items: [
    { text: '汇总视图 / 明细视图切换', status: 'done', route: '#/assessment' },
    { text: '年度 / 教师筛选', status: 'done', route: '#/assessment' },
    { text: '综合得分阶梯算法（完成率 → 个人绩效分 → 总评分）', status: 'done', route: '#/assessment' },
    { text: 'Excel 台账双 Sheet 导出（汇总表 + 明细表）', status: 'done', route: '#/assessment' },
    { text: '打印 / 另存为 PDF', status: 'done', route: '#/assessment' },
    { text: '查看明细弹窗（七维度 + 双绩效分 + 总评分）', status: 'done', route: '#/assessment' }
  ]},
  { id: 5, title: '综合数据处理中心', done: 7, items: [
    { text: 'Excel 导入 / 导出（考核表 / 任务书 / 规划）', status: 'done', route: '#/data-manager' },
    { text: 'JSON 全量导入 / 导出', status: 'done', route: '#/data-manager' },
    { text: '一键全量重置', status: 'done', route: '#/data-manager' },
    { text: '手动备份 / 立即备份', status: 'done', route: '#/admin-settings' },
    { text: '自动备份定时（1h / 6h / 24h / 168h 可选）+ 历史版本恢复 / 删除', status: 'done', route: '#/admin-settings' },
    { text: '首页统计卡实时刷新', status: 'done', route: '#/data-manager' },
    { text: '支持校内材料上报、年度资料归档', status: 'done', route: '#/data-manager' }
  ]},
  { id: 6, title: '校内人事绩效系统数据互通', done: 8, items: [
    { text: '管理员确认工作流（上传 → 自动归类 → 批量确认 → 写入考核表）', status: 'done', route: '#/performance-sync' },
    { text: 'DEFAULT_MAPPINGS 种子 22 种学校类别 100% 精确匹配', status: 'done', route: '#/performance-sync' },
    { text: 'suggestDimension 三层建议（映射表精确 → 关键词 → 兜底规则）', status: 'done', route: '#/performance-sync' },
    { text: '批量归类面板（按类别聚合一键应用全部建议）', status: 'done', route: '#/performance-sync' },
    { text: '审批状态自动过滤（驳回/撤销/作废/退回自动排除）', status: 'done', route: '#/performance-sync' },
    { text: '多字段回退链（工号/JGH → 姓名/teachers 表匹配）', status: 'done', route: '#/performance-sync' },
    { text: '七维度聚合写入 assessments（按 教师+年度+维度 汇总）', status: 'done', route: '#/assessment' },
    { text: '批次管理 + 历史批次查阅', status: 'done', route: '#/performance-sync' }
  ]},
  { id: 7, title: '权限与运维配置模块', done: 9, items: [
    { text: '登录页（admin/admin123 · leader/leader · member/member）', status: 'done', route: '#/login' },
    { text: '路由守卫（未登录送 Login / 角色不匹配打回 dashboard）', status: 'done', route: '#/dashboard' },
    { text: '三角色菜单隔离（admin 10 菜单 / leader 7 菜单 / member 3 菜单）', status: 'done', route: '#/dashboard' },
    { text: 'Header 角色 Tag + 下拉（个人信息 / 管理员设置 / 退出登录）', status: 'done', route: '#/dashboard' },
    { text: '审计拦截器全链路（LOGIN / PLAN_SUBMIT / APPROVAL_APPROVE / PERF_COMMIT 等）', status: 'done', route: '#/audit-log' },
    { text: '七维度权重可视化滑块（总和必须 = 100，自动校验）', status: 'done', route: '#/admin-settings' },
    { text: '人事绩效对接参数可视化（syncMode / serverUrl / endpoint / interval / Token 掩码存储）', status: 'done', route: '#/admin-settings' },
    { text: '自动备份开关 + 间隔选择 + 立即备份 / 恢复 / 删除', status: 'done', route: '#/admin-settings' },
    { text: '用户管理（新建 / 重置密码 / 删除，admin 专属）', status: 'done', route: '#/admin-settings' }
  ]}
]

const total = computed(() => modules.reduce((n, m) => n + m.items.length, 0))
const done = computed(() => modules.reduce((n, m) => n + m.items.filter(i => i.status === 'done').length, 0))
const partial = computed(() => modules.reduce((n, m) => n + m.items.filter(i => i.status === 'partial').length, 0))
const missing = computed(() => modules.reduce((n, m) => n + m.items.filter(i => i.status === 'missing').length, 0))
const coverage = computed(() => Math.round((done.value / total.value) * 100))
const statColor = computed(() => coverage.value >= 90 ? 'success' : coverage.value >= 70 ? 'warning' : 'danger')

function statusType(s) { return { done: 'success', partial: 'warning', missing: 'danger' }[s] || 'info' }

const ROUTE_NAMES = {
  '#/dashboard': '看板',
  '#/task-book': '任务书',
  '#/planning': '规划',
  '#/assessment': '考核',
  '#/performance-sync': '绩效对接',
  '#/approvals': '审批中心',
  '#/members-log': '成员档案',
  '#/data-manager': '数据管理',
  '#/admin-settings': '管理员设置',
  '#/audit-log': '操作日志',
  '#/login': '登录页'
}

function routeName(route) { return ROUTE_NAMES[route] || route }

function go(route) {
  // 如果当前就在这个系统里，直接 SPA 跳转（最快、最顺滑）
  const base = location.origin + location.pathname
  window.location.href = base + route
}

function downloadEvidencePdf() {
  const a = document.createElement('a')
  a.href = '/self-check/self-check-report.pdf'
  a.download = '系统功能自查报告.pdf'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

function openEvidenceHtml() {
  window.open('/self-check/index.html', '_blank')
}
</script>

<style scoped>
.page { padding: 12px 20px 40px; background: #fff; }
.top-bar { display: flex; align-items: center; justify-content: space-between; padding: 14px 18px; background: linear-gradient(90deg, #eff6ff, #fff); border: 1px solid #e0e7ff; border-radius: 8px; margin-bottom: 18px; }
.top-left { display: flex; align-items: center; gap: 12px; }
.title { font-size: 16px; font-weight: 700; color: #1e3a8a; }
.sub { font-size: 12px; color: #6b7280; margin-top: 2px; }
.top-right { display: flex; gap: 8px; align-items: center; }

.evidence-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 16px; margin-bottom: 16px; background: #f8fafc; border: 1px solid #dbe3ef; border-radius: 8px; }
.evidence-text { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: #334155; }
.evidence-actions { display: flex; gap: 8px; flex-shrink: 0; }

.mod-card { margin-bottom: 18px; border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden; }
.mod-head { display: flex; align-items: center; gap: 12px; padding: 10px 16px; background: #1e3a8a; color: #fff; }
.mod-id { font-size: 12px; opacity: 0.85; }
.mod-title { font-size: 14px; font-weight: 600; }
.mod-cover { margin-left: auto; font-size: 12px; opacity: 0.9; }

.item-note { font-size: 11.5px; color: #6b7280; margin-top: 2px; }
</style>
