import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthUser, AuthWrite } from "../../src/core/auth-database"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { beforeWrite } from "../helpers/before-write"
import { createTestServer } from "../helpers/create-test-server"
import {
  readSetCookies,
  refreshCookieFor,
  request,
  STATE_COOKIE
} from "../helpers/request"
import { required } from "../helpers/required"
import { insertUser } from "../helpers/rows"
import { decodeState } from "../helpers/state-cookie"
import { stubGitHub } from "../helpers/stub-provider-network"

afterEach(() => {
  vi.restoreAllMocks()
})

const converts = (write: AuthWrite) =>
  "update" in write &&
  write.update.table === "users" &&
  write.update.values.type === "user" &&
  "type" in write.update.where

async function setup(transaction: boolean) {
  const database = createMemoryDatabase({ transaction })
  let lose: ((write: AuthWrite) => boolean) | undefined
  const losing = async <T>(writes: AuthWrite[], write: () => Promise<T>) => {
    const rule = lose
    if (!rule || !writes.some(rule)) return write()
    lose = undefined
    await write()
    throw new Error("connection reset")
  }
  const { transaction: apply } = database
  if (apply) {
    database.transaction = (writes) =>
      losing(writes, () => apply.call(database, writes))
  }
  for (const method of ["insert", "update"] as const) {
    const write = database[method].bind(database) as (
      input: never
    ) => Promise<never>
    database[method] = ((input: never) =>
      losing([{ [method]: input } as never], () => write(input))) as never
  }

  const context = await createTestServer({
    baseURL: "https://app.example.com",
    database,
    guest: true,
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

    const location = response.headers.get("location")
    return location
      ? new URL(location, "https://app.example.com").searchParams.get("error")
      : response.status
  }

  const startGuest = async () => {
    const started = await context.auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )
    const body = (await started.json()) as { user: AuthUser; token: string }
    const refresh = required(
      [...readSetCookies(started)].find(([name]) =>
        name.startsWith("__Host-auth-ts.refresh")
      ),
      "refresh"
    )[1].value

    return { ...body, cookies: refreshCookieFor(refresh) }
  }

  const connect = (userId: string) =>
    context.db.insert({
      table: "identities",
      values: {
        userId,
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

  const beforeSignInWrite = (run: () => unknown) => {
    let ran = false
    beforeWrite(context.db, async (write) => {
      const [[, { table }]] = Object.entries(write) as [
        [string, { table: string }]
      ]
      if (ran || (table !== "users" && table !== "identities")) return
      ran = true
      await run()
    })
  }

  return {
    ...context,
    signIn,
    startGuest,
    connect,
    beforeSignInWrite,
    loseReply: (rule: (write: AuthWrite) => boolean) => {
      lose = rule
    }
  }
}

describe.each([true, false])(
  "a provider sign-in (transaction: %s)",
  (transaction) => {
    it("leaves no identity on a guest whose conversion fails and loses its reply", async () => {
      const { db, signIn, startGuest, loseReply } = await setup(transaction)
      const guest = await startGuest()
      let changed = false
      beforeWrite(db, async (write) => {
        if (changed || !converts(write)) return
        changed = true
        await db.update({
          table: "users",
          where: { id: { eq: guest.user.id } },
          values: { type: "user", emailAddress: "guest@example.com" }
        })
      })
      loseReply(converts)

      await signIn(guest.cookies)

      expect(changed).toBe(true)
      expect(
        db.rows("identities").filter(({ userId }) => userId === guest.user.id)
      ).toEqual([])
    })

    it("leaves an existing user's profile alone when a connect links the provider account first", async () => {
      const { db, signIn, connect, beforeSignInWrite } =
        await setup(transaction)
      const ada = await insertUser(db, { emailAddress: "ada@example.com" })
      const other = await insertUser(db, { emailAddress: "grace@example.com" })
      const users = structuredClone(db.users())
      beforeSignInWrite(() => connect(other.id))

      expect(await signIn()).toBe("providerConflict")

      expect(db.users()).toEqual(users)
      expect(db.rows("identities")).toHaveLength(1)
      expect(db.rows("identities")[0]?.userId).toBe(other.id)
      expect(db.users().find(({ id }) => id === ada.id)?.name).toBeNull()
    })

    it("keeps a guest's profile edit when a connect links the provider account first", async () => {
      const { auth, db, signIn, startGuest, connect, beforeSignInWrite } =
        await setup(transaction)
      const other = await insertUser(db, { emailAddress: "grace@example.com" })
      const guest = await startGuest()
      beforeSignInWrite(async () => {
        const edited = await auth.handler(
          request("POST", "/api/auth/user", {
            token: guest.token,
            body: { name: "Edited" }
          })
        )
        expect(edited.status).toBe(200)
        await connect(other.id)
      })

      expect(await signIn(guest.cookies)).toBe("providerConflict")

      expect(db.users().find(({ id }) => id === guest.user.id)).toMatchObject({
        type: "guest",
        emailAddress: null,
        name: "Edited"
      })
      expect(db.rows("identities")).toHaveLength(1)
      expect(db.rows("identities")[0]?.userId).toBe(other.id)
    })

    it.each([
      ["a guest", true],
      ["an existing user", false]
    ])(
      "links %s when the identity insert loses its reply",
      async (_name, asGuest) => {
        const { db, signIn, startGuest, loseReply } = await setup(transaction)
        const existing = asGuest
          ? await startGuest()
          : {
              user: await insertUser(db, { emailAddress: "ada@example.com" }),
              cookies: {}
            }
        loseReply(
          (write) => "insert" in write && write.insert.table === "identities"
        )

        expect(await signIn(existing.cookies)).toBeNull()

        expect(db.rows("identities")).toHaveLength(1)
        expect(db.rows("identities")[0]?.userId).toBe(existing.user.id)
        expect(
          db.users().find(({ id }) => id === existing.user.id)
        ).toMatchObject({
          type: "user",
          emailAddress: "ada@example.com",
          name: "Ada"
        })
      }
    )
  }
)
