/**
 * 三角色权限控制：admin / leader / member
 * 登录凭证加密（AES 简化版）存 sessionStorage，刷新即失效
 */
import { defineStore } from 'pinia'
import { db, ROLES } from '@/db'

const SESSION_KEY = 'team_auth_session_v2'

// 简易 AES-like XOR 混淆（仅防明文，真生产请用 crypto-js + WebCrypto）
// 修复：btoa/atob 只支持 Latin1，中文 charCode 可能 >255 → 用 TextEncoder/Decoder 桥接 UTF-8
const __KEY = 'team_auth_2026_sxy'

function mask(text) {
  if (!text) return ''
  // 先把字符串转 UTF-8 字节数组（保证都是 0-255）
  const bytes = new TextEncoder().encode(String(text))
  const len = bytes.length
  const out = new Uint8Array(len)
  for (let i = 0; i < len; i++) {
    out[i] = bytes[i] ^ __KEY.charCodeAt(i % __KEY.length)
  }
  // Uint8Array 转 Latin1 字符串 → btoa
  let str = ''
  for (let i = 0; i < len; i++) str += String.fromCharCode(out[i])
  return btoa(str)
}
function unmask(cipher) {
  try {
    if (!cipher) return ''
    const raw = atob(cipher)
    const len = raw.length
    const xored = new Uint8Array(len)
    for (let i = 0; i < len; i++) xored[i] = raw.charCodeAt(i) & 0xff
    const out = new Uint8Array(len)
    for (let i = 0; i < len; i++) out[i] = xored[i] ^ __KEY.charCodeAt(i % __KEY.length)
    return new TextDecoder().decode(out)
  } catch { return '' }
}

// 也 export 出来（供测试 / 其他模块复用）
export { mask, unmask }

// 预填充默认用户（首次启动时）
const DEFAULT_USERS = [
  { username: 'admin',   password: 'admin123', realName: '系统管理员', role: ROLES.ADMIN.key,  code: 'A001' },
  { username: 'leader',  password: 'leader',    realName: '郑延',       role: ROLES.LEADER.key, code: '12210' },
  { username: 'member',  password: 'member',    realName: '赵莉',       role: ROLES.MEMBER.key, code: '10431' }
]

export const useAuthStore = defineStore('auth', {
  state: () => ({
    user: null,            // { id, username, realName, role, code }
    initialized: false,
    initializedPromise: null,
    isDbReady: false
  }),

  getters: {
    isLoggedIn: s => !!s.user,
    role: s => s.user?.role || 'member',
    isAdmin: s => s.user?.role === ROLES.ADMIN.key,
    isLeader: s => s.user?.role === ROLES.LEADER.key,
    can: s => roles => {
      if (!roles?.length) return true
      return roles.includes(s.user?.role)
    }
  },

  actions: {
    async initUsers() {
      if (this.initialized) return
      if (this.initializedPromise) return this.initializedPromise
      this.initializedPromise = (async () => {
        const count = await db.users.count()
        if (count === 0) {
          await db.users.bulkPut(DEFAULT_USERS.map(u => ({
            username: u.username,
            password: mask(u.password),
            realName: u.realName,
            role: u.role,
            code: u.code,
            createdAt: Date.now()
          })))
        } else {
          // 历史版本 leader 工号误写为 10499；仅校正仍未修改过的旧数据。
          const leader = await db.users.where('username').equals('leader').first()
          if (leader && leader.code === '10499') {
            await db.users.update(leader.id, { code: '12210' })
          }
        }
        this.initialized = true
      })()
      return this.initializedPromise
    },

    async bootstrap() {
      await this.initUsers()
      const cached = sessionStorage.getItem(SESSION_KEY)
      if (cached) {
        const decrypted = unmask(cached)
        try { this.user = JSON.parse(decrypted) } catch { this.user = null }
      }
      this.isDbReady = true
    },

    async login(username, password) {
      await this.initUsers()
      const records = await db.users.where('username').equals(username).toArray()
      if (!records.length) throw new Error('用户不存在')
      const rec = records[0]
      const stored = unmask(rec.password)
      if (stored !== password) throw new Error('密码错误')
      this.user = { id: rec.id, username: rec.username, realName: rec.realName, role: rec.role, code: rec.code }
      sessionStorage.setItem(SESSION_KEY, mask(JSON.stringify(this.user)))
      await logAudit({ action: 'LOGIN', actor: username, targetType: 'user', targetId: rec.id })
      return this.user
    },

    async logout() {
      if (this.user) {
        await logAudit({ action: 'LOGOUT', actor: this.user.username, targetType: 'user', targetId: this.user.id })
      }
      this.user = null
      sessionStorage.removeItem(SESSION_KEY)
    },

    async createUser(payload) {
      await db.users.add({
        ...payload,
        password: mask(payload.password || '123456'),
        createdAt: Date.now()
      })
      await logAudit({ action: 'USER_CREATE', actor: this.user?.username, targetType: 'user', targetId: payload.username })
    },

    async resetPassword(username, newPassword) {
      const rec = await db.users.where('username').equals(username).first()
      if (!rec) throw new Error('用户不存在')
      await db.users.update(rec.id, { password: mask(newPassword) })
      await logAudit({ action: 'USER_RESET_PWD', actor: this.user?.username, targetType: 'user', targetId: username })
    }
  }
})

// 审计日志（从 store 拆出，模块级单例）
import { db as _db } from '@/db'
let lastAuditAt = 0
export async function logAudit(entry) {
  const now = Date.now()
  // 仅拦截同一事件循环内的完全重复调用，不能按 30ms 丢弃后续关键操作审计。
  const fingerprint = `${entry.action}|${entry.actor}|${entry.targetType}|${entry.targetId}|${entry.detail || ''}`
  if (lastAuditAt && now - lastAuditAt < 5) {
    const last = globalThis.__lastAuditFingerprint
    if (last === fingerprint) return
  }
  lastAuditAt = now
  globalThis.__lastAuditFingerprint = fingerprint
  try {
    await _db.audit_logs.add({ ...entry, createdAt: now })
  } catch { /* schema 未就绪时静默 */ }
}
