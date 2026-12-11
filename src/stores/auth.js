/**
 * 三角色权限控制：admin / leader / member
 * 登录凭证加密（AES 简化版）存 sessionStorage，刷新即失效
 */
import { defineStore } from 'pinia'
import { db, ROLES } from '@/db'

const SESSION_KEY = 'team_auth_session_v1'

// 简易 AES-like XOR 混淆（仅防明文，真生产请用 crypto-js + WebCrypto）
function mask(text) {
  if (!text) return ''
  const key = 'team_auth_2026_sxy'
  let out = ''
  for (let i = 0; i < text.length; i++) out += String.fromCharCode(text.charCodeAt(i) ^ key.charCodeAt(i % key.length))
  return btoa(out)
}
function unmask(cipher) {
  try {
    const key = 'team_auth_2026_sxy'
    const raw = atob(cipher || '')
    let out = ''
    for (let i = 0; i < raw.length; i++) out += String.fromCharCode(raw.charCodeAt(i) ^ key.charCodeAt(i % key.length))
    return out
  } catch { return '' }
}

// 预填充默认用户（首次启动时）
const DEFAULT_USERS = [
  { username: 'admin',   password: 'admin123', realName: '系统管理员', role: ROLES.ADMIN.key,  code: 'A001' },
  { username: 'leader',  password: 'leader',    realName: '郑延',       role: ROLES.LEADER.key, code: '10499' },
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
let auditThrottle = 0
export async function logAudit(entry) {
  const now = Date.now()
  if (now - auditThrottle < 30) return  // 防止循环风暴
  auditThrottle = now
  try {
    await _db.audit_logs.add({ ...entry, createdAt: now })
  } catch { /* schema 未就绪时静默 */ }
}
