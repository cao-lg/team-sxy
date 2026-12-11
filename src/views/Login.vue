<template>
  <div class="login-wrap">
    <div class="login-card">
      <div class="login-banner">
        <el-icon size="36" color="#fff"><School /></el-icon>
        <div class="login-title">教师团队发展管理系统</div>
        <div class="login-sub">国家级职业教育教师创新团队成员考核</div>
      </div>

      <el-form :model="form" @submit.prevent="doLogin" size="large" class="login-form">
        <el-alert type="info" :closable="false" show-icon class="login-tip">
          默认账号：admin / admin123（管理员）· leader / leader（负责人）· member / member（教师）
        </el-alert>

        <el-form-item>
          <el-input v-model="form.username" placeholder="用户名" :prefix-icon="UserFilled" autocomplete="username" />
        </el-form-item>

        <el-form-item>
          <el-input v-model="form.password" placeholder="密码" type="password" show-password
            :prefix-icon="Lock" autocomplete="current-password" @keyup.enter="doLogin" />
        </el-form-item>

        <el-button type="primary" class="login-btn" :loading="loading" @click="doLogin">登 录</el-button>
      </el-form>
    </div>
  </div>
</template>

<script setup>
import { reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()
const router = useRouter()
const form = reactive({ username: '', password: '' })
const loading = ref(false)

async function doLogin() {
  if (!form.username || !form.password) return ElMessage.warning('请输入用户名和密码')
  loading.value = true
  try {
    await auth.login(form.username.trim(), form.password)
    ElMessage.success(`欢迎回来，${auth.user?.realName || auth.user?.username}`)
    const target = router.currentRoute.value.query.redirect || '/dashboard'
    router.replace(target)
  } catch (e) {
    ElMessage.error(e.message || '登录失败')
  } finally { loading.value = false }
}
</script>

<style scoped>
.login-wrap {
  height: 100vh; background: linear-gradient(135deg, #1e3a8a 0%, #0f172a 60%, #064e3b 100%);
  display: flex; align-items: center; justify-content: center;
}
.login-card { width: 420px; background: #fff; border-radius: 14px; overflow: hidden; box-shadow: 0 20px 60px rgba(0,0,0,.35); }
.login-banner {
  padding: 36px 28px 28px; text-align: center;
  background: linear-gradient(135deg, #1e3a8a, #2563eb); color: #fff;
}
.login-title { font-size: 20px; font-weight: 700; margin-top: 10px; letter-spacing: 2px; }
.login-sub { font-size: 12.5px; opacity: .85; margin-top: 6px; }
.login-form { padding: 24px 28px 28px; }
.login-tip { margin-bottom: 16px; }
.login-btn { width: 100%; letter-spacing: 4px; }
</style>
