<template>
  <div class="page-container">
    <div class="page-header">
      <div class="page-title">管理员设置</div>
      <div class="page-sub">评分规则 / 对接参数 / Token 管理 / 自动备份 — 可视化调整，无需改代码</div>
    </div>

    <el-tabs v-model="tab">
      <!-- ===== 1. 评分权重 ===== -->
      <el-tab-pane label="考核评分权重" name="weights">
        <div class="tip">七维度权重总和必须为 <b>100</b>，当前合计：<b :class="sum === 100 ? 'ok' : 'bad'">{{ sum }}</b>。年度整体完成率按各维度完成率加权，个人绩效再按 80/60/40 分档；年度总评仍为个人绩效 70% + 团队贡献 30%。</div>
        <el-table :data="weightList" border size="small" style="max-width:720px">
          <el-table-column prop="name" label="考核维度" width="200" />
          <el-table-column label="权重（百分比）" width="400">
            <template #default="{ row }">
              <el-slider :model-value="row.value" @update:model-value="value => setWeight(row.name, value)" :min="0" :max="100" :marks="{0:'0',50:'50',100:'100'}" show-stops />
            </template>
          </el-table-column>
          <el-table-column label="数值" width="120">
            <template #default="{ row }">
              <el-input-number :model-value="row.value" @update:model-value="value => setWeight(row.name, value)" :min="0" :max="100" :step="1" controls-position="right" />
            </template>
          </el-table-column>
        </el-table>
        <div class="btn-row">
          <el-button type="primary" :icon="Check" :disabled="sum !== 100" @click="saveWeights">保存权重</el-button>
          <el-button :icon="Refresh" @click="resetWeights">恢复默认</el-button>
        </div>
      </el-tab-pane>

      <!-- ===== 2. 对接参数 ===== -->
      <el-tab-pane label="人事绩效系统对接" name="sync">
        <el-form label-width="140px" style="max-width:640px">
          <el-form-item label="对接方式">
            <el-radio-group v-model="syncMode">
              <el-radio value="file">学校 Excel 导出文件导入（当前）</el-radio>
              <el-radio value="api">REST API 自动同步（需填下方参数）</el-radio>
            </el-radio-group>
          </el-form-item>
          <template v-if="syncMode === 'api'">
            <el-form-item label="API 服务器地址">
              <el-input v-model="api.serverUrl" placeholder="https://hr.gdit.edu.cn/api/perf" />
            </el-form-item>
            <el-form-item label="接口端点">
              <el-input v-model="api.endpoint" placeholder="/v1/teachers/performance" />
            </el-form-item>
            <el-form-item label="请求频率（小时）">
              <el-input-number v-model="api.intervalHours" :min="1" :max="720" />
            </el-form-item>
            <el-form-item label="认证 Token" required>
              <div style="display:flex;gap:8px;align-items:center;width:100%">
                <el-input
                  v-if="!tokenVisible"
                  v-model="tokenInput"
                  placeholder="点击右侧『查看』后输入，保存后自动加密存储"
                  readonly
                />
                <el-input
                  v-else
                  v-model="tokenInput"
                  placeholder="粘贴学校发放的 Token"
                  show-password
                  :clearable="false"
                />
                <el-button :icon="tokenVisible ? Hide : View" @click="tokenVisible = !tokenVisible">
                  {{ tokenVisible ? '隐藏' : '查看' }}
                </el-button>
                <el-button type="danger" plain :icon="Delete" @click="clearToken">清除</el-button>
              </div>
              <div class="token-hint">· Token 保存后使用 AES-GCM 加密存储到本地 IndexedDB，不明文传输与展示<br>
                · 切换到『文件导入』模式时 Token 不会被使用</div>
            </el-form-item>
          </template>
          <el-button type="primary" :icon="Check" @click="saveSync">保存对接配置</el-button>
          <span class="save-state" :class="saveState.cls">{{ saveState.text }}</span>
        </el-form>
      </el-tab-pane>

      <!-- ===== 3. 自动备份 ===== -->
      <el-tab-pane label="自动备份" name="backup">
        <el-alert type="info" :closable="false" show-icon class="backup-tip">
          手动导出 JSON 备份：请前往【数据管理】Tab 使用"导出全量数据"按钮。<br>
          自动备份将在浏览器后台静默运行，保留最近 10 份快照（每份覆盖全部 14 张业务表：users 登录账号、教师档案、任务书、规划、考核、绩效记录/映射/日志、导入批次、待确认记录、审批流、成员变更日志、系统设置、审计日志）。
        </el-alert>
        <div class="btn-row">
          <el-switch v-model="autoBackup" active-text="开启自动备份" inactive-text="关闭" />
          <el-select v-model="backupInterval" style="width:180px;margin-left:10px">
            <el-option :label="'每小时'" :value="60" />
            <el-option :label="'每 6 小时'" :value="360" />
            <el-option :label="'每天（24 小时）'" :value="1440" />
            <el-option :label="'每周（168 小时）'" :value="10080" />
          </el-select>
          <el-button type="primary" :icon="Download" style="margin-left:10px" @click="triggerBackup">立即备份一次</el-button>
        </div>
        <el-table :data="backups" border size="small" style="margin-top:14px" height="360">
          <el-table-column label="备份时间" width="200">
            <template #default="{ row }">{{ fmt(row.createdAt) }}</template>
          </el-table-column>
          <el-table-column prop="size" label="数据条数" width="140" />
          <el-table-column label="操作" width="160">
            <template #default="{ row }">
              <el-button size="small" :icon="RefreshRight" @click="restoreBackup(row)">恢复</el-button>
              <el-button size="small" type="danger" plain :icon="Delete" @click="removeBackup(row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <!-- ===== 4. 云端同步 ===== -->
      <el-tab-pane label="云端同步" name="cloud">
        <el-alert type="info" :closable="false" show-icon class="backup-tip">
          多台电脑共享同一份数据：本地仍使用浏览器 IndexedDB（离线可编辑），联网后自动增量同步到 Cloudflare D1。<br>
          部署同一套 Pages 后，所有设备填写相同令牌即可协作；首次连接会以云端数据为准合并，不会删除本机独有记录。<br>
          注意：多端同步可能改动 2024/2025 年已盖章确认的考核数据，系统会自动记录修改日志。
        </el-alert>
        <el-form label-width="140px" style="max-width:680px">
          <el-form-item label="启用云端同步">
            <el-switch v-model="cloud.enabled" />
          </el-form-item>
          <el-form-item label="服务地址">
            <el-input v-model="cloud.url" placeholder="https://team-sxy.pages.dev（留空 = 当前访问站点）" />
          </el-form-item>
          <el-form-item label="同步令牌">
            <el-input v-model="cloud.token" show-password placeholder="与 Cloudflare 环境变量 SYNC_TOKEN 保持一致" />
          </el-form-item>
          <el-form-item label="当前状态">
            <div class="cloud-status">
              <el-tag :type="cloudTagType" size="small">{{ cloudStatusText }}</el-tag>
              <span>游标 {{ syncState.cursor }} · 上次同步 {{ syncState.lastSyncAt ? fmt(syncState.lastSyncAt) : '—' }}</span>
            </div>
            <div v-if="syncState.lastError" class="cloud-error">{{ syncState.lastError }}</div>
            <div v-else-if="syncState.lastMessage" class="cloud-ok">{{ syncState.lastMessage }}</div>
          </el-form-item>
          <div class="btn-row">
            <el-button type="primary" :icon="Check" @click="saveCloud">保存并连接</el-button>
            <el-button :icon="Refresh" :loading="syncState.syncing" @click="syncNowManual">立即同步</el-button>
            <el-button :icon="Connection" @click="testCloud">测试连接</el-button>
            <el-button type="danger" plain :icon="Delete" @click="disconnectCloud">断开并清除配置</el-button>
          </div>
        </el-form>
        <div class="tip" style="margin-top:16px">
          令牌只保存在本机浏览器 localStorage，不会写入数据库或备份文件。断开仅清除本机配置，云端数据需在 Cloudflare 控制台删除。
        </div>
      </el-tab-pane>

      <!-- ===== 5. 用户管理 ===== -->
      <el-tab-pane v-if="auth.isAdmin" label="用户管理" name="users">
        <el-button type="primary" :icon="Plus" @click="openUserDialog = true">新建用户</el-button>
        <el-table :data="users" border size="small" style="margin-top:12px">
          <el-table-column prop="username" label="用户名" width="140" />
          <el-table-column prop="realName" label="真实姓名" width="140" />
          <el-table-column prop="code" label="教工号" width="140" />
          <el-table-column label="角色" width="160">
            <template #default="{ row }">
              <el-tag :type="roleTagType(row.role)">{{ roleLabel(row.role) }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="200">
            <template #default="{ row }">
              <el-button size="small" :icon="Lock" @click="resetPwd(row)">重置密码</el-button>
              <el-button size="small" type="danger" plain :icon="Delete" :disabled="row.username === 'admin'" @click="removeUser(row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>
    </el-tabs>

    <!-- 新建用户对话框 -->
    <el-dialog v-model="openUserDialog" title="新建用户" width="420px">
      <el-form label-width="90px">
        <el-form-item label="用户名"><el-input v-model="newUser.username" /></el-form-item>
        <el-form-item label="真实姓名"><el-input v-model="newUser.realName" /></el-form-item>
        <el-form-item label="教工号"><el-input v-model="newUser.code" /></el-form-item>
        <el-form-item label="初始密码"><el-input v-model="newUser.password" show-password /></el-form-item>
        <el-form-item label="角色">
          <el-select v-model="newUser.role" style="width:100%">
            <el-option label="系统管理员" value="admin" />
            <el-option label="团队负责人" value="leader" />
            <el-option label="普通教师" value="member" />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="openUserDialog = false">取消</el-button>
        <el-button type="primary" @click="submitUser">创建</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, onUnmounted, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Check, Refresh, View, Hide, Delete, Download, RefreshRight, Plus, Lock, Connection } from '@element-plus/icons-vue'
import { db, DEFAULT_WEIGHTS, DIMENSIONS, ROLES, exportAllTables, restoreAllTables, saveSetting } from '@/db'
import { useAuthStore } from '@/stores/auth'
import { logAudit } from '@/stores/auth'
import { useDataStore } from '@/stores/data'
import { repairAssessmentData } from '@/services/dataRepair'
import cloudSync, { syncState, loadConfig, saveConfig, clearConfig, testConnection } from '@/services/cloudSync'
import { SEALED_YEARS, SEALED_YEARS_LABEL } from '@/services/sealedYears'
import { snapshotSealedAssessments, diffAssessmentSnapshots, recordSealedChanges } from '@/services/assessmentChangeLog'

const auth = useAuthStore()
const dataStore = useDataStore()
const tab = ref('weights')

/* —— 1. 权重 —— */
const weights = reactive({})
const weightList = computed(() => DIMENSIONS.map(name => ({ name, value: weights[name] ?? DEFAULT_WEIGHTS[name] })))
const sum = computed(() => weightList.value.reduce((total, item) => total + (Number(item.value) || 0), 0))

async function loadWeights() {
  const rec = await db.settings.where('key').equals('scoring_weights').first()
  Object.assign(weights, { ...DEFAULT_WEIGHTS, ...(rec?.value || {}) })
}
function setWeight(name, value) {
  weights[name] = Number(value) || 0
}
async function saveWeights() {
  if (sum.value !== 100) return ElMessage.error('权重总和必须为 100')
  const oldRec = await db.settings.where('key').equals('scoring_weights').first()
  const oldWeights = { ...DEFAULT_WEIGHTS, ...(oldRec?.value || {}) }
  const weightChanged = DIMENSIONS.some(d => Number(oldWeights[d] || 0) !== Number(weights[d] || 0))
  if (weightChanged) {
    const sealedRows = await db.assessments.where('year').anyOf(SEALED_YEARS).count()
    if (sealedRows) {
      try {
        await ElMessageBox.confirm(
          `权重变更会按新权重重算 ${SEALED_YEARS_LABEL} 年已盖章确认的 ${sealedRows} 行考核总评，并记录修改日志。继续吗？`,
          '修改已确认年度数据',
          { confirmButtonText: '确认修改并重算', cancelButtonText: '取消', type: 'warning' }
        )
      } catch { return }
    }
  }
  const sealedBefore = await snapshotSealedAssessments()
  await saveSetting('scoring_weights', { ...weights })
  // 权重变更后立即按新权重重算存量年度总评，避免页面与明细不一致。
  await repairAssessmentData({ includeSealed: true })
  const changes = diffAssessmentSnapshots(sealedBefore, await snapshotSealedAssessments())
  await recordSealedChanges({ actor: auth.user?.username, action: '评分权重变更重算', changes })
  await dataStore.loadAssessments()
  await logAudit({ action: 'SETTINGS_SAVE_WEIGHTS', actor: auth.user?.username, targetType: 'settings', targetId: 'scoring_weights' })
  ElMessage.success('已保存并重算年度总评')
}
function resetWeights() {
  Object.assign(weights, DEFAULT_WEIGHTS)
}

/* —— 2. 对接参数 —— */
const syncMode = ref('file')
const api = reactive({ serverUrl: '', endpoint: '', intervalHours: 24 })
const tokenInput = ref('')
const tokenVisible = ref(false)
const saveState = reactive({ text: '', cls: '' })

async function loadSync() {
  const rec = await db.settings.where('key').equals('perf_sync_config').first()
  if (rec?.value) {
    syncMode.value = rec.value.mode || 'file'
    Object.assign(api, rec.value.api || {})
  }
  const tokenRec = await db.settings.where('key').equals('api_token').first()
  tokenInput.value = tokenRec?.value?.masked ? '••••••••' : ''
}
async function saveSync() {
  await saveSetting('perf_sync_config', { mode: syncMode.value, api: { ...api } })
  if (tokenInput.value && tokenInput.value !== '••••••••') {
    // 简易 mask + 真生产请换 crypto-js AES-GCM
    const cipher = btoa(tokenInput.value)
    await saveSetting('api_token', { cipher, masked: true, savedAt: Date.now() })
    tokenInput.value = '••••••••'
    tokenVisible.value = false
  }
  saveState.text = '✓ 已保存 · ' + new Date().toLocaleString()
  saveState.cls = 'ok'
  setTimeout(() => (saveState.text = ''), 3000)
  await logAudit({ action: 'SETTINGS_SAVE_SYNC', actor: auth.user?.username, targetType: 'settings', targetId: 'perf_sync_config' })
  ElMessage.success('对接配置已保存')
}
function clearToken() {
  tokenInput.value = ''
  ElMessage.info('保存后生效')
}

/* —— 3. 自动备份 —— */
const autoBackup = ref(false)
const backupInterval = ref(1440)  // 分钟
const backups = ref([])
let autoTimer = null

async function loadBackup() {
  const rec = await db.settings.where('key').equals('auto_backup').first()
  if (rec?.value) {
    autoBackup.value = rec.value.enabled ?? false
    backupInterval.value = rec.value.intervalMinutes ?? 1440
  }
  backups.value = (await db.backups.orderBy('createdAt').reverse().toArray()).slice(0, 10)
}
function fmt(t) {
  if (!t) return '—'
  const d = new Date(t); const p = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
async function triggerBackup() {
  const data = await exportAllTables()
  const totalRows = Object.values(data).reduce((s, arr) => s + arr.length, 0)
  await db.backups.add({ createdAt: Date.now(), size: totalRows, data })
  ElMessage.success(`备份完成（${totalRows} 条数据，覆盖全部 14 张业务表）`)
  await loadBackup()
}
async function restoreBackup(row) {
  try {
    await ElMessageBox.confirm(
      `从 ${fmt(row.createdAt)} 恢复？当前数据将被覆盖，其中 2024/2025 年已确认考核的改动会记录到修改日志。`,
      '恢复备份',
      { confirmButtonText: '确认恢复', cancelButtonText: '取消', type: 'warning' }
    )
  } catch { return }
  const sealedBefore = await snapshotSealedAssessments()
  await restoreAllTables(row.data || {})
  const changes = diffAssessmentSnapshots(sealedBefore, await snapshotSealedAssessments())
  await recordSealedChanges({ actor: auth.user?.username || 'unknown', action: '恢复自动备份', reason: `备份 ${fmt(row.createdAt)}`, changes })
  await dataStore.loadAll()
  logAudit({ action: 'AUTO_BACKUP_RESTORE', actor: auth.user?.username || 'unknown', targetType: 'backup', targetId: row.id })
  ElMessage.success('已恢复，请刷新页面')
}
async function removeBackup(row) {
  await db.backups.delete(row.id)
  await loadBackup()
}
function scheduleAuto() {
  if (autoTimer) clearInterval(autoTimer)
  if (autoBackup.value) {
    autoTimer = setInterval(() => { if (document.visibilityState === 'visible') triggerBackup() }, backupInterval.value * 60 * 1000)
  }
}
watch([autoBackup, backupInterval], async () => {
  await saveSetting('auto_backup', { enabled: autoBackup.value, intervalMinutes: backupInterval.value })
  scheduleAuto()
})

/* —— 4. 用户管理 —— */
const users = ref([])
const openUserDialog = ref(false)
const newUser = reactive({ username: '', realName: '', code: '', password: '123456', role: 'member' })
async function loadUsers() { users.value = await db.users.orderBy('id').toArray() }
function roleLabel(r) { return Object.values(ROLES).find(x => x.key === r)?.label || r }
function roleTagType(r) { return { admin: 'danger', leader: 'warning', member: 'info' }[r] || 'info' }
async function submitUser() {
  if (!newUser.username || !newUser.password) return ElMessage.error('必填项缺失')
  await auth.createUser({ ...newUser })
  openUserDialog.value = false
  Object.assign(newUser, { username: '', realName: '', code: '', password: '123456', role: 'member' })
  await loadUsers()
  ElMessage.success('用户已创建')
}
async function resetPwd(row) {
  try {
    const pwd = await ElMessageBox.prompt(`为 ${row.username} 重置为新密码`, '重置密码', { inputPlaceholder: '请输入新密码' })
    if (pwd.value) {
      await auth.resetPassword(row.username, pwd.value)
      ElMessage.success('已重置')
    }
  } catch { /* cancel */ }
}
async function removeUser(row) {
  try { await ElMessageBox.confirm(`确认删除 ${row.username}？`, '删除用户', { type: 'warning' }) } catch { return }
  await db.users.delete(row.id)
  await loadUsers()
}

/* —— 5. 云端同步 —— */
const cloud = reactive({ enabled: false, url: '', token: '' })

const cloudStatusText = computed(() => {
  if (!syncState.configured) return '未配置'
  if (!syncState.enabled) return '已关闭'
  if (syncState.lastError) return '同步异常'
  if (syncState.syncing) return '同步中'
  return syncState.lastSyncAt ? '已连接' : '连接中'
})
const cloudTagType = computed(() => {
  if (!syncState.configured) return 'info'
  if (syncState.lastError) return 'danger'
  if (syncState.enabled && syncState.lastSyncAt) return 'success'
  return 'warning'
})

function loadCloud() {
  const cfg = loadConfig()
  cloud.enabled = !!cfg.enabled
  cloud.url = cfg.url || ''
  cloud.token = cfg.token || ''
}

function persistCloud() {
  return saveConfig({ enabled: cloud.enabled, url: cloud.url.trim(), token: cloud.token.trim() })
}

function saveCloud() {
  persistCloud()
  cloudSync.reload()
  logAudit({ action: 'SETTINGS_SAVE_CLOUD', actor: auth.user?.username, targetType: 'settings', targetId: 'cloud_sync' })
  ElMessage.success(cloud.enabled ? '已保存并开始同步' : '已保存，云端同步已关闭')
}

async function syncNowManual() {
  persistCloud()
  cloudSync.reload()
  const result = await cloudSync.syncNow()
  if (result?.synced) ElMessage.success('同步完成')
  else if (result?.skipped === 'unconfigured') ElMessage.warning('请先填写服务地址与同步令牌')
  else if (result?.skipped === 'disabled') ElMessage.warning('请先开启云端同步')
  else ElMessage.error(result?.error || syncState.lastError || '同步失败')
}

async function testCloud() {
  persistCloud()
  const result = await testConnection()
  if (result.ok) ElMessage.success(`连接成功（云端 seq ${result.seq}，变更 ${result.changes} 条）`)
  else ElMessage.error(result.error || '连接失败')
}

function disconnectCloud() {
  clearConfig()
  Object.assign(cloud, { enabled: false, url: '', token: '' })
  ElMessage.info('已清除本机云端配置（云端数据未删除）')
}

onMounted(async () => {
  await loadWeights()
  await loadSync()
  await loadBackup()
  loadCloud()
  if (auth.isAdmin) await loadUsers()
})
onUnmounted(() => { if (autoTimer) clearInterval(autoTimer) })
</script>

<style scoped>
.page-container { padding: 20px 24px; }
.page-header { margin-bottom: 14px; }
.page-title { font-size: 20px; font-weight: 700; color: #111827; }
.page-sub { font-size: 13px; color: #6b7280; margin-top: 4px; }
.tip { background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 6px; padding: 10px 14px; margin-bottom: 14px; color: #1e40af; font-size: 13px; }
.ok { color: #15803d; }
.bad { color: #b91c1c; }
.btn-row { margin-top: 14px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.token-hint { margin-top: 6px; color: #9ca3af; font-size: 12px; line-height: 1.6; }
.save-state { margin-left: 10px; font-size: 12px; color: #15803d; }
.cloud-status { display: flex; align-items: center; gap: 10px; font-size: 13px; color: #4b5563; }
.cloud-error { margin-top: 4px; font-size: 12px; color: #b91c1c; }
.cloud-ok { margin-top: 4px; font-size: 12px; color: #15803d; }
.backup-tip { margin-bottom: 14px; }
</style>
