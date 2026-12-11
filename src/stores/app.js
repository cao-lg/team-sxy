import { defineStore } from 'pinia'
import { ref } from 'vue'
import { db, exportAllTables, restoreAllTables } from '@/db'
import { seedDatabase } from '@/db/seed'

export const useAppStore = defineStore('app', () => {
  const isDbReady = ref(false)

  async function initDatabase() {
    try {
      await seedDatabase()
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
