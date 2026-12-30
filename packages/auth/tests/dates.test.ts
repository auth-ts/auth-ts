import type { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { drizzle as drizzleStable } from "drizzle-orm-stable/pglite"
import { beforeEach, describe, expect, onTestFinished, test, vi } from "vitest"
import { type DatabaseAdapter, parent, type Step, type Where } from "../src/adapters"
import { AuthDatabase } from "../src/database"
import type { Dialect } from "../src/database_names"
import { compileStep, toDialectStatement } from "../src/database_statements"
import { createAuthDatabase, InvalidOAuthAccessTokenError } from "../src/index"
import { generateSQL, type SchemaOptions } from "../src/schema"
import { getAuthDatabase } from "../src/server"
import {
  advanceTime,
  allMethodsWithOAuth,
  type Browser,
  connectOAuthAccount,
  copyBrowser,
  createTestApp,
  day,
  expectOk,
  getUserId,
  hour,
  minute,
  origin,
  signInWithOAuth,
  signUp,
  type TestApp,
  type TestAppOptions,
  verifyIdentityWithEmailCode
} from "./helpers/app"
import {
  createDrizzleD1Database,
  createDrizzleStablePostgresDatabase,
  createSQLiteDatabase
} from "./helpers/databases"
import { openPostgres } from "./helpers/postgres"

const emailAddress = "user@example.com"
// The last millisecond of a second, so rounding to one would be noticed.
const start = new Date("2027-01-01T00:00:00.999Z")

const everything: Omit<SchemaOptions, "dialect"> = {
  authMethods: { password: true, passkey: true, signinCode: true, oauth: true },
  passkeyOnly: true,
  twoFactor: true,
  twoFactorTOTP: true,
  emailAddress: true,
  phoneNumber: true,
  username: true,
  ipCountry: true,
  rateLimitsInDatabase: true
}

const at = (milliseconds: number) => new Date(start.getTime() + milliseconds)

describe("on Postgres", () => {
  async function openTables(): Promise<PGlite> {
    const { client, close } = await openPostgres()
    onTestFinished(close)
    await client.exec(generateSQL({ ...everything, dialect: "postgresql" }))
    return client
  }

  const drivers: [string, (client: PGlite) => DatabaseAdapter][] = [
    ["Drizzle 1.0", (client) => getAuthDatabase({ database: { db: drizzle({ client }) } })],
    ["Drizzle 0.45", (client) => getAuthDatabase({ database: { db: drizzleStable({ client }) } })],
    [
      "SQL functions",
      (client) =>
        getAuthDatabase({
          database: createAuthDatabase({
            dialect: "postgresql",
            query: async (statement, params) =>
              (await client.query<unknown[]>(statement, params, { rowMode: "array" })).rows,
            transaction: (statements) =>
              client.transaction(async (transaction) => {
                const results: unknown[][][] = []

                for (const { statement, params } of statements) {
                  const options = { rowMode: "array" } as const

                  results.push(
                    (await transaction.query<unknown[]>(statement, params, options)).rows
                  )
                }

                return results
              })
          })
        })
    ]
  ]

  // A day that has 23 hours in one of them, and offsets with minutes and seconds.
  const settings = [
    ["UTC", "ISO, MDY"],
    ["America/New_York", "SQL, DMY"],
    ["Asia/Kathmandu", "German"],
    ["-03:30", "Postgres, YMD"]
  ]

  test.each(
    drivers.flatMap(([name, open]) =>
      settings.map(([zone, style]) => ({ name, open, zone, style }))
    )
  )(
    "$name reads and compares the same dates in $zone with $style",
    async ({ open, zone, style }) => {
      const client = await openTables()
      await client.exec(`SET TIME ZONE '${zone}'; SET DATESTYLE TO ${style}`)
      const database = open(client)

      const dates = [
        "1969-12-31T23:59:59.999Z",
        "2027-03-14T06:59:59.999Z",
        "2027-03-14T07:00:00.000Z",
        "2027-03-14T07:00:00.001Z",
        "2126-12-31T23:59:59.123Z"
      ].map((date) => new Date(date))

      for (const [index, createdAt] of dates.entries()) {
        const values = { id: `user${index}`, createdAt, updatedAt: createdAt }

        const session = {
          ...values,
          id: `session${index}`,
          userId: values.id,
          expiresAt: createdAt
        }

        await database.transaction([
          { insert: "user", values },
          { insert: "session", values: { ...session, secretHash: new Uint8Array(1) } }
        ])
      }

      const found = await database.findMany("session", {
        where: {},
        select: ["createdAt", "expiresAt"],
        include: {
          user: { table: "user", where: { id: parent("userId") }, select: ["updatedAt"] }
        },
        orderBy: [["expiresAt", "asc"]]
      })

      expect(found.map(({ createdAt }) => createdAt)).toEqual(dates)
      expect(found.map(({ expiresAt }) => expiresAt)).toEqual(dates)
      expect(found.map(({ user }) => user?.updatedAt)).toEqual(dates)

      const count = (createdAt: Where<"user", never>["createdAt"]) =>
        database.count("user", { where: { createdAt } })

      expect(await count({ lt: dates[2]! })).toBe(2)
      expect(await count({ lte: dates[2]! })).toBe(3)
      expect(await count({ gt: dates[2]! })).toBe(2)
      expect(await count(dates[2]!)).toBe(1)

      const { rows } = await client.query(
        `SELECT id FROM "user" WHERE created_at = '2027-03-14T07:00:00.001Z'`
      )

      expect(rows).toEqual([{ id: "user3" }])
    }
  )

  test("finds expired sessions with their index", async () => {
    const client = await openTables()
    const time = "TIMESTAMPTZ '2027-01-01Z' + i * INTERVAL '1 minute'"

    await client.exec(`INSERT INTO "user" (id, created_at, updated_at) VALUES ('a', now(), now());
INSERT INTO session (id, user_id, secret_hash, created_at, updated_at, expires_at) SELECT i, 'a', '', ${time}, ${time}, ${time} FROM generate_series(1, 10000) AS i;
ANALYZE`)

    const { statement, params } = compileStep(
      { delete: "session", where: { expiresAt: { lte: at(5 * minute) } } },
      "postgresql"
    )

    const { rows } = await client.query<Record<string, string>>(
      `EXPLAIN ${toDialectStatement(statement, "postgresql", {})}`,
      params
    )

    const plan = rows.map((row) => row["QUERY PLAN"]).join("\n")
    expect(plan).toMatch(/Index (Only )?Scan (using|on) session_expires_at_index/)
    expect(plan).toMatch(/Index Cond: \(expires_at <= /)
  })
})

test.each<Dialect>(["sqlite", "postgresql"])("an invalid date is never saved on %s", (dialect) => {
  const invalid = new Date(NaN)
  const id = "a"

  const steps: Step[] = [
    { insert: "user", values: { id, createdAt: invalid, updatedAt: start } },
    { update: "user", where: { id }, set: { updatedAt: invalid } },
    { update: "user", where: { id }, set: { updatedAt: { max: invalid } } },
    { delete: "user", where: { createdAt: invalid } },
    { delete: "user", where: { createdAt: { lt: invalid } } },
    { delete: "user", where: { createdAt: { in: [start, invalid] } } },
    { delete: "user", where: { createdAt: { in: Array.from({ length: 200 }, () => invalid) } } }
  ]

  for (const step of steps) {
    expect(() => compileStep(step, dialect)).toThrow("a date is invalid")
  }
})

describe.each([
  ["SQLite", createSQLiteDatabase],
  ["D1", createDrizzleD1Database],
  ["Postgres", createDrizzleStablePostgresDatabase]
])("in an app on %s", (_, createDatabase) => {
  let app: TestApp

  const open = async (options: TestAppOptions = {}) => {
    app = await createTestApp({
      createDatabase,
      methods: allMethodsWithOAuth,
      rateLimit: false,
      ...options
    })

    onTestFinished(() => app.database.close())
    return app
  }

  const setTime = (date: Date) => vi.useFakeTimers({ toFake: ["Date"], now: date })

  beforeEach(() => {
    setTime(start)
  })

  const readSession = async () =>
    (await app.database.query("SELECT created_at, updated_at, expires_at FROM session"))[0]!

  const check = (browser: Browser) => app.auth.validateRequestSessionToken(browser.openPage())

  test("a session is extended and ends in the right millisecond", async () => {
    await open()
    const browser = app.openBrowser()
    await signUp(app, browser)

    const first = { created_at: start, updated_at: start, expires_at: at(7 * day) }
    expect(await readSession()).toEqual(first)

    setTime(at(hour - 1))
    await check(browser)
    expect(await readSession()).toEqual(first)

    setTime(at(hour))
    const { session } = await check(browser)

    expect(session).toMatchObject({
      createdAt: start,
      updatedAt: at(hour),
      expiresAt: at(hour + 7 * day)
    })

    expect(await readSession()).toEqual({
      created_at: start,
      updated_at: at(hour),
      expires_at: at(hour + 7 * day)
    })

    const copy = copyBrowser(app, browser)
    setTime(at(hour + 7 * day))
    await expect(check(browser)).rejects.toThrow()
    setTime(at(hour + 7 * day - 1))
    await check(copy)
  })

  test("a session never lasts longer than maxAge, to the millisecond", async () => {
    await open({ session: { maxAge: (8 * day) / 1000 } })
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    setTime(at(6 * day))
    expect((await check(browser)).session.expiresAt).toEqual(at(8 * day))
    setTime(at(8 * day - 1))
    expect(await app.auth.getUserSessions(userId)).toHaveLength(1)
    const copy = copyBrowser(app, browser)
    await check(copy)
    setTime(at(8 * day))
    expect(await app.auth.getUserSessions(userId)).toEqual([])
    await expect(check(browser)).rejects.toThrow()
  })

  test("only one of several requests extends a session", async () => {
    await open()
    const browser = app.openBrowser()
    await signUp(app, browser)
    const pages = [1, 2, 3].map(() => copyBrowser(app, browser))
    setTime(at(hour))
    const updates = vi.spyOn(AuthDatabase.prototype, "update")
    const sessions = await Promise.all(pages.map(check))
    const counts = await Promise.all(updates.mock.results.map(({ value }) => value))
    updates.mockRestore()
    expect(counts.toSorted()).toEqual([0, 0, 1])
    expect(sessions).toHaveLength(3)
    expect(await readSession()).toMatchObject({ updated_at: at(hour) })
  })

  describe("a verification", () => {
    const readVerifications = async () =>
      Object.fromEntries(
        (
          await app.database.query(
            "SELECT action, created_at, updated_at, expires_at FROM verification"
          )
        ).map(({ action, ...times }) => [action, times])
      )

    test("keeps its deadline when a code is sent again or it's verified", async () => {
      await open()
      const browser = app.openBrowser()
      await signUp(app, browser)
      await expectOk(browser.run("start_account_deletion"))
      const issue = "issue_identity_verification_email_code"
      await expectOk(browser.run(issue))
      const before = await readVerifications()
      const times = { created_at: start, updated_at: start, expires_at: at(hour) }
      const code = "identity_verification_email_code"

      expect(before).toEqual({
        account_deletion: times,
        identity_verification: times,
        [code]: times
      })

      setTime(at(2 * minute))
      await expectOk(browser.run(issue))

      // Only the code is new, and it still ends with the change.
      expect(await readVerifications()).toEqual({
        ...before,
        [code]: { created_at: at(2 * minute), updated_at: at(2 * minute), expires_at: at(hour) }
      })

      setTime(at(3 * minute))
      const emailCode = app.lastCode("sendIdentityVerificationEmailCode")
      await expectOk(browser.run("verify_identity_verification_email_code", { emailCode }))
      const { account_deletion: change } = await readVerifications()
      expect(change).toEqual({ ...times, updated_at: at(3 * minute) })
    })

    test("ends in the right millisecond", async () => {
      await open()
      const browser = app.openBrowser()
      await signUp(app, browser)
      await expectOk(browser.run("start_account_deletion"))
      await verifyIdentityWithEmailCode(app, browser)
      const late = copyBrowser(app, browser)
      setTime(at(hour))
      expect(await late.run("confirm_account_deletion")).not.toBe("ok")
      expect(await app.database.count("user")).toBe(1)
      setTime(at(hour - 1))
      await expectOk(browser.run("confirm_account_deletion"))
    })
  })

  describe("a connected account", () => {
    async function connect() {
      await open()
      const browser = app.openBrowser()
      const userId = await signUp(app, browser)
      app.provider.tokenResponse = { refresh_token: "refresh-token", expires_in: 3600 }
      await expectOk(connectOAuthAccount(app, browser))
      const [oauthAccount] = await app.auth.getUserOAuthAccounts(userId)
      const { id } = oauthAccount!
      return { userId, id, getAccessToken: () => app.auth.getOAuthAccessToken(id) }
    }

    const readAccount = async () =>
      (
        await app.database.query(
          "SELECT created_at, updated_at, access_token_expires_at, refresh_lock_expires_at FROM oauth_account"
        )
      )[0]!

    test("changes when its tokens do, and not when they are only locked", async () => {
      const { getAccessToken } = await connect()

      const connected = {
        created_at: start,
        updated_at: start,
        access_token_expires_at: at(hour),
        refresh_lock_expires_at: null
      }

      expect(await readAccount()).toEqual(connected)

      setTime(at(59 * minute - 1))
      expect(await getAccessToken()).toBe("access-token-1")
      expect(await readAccount()).toEqual(connected)

      // It's locked for 30 seconds while the provider answers, and unlocked when that fails.
      setTime(at(59 * minute))
      let locked

      vi.spyOn(app.provider, "fetch").mockImplementationOnce(async () => {
        locked = await readAccount()
        return new Response("down", { status: 502 })
      })

      await expect(getAccessToken()).rejects.toThrow("unexpected error")
      const lockedUntil = at(59 * minute + 30 * 1000)
      expect(locked).toEqual({ ...connected, refresh_lock_expires_at: lockedUntil })
      expect(await readAccount()).toEqual(connected)

      setTime(at(59 * minute + 1))
      expect(await getAccessToken()).toMatch(/^access-token/)

      const refreshed = {
        ...connected,
        updated_at: at(59 * minute + 1),
        access_token_expires_at: at(hour + 59 * minute + 1)
      }

      expect(await readAccount()).toEqual(refreshed)

      // The provider no longer accepts the refresh token, so it's removed.
      setTime(at(3 * hour))
      app.provider.nextTokenResponse = () => Response.json({ error: "invalid_grant" })
      await expect(getAccessToken()).rejects.toThrow(InvalidOAuthAccessTokenError)
      expect(await readAccount()).toEqual({ ...refreshed, updated_at: at(3 * hour) })

      expect(await app.database.query("SELECT refresh_token FROM oauth_account")).toEqual([
        { refresh_token: null }
      ])
    })

    test("another request waits for the lock until the millisecond it ends", async () => {
      const { getAccessToken } = await connect()
      setTime(at(hour))
      const lock = app.database.toSQLDate(at(hour + 1))
      await app.database.query(`UPDATE oauth_account SET refresh_lock_expires_at = ${lock}`)
      const requests = app.provider.tokenRequests.length
      const accessToken = getAccessToken()
      await new Promise((resolve) => setTimeout(resolve, 400))
      expect(app.provider.tokenRequests).toHaveLength(requests)
      setTime(at(hour + 1))
      expect(await accessToken).toMatch(/^access-token/)
      expect(app.provider.tokenRequests).toHaveLength(requests + 1)
    })

    test("changes with its label and a new sign-in, but not when nothing is new", async () => {
      const { id } = await connect()
      setTime(at(minute))
      await app.auth.getOAuthUser(id)
      expect(await readAccount()).toMatchObject({ updated_at: start })

      await app.database.query("UPDATE oauth_account SET label = 'old'")
      setTime(at(2 * minute))
      await app.auth.getOAuthUser(id)
      expect(await readAccount()).toMatchObject({ created_at: start, updated_at: at(2 * minute) })

      setTime(at(3 * minute))
      await expectOk(signInWithOAuth(app, app.openBrowser()))
      expect(await readAccount()).toMatchObject({ created_at: start, updated_at: at(3 * minute) })

      // The clock of another server can be behind.
      setTime(at(minute))
      await expectOk(signInWithOAuth(app, app.openBrowser()))
      expect(await readAccount()).toMatchObject({ created_at: start, updated_at: at(3 * minute) })
    })

    test("only shows when it was connected", async () => {
      const { userId, id } = await connect()
      const fields = ["createdAt", "id", "label", "provider", "providerUserId", "userId"]
      const accounts = await app.auth.getUserOAuthAccounts(userId)
      expect(accounts.map((account) => Object.keys(account).toSorted())).toEqual([fields])
      expect(accounts).toMatchObject([{ id, createdAt: start }])
    })
  })

  test("a session in a JWT has whole seconds, and never ends later than in the database", async () => {
    const key = "a test key with at least 32 characters"

    await open({
      jwt: { key, audience: "https://api.example.com", issuer: origin },
      setCookie: vi.fn()
    })

    const browser = app.openBrowser()
    await signUp(app, browser)
    const { session } = await check(browser)
    expect(session.createdAt).toEqual(start)

    const jwt = await app.auth.createSessionJWT(session)
    const second = new Date(start.getTime() - 999)
    const expiresAt = new Date(second.getTime() + 7 * day)

    expect(await app.auth.validateSessionJWT(jwt)).toEqual({
      id: session.id,
      userId: await getUserId(app, browser),
      createdAt: second,
      updatedAt: second,
      expiresAt
    })

    // It could only last for a part of a second.
    setTime(expiresAt)
    await expect(app.auth.createSessionJWT(session)).rejects.toThrow()
    setTime(new Date(expiresAt.getTime() - 1))
    const last = await app.auth.createSessionJWT(session)
    const { exp } = JSON.parse(atob(last.split(".")[1]!)) as { exp: number }
    expect(exp * 1000).toBe(expiresAt.getTime())
  })
})
