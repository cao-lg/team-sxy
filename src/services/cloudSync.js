/**
 * 云端同步：Cloudflare Pages Functions + D1（与 pages.dev 同一平台）。
 *
 * 工作方式：
 * 1. 本地 IndexedDB 照常读写（离线可用）；
 * 2. 任意表发生写入后 2 秒防抖推增量，另有 60 秒兜底轮询；
 * 3. 首次连接拉取云端快照合并到本地，再把本地独有记录补传云端；
 * 4. 服务端按 seq 自增，最后写入者生效（last-write-wins）。
 *
 * 未配置 / 未登录 / 离线时完全静默，不影响现有单机功能。
 */
import { reactive } from 'vue'
import { db } from '@/db'
import { snapshotSealedAssessments, diffAssessmentSnapshots, recordSealedChanges } from './assessmentChangeLog'
import {
  SYNC_TABLES,
  SYNC_SKIP_SETTINGS,
  buildContext,
  naturalKey,
  serializeRow,
  diffSnapshot,
  teacherKey
} from './syncCore'

const CONFIG_KEY = 'cloud_sync_config_v1'
const STATE_KEY = 'cloud_sync_state_v1'

/**
 * 团队共享同步口令：必须与 Pages 生产环境变量 SYNC_TOKEN 一致，
 * 让没有在「管理员设置」里配置过的新设备也能自动接入同一个云端数据源。
 * 注意：它只用于团队内部访问控制，会随前端代码下发，不是保密密钥。
 */
export const DEFAULT_SYNC_TOKEN = 'sxy-team-sync-2026'
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1'])

function isLocalHost() {
  try {
    return typeof location !== 'undefined' && LOCAL_HOSTS.has(location.hostname)
  } catch { return false }
}

const DEBOUNCE_MS = 2000
const POLL_MS = 60000
const MAX_OPS = 200

export const syncState = reactive({
  enabled: false,
  configured: false,
  running: false,
  syncing: false,
  bootstrapped: false,
  cursor: 0,
  lastSyncAt: 0,
  lastError: '',
  lastMessage: ''
})

/* ---------------- 配置与游标 ---------------- */

function storage() {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

export function loadConfig() {
  const s = storage()
  let saved = {}
  if (s) {
    try { saved = JSON.parse(s.getItem(CONFIG_KEY) || '{}') || {} } catch { saved = {} }
  }
  const config = { ...saved }

  // 线上部署默认开启团队共享同步：未保存过配置的设备也能看到同一份云端数据。
  // 本地开发不默认开启，避免 5173 端口请求 /api/sync 产生噪音。
  const onDeployedOrigin = !isLocalHost()
    && typeof location !== 'undefined'
    && /^https?:$/.test(location.protocol)
  if (onDeployedOrigin) {
    if (config.enabled === undefined) config.enabled = true
    if (!String(config.token || '').trim()) config.token = DEFAULT_SYNC_TOKEN
    if (config.url === undefined) config.url = ''
  }
  return config
}

export function saveConfig(patch = {}) {
  const s = storage()
  if (!s) return { ...loadConfig(), ...patch }
  const next = { ...loadConfig(), ...patch }
  s.setItem(CONFIG_KEY, JSON.stringify(next))
  const endpointChanged = patch.url !== undefined || patch.token !== undefined
  if (endpointChanged) resetSession()
  return next
}

export function clearConfig() {
  const s = storage()
  if (s) {
    s.removeItem(CONFIG_KEY)
    s.removeItem(STATE_KEY)
  }
  resetSession()
  syncState.enabled = false
  syncState.configured = false
  syncState.lastError = ''
  syncState.lastMessage = ''
}

/** 服务地址留空时使用当前站点（Pages 同域部署）。 */
export function resolveEndpoint(config = loadConfig()) {
  const base = String(config.url || '').trim().replace(/\/+$/, '')
  if (base) return `${base}/api/sync`
  try {
    if (typeof location !== 'undefined' && /^https?:/.test(location.origin)) return `${location.origin}/api/sync`
  } catch { /* ignore */ }
  return ''
}

function loadCursor() {
  const s = storage()
  if (!s) return 0
  try {
    const raw = JSON.parse(s.getItem(STATE_KEY) || '{}') || {}
    return Number(raw.cursor) || 0
  } catch { return 0 }
}

function saveCursor(cursor) {
  const s = storage()
  if (s) s.setItem(STATE_KEY, JSON.stringify({ cursor }))
  syncState.cursor = cursor
}

/* ---------------- 会话状态 ---------------- */

let lastSynced = {}          // 已确认写入云端的快照（仅本会话内存）
let bootstrapped = false     // 本次会话是否已拉过云端快照
let suppress = 0             // 应用远端数据时忽略本地写入钩子
let scheduleTimer = null
let pollTimer = null
let inFlight = null
let hooksBound = false
let listenersBound = false

function resetSession() {
  lastSynced = {}
  bootstrapped = false
  syncState.bootstrapped = false
}

/* ---------------- 本地快照 ---------------- */

async function localContext() {
  const [teachers, plans, batches] = await Promise.all([
    db.teachers.toArray(),
    db.plans.toArray(),
    db.importBatches.toArray()
  ])
  return buildContext({ teachers, plans, batches })
}

export async function localSnapshot(ctx) {
  const context = ctx || await localContext()
  const snapshot = {}
  for (const table of SYNC_TABLES) {
    const map = {}
    const rows = await db[table].toArray()
    for (const row of rows) {
      if (table === 'settings' && SYNC_SKIP_SETTINGS.has(row.key)) continue
      const key = naturalKey(table, row, context)
      if (!key) continue
      map[key] = { data: serializeRow(table, row, context) }
    }
    snapshot[table] = map
  }
  return snapshot
}

/* ---------------- HTTP ---------------- */

function headers(config) {
  return {
    'content-type': 'application/json',
    'x-sync-token': String(config.token || '')
  }
}

async function request(config, path, init = {}) {
  const endpoint = resolveEndpoint(config)
  if (!endpoint) throw new Error('未配置云端同步地址')
  if (!config.token) throw new Error('未配置同步令牌')
  let res
  try {
    res = await fetch(`${endpoint}${path}`, { ...init, headers: { ...headers(config), ...(init.headers || {}) } })
  } catch {
    throw new Error('云端网络不可达，请检查地址或网络')
  }
  if (res.status === 401) throw new Error('同步令牌无效（与服务端 SYNC_TOKEN 不一致）')
  if (!res.ok) throw new Error(`云端返回 ${res.status}`)
  return res.json()
}

/* ---------------- 应用远端数据 ---------------- */

function plain(row) {
  const copy = { ...row }
  Object.keys(copy).forEach(k => { if (k.startsWith('_')) delete copy[k] })
  delete copy.id
  return copy
}

async function findTeacherByKey(key) {
  if (!key) return null
  if (key.startsWith('#')) return db.teachers.where('code').equals(key.slice(1)).first()
  return db.teachers.where('name').equals(key).first()
}

async function resolvePlanId(key) {
  const [name, year, dimension] = String(key || '').split('|')
  if (!name) return null
  const teacher = await db.teachers.where('name').equals(name).first()
  if (!teacher) return null
  const plan = await db.plans.where('teacherId').equals(teacher.id)
    .and(p => String(p.year) === String(year) && p.dimension === dimension)
    .first()
  return plan?.id ?? null
}

async function findLocalByKey(table, key, ctx) {
  if (table === 'users') return db.users.where('username').equals(key).first()
  if (table === 'settings') return db.settings.where('key').equals(key).first()
  if (table === 'perfRecords') return db.perfRecords.where('bizKey').equals(key).first()
  if (table === 'perfMappings') return db.perfMappings.where('rawValue').equals(key).first()
  if (table === 'teachers') return findTeacherByKey(key)
  const rows = await db[table].toArray()
  return rows.find(row => naturalKey(table, row, ctx) === key) || null
}

async function prepareRow(table, data, key, ctx) {
  const row = plain(data)
  if (table === 'settings') row.key = key
  if (table === 'users') row.username = row.username || key
  if (table === 'perfMappings') row.rawValue = row.rawValue || key
  if (table === 'taskBooks') row.taskName = row.taskName || key
  if (table === 'perfRecords') row.bizKey = row.bizKey || key
  if (table === 'plans' || table === 'assessments') {
    const teacher = await findTeacherByKey(data._teacherKey || key.split('|')[0])
    if (!teacher) return null
    row.teacherId = teacher.id
  } else if (table === 'pendingRecords') {
    const batchId = ctx.batchIdByKey[data._batchKey]
    if (!batchId) return null
    row.batchId = batchId
  } else if (table === 'approvals') {
    let targetId = null
    if (data.type === 'PLAN_REVIEW') {
      targetId = await resolvePlanId(data._targetKey)
    } else {
      const teacher = await findTeacherByKey(data._targetKey)
      targetId = teacher?.id ?? null
      if (row.data && typeof row.data === 'object' && teacher) row.data = { ...row.data, teacherId: teacher.id }
    }
    if (targetId == null) return null
    row.targetId = targetId
  } else if (table === 'members_change_logs') {
    const teacher = await findTeacherByKey(data._teacherKey)
    if (!teacher) return null
    row.teacherId = teacher.id
  }
  return row
}

async function upsertRow(table, existing, row) {
  if (existing?.id != null) {
    await db[table].update(existing.id, row)
    return existing.id
  }
  return db[table].add(row)
}

async function applyChange(change, ctx) {
  const { table, key } = change
  if (!SYNC_TABLES.includes(table) || !key) return
  if (table === 'settings' && SYNC_SKIP_SETTINGS.has(key)) return

  const existing = await findLocalByKey(table, key, ctx)
  if (change.deleted) {
    if (existing?.id != null) await db[table].delete(existing.id)
    return
  }

  const data = typeof change.data === 'string' ? JSON.parse(change.data) : (change.data || {})
  const row = await prepareRow(table, data, key, ctx)
  if (!row) return
  const id = await upsertRow(table, existing, row)

  if (table === 'teachers') {
    ctx.teacherNameById[id] = row.name || ''
    ctx.teacherKeyById[id] = teacherKey(row)
  } else if (table === 'plans') {
    ctx.planKeyById[id] = key
  } else if (table === 'importBatches') {
    ctx.batchIdByKey[key] = id
    ctx.batchKeyById[id] = key
  }
}

export async function applyRemoteChanges(changes = []) {
  if (!changes.length) return 0
  const sealedBefore = await snapshotSealedAssessments()
  const ctx = await localContext()
  const ordered = [...changes].sort((a, b) => {
    const t = SYNC_TABLES.indexOf(a.table) - SYNC_TABLES.indexOf(b.table)
    return t !== 0 ? t : Number(a.seq || 0) - Number(b.seq || 0)
  })
  suppress++
  try {
    for (const change of ordered) await applyChange(change, ctx)
  } finally {
    suppress--
  }
  const sealedChanges = diffAssessmentSnapshots(sealedBefore, await snapshotSealedAssessments())
  if (sealedChanges.length) {
    await recordSealedChanges({ actor: '云端同步', action: '云端数据覆盖考核表', reason: '其他设备同步', changes: sealedChanges })
  }
  return ordered.length
}

/* ---------------- 同步主流程 ---------------- */

async function bootstrap(config) {
  const snapshotRes = await request(config, '?bootstrap=1', { method: 'GET' })
  const changes = snapshotRes.changes || []

  if (changes.length === 0) {
    // 云端为空：把本机数据作为初始数据写入（服务端 INSERT OR IGNORE，不覆盖已有键）。
    let cursor = Number(snapshotRes.seq) || 0
    lastSynced = {}
    for (let i = 0; i < 50; i++) {
      const snapshot = await localSnapshot()
      const ops = diffSnapshot(lastSynced, snapshot, MAX_OPS)
      if (!ops.length) break
      const res = await request(config, '', { method: 'POST', body: JSON.stringify({ cursor: 0, seed: true, ops }) })
      cursor = Number(res.seq) || cursor
      for (const op of ops) {
        if (!lastSynced[op.table]) lastSynced[op.table] = {}
        lastSynced[op.table][op.key] = { data: op.data }
      }
    }
    saveCursor(cursor)
    bootstrapped = true
    syncState.bootstrapped = true
    return
  }

  // 云端已有数据：以云端为准合并到本地（不删除本地独有记录）。
  await applyRemoteChanges(changes)
  const snapshot = await localSnapshot()
  lastSynced = {}
  for (const table of SYNC_TABLES) {
    const map = {}
    for (const change of changes) {
      if (change.table !== table || change.deleted) continue
      const entry = snapshot[table]?.[change.key]
      if (entry) map[change.key] = { data: entry.data }
    }
    lastSynced[table] = map
  }
  saveCursor(Number(snapshotRes.seq) || 0)
  bootstrapped = true
  syncState.bootstrapped = true
}

async function pushOps(config, ops) {
  let cursor = syncState.cursor || 0
  let rest = ops
  while (rest.length) {
    const batch = rest.slice(0, MAX_OPS)
    rest = rest.slice(MAX_OPS)
    const res = await request(config, '', {
      method: 'POST',
      body: JSON.stringify({ cursor, ops: batch })
    })
    for (const op of batch) {
      if (!lastSynced[op.table]) lastSynced[op.table] = {}
      if (op.deleted) delete lastSynced[op.table][op.key]
      else lastSynced[op.table][op.key] = { data: op.data }
    }
    cursor = Number(res.seq) || cursor
    saveCursor(cursor)
    if ((res.changes || []).length) await applyRemoteChanges(res.changes)
  }
}

async function doSync() {
  const config = loadConfig()
  if (!config.enabled) return { skipped: 'disabled' }
  const endpoint = resolveEndpoint(config)
  if (!endpoint || !config.token) return { skipped: 'unconfigured' }

  syncState.syncing = true
  syncState.lastError = ''
  try {
    if (!bootstrapped) await bootstrap(config)
    // 单次最多推 MAX_OPS 条；批量校准/导入可能一次产生上千条变更，
    // 必须循环到没有差异为止，否则剩余变更要等下一轮轮询（60 秒）才会上云。
    let total = 0
    for (let round = 0; round < 50; round++) {
      const snapshot = await localSnapshot()
      const ops = diffSnapshot(lastSynced, snapshot, MAX_OPS)
      if (!ops.length) break
      await pushOps(config, ops)
      total += ops.length
    }
    if (total === 0) {
      // 没有本地变更时也拉一次增量，保证多端实时性。
      const res = await request(config, `?cursor=${syncState.cursor || 0}`, { method: 'GET' })
      if ((res.changes || []).length) await applyRemoteChanges(res.changes)
      saveCursor(Number(res.seq) || syncState.cursor || 0)
    }
    syncState.lastSyncAt = Date.now()
    syncState.lastMessage = `已同步 ${total} 条本地变更`
    return { synced: true, ops: total }
  } catch (error) {
    syncState.lastError = error.message || '同步失败'
    return { synced: false, error: syncState.lastError }
  } finally {
    syncState.syncing = false
  }
}

export function syncNow() {
  if (inFlight) return inFlight
  inFlight = doSync().finally(() => { inFlight = null })
  return inFlight
}

function schedule() {
  if (!running || suppress > 0) return
  if (scheduleTimer) clearTimeout(scheduleTimer)
  scheduleTimer = setTimeout(() => { scheduleTimer = null; syncNow() }, DEBOUNCE_MS)
}

let running = false

function bindHooks() {
  if (hooksBound) return
  hooksBound = true
  for (const table of SYNC_TABLES) {
    const t = db[table]
    if (!t?.hook) continue
    t.hook('creating', () => { schedule() })
    t.hook('updating', () => { schedule() })
    t.hook('deleting', () => { schedule() })
  }
}

function bindListeners() {
  if (listenersBound || typeof window === 'undefined') return
  listenersBound = true
  window.addEventListener('online', () => { schedule() })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') schedule()
  })
}

export function start() {
  const config = loadConfig()
  syncState.configured = !!(resolveEndpoint(config) && config.token)
  syncState.enabled = !!config.enabled
  if (!config.enabled || !syncState.configured) return
  if (running) return
  running = true
  syncState.running = true
  bindHooks()
  bindListeners()
  if (!pollTimer) pollTimer = setInterval(() => syncNow(), POLL_MS)
  syncNow()
}

export function stop() {
  running = false
  syncState.running = false
  if (scheduleTimer) { clearTimeout(scheduleTimer); scheduleTimer = null }
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
}

/** 配置变更后重启会话：地址/令牌变化会清空本会话的已同步快照。 */
export function reload() {
  stop()
  resetSession()
  syncState.enabled = !!loadConfig().enabled
  start()
}

/** 供设置页展示：测试连接（只用 GET bootstrap 拉一页元信息）。 */
export async function testConnection() {
  const config = loadConfig()
  try {
    const res = await request(config, '?cursor=0', { method: 'GET' })
    return { ok: true, seq: Number(res.seq) || 0, changes: (res.changes || []).length }
  } catch (error) {
    return { ok: false, error: error.message }
  }
}

export default {
  syncState,
  loadConfig,
  saveConfig,
  clearConfig,
  resolveEndpoint,
  start,
  stop,
  reload,
  syncNow,
  testConnection,
  localSnapshot,
  applyRemoteChanges
}
