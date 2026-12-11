<template>
  <div class="report-wrap">
    <div class="report-header">
      <div class="header-left">
        <el-icon :size="22" color="#1e3a8a"><InfoFilled /></el-icon>
        <div class="header-text">
          <div class="title">系统功能自查报告 V3</div>
          <div class="subtitle">按 7 大需求模块 × 50 子项对照实现，每条需求附 GitHub 源码跳转（IDE 点击直开本地文件）</div>
        </div>
      </div>
      <div class="header-right">
        <el-button-group>
          <el-button :icon="Download" href="data:text/html;charset=utf-8,{{ encoded }}" download="系统功能自查报告.html">下载 HTML</el-button>
          <el-button :icon="View" type="primary" target="_blank" href="https://github.com/cao-lg/team-sxy">GitHub 仓库</el-button>
        </el-button-group>
      </div>
    </div>

    <!-- 直接渲染报告 HTML（所有 file:// 已预先替换为 GitHub 链接） -->
    <div class="report-content" v-html="reportHtml" />
  </div>
</template>

<script setup>
import { computed } from 'vue'
import { InfoFilled, Download, View } from '@element-plus/icons-vue'
import reportSrc from '@/assets/self-check-report.html?raw'

const reportHtml = reportSrc

// 让 <a target="_blank"> 更友好
const encoded = encodeURIComponent(reportHtml)
</script>

<style scoped>
.report-wrap {
  height: calc(100vh - 100px);
  overflow-y: auto;
  background: #fff;
  padding: 0;
  margin: -12px;
}
.report-header {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 20px;
  background: #fff;
  border-bottom: 1px solid #e5e7eb;
}
.header-left { display: flex; align-items: center; gap: 12px; }
.header-text .title { font-size: 16px; font-weight: 600; color: #111827; }
.header-text .subtitle { font-size: 12px; color: #6b7280; margin-top: 2px; }

/* 继承报告里的样式（报告里的 @page/body 需要在 scoped 下重新挂到 .report-content） */
.report-content {
  font-family: "Microsoft YaHei", "PingFang SC", "SimSun", serif;
  font-size: 13px;
  line-height: 1.8;
  color: #1a1a1a;
  padding: 24px 36px;
  max-width: 1000px;
  margin: 0 auto;
}
.report-content :deep(h1) { text-align: center; font-size: 22px; font-weight: 700; margin: 0 0 6px; color: #1e3a8a; }
.report-content :deep(h2) { font-size: 15px; font-weight: 700; color: #1e3a8a; border-left: 5px solid #1e3a8a; padding-left: 10px; margin: 24px 0 10px; }
.report-content :deep(h3) { font-size: 13px; font-weight: 700; color: #374151; margin: 16px 0 6px; }
.report-content :deep(.subtitle) { text-align: center; color: #6b7280; font-size: 12px; border-bottom: 2px solid #1e3a8a; padding-bottom: 10px; margin-bottom: 18px; }
.report-content :deep(.meta) { display: flex; flex-wrap: wrap; gap: 14px; font-size: 11.5px; color: #6b7280; background: #f9fafb; border: 1px solid #e5e7eb; padding: 10px 14px; border-radius: 6px; margin-bottom: 16px; }
.report-content :deep(.meta span b) { color: #374151; }
.report-content :deep(.section-card) { background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 14px 16px; margin-bottom: 14px; }
.report-content :deep(table) { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 11.5px; }
.report-content :deep(th) { background: #f3f4f6; color: #374151; font-weight: 600; text-align: left; padding: 6px 8px; border: 1px solid #e5e7eb; font-size: 11px; }
.report-content :deep(td) { padding: 6px 8px; border: 1px solid #e5e7eb; vertical-align: top; }
.report-content :deep(code) { background: #f3f4f6; padding: 1px 5px; border-radius: 3px; font-size: 11px; color: #1e40af; }
.report-content :deep(.pass) { color: #15803d; font-weight: 600; }
.report-content :deep(.fail) { color: #b91c1c; font-weight: 600; }
.report-content :deep(.severity) { display: inline-block; padding: 1px 6px; border-radius: 4px; font-size: 10px; font-weight: 600; }
.report-content :deep(.sev-critical) { background: #fee2e2; color: #b91c1c; border: 1px solid #fca5a5; }
.report-content :deep(.sev-major)    { background: #fef9c3; color: #a16207; border: 1px solid #fde047; }
.report-content :deep(.sev-minor)    { background: #dbeafe; color: #1d4ed8; border: 1px solid #bfdbfe; }
.report-content :deep(.sev-trivial)  { background: #f3f4f6; color: #6b7280; border: 1px solid #d1d5db; }
.report-content :deep(a.jump), .report-content :deep(.jump) { color: #1e40af; text-decoration: none; border-bottom: 1px dotted #1e40af; }
.report-content :deep(a.jump:hover) { background: #dbeafe; }
.report-content :deep(.footnote) { font-size: 11px; color: #6b7280; border-top: 1px dashed #d1d5db; padding-top: 10px; margin-top: 20px; }

/* 滚动条美化 */
.report-wrap::-webkit-scrollbar { width: 10px; }
.report-wrap::-webkit-scrollbar-track { background: #f9fafb; }
.report-wrap::-webkit-scrollbar-thumb { background: #d1d5db; border-radius: 5px; }
.report-wrap::-webkit-scrollbar-thumb:hover { background: #9ca3af; }
</style>
