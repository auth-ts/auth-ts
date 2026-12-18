import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthWrite } from "../../src/core/auth-database"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { beforeWrite } from "../helpers/before-write"
import { createTestServer } from "../helpers/create-test-server"
import {
  readRefreshCookie,
  readSetCookies,
  refreshCookieFor,
  request,
  STATE_COOKIE
} from "../helpers/request"
import { required } from "../helpers/required"
import { insertFlow, insertUser } from "../helpers/rows"
import { decodeState } from "../helpers/state-cookie"
import { stubGitHub } from "../helpers/stub-provider-network"

afterEach(() => {
  vi.restoreAllMocks()
})

async function setup({
  transaction,
  generateId
}: {
  transaction: boolean
  generateId: boolean
}) {
  const context = await createTestServer({
    baseURL: "https://app.example.com",
    database: createMemoryDatabase(transaction ? {} : { transaction: false }),
    guest: true,
    ...(generateId ? { generateId: () => crypto.randomUUID() } : {}),
    providers: {
      github: { clientId: "client-id", clientSecret: "client-secret" }
    }
  })

  const signIn = async (cookies: Record<string, string> = {}) => {
    const start = await context.auth.handler(
      request("POST", "/api/auth/sign-in/provider/github")
    )
    const stateCookie = required(
      readSetCookies(start).get(STATE_COOKIE),
      "state cookie"
    ).value
    const { state } = decodeState(stateCookie)
    stubGitHub({
      id: 4242,
      name: "Ada",
      emails: [{ email: "ada@example.com", primary: true, verified: true }]
    })
    const response = await context.auth.handler(
      request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
        cookies: { [STATE_COOKIE]: stateCookie, ...cookies }
      })
    )
    vi.restoreAllMocks()

    return new URL(
      required(response.headers.get("location"), "location"),
      "https://app.example.com"
    ).searchParams.get("error")
  }

  return { ...context, signIn }
}

const accountWrite = (write: AuthWrite) =>
  ("insert" in write &&
    (write.insert.table === "users" || write.insert.table === "identities")) ||
  ("update" in write && write.update.table === "users")

describe.each([
  { transaction: true, generateId: false },
  { transaction: true, generateId: true },
  { transaction: false, generateId: false },
  { transaction: false, generateId: true }
])("a sign-in that loses its provider account to a connect (%o)", (options) => {
  describe.each([
    { orphaned: false, asGuest: false },
    { orphaned: false, asGuest: true },
    { orphaned: true, asGuest: false },
    { orphaned: true, asGuest: true }
  ])("%o", ({ orphaned, asGuest }) => {
    it("answers providerConflict and leaves every account as it was", async () => {
      const { auth, db, signIn } = await setup(options)
      if (orphaned) {
        expect(await signIn()).toBeNull()
        await db.delete({
          table: "users",
          where: { id: { eq: required(db.users()[0], "user").id } }
        })
        await db.delete({ table: "sessions", where: {} })
      }
      const other = await insertUser(db, { emailAddress: "grace@example.com" })
      let cookies = {}
      if (asGuest) {
        const started = await auth.handler(
          request("POST", "/api/auth/sign-in/guest")
        )
        cookies = refreshCookieFor(
          required(readRefreshCookie(started), "refresh").value
        )
      }
      const users = structuredClone(db.users())
      const sessions = structuredClone(db.sessions())
      let connected = false
      beforeWrite(db, async (write) => {
        if (connected || !accountWrite(write)) return
        connected = true
        await db.insert({
          table: "identities",
          values: {
            userId: other.id,
            provider: "github",
            providerUserId: "4242",
            label: null,
            scope: null,
            accessToken: null,
            accessTokenExpiresAt: null,
            refreshToken: null,
            refreshTokenExpiresAt: null,
            passwordHash: null,
            passwordSalt: null,
            createdAt: new Date(),
            updatedAt: new Date()
          }
        })
      })

      const error = await signIn(cookies)

      expect(connected).toBe(true)
      expect(error).toBe("providerConflict")
      expect(db.users()).toEqual(users)
      expect(db.sessions()).toEqual(sessions)
      expect(db.rows("identities")).toHaveLength(1)
      expect(db.rows("identities")[0]?.userId).toBe(other.id)
    })
  })
})

describe("undoing a sign-in that lost its provider account", () => {
  const connectFirst = (
    db: Awaited<ReturnType<typeof setup>>["db"],
    otherId: string,
    onConnect: (write: AuthWrite) => unknown
  ) => {
    let connected = false
    beforeWrite(db, async (write) => {
      if (connected || !accountWrite(write)) return
      connected = true
      await db.insert({
        table: "identities",
        values: {
          userId: otherId,
          provider: "github",
          providerUserId: "4242",
          label: null,
          scope: null,
          accessToken: null,
          accessTokenExpiresAt: null,
          refreshToken: null,
          refreshTokenExpiresAt: null,
          passwordHash: null,
          passwordSalt: null,
          createdAt: new Date(),
          updatedAt: new Date()
        }
      })
      await onConnect(write)
    })
  }

  it("keeps a new user another sign-in already uses", async () => {
    const { db, signIn } = await setup({
      transaction: false,
      generateId: true
    })
    const other = await insertUser(db, { emailAddress: "grace@example.com" })
    connectFirst(db, other.id, (write) =>
      insertFlow(db, {
        userId: "insert" in write ? write.insert.values.id : undefined
      })
    )

    expect(await signIn()).toBe("providerConflict")

    expect(db.users().map(({ emailAddress }) => emailAddress)).toEqual([
      "grace@example.com",
      "ada@example.com"
    ])
  })

  it("logs an undo that fails and still answers providerConflict", async () => {
    const { db, signIn, logCalls } = await setup({
      transaction: false,
      generateId: false
    })
    const other = await insertUser(db, { emailAddress: "grace@example.com" })
    connectFirst(db, other.id, () => {
      beforeWrite(db, (write) => {
        if ("delete" in write) throw new Error("database unavailable")
      })
    })

    expect(await signIn()).toBe("providerConflict")

    expect(logCalls).toContainEqual({
      level: "error",
      message: "oauth sign-in restore failed",
      data: expect.objectContaining({ errorName: "Error" })
    })
  })
})

describe("a first provider sign-in", () => {
  const accountWrites = (db: Awaited<ReturnType<typeof setup>>["db"]) => {
    const writes: string[] = []
    beforeWrite(db, (write, inTransaction) => {
      const [[kind, { table }]] = Object.entries(write) as [
        [string, { table: string }]
      ]
      if (table === "users" || table === "identities") {
        writes.push(`${inTransaction ? "transaction " : ""}${kind} ${table}`)
      }
    })
    return writes
  }

  it("creates the user and links the identity in one transaction", async () => {
    const { db, signIn } = await setup({ transaction: true, generateId: true })
    const writes = accountWrites(db)

    expect(await signIn()).toBeNull()

    expect(writes).toEqual([
      "transaction insert users",
      "transaction insert identities"
    ])
  })

  it("links the identity before converting a guest", async () => {
    const { auth, db, signIn } = await setup({
      transaction: true,
      generateId: false
    })
    const started = await auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )
    const writes = accountWrites(db)

    expect(
      await signIn(
        refreshCookieFor(required(readRefreshCookie(started), "refresh").value)
      )
    ).toBeNull()

    expect(writes).toEqual([
      "insert identities",
      "update users",
      "update users"
    ])
  })

  it("links a new user when the guest changed before its conversion", async () => {
    const { auth, db, signIn } = await setup({
      transaction: true,
      generateId: false
    })
    const started = await auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )
    const guest = required(db.users()[0], "guest")
    let changed = false
    beforeWrite(db, async (write) => {
      if (changed || !("update" in write) || !("type" in write.update.where))
        return
      changed = true
      await db.update({
        table: "users",
        where: { id: { eq: guest.id } },
        values: { type: "user", emailAddress: "guest@example.com" }
      })
    })

    expect(
      await signIn(
        refreshCookieFor(required(readRefreshCookie(started), "refresh").value)
      )
    ).toBeNull()

    const ada = required(
      db.users().find(({ emailAddress }) => emailAddress === "ada@example.com"),
      "ada"
    )
    expect(ada.id).not.toBe(guest.id)
    expect(db.rows("identities")).toHaveLength(1)
    expect(db.rows("identities")[0]?.userId).toBe(ada.id)
  })
})
