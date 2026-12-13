import { defineStore } from 'pinia'
import { ref } from 'vue'
import { db, exportAllTables, restoreAllTables } from '@/db'
import { seedDatabase } from '@/db/seed'
import { repairAssessmentData } from '@/services/dataRepair'

export const useAppStore = defineStore('app', () => {
  const isDbReady = ref(false)

  async function initDatabase() {
    try {
      await seedDatabase()
      // 老版本升级后自愈重复考核行和旧年度总评；可重复执行。
      const repair = await repairAssessmentData()
      if (repair.duplicatesRemoved || repair.annualGroups) {
        console.info(`[data-repair] 年度考核校准 ${repair.annualGroups} 组，清理重复行 ${repair.duplicatesRemoved} 条`)
      }
      isDbReady.value = true
    } catch (error) {
      console.error('Database initialization failed:', error)
    }
  }

  // —— 一键备份导出：覆盖全部 14 张业务表 ——
  async function exportAllData() {
    return await exportAllTables()
  }

  // —— 一键导入：先 clear 所有表，再 bulkPut ——
  async function importAllData(data) {
    await restoreAllTables(data)
  }

  return {
    isDbReady,
    initDatabase,
    exportAllData,
    importAllData
  }
})
