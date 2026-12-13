<template>
  <router-view />
</template>

<script setup>
import { onMounted, watch } from 'vue'
import { useAppStore } from '@/stores/app'
import { useAuthStore } from '@/stores/auth'
import cloudSync from '@/services/cloudSync'

const appStore = useAppStore()
const auth = useAuthStore()

onMounted(async () => {
  await appStore.initDatabase()
  await auth.bootstrap()
  if (auth.isLoggedIn) cloudSync.start()
})

// 登录后开启云端同步，退出登录立即停止（未配置时 start 内部直接返回）。
watch(() => auth.isLoggedIn, loggedIn => {
  if (loggedIn) cloudSync.start()
  else cloudSync.stop()
})
</script>
