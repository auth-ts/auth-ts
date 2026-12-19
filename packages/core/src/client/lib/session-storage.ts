import { encodeBase64url } from "../../shared/base64url"
import { MAX_SESSIONS } from "../../shared/session-transport"

/** Use platform-protected storage for persistent credentials. */
export interface SessionStorage {
  getItem(key: string): string | null | Promise<string | null>
  setItem(key: string, value: string): void | Promise<void>
  removeItem(key: string): void | Promise<void>
}

/** Stored session tokens, keyed by user. */
export interface StoredSessions {
  active?: string
  multiUser: boolean
  accounts: Record<string, string>
  /** Account ids, least recently active first. */
  activated: string[]
  replaced: Array<{ userId: string; token: string }>
}

/** Mutations serialize across clients sharing storage. */
export interface SessionStore {
  read(): Promise<StoredSessions>
  put(
    userId: string,
    token: string,
    multiUser: boolean,
    current: (data: StoredSessions) => boolean
  ): Promise<boolean>
  select(
    userId: string,
    token: string,
    current: (data: StoredSessions) => boolean
  ): Promise<boolean>
  remove(userId: string, token: string): Promise<void>
  forget(token: string): Promise<void>
}

const queues = new Map<string, Promise<unknown>>()

/** Keys use base64url; secure stores restrict characters. */
export function createSessionStore(
  storage: SessionStorage,
  baseURL: string,
  basePath: string
): SessionStore {
  const key = `auth-ts.sessions.${encodeBase64url(new URL(baseURL).origin + basePath)}`
  const read = async (): Promise<StoredSessions> => {
    const raw = await storage.getItem(key)
    if (raw) {
      try {
        const value: unknown = JSON.parse(raw)
        if (
          value &&
          typeof value === "object" &&
          "accounts" in value &&
          "multiUser" in value
        ) {
          const data = value as StoredSessions
          if (
            data.accounts &&
            typeof data.accounts === "object" &&
            !Array.isArray(data.accounts)
          ) {
            const accounts = Object.fromEntries(
              Object.entries(data.accounts).filter(
                ([, token]) => typeof token === "string" && token.length > 0
              )
            )
            const listed = new Set(
              Array.isArray(data.activated)
                ? data.activated.filter(
                    (id) =>
                      typeof id === "string" && Object.hasOwn(accounts, id)
                  )
                : []
            )
            return {
              accounts,
              multiUser: data.multiUser === true,
              activated: [
                ...Object.keys(accounts).filter((id) => !listed.has(id)),
                ...listed
              ],
              replaced: Array.isArray(data.replaced)
                ? data.replaced.filter(
                    (held) =>
                      typeof held?.userId === "string" &&
                      typeof held.token === "string"
                  )
                : [],
              ...(typeof data.active === "string" &&
              Object.hasOwn(accounts, data.active)
                ? { active: data.active }
                : {})
            }
          }
        }
      } catch {}
    }
    return { accounts: {}, multiUser: false, activated: [], replaced: [] }
  }
  const mutate = <T>(change: (data: StoredSessions) => T): Promise<T> => {
    const pending = (queues.get(key) ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        const data = await read()
        const result = change(data)
        if (Object.keys(data.accounts).length || data.replaced.length)
          await storage.setItem(key, JSON.stringify(data))
        else await storage.removeItem(key)
        return result
      })
    queues.set(key, pending)
    void pending
      .finally(() => {
        if (queues.get(key) === pending) queues.delete(key)
      })
      .catch(() => {})
    return pending
  }
  return {
    async read() {
      await queues.get(key)?.catch(() => {})
      return read()
    },
    put(userId, token, multiUser, current) {
      return mutate((data) => {
        if (!current(data)) return false
        const held = Object.hasOwn(data.accounts, userId)
          ? data.accounts[userId]
          : undefined
        if (held && held !== token) data.replaced.push({ userId, token: held })
        Object.defineProperty(data.accounts, userId, {
          value: token,
          enumerable: true,
          configurable: true,
          writable: true
        })
        data.active = userId
        data.multiUser = multiUser
        data.activated = [
          ...data.activated.filter((id) => id !== userId),
          userId
        ]
        for (const id of data.activated.splice(
          0,
          data.activated.length - MAX_SESSIONS
        )) {
          const dropped = data.accounts[id]
          if (dropped) data.replaced.push({ userId: id, token: dropped })
          delete data.accounts[id]
        }
        return true
      })
    },
    select(userId, token, current) {
      return mutate((data) => {
        if (!current(data) || data.accounts[userId] !== token) return false
        data.active = userId
        data.activated = [
          ...data.activated.filter((id) => id !== userId),
          userId
        ]
        return true
      })
    },
    remove(userId, token) {
      return mutate((data) => {
        if (data.accounts[userId] !== token) return
        delete data.accounts[userId]
        data.activated = data.activated.filter((id) => id !== userId)
        if (data.active === userId) {
          if (data.multiUser) data.active = Object.keys(data.accounts)[0]
          else delete data.active
        }
      })
    },
    forget(token) {
      return mutate((data) => {
        data.replaced = data.replaced.filter((held) => held.token !== token)
      })
    }
  }
}
