/**
 * Cloudflare Pages Function: /api/sync
 * 绑定 D1（变量名 DB）后即可工作。
 *
 * 协议：
 *   GET  /api/sync?bootstrap=1        全量快照（含墓碑，便于新设备清理本地默认数据）
 *   GET  /api/sync?cursor=N           增量：seq > N 的全部变更（含删除墓碑）
 *   POST /api/sync { cursor, ops, seed }
 *        ops: [{ table, key, deleted, data }]
 *        返回 { seq, changes } —— 其他端自 cursor 之后的变更
 *        seed=true 时使用 INSERT OR IGNORE，先到先得，不覆盖已有键。
 *
 * 鉴权：请求头 x-sync-token 必须等于环境变量 SYNC_TOKEN。
 */

const ALLOWED_TABLES = new Set([
  'users', 'teachers', 'taskBooks', 'plans', 'assessments',
  'perfRecords', 'perfMappings', 'perfSyncLogs', 'importBatches',
  'pendingRecords', 'approvals', 'members_change_logs', 'settings', 'audit_logs'
])

const MAX_OPS = 500

/** 已废弃的自然键：任务书改名迁移期间，旧客户端若再次写入旧键，
 *  统一按删除处理，避免云端被旧版本重新写回。 */
const RETIRED_KEYS = new Set(['taskBooks\u0000特色创新及成果推广'])

/** 任务书独有成员：旧版本客户端启动时会按旧名单删除他们，
 *  迁移期内忽略这些教师的删除操作，避免云端档案被旧版本清掉。 */
const PROTECTED_TEACHERS = new Set([
  '陈洁玲', '徐庆佳', '林良彬', '王建林', '徐婷婷', '张丹', '骆建彬', '叶志祥'
])
const PROTECTED_TEACHER_UNTIL = Date.parse('2027-06-30T00:00:00Z')

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store'
    }
  })
}

/**
 * 同步口令：优先读 Pages 环境变量 SYNC_TOKEN（生产已配置为加密变量）；
 * 未配置时回退到 D1 meta.auth_token，仅用于应急。
 */
async function expectedToken(env) {
  const fromEnv = String(env.SYNC_TOKEN || '')
  if (fromEnv) return fromEnv
  const row = await env.DB.prepare("SELECT value FROM meta WHERE key = 'auth_token'").first()
  return row ? String(row.value || '') : ''
}

async function tokenOk(request, env) {
  const got = String(request.headers.get('x-sync-token') || '')
  const expected = await expectedToken(env)
  if (!expected) return false
  if (got.length !== expected.length) return false
  let diff = 0
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ expected.charCodeAt(i)
  return diff === 0
}

async function currentSeq(env) {
  const row = await env.DB.prepare('SELECT value FROM meta WHERE key = ?').bind('seq').first()
  return Number(row?.value || 0)
}

function toChange(row) {
  let data = null
  if (row.data) {
    try { data = JSON.parse(row.data) } catch { data = null }
  }
  return {
    table: row.table_name,
    key: row.record_key,
    deleted: Number(row.deleted) ? 1 : 0,
    data,
    seq: Number(row.seq),
    updatedAt: Number(row.updated_at)
  }
}

function validOp(op) {
  return !!op
    && ALLOWED_TABLES.has(op.table)
    && typeof op.key === 'string'
    && op.key.length > 0
    && op.key.length <= 512
}

export async function onRequestGet({ request, env }) {
  if (!(await tokenOk(request, env))) return json({ error: 'unauthorized' }, 401)

  const url = new URL(request.url)
  const bootstrap = url.searchParams.get('bootstrap') === '1'
  const cursor = Math.max(0, Number(url.searchParams.get('cursor') || 0) || 0)

  // bootstrap 也返回墓碑：新设备本地可能先 seed 了默认数据，
  // 需要靠墓碑清掉云端已删除/改名的旧自然键。
  const sql = bootstrap
    ? 'SELECT table_name, record_key, data, deleted, seq, updated_at FROM records ORDER BY seq LIMIT 5000'
    : 'SELECT table_name, record_key, data, deleted, seq, updated_at FROM records WHERE seq > ? ORDER BY seq LIMIT 5000'

  const stmt = bootstrap ? env.DB.prepare(sql) : env.DB.prepare(sql).bind(cursor)
  const { results } = await stmt.all()

  return json({ seq: await currentSeq(env), changes: (results || []).map(toChange) })
}

export async function onRequestPost({ request, env }) {
  if (!(await tokenOk(request, env))) return json({ error: 'unauthorized' }, 401)

  const body = await request.json().catch(() => null)
  if (!body || !Array.isArray(body.ops)) return json({ error: 'bad_request' }, 400)

  const cursor = Math.max(0, Number(body.cursor || 0) || 0)
  const seed = body.seed === true
  const ops = body.ops
    .filter(validOp)
    .filter(op => !(
      op.table === 'teachers'
      && op.deleted
      && Date.now() < PROTECTED_TEACHER_UNTIL
      && PROTECTED_TEACHERS.has(op.key)
    ))
    .slice(0, MAX_OPS)
    .map(op => (
      RETIRED_KEYS.has(`${op.table}\u0000${op.key}`)
        ? { ...op, deleted: 1, data: null }
        : op
    ))

  if (ops.length) {
    // UPDATE + SELECT 放在同一 batch 中，拿到本批次占用的 seq 区间。
    const allocated = await env.DB.batch([
      env.DB.prepare("UPDATE meta SET value = value + ? WHERE key = 'seq'").bind(ops.length),
      env.DB.prepare("SELECT value FROM meta WHERE key = 'seq'")
    ])
    const end = Number(allocated[1]?.results?.[0]?.value || 0)
    const start = end - ops.length + 1
    const now = Date.now()

    const stmts = ops.map((op, index) => {
      const data = op.deleted ? null : JSON.stringify(op.data ?? {})
      const seq = start + index
      if (seed) {
        return env.DB
          .prepare('INSERT INTO records (table_name, record_key, data, deleted, seq, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(table_name, record_key) DO NOTHING')
          .bind(op.table, op.key, data, op.deleted ? 1 : 0, seq, now)
      }
      return env.DB
        .prepare('INSERT INTO records (table_name, record_key, data, deleted, seq, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(table_name, record_key) DO UPDATE SET data = excluded.data, deleted = excluded.deleted, seq = excluded.seq, updated_at = excluded.updated_at')
        .bind(op.table, op.key, data, op.deleted ? 1 : 0, seq, now)
    })
    await env.DB.batch(stmts)
  }

  const seq = await currentSeq(env)
  if (seed) return json({ seq, changes: [] })

  const echoed = new Set(ops.map(op => `${op.table}\u0000${op.key}`))
  const { results } = await env.DB
    .prepare('SELECT table_name, record_key, data, deleted, seq, updated_at FROM records WHERE seq > ? ORDER BY seq LIMIT 5000')
    .bind(cursor)
    .all()

  const changes = (results || [])
    .map(toChange)
    .filter(change => !echoed.has(`${change.table}\u0000${change.key}`))

  return json({ seq, changes })
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'content-type,x-sync-token',
      'access-control-allow-methods': 'GET,POST,OPTIONS'
    }
  })
}
