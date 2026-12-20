import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthClient } from "../../src/client/core/create-auth-client"
import { createAuthClient } from "../../src/client/core/create-auth-client"
import type { SessionStorage } from "../../src/client/lib/session-storage"
import { createSessionStore } from "../../src/client/lib/session-storage"
import type { AuthOptions } from "../../src/core/auth-options"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import {
  MAX_SESSION_ID_LENGTH,
  MAX_SESSIONS,
  MAX_SESSIONS_LENGTH,
  SESSIONS_HEADER
} from "../../src/shared/session-transport"
import { createTestServer } from "../helpers/create-test-server"
import { action, errorCodeOf } from "../helpers/request"
import { required } from "../helpers/required"

const origin = "https://app.example.com"

const actionOf = (init?: RequestInit) =>
  (JSON.parse(String(init?.body)) as { action: string }).action

async function nativeApp(options: Partial<AuthOptions> = {}) {
  const context = await createTestServer({
    guest: true,
    multiUser: true,
    ...options
  })
  const lists: string[] = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const incoming = new Request(String(url), init)
    if (actionOf(init) === "get_users")
      lists.push(incoming.headers.get(SESSIONS_HEADER) ?? "")
    return context.auth.handler(incoming)
  })
  const items = new Map<string, string>()
  const sessionStorage: SessionStorage = {
    getItem: async (key) => items.get(key) ?? null,
    setItem: async (key, value) => {
      items.set(key, value)
    },
    removeItem: async (key) => {
      items.delete(key)
    }
  }
  const start = () => createAuthClient({ baseURL: origin, sessionStorage })
  const signIn = async (client: AuthClient, email: string) => {
    await client.sendSignInCode({ email })
    const result = await client.signInWithCode({
      code: required(context.sentCodes.at(-1), "code").code
    })
    if (!("user" in result)) throw new Error("No sign-in")
    return result.user.id
  }
  const signInMany = async (client: AuthClient, count: number) => {
    const ids: string[] = []
    for (let index = 0; index < count; index++)
      ids.push(await signIn(client, `user${index}@example.com`))
    return ids
  }
  const end = (userId: string) =>
    context.db.delete({ table: "sessions", where: { userId: { eq: userId } } })
  // Storage written before the cap
  const plant = async (email: string) => {
    const other = new Map<string, string>()
    const userId = await signIn(
      createAuthClient({
        baseURL: origin,
        sessionStorage: {
          getItem: async (key) => other.get(key) ?? null,
          setItem: async (key, value) => {
            other.set(key, value)
          },
          removeItem: async (key) => {
            other.delete(key)
          }
        }
      }),
      email
    )
    const [key, raw] = required([...items].at(0), "stored sessions")
    const data = JSON.parse(raw)
    data.accounts[userId] = JSON.parse(
      required(other.get(key), "planted")
    ).accounts[userId]
    items.set(key, JSON.stringify(data))
    return userId
  }
  const stored = async () =>
    Object.keys(
      (await createSessionStore(sessionStorage, origin, "/api/auth").read())
        .accounts
    ).sort()

  return { context, lists, start, signIn, signInMany, plant, end, stored }
}

const ids = (users: Array<{ id: string }>) => users.map(({ id }) => id).sort()

const sizes = (lists: string[]) => lists.map((list) => list.split(",").length)

const guests = (context: { db: { users(): Array<{ type: string }> } }) =>
  context.db.users().filter(({ type }) => type === "guest")

function sessionIds(padding: (index: number) => string) {
  let next = 0
  return (table: string) => {
    if (table !== "sessions") return crypto.randomUUID()
    const index = next++
    return `s${String(index).padStart(3, "0")},${padding(index)}`
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe("native listUsers after the active account ended", () => {
  it("lists the live account on the first call after a restart", async () => {
    const { start, signIn, end, stored } = await nativeApp()
    const client = start()
    const ada = await signIn(client, "ada@example.com")
    const bob = await signIn(client, "bob@example.com")
    await end(bob)

    expect(ids(await start().listUsers())).toEqual([ada])
    expect(await stored()).toEqual([ada])
  })

  it("lists the live account on the first call of a running client", async () => {
    const { start, signIn, end, stored } = await nativeApp()
    const client = start()
    const ada = await signIn(client, "ada@example.com")
    const bob = await signIn(client, "bob@example.com")
    await end(bob)

    expect(ids(await client.listUsers())).toEqual([ada])
    expect(await stored()).toEqual([ada])
  })

  it("still refuses a running client's update after the fallback", async () => {
    const { context, start, signIn, end } = await nativeApp()
    const client = start()
    const ada = await signIn(client, "ada@example.com")
    const bob = await signIn(client, "bob@example.com")
    await end(bob)

    await expect(client.updateUser({ name: "Bob" })).rejects.toMatchObject({
      errorCode: "user_mismatch",
      status: 403
    })
    expect(context.db.users().find(({ id }) => id === ada)?.name).toBeNull()
  })
})

describe("native guest sign-in beside a parked account", () => {
  it("refuses while the client still holds the ended account's token", async () => {
    const { context, start, signIn, end, stored } = await nativeApp()
    const client = start()
    const ada = await signIn(client, "ada@example.com")
    const bob = await signIn(client, "bob@example.com")
    await end(bob)

    await expect(client.signInAsGuest()).rejects.toMatchObject({
      errorCode: "guest_requires_sign_out"
    })
    expect(guests(context)).toHaveLength(0)
    expect(ids(await client.listUsers())).toEqual([ada])
    expect(await stored()).toEqual([ada])
  })

  it("signs in once every stored account has ended", async () => {
    const { context, start, signIn, end } = await nativeApp()
    const client = start()
    await end(await signIn(client, "ada@example.com"))
    await end(await signIn(client, "bob@example.com"))

    const guest = await client.signInAsGuest()

    expect(guests(context)).toHaveLength(1)
    expect(ids(await client.listUsers())).toEqual([guest.user.id])
  })
})

describe("native listUsers batches", { timeout: 30_000 }, () => {
  it(`sends ${MAX_SESSIONS} credentials in one request`, async () => {
    const { lists, start, signInMany } = await nativeApp()
    const client = start()
    const users = await signInMany(client, MAX_SESSIONS)

    expect(ids(await client.listUsers())).toEqual([...users].sort())
    expect(sizes(lists)).toEqual([MAX_SESSIONS])
  })

  it(`splits ${MAX_SESSIONS + 1} credentials and removes an ended one`, async () => {
    const { lists, start, signInMany, plant, end, stored } = await nativeApp()
    const client = start()
    const users = await signInMany(client, MAX_SESSIONS)
    users.push(await plant("planted@example.com"))

    expect(ids(await client.listUsers())).toEqual([...users].sort())
    expect(sizes(lists)).toEqual([MAX_SESSIONS, 1])

    const parked = required(users[0], "parked")
    await end(parked)
    const live = users.filter((id) => id !== parked).sort()

    expect(ids(await client.listUsers())).toEqual(live)
    expect(await stored()).toEqual(live)
    expect(sizes(lists.slice(2))).toEqual([MAX_SESSIONS, 1])
  })

  it.each([
    [7, [7, 1]],
    [8, [6, 2]]
  ])(
    "fits credentials with a seventh padded by %i as %j",
    async (seventh, expected) => {
      let next = 0
      const { lists, start, signInMany } = await nativeApp({
        generateId: (table) => {
          if (table !== "sessions") return crypto.randomUUID()
          const index = next++
          return index === 6
            ? `${index}${"€".repeat(111)}${"x".repeat(seventh)}`
            : `${index}${"€".repeat(MAX_SESSION_ID_LENGTH - 1)}`
        }
      })
      const client = start()
      const users = await signInMany(client, 8)

      expect(ids(await client.listUsers())).toEqual([...users].sort())
      expect(sizes(lists)).toEqual(expected)
      expect(lists[0]?.length).toBe(
        expected[0] === 7 ? MAX_SESSIONS_LENGTH : 7139
      )
    }
  )
})

describe("native listUsers with free-form session ids", () => {
  it("lists ids holding a comma, a space and a dot", async () => {
    const { start, signIn, end, stored } = await nativeApp({
      generateId: sessionIds(() => "a b.c")
    })
    const client = start()
    const ada = await signIn(client, "ada@example.com")
    const bob = await signIn(client, "bob@example.com")
    const cy = await signIn(client, "cy@example.com")

    expect(ids(await client.listUsers())).toEqual([ada, bob, cy].sort())

    await end(ada)
    expect(ids(await client.listUsers())).toEqual([bob, cy].sort())
    expect(await stored()).toEqual([bob, cy].sort())
  })

  it.each([
    ["a broken escape", "%E0%A4%A.AAAA"],
    ["raw whitespace", "a b.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="]
  ])("refuses %s as malformed", async (_, sessions) => {
    const { context, start, signIn } = await nativeApp()
    await signIn(start(), "ada@example.com")
    const token = required(await start().getToken(), "token")

    const response = await context.auth.handler(
      action(
        "get_users",
        {},
        {
          token,
          headers: { "x-auth-transport": "bearer", [SESSIONS_HEADER]: sessions }
        }
      )
    )

    expect(response.status).toBe(400)
    expect(await errorCodeOf(response)).toBe("invalid_field")
  })
})

describe(`native session ids up to ${MAX_SESSION_ID_LENGTH} characters`, () => {
  it("lists accounts whose ids are the longest allowed", async () => {
    const { lists, start, signIn } = await nativeApp({
      generateId: sessionIds(() => "€".repeat(MAX_SESSION_ID_LENGTH - 5))
    })
    const client = start()
    const ada = await signIn(client, "ada@example.com")
    const bob = await signIn(client, "bob@example.com")

    expect(ids(await client.listUsers())).toEqual([ada, bob].sort())
    expect(sizes(lists)).toEqual([2])
  })

  it("refuses a longer generated id at sign-in, keeping no session", async () => {
    let length = 36
    const { context, start, signIn, stored } = await nativeApp({
      generateId: (table) =>
        table === "sessions" ? "s".repeat(length) : crypto.randomUUID()
    })
    const ada = await signIn(start(), "ada@example.com")
    const sessions = context.db.sessions()
    length = MAX_SESSION_ID_LENGTH + 1

    await expect(signIn(start(), "ada@example.com")).rejects.toMatchObject({
      errorCode: "unexpected_error",
      status: 500
    })
    expect(context.db.sessions()).toEqual(sessions)
    expect(await stored()).toEqual([ada])
    expect(context.logCalls).toContainEqual(
      expect.objectContaining({
        data: expect.objectContaining({
          errorName: "AuthConfigError",
          error: expect.stringContaining("generateId")
        })
      })
    )
  })
})

describe("native session ids outside ASCII", () => {
  it("survive restart, refresh, switch and sign-out", async () => {
    const { context, start, signIn, stored } = await nativeApp({
      generateId: sessionIds(() => "€ a.b%")
    })
    const client = start()
    const ada = await signIn(client, "ada@example.com")
    const bob = await signIn(client, "bob@example.com")

    const restarted = start()
    expect(await restarted.getToken()).toEqual(expect.any(String))
    expect((await restarted.refresh())?.user.id).toBe(bob)
    expect((await restarted.switchUser({ userId: ada })).id).toBe(ada)
    expect(ids(await restarted.listUsers())).toEqual([ada, bob].sort())

    await restarted.signOut({ userId: ada })
    expect(await stored()).toEqual([bob])
    expect(context.db.sessions().map(({ userId }) => userId)).toEqual([bob])
    await restarted.signOut()
    expect(await stored()).toEqual([])
    expect(context.db.sessions()).toEqual([])
  })
})

describe("session ids the database generates", () => {
  it("refuses a stored id over the limit and removes its row", async () => {
    const db = createMemoryDatabase()
    let length = 36
    const { context, start, signIn, stored } = await nativeApp({
      database: {
        ...db,
        insert: (input) =>
          db.insert(
            input.table === "sessions"
              ? {
                  ...input,
                  values: { ...input.values, id: "s".repeat(length) }
                }
              : input
          )
      } as typeof db
    })
    const ada = await signIn(start(), "ada@example.com")
    const sessions = context.db.sessions()
    length = MAX_SESSION_ID_LENGTH + 1

    await expect(signIn(start(), "ada@example.com")).rejects.toMatchObject({
      errorCode: "unexpected_error",
      status: 500
    })
    expect(context.db.sessions()).toEqual(sessions)
    expect(await stored()).toEqual([ada])
    expect(context.logCalls).toContainEqual(
      expect.objectContaining({
        data: expect.objectContaining({ errorName: "AuthConfigError" })
      })
    )
  })
})

describe("empty session ids", () => {
  const fromGenerateId = (empty: () => boolean): Partial<AuthOptions> => ({
    generateId: (table) =>
      table === "sessions" && empty() ? "" : crypto.randomUUID()
  })
  const fromDatabase = (empty: () => boolean): Partial<AuthOptions> => {
    const db = createMemoryDatabase()
    return {
      database: {
        ...db,
        insert: (input) =>
          db.insert(
            input.table === "sessions" && empty()
              ? { ...input, values: { ...input.values, id: "" } }
              : input
          )
      } as typeof db
    }
  }

  it.each([
    ["generateId", fromGenerateId],
    ["the database", fromDatabase]
  ])("refuses one from %s, keeping the working session", async (_, source) => {
    let empty = false
    const { context, start, signIn, stored } = await nativeApp(
      source(() => empty)
    )
    const client = start()
    const ada = await signIn(client, "ada@example.com")
    const sessions = context.db.sessions()
    empty = true

    await expect(signIn(client, "ada@example.com")).rejects.toMatchObject({
      errorCode: "unexpected_error",
      status: 500
    })
    expect(context.db.sessions()).toEqual(sessions)
    expect(await stored()).toEqual([ada])
    expect((await start().refresh())?.user.id).toBe(ada)
    expect(context.logCalls).toContainEqual(
      expect.objectContaining({
        data: expect.objectContaining({
          errorName: "AuthConfigError",
          error: expect.stringContaining("empty")
        })
      })
    )
  })
})

describe("native listUsers fallback across batches", {
  timeout: 30_000
}, () => {
  it("falls back once when a late batch also answers 401", async () => {
    const { context, lists, start, signInMany, end, stored } = await nativeApp({
      generateId: sessionIds(() => ",".repeat(MAX_SESSION_ID_LENGTH - 5))
    })
    const client = start()
    const users = await signInMany(client, 20)
    const active = required(users.at(-1), "active")
    await end(active)
    const live = users.filter((id) => id !== active).sort()

    let retried = () => {}
    const retry = new Promise<void>((resolve) => {
      retried = resolve
    })
    let first: string | undefined
    let refreshed = false
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const incoming = new Request(String(url), init)
      const name = actionOf(init)
      const response = await context.auth.handler(incoming)
      if (name === "get_access_token") refreshed = true
      if (name !== "get_users") return response
      const sent = incoming.headers.get(SESSIONS_HEADER) ?? ""
      first ??= sent
      lists.push(sent)
      if (sent !== first && response.status === 401)
        await Promise.race([
          retry,
          new Promise((resolve) => setTimeout(resolve, 200))
        ])
      else if (refreshed && response.ok) retried()
      return response
    })

    expect(ids(await client.listUsers())).toEqual(live)
    expect(await stored()).toEqual(live)
    expect(lists).toHaveLength(4)
    expect(lists.slice(2).sort()).toEqual(lists.slice(0, 2).sort())
  })
})
