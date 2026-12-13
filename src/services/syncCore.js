/**
 * 云端同步纯逻辑：自然键 / 序列化 / 快照 diff。
 * 不依赖 Dexie 与浏览器 API，便于在 vite-node 中直接测试。
 *
 * 设计要点：
 * - 本地 IndexedDB 仍是唯一读写入口，云端只做"多端共享的同一份数据"。
 * - 跨设备不能用自增 id 做主键，统一改用业务自然键。
 * - 外键（teacherId / planId / batchId）在序列化时换成父记录的自然键，
 *   落地到另一台设备时再换回本机 id。
 */

export const SYNC_TABLES = [
  'users',
  'teachers',
  'taskBooks',
  'plans',
  'assessments',
  'perfRecords',
  'perfMappings',
  'perfSyncLogs',
  'importBatches',
  'pendingRecords',
  'approvals',
  'members_change_logs',
  'settings',
  'audit_logs'
]

/** 学校人事 Token 属于本机敏感配置，不进入云端。 */
export const SYNC_SKIP_SETTINGS = new Set(['api_token'])

const str = v => (v === null || v === undefined ? '' : String(v).trim())

/** 教师自然键：优先姓名（团队内唯一），没有姓名时退回工号。 */
export function teacherKey(row = {}) {
  if (str(row.name)) return str(row.name)
  if (str(row.code)) return `#${str(row.code)}`
  return ''
}

function teacherNameOf(row = {}, ctx = {}) {
  return str(row.teacherName || row._teacherName || ctx.teacherNameById?.[row.teacherId])
}

export function planKey(row = {}, ctx = {}) {
  const name = teacherNameOf(row, ctx)
  if (!name) return ''
  return `${name}|${str(row.year)}|${str(row.dimension)}`
}

export function batchKey(row = {}) {
  return `${str(row.fileName)}|${str(row.createdAt)}`
}

function approvalKey(row = {}, ctx = {}) {
  const target = str(row._targetKey)
    || str(ctx.planKeyById?.[row.targetId])
    || str(ctx.teacherKeyById?.[row.targetId])
    || str(row.targetId)
  return `${str(row.type)}|${target}|${str(row.createdAt)}`
}

function pendingKey(row = {}, ctx = {}) {
  const batch = str(row._batchKey) || str(ctx.batchKeyById?.[row.batchId])
  const identity = str(row.bizKey)
    || `${str(row.sourceRecordId) || str(row.recordId)}|${str(row.itemName)}|${str(row.rawCategory)}`
  return `${batch}|${identity}|${str(row.year)}`
}

/** 记录的自然键；空键返回 ''（该行不参与同步）。 */
export function naturalKey(table, row = {}, ctx = {}) {
  let key = ''
  switch (table) {
    case 'users': key = str(row.username); break
    case 'teachers': key = teacherKey(row); break
    case 'taskBooks': key = str(row.taskName); break
    case 'plans':
    case 'assessments': key = planKey(row, ctx); break
    case 'perfRecords': key = str(row.bizKey); break
    case 'perfMappings': key = str(row.rawValue); break
    case 'perfSyncLogs': key = `${str(row.year)}|${str(row.syncedAt)}`; break
    case 'importBatches': key = batchKey(row); break
    case 'pendingRecords': key = pendingKey(row, ctx); break
    case 'approvals': key = approvalKey(row, ctx); break
    case 'members_change_logs': key = `${str(ctx.teacherKeyById?.[row.teacherId])}|${str(row.changeType)}|${str(row.createdAt)}`; break
    case 'settings': key = str(row.key); break
    case 'audit_logs': key = `${str(row.createdAt)}|${str(row.action)}|${str(row.actor)}|${str(row.targetType)}|${str(row.targetId)}`; break
    default: key = ''
  }
  if (!key) key = row.id != null ? `id:${row.id}` : ''
  return key
}

/** 去掉本机 id，并把外键换成父记录自然键。 */
export function serializeRow(table, row = {}, ctx = {}) {
  const copy = { ...row }
  delete copy.id

  if (table === 'plans' || table === 'assessments') {
    const key = ctx.teacherKeyById?.[row.teacherId]
    if (key) copy._teacherKey = key
  } else if (table === 'approvals') {
    const key = ctx.planKeyById?.[row.targetId] || ctx.teacherKeyById?.[row.targetId]
    if (key) copy._targetKey = key
  } else if (table === 'members_change_logs') {
    const key = ctx.teacherKeyById?.[row.teacherId]
    if (key) copy._teacherKey = key
  } else if (table === 'pendingRecords') {
    const key = ctx.batchKeyById?.[row.batchId]
    if (key) copy._batchKey = key
  }
  return JSON.parse(JSON.stringify(copy))
}

/** 新建本地上下文：id → 自然键 的映射。 */
export function buildContext({ teachers = [], plans = [], batches = [] } = {}) {
  const teacherNameById = {}
  const teacherKeyById = {}
  teachers.forEach(t => {
    teacherNameById[t.id] = t.name || ''
    teacherKeyById[t.id] = teacherKey(t)
  })
  const planKeyById = {}
  plans.forEach(p => { planKeyById[p.id] = planKey(p, { teacherNameById }) })
  const batchKeyById = {}
  const batchIdByKey = {}
  batches.forEach(b => {
    const key = batchKey(b)
    batchKeyById[b.id] = key
    batchIdByKey[key] = b.id
  })
  return { teacherNameById, teacherKeyById, planKeyById, batchKeyById, batchIdByKey }
}

/** 稳定序列化：对象键排序，保证同一份数据在不同端得到相同字符串。 */
export function stableStringify(value) {
  return JSON.stringify(sortValue(value))
}

function sortValue(value) {
  if (Array.isArray(value)) return value.map(sortValue)
  if (value && typeof value === 'object') {
    const out = {}
    Object.keys(value).sort().forEach(k => { out[k] = sortValue(value[k]) })
    return out
  }
  return value
}

/**
 * 对比上次已同步快照与当前快照，产出增量操作。
 * snapshot 结构：{ [table]: { [naturalKey]: { data } } }
 */
export function diffSnapshot(prev = {}, current = {}, limit = 200) {
  const ops = []
  for (const table of SYNC_TABLES) {
    const before = prev[table] || {}
    const now = current[table] || {}
    for (const key of Object.keys(now)) {
      const beforeJson = before[key] ? stableStringify(before[key].data) : null
      const nowJson = stableStringify(now[key].data)
      if (beforeJson !== nowJson) ops.push({ table, key, deleted: false, data: now[key].data })
    }
    for (const key of Object.keys(before)) {
      if (!now[key]) ops.push({ table, key, deleted: true })
    }
  }
  return ops.slice(0, limit)
}
