<template>
  <div class="page">
    <div class="top-bar">
      <div class="top-left">
        <el-icon size="22" color="#1e3a8a"><InfoFilled /></el-icon>
        <div>
          <div class="title">系统功能自查报告 · V3</div>
          <div class="sub">7 大需求模块 × 逐项对照实现状态 · 每条附源码跳转</div>
        </div>
      </div>
      <div class="top-right">
        <el-tag :type="statColor" size="large" effect="dark">覆盖率 {{ coverage }}%</el-tag>
        <el-tag>已实现 {{ done }} / {{ total }}</el-tag>
        <el-tag type="warning">部分 {{ partial }}</el-tag>
        <el-tag type="danger">未实现 {{ missing }}</el-tag>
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
        <el-table-column label="子需求" min-width="360">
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
        <el-table-column label="源码" width="260" fixed="right">
          <template #default="{ row }">
            <el-button
              v-for="(f, idx) in row.files"
              :key="idx"
              link
              type="primary"
              :icon="Document"
              @click="openFile(f)"
              :title="'GitHub: github.com/cao-lg/team-sxy/blob/main/' + f"
              style="margin-right: 8px"
            >{{ f.split('/').pop() }}</el-button>
            <el-button
              v-if="row.file"
              link type="primary" :icon="Document" @click="openFile(row.file)"
            >{{ row.file.split('/').pop() }}</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { InfoFilled, Document } from '@element-plus/icons-vue'

const modules = [
  { id: 1, title: '首页可视化数据看板', done: 6, items: [
    { text: '6 张统计卡：教师总数 / 建设任务 / 本年度完成率 / 考核维度 / 平均得分 / 待办', status: 'done', files: ['src/views/Dashboard.vue'] },
    { text: '团队七维能力雷达图', status: 'done', files: ['src/views/Dashboard.vue'] },
    { text: '个人三年发展趋势图', status: 'done', files: ['src/views/Dashboard.vue'] },
    { text: '任务书年度进度饼图', status: 'done', files: ['src/views/Dashboard.vue'] },
    { text: '2025 年度各维度得分柱状图', status: 'done', files: ['src/views/Dashboard.vue'] },
    { text: '2025 年度总评排名柱状图（含教师名）', status: 'done', files: ['src/views/Dashboard.vue'] },
    { text: '年度筛选 / 教师筛选联动', status: 'done', files: ['src/views/Dashboard.vue'] }
  ]},
  { id: 2, title: '团队成员与任务书管理', done: 7, items: [
    { text: '任务书新增 / 编辑 / 删除 / 列表查询', status: 'done', files: ['src/views/TaskBook.vue', 'src/db/index.js'] },
    { text: '任务到期日期字段 + 逾期角标（Header 黄色 Warning 徽标）', status: 'done', files: ['src/views/TaskBook.vue', 'src/layout/Layout.vue'] },
    { text: '进度条 + 按进度显示红/黄/绿颜色', status: 'done', files: ['src/views/TaskBook.vue'] },
    { text: '审批中心 / 成员变更档案（MEMBER_JOIN / MEMBER_LEAVE）', status: 'done', files: ['src/views/Approvals.vue', 'src/views/MembersLog.vue'] },
    { text: '成员变更历史永久存档查阅', status: 'done', files: ['src/views/MembersLog.vue', 'src/db/index.js'] },
    { text: 'Header 待审批角标（蓝色 Bell 徽标）', status: 'done', files: ['src/layout/Layout.vue'] },
    { text: '任务到期集中告警 ElAlert', status: 'done', files: ['src/views/TaskBook.vue'] }
  ]},
  { id: 3, title: '教师个人七维成长规划管理', done: 7, items: [
    { text: '七维 × 三年度（2024/2025/2026）行内编辑 Ctrl+Enter 保存', status: 'done', files: ['src/views/Planning.vue'] },
    { text: 'draft → pending → approved / rejected 状态机', status: 'done', files: ['src/views/Planning.vue', 'src/db/index.js'] },
    { text: '提交审核 / 撤回按钮', status: 'done', files: ['src/views/Planning.vue'] },
    { text: '两级审批（leader → admin；leader 规划直接送 admin）', status: 'done', files: ['src/views/Approvals.vue'] },
    { text: '规划审核状态筛选（draft/pending/approved/rejected）', status: 'done', files: ['src/views/Planning.vue'] },
    { text: '历年规划永久存档查阅', status: 'done', files: ['src/views/Planning.vue', 'src/db/index.js'] },
    { text: '写入考核表时自动读取规划 expectedTarget', status: 'done', files: ['src/services/perfSync.js'] }
  ]},
  { id: 4, title: '标准化年度考核管理', done: 6, items: [
    { text: '汇总视图 / 明细视图切换', status: 'done', files: ['src/views/Assessment.vue'] },
    { text: '年度 / 教师筛选', status: 'done', files: ['src/views/Assessment.vue'] },
    { text: '综合得分阶梯算法（完成率 → 个人绩效分 → 总评分）', status: 'done', files: ['src/services/perfSync.js'] },
    { text: 'Excel 台账双 Sheet 导出（汇总表 + 明细表）', status: 'done', files: ['src/views/Assessment.vue'] },
    { text: '打印 / 另存为 PDF', status: 'done', files: ['src/views/Assessment.vue'] },
    { text: '查看明细弹窗（七维度 + 双绩效分 + 总评分）', status: 'done', files: ['src/views/Assessment.vue'] }
  ]},
  { id: 5, title: '综合数据处理中心', done: 7, items: [
    { text: 'Excel 导入 / 导出（考核表 / 任务书 / 规划）', status: 'done', files: ['src/views/DataManager.vue'] },
    { text: 'JSON 全量导入 / 导出', status: 'done', files: ['src/views/DataManager.vue'] },
    { text: '一键全量重置', status: 'done', files: ['src/views/DataManager.vue'] },
    { text: '手动备份 / 立即备份', status: 'done', files: ['src/views/AdminSettings.vue', 'src/db/index.js'] },
    { text: '自动备份定时（1h / 6h / 24h / 168h 可选）', status: 'done', files: ['src/views/AdminSettings.vue'] },
    { text: '历史备份版本恢复 / 删除', status: 'done', files: ['src/views/AdminSettings.vue'] },
    { text: '首页统计卡实时刷新（20 教师 / 28 任务书 / 280 考核记录）', status: 'done', files: ['src/views/DataManager.vue', 'src/views/Dashboard.vue'] }
  ]},
  { id: 6, title: '校内人事绩效系统数据互通', done: 8, items: [
    { text: '管理员确认工作流（上传 → 自动归类 → 批量确认 → 写入考核表）', status: 'done', files: ['src/views/PerformanceSync.vue'] },
    { text: 'DEFAULT_MAPPINGS 种子 22 种学校类别 100% 精确匹配', status: 'done', files: ['src/services/perfSync.js'] },
    { text: 'suggestDimension 三层建议（映射表精确 → 关键词 → 兜底规则）', status: 'done', files: ['src/services/perfSync.js'] },
    { text: '批量归类面板（按类别聚合一键应用全部建议）', status: 'done', files: ['src/views/PerformanceSync.vue'] },
    { text: '审批状态自动过滤（驳回/撤销/作废/退回自动排除）', status: 'done', files: ['src/services/perfSync.js'] },
    { text: '多字段回退链（工号/JGH → 姓名/teachers 表匹配；类别/分类/类型 → 项目类别）', status: 'done', files: ['src/services/perfSync.js'] },
    { text: '七维度聚合写入 assessments（按 教师+年度+维度 汇总）', status: 'done', files: ['src/services/perfSync.js'] },
    { text: '批次管理（importBatches 表 + 历史批次查阅）', status: 'done', files: ['src/views/PerformanceSync.vue', 'src/db/index.js'] }
  ]},
  { id: 7, title: '权限与运维配置模块', done: 9, items: [
    { text: '登录页（admin/admin123 · leader/leader · member/member）', status: 'done', files: ['src/views/Login.vue', 'src/stores/auth.js'] },
    { text: '路由守卫（未登录送 Login / 角色不匹配打回 dashboard）', status: 'done', files: ['src/router/index.js'] },
    { text: '三角色菜单隔离（admin 10 菜单 / leader 7 菜单 / member 3 菜单）', status: 'done', files: ['src/layout/Layout.vue'] },
    { text: 'Header 角色 Tag + 下拉（个人信息 / 管理员设置 / 退出登录）', status: 'done', files: ['src/layout/Layout.vue'] },
    { text: '审计拦截器全链路（LOGIN / PLAN_SUBMIT / APPROVAL_APPROVE / PERF_COMMIT 等）', status: 'done', files: ['src/stores/auth.js', 'src/views/AuditLog.vue'] },
    { text: '七维度权重可视化滑块（总和必须 = 100，自动校验）', status: 'done', files: ['src/views/AdminSettings.vue'] },
    { text: '人事绩效对接参数可视化（syncMode / serverUrl / endpoint / interval / Token 掩码存储）', status: 'done', files: ['src/views/AdminSettings.vue'] },
    { text: '自动备份开关 + 间隔选择 + 立即备份 / 恢复 / 删除', status: 'done', files: ['src/views/AdminSettings.vue'] },
    { text: '用户管理（新建 / 重置密码 / 删除，admin 专属）', status: 'done', files: ['src/views/AdminSettings.vue'] }
  ]}
]

const total = computed(() => modules.reduce((n, m) => n + m.items.length, 0))
const done = computed(() => modules.reduce((n, m) => n + m.items.filter(i => i.status === 'done').length, 0))
const partial = computed(() => modules.reduce((n, m) => n + m.items.filter(i => i.status === 'partial').length, 0))
const missing = computed(() => modules.reduce((n, m) => n + m.items.filter(i => i.status === 'missing').length, 0))
const coverage = computed(() => Math.round((done.value / total.value) * 100))
const statColor = computed(() => coverage.value >= 90 ? 'success' : coverage.value >= 70 ? 'warning' : 'danger')

function statusType(s) { return { done: 'success', partial: 'warning', missing: 'danger' }[s] || 'info' }

const GITHUB_BASE = 'https://github.com/cao-lg/team-sxy/blob/main'

function openFile(path) {
  // 生产环境：GitHub 链接在新 tab 打开
  // 本地开发：file:///workspace/ 协议让 IDE 能点
  const isProd = location.host.includes('pages.dev') || location.host.includes('github.io')
  const url = isProd ? `${GITHUB_BASE}/${path}` : `file:///workspace/${path}`
  window.open(url, '_blank', 'noopener')
}
</script>

<style scoped>
.page { padding: 12px 20px 40px; background: #fff; }
.top-bar { display: flex; align-items: center; justify-content: space-between; padding: 14px 18px; background: linear-gradient(90deg, #eff6ff, #fff); border: 1px solid #e0e7ff; border-radius: 8px; margin-bottom: 18px; }
.top-left { display: flex; align-items: center; gap: 12px; }
.title { font-size: 16px; font-weight: 700; color: #1e3a8a; }
.sub { font-size: 12px; color: #6b7280; margin-top: 2px; }
.top-right { display: flex; gap: 8px; align-items: center; }

.mod-card { margin-bottom: 18px; border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden; }
.mod-head { display: flex; align-items: center; gap: 12px; padding: 10px 16px; background: #1e3a8a; color: #fff; }
.mod-id { font-size: 12px; opacity: 0.85; }
.mod-title { font-size: 14px; font-weight: 600; }
.mod-cover { margin-left: auto; font-size: 12px; opacity: 0.9; }

.item-note { font-size: 11.5px; color: #6b7280; margin-top: 2px; }
</style>
