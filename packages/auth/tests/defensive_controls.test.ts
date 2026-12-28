import { openAsBlob } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { PGlite, types } from "@electric-sql/pglite"
import { drizzle as drizzleNodeSQLite } from "drizzle-orm/node-sqlite"
import { drizzle as drizzlePGlite } from "drizzle-orm/pglite"
import { convertV4MiniflareOptions, Miniflare } from "miniflare"
import { afterEach, describe, expect, inject, test, vi } from "vitest"
import { type ActionName, createAuthClient } from "../src/client"
import { createAuthDatabase } from "../src/database"
import { compileStep } from "../src/database_statements"
import { createDrizzleAuthDatabase } from "../src/drizzle"
import { stripErrorParams } from "../src/error_redaction"
import { type Auth, createAuth } from "../src/index"
import { logActionErrorResult } from "../src/logging"
import { generateSQL } from "../src/schema"
import { Semaphore } from "../src/semaphore"
import { createServer, createSharedServer } from "../src/server"
import { hashUserPassword } from "../src/user"
import {
  createTestApp,
  expectOk,
  newPassword,
  origin,
  password,
  signUp,
  type TestApp,
  totpEncryptionKey,
  verifyIdentityWithEmailCode,
  verifySignupEmailAddress,
  getPageSessionIds
} from "./helpers/app"
import {
  type CreateTestDatabase,
  createDrizzleNodeSQLiteDatabase,
  createDrizzlePostgresDatabase,
  createDrizzleSQLiteProxyDatabase,
  createDrizzleStablePostgresDatabase,
  createDrizzleStableSQLiteProxyDatabase,
  createSQLiteDatabase,
  type SchemaConfig,
  type TestDatabase
} from "./helpers/databases"
import { DocumentDatabase } from "./helpers/document_database"
import { getTOTP, verifyTwoFactorRegistration } from "./helpers/two_factor"

const emailAddress = "user@example.com"

const baseSchemaConfig: SchemaConfig = {
  authMethods: { password: true, passkey: false, signinCode: false, oauth: false },
  passkeyOnly: false,
  twoFactor: false,
  twoFactorTOTP: false,
  emailAddress: true,
  phoneNumber: false,
  username: false,
  ipCountry: false,
  rateLimitsInDatabase: false
}

const openDatabases: TestDatabase[] = []
const closeCallbacks: (() => Promise<void> | void)[] = []

afterEach(async () => {
  while (openDatabases.length > 0) {
    await openDatabases.pop()!.close()
  }

  while (closeCallbacks.length > 0) {
    await closeCallbacks.pop()!()
  }
})

function trackDatabase(database: TestDatabase): TestDatabase {
  openDatabases.push(database)
  return database
}

function serializeError(error: unknown, seen = new Set<unknown>()): string {
  if (error === null || typeof error !== "object") {
    return String(error)
  }

  if (seen.has(error)) {
    return ""
  }

  seen.add(error)

  const parts: string[] = error instanceof Error ? [error.toString()] : []
  const record: Record<string, unknown> = {}

  for (const key of Object.getOwnPropertyNames(error)) {
    const value = (error as Record<string, unknown>)[key]

    if (key === "cause") {
      parts.push(serializeError(value, seen))
    } else if (typeof value === "string") {
      parts.push(value)
      record[key] = value
    } else {
      record[key] = value
    }
  }

  try {
    parts.push(JSON.stringify(record))
  } catch {
    // Ignore non-serializable fields.
  }

  return parts.join("\n")
}

function createBrowserForAuth(auth: Pick<Auth, "handleRequest">) {
  const cookies = new Map<string, string>()

  function getHeaders(): Record<string, string> {
    return {
      "Sec-Fetch-Site": "same-origin",
      Cookie: Array.from(cookies, ([name, value]) => `${name}=${value}`).join("; ")
    }
  }

  function saveCookies(headers: Headers): void {
    for (const cookie of headers.getSetCookie()) {
      const [pair] = cookie.split("; ")
      const name = pair!.slice(0, pair!.indexOf("="))

      if (cookie.includes("Max-Age=0;")) {
        cookies.delete(name)
      } else {
        cookies.set(name, pair!.slice(name.length + 1))
      }
    }
  }

  const client = createAuthClient({
    baseURL: origin,
    fetch: async (url, init) => {
      const response = await auth.handleRequest({
        request: new Request(url, {
          ...init,
          headers: { ...(init.headers as Record<string, string>), ...getHeaders() }
        })
      })

      saveCookies(response.headers)
      return response
    }
  })

  return {
    cookies,
    sendAction: client.sendAction,
    async run<A extends ActionName>(action: A, values?: Record<string, unknown>) {
      const result = await client.sendAction(
        action,
        ...([{ ...getPageSessionIds({ cookies }), ...values }] as any)
      )

      return result.ok ? "ok" : result.errorCode
    }
  }
}

describe("Drizzle error parameter redaction", () => {
  test("strips bound parameters from raw Drizzle errors on SQLite (node:sqlite)", async () => {
    const sentinel = "sqlite-sentinel-secret@example.com"
    const client = new DatabaseSync(":memory:", { enableForeignKeyConstraints: true })
    closeCallbacks.push(() => client.close())
    client.exec(generateSQL({ ...baseSchemaConfig, dialect: "sqlite" }))
    client.exec('DROP TABLE "user"')

    const db = drizzleNodeSQLite({ client, paramsInErrors: true })

    const rawQuery = {
      getSQL: () => rawQuery,
      toQuery: () => ({
        sql: 'SELECT id FROM "user" WHERE email_address = ?',
        params: [sentinel]
      })
    }

    // Confirm raw Drizzle includes the bound parameter on its error before redaction.
    let rawError: unknown

    try {
      db.all(rawQuery as any)
    } catch (error) {
      rawError = error
    }

    expect(rawError).toBeInstanceOf(Error)
    expect("params" in (rawError as object)).toBe(true)
    expect((rawError as Error).message).toContain(sentinel)

    const adapter = createDrizzleAuthDatabase({ db })

    const queryError = await adapter
      .findOne("user", { where: { emailAddress: sentinel }, select: ["id"] })
      .catch((error: unknown) => error)

    expect(queryError).toBeInstanceOf(Error)
    expect((queryError as Error).name).not.toBe("DrizzleQueryError")
    expect("params" in (queryError as object)).toBe(false)
    expect(serializeError(queryError)).not.toContain(sentinel)

    const txError = await adapter
      .transaction([{ findOne: "user", where: { emailAddress: sentinel }, select: ["id"] }])
      .catch((error: unknown) => error)

    expect(txError).toBeInstanceOf(Error)
    expect((txError as Error).name).not.toBe("DrizzleQueryError")
    expect("params" in (txError as object)).toBe(false)
    expect(serializeError(txError)).not.toContain(sentinel)
  })

  test("strips bound parameters from Drizzle and PGlite errors on Postgres (PGlite)", async () => {
    const sentinel = "postgres-sentinel-secret@example.com"

    const client = new PGlite({
      loadDataDir: await openAsBlob(inject("emptyPostgresFile")),
      parsers: { [types.INT8]: (value) => value }
    })

    closeCallbacks.push(() => client.close())
    await client.exec(generateSQL({ ...baseSchemaConfig, dialect: "postgresql" }))
    await client.exec('DROP TABLE "user" CASCADE')

    const db = drizzlePGlite({ client, paramsInErrors: true })

    const rawQuery = {
      getSQL: () => rawQuery,
      toQuery: () => ({
        sql: 'SELECT id FROM "user" WHERE email_address = $1',
        params: [sentinel]
      })
    }

    // Confirm raw Drizzle includes the bound parameter in its error message before redaction.
    const rawError = await db.execute(rawQuery as any).catch((error: unknown) => error)
    expect(rawError).toBeInstanceOf(Error)
    expect((rawError as Error).name).toBe("DrizzleQueryError")
    expect((rawError as Error).message).toContain(sentinel)

    const adapter = createDrizzleAuthDatabase({ db })

    const queryError = await adapter
      .findOne("user", { where: { emailAddress: sentinel }, select: ["id"] })
      .catch((error: unknown) => error)

    expect(queryError).toBeInstanceOf(Error)
    expect((queryError as Error).name).not.toBe("DrizzleQueryError")
    expect("params" in (queryError as object)).toBe(false)
    expect(Object.getOwnPropertyNames(queryError as object)).not.toContain("params")
    expect((queryError as Error).message).not.toContain(sentinel)
    expect(String(queryError)).not.toContain(sentinel)
    expect(JSON.stringify(queryError)).not.toContain(sentinel)
    expect(serializeError(queryError)).not.toContain(sentinel)
    expect((queryError as Error).stack ?? "").not.toContain(sentinel)
    expect((queryError as { cause?: unknown }).cause).toBeUndefined()

    const txError = await adapter
      .transaction([{ findOne: "user", where: { emailAddress: sentinel }, select: ["id"] }])
      .catch((error: unknown) => error)

    expect(txError).toBeInstanceOf(Error)
    expect((txError as Error).name).not.toBe("DrizzleQueryError")
    expect("params" in (txError as object)).toBe(false)
    expect(Object.getOwnPropertyNames(txError as object)).not.toContain("params")
    expect((txError as Error).message).not.toContain(sentinel)
    expect(String(txError)).not.toContain(sentinel)
    expect(JSON.stringify(txError)).not.toContain(sentinel)
    expect(serializeError(txError)).not.toContain(sentinel)
    expect((txError as Error).stack ?? "").not.toContain(sentinel)
    expect((txError as { cause?: unknown }).cause).toBeUndefined()
  })

  describe.each<{
    name: string
    createDatabase: CreateTestDatabase
    dropUserSQL: string
  }>([
    {
      name: "SQLite (drizzle-orm/node-sqlite)",
      createDatabase: createDrizzleNodeSQLiteDatabase,
      dropUserSQL: "DROP TABLE user"
    },
    {
      name: "SQLite (drizzle-orm/sqlite-proxy)",
      createDatabase: createDrizzleSQLiteProxyDatabase,
      dropUserSQL: "DROP TABLE user"
    },
    {
      name: "SQLite (drizzle-orm 0.45 sqlite-proxy with params in errors)",
      createDatabase: createDrizzleStableSQLiteProxyDatabase,
      dropUserSQL: "DROP TABLE user"
    },
    {
      name: "Postgres (drizzle-orm/pglite)",
      createDatabase: createDrizzlePostgresDatabase,
      dropUserSQL: "DROP TABLE user CASCADE"
    },
    {
      name: "Postgres (drizzle-orm 0.45 pglite with params in errors)",
      createDatabase: createDrizzleStablePostgresDatabase,
      dropUserSQL: "DROP TABLE user CASCADE"
    }
  ])(
    "does not leak parameters into action or request error logs on $name",
    ({ createDatabase, dropUserSQL }) => {
      test("redacts parameters for action_internal_error and request_error", async () => {
        const app = await createTestApp({ createDatabase, rateLimit: false })
        trackDatabase(app.database)
        await app.database.query(dropUserSQL)

        const sentinelEmail = "leak-check-email-9f2c71a@example.com"
        const sentinelUserId = "leak-check-user-id-8b4e90d"

        const actionResult = await app
          .openBrowser()
          .run("start_signup", { emailAddress: sentinelEmail })

        expect(actionResult).toBe("unexpected_error")

        expect(app.logs).toContainEqual(
          expect.objectContaining({
            type: "action_internal_error",
            action: "start_signup"
          })
        )

        expect(JSON.stringify(app.logs)).not.toContain(sentinelEmail)

        app.logs.length = 0

        const routeError = await app.auth.getUser(sentinelUserId).catch((error: unknown) => error)
        expect(routeError).toBeInstanceOf(Error)
        expect(serializeError(routeError)).not.toContain(sentinelUserId)

        expect(app.logs).toContainEqual(
          expect.objectContaining({
            type: "request_error",
            action: "getUser"
          })
        )

        expect(JSON.stringify(app.logs)).not.toContain(sentinelUserId)
      })
    }
  )
})

describe("TOTP encryption key startup check", () => {
  const send = async () => {}

  function createTOTPAuthOptions(
    database: Parameters<typeof createAuth>[0]["database"],
    encryptionKey: unknown
  ) {
    return {
      database,
      emailAddress: {
        sendSignupEmailAddressVerificationCodeEmail: send,
        sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send,
        sendIdentityVerificationEmailCode: send
      },
      password: {
        sendPasswordResetEmailCodeEmail: send,
        twoFactor: {
          totp: {
            issuer: "Example",
            encryptionKey: encryptionKey as string
          }
        }
      }
    }
  }

  test.each(["", "short", "a".repeat(31)])(
    "throws when encryptionKey string is shorter than 32 characters (%j)",
    (shortKey) => {
      expect(() => createAuth(createTOTPAuthOptions(new DocumentDatabase(), shortKey))).toThrow(
        "password.twoFactor.totp.encryptionKey must have at least 32 characters"
      )
    }
  )

  test.each([
    [[totpEncryptionKey, "short"]],
    [["short", totpEncryptionKey]],
    [[totpEncryptionKey, "a".repeat(31)]],
    [[""]],
    [[123]],
    [[totpEncryptionKey, null]],
    [[totpEncryptionKey, undefined]]
  ])("throws when encryptionKey array contains an invalid key (%j)", (keys) => {
    expect(() => createAuth(createTOTPAuthOptions(new DocumentDatabase(), keys))).toThrow(
      "password.twoFactor.totp.encryptionKey must have at least 32 characters"
    )
  })

  test("throws on empty array, sparse array, or non-string scalar encryptionKey", () => {
    expect(() => createAuth(createTOTPAuthOptions(new DocumentDatabase(), []))).toThrow(
      "password.twoFactor.totp.encryptionKey must not be empty"
    )

    const sparse = [totpEncryptionKey]
    sparse.length = 2

    expect(() => createAuth(createTOTPAuthOptions(new DocumentDatabase(), sparse))).toThrow(
      "password.twoFactor.totp.encryptionKey must have at least 32 characters"
    )

    for (const invalid of [123, null, {}]) {
      expect(() => createAuth(createTOTPAuthOptions(new DocumentDatabase(), invalid))).toThrow(
        "password.twoFactor.totp.encryptionKey must have at least 32 characters"
      )
    }
  })

  test("accepts an encryptionKey string or rotation array of exactly 32 characters", () => {
    const exactKey = "a".repeat(32)
    const olderExactKey = "b".repeat(32)

    expect(() => createAuth(createTOTPAuthOptions(new DocumentDatabase(), exactKey))).not.toThrow()

    expect(() =>
      createAuth(createTOTPAuthOptions(new DocumentDatabase(), [exactKey, olderExactKey]))
    ).not.toThrow()
  })

  test("defers failure when encryptionKey is undefined until first TOTP encryption use", async () => {
    const database = trackDatabase(
      await createSQLiteDatabase({
        ...baseSchemaConfig,
        twoFactor: true,
        twoFactorTOTP: true
      })
    )

    const logs: Record<string, unknown>[] = []

    vi.spyOn(console, "log").mockImplementation((line: string) => {
      logs.push(JSON.parse(line))
    })

    const codes = new Map<string, string>()

    const auth = createAuth({
      database: database.database,
      rateLimit: false,
      emailAddress: {
        sendSignupEmailAddressVerificationCodeEmail: async (_, code) => {
          codes.set("signup", code)
        },
        sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send,
        sendIdentityVerificationEmailCode: async (_, code) => {
          codes.set("identity", code)
        }
      },
      password: {
        sendPasswordResetEmailCodeEmail: send,
        twoFactor: {
          totp: {
            issuer: "Example",
            encryptionKey: undefined as unknown as string
          }
        }
      }
    })

    vi.stubGlobal("fetch", async () => new Response(`${"0".repeat(35)}:1\r\n`))

    const browser = createBrowserForAuth(auth)
    await expectOk(browser.run("start_signup", { emailAddress }))

    await expectOk(
      browser.run("verify_signup_email_address_verification_code", {
        verificationCode: codes.get("signup")!
      })
    )

    await expectOk(browser.run("set_signup_password", { password }))
    await expectOk(browser.run("start_two_factor_registration"))
    await expectOk(browser.run("issue_identity_verification_email_code"))

    await expectOk(
      browser.run("verify_identity_verification_email_code", {
        emailCode: codes.get("identity")!
      })
    )

    const result = await browser.run("issue_two_factor_registration_totp_key")
    expect(result).toBe("unexpected_error")

    expect(logs).toContainEqual(
      expect.objectContaining({
        type: "action_internal_error",
        action: "issue_two_factor_registration_totp_key",
        message: expect.stringContaining("password.twoFactor.totp.encryptionKey is not set")
      })
    )
  })

  test("defers failure when encryptionKey is undefined until first TOTP decryption use", async () => {
    const setupApp = await createTestApp({
      methods: ["password"],
      twoFactor: { methods: ["totp"], encryptionKey: totpEncryptionKey },
      rateLimit: false
    })

    trackDatabase(setupApp.database)
    const setupBrowser = setupApp.openBrowser()
    await signUp(setupApp, setupBrowser)
    await expectOk(setupBrowser.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(setupApp, setupBrowser)
    const { totpKey } = await verifyTwoFactorRegistration(setupApp, setupBrowser, "totp")

    setupApp.logs.length = 0

    const authWithoutKey = createAuth({
      database: setupApp.database.database,
      rateLimit: false,
      emailAddress: {
        sendSignupEmailAddressVerificationCodeEmail: send,
        sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send,
        sendIdentityVerificationEmailCode: send
      },
      password: {
        sendPasswordResetEmailCodeEmail: send,
        twoFactor: {
          totp: {
            issuer: "Example",
            encryptionKey: undefined as unknown as string
          }
        }
      }
    })

    const visitor = createBrowserForAuth(authWithoutKey)
    expect(await visitor.run("sign_in", { emailAddress, password })).toBe("two_factor_required")

    const verifyResult = await visitor.run("verify_two_factor_verification_totp", {
      totp: getTOTP(totpKey)
    })

    expect(verifyResult).toBe("unexpected_error")
    expect(visitor.cookies.has("__Host-session_token")).toBe(false)

    expect(setupApp.logs).toContainEqual(
      expect.objectContaining({
        type: "action_internal_error",
        action: "verify_two_factor_verification_totp",
        message: expect.stringContaining("password.twoFactor.totp.encryptionKey is not set")
      })
    )
  })
})

describe("HIBP password strength check fail-closed behavior", () => {
  const hibpFailureCases = [
    {
      name: "HTTP 503 response",
      stub: () => new Response("Service Unavailable", { status: 503 }),
      expectedLogMessage: "received status code 503"
    },
    {
      name: "network error rejection",
      stub: () => Promise.reject(new TypeError("network down")),
      expectedLogMessage: "network down"
    }
  ]

  function stubHibpFailure(stub: () => Response | Promise<Response>) {
    const previousFetch = globalThis.fetch

    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      if (String(input).startsWith("https://api.pwnedpasswords.com/range/")) {
        return await stub()
      }

      return await previousFetch(input, init)
    })

    return () => {
      vi.stubGlobal("fetch", previousFetch)
    }
  }

  describe.each(hibpFailureCases)("when HIBP returns $name", ({ stub, expectedLogMessage }) => {
    test("sign-up fails closed without creating a user or session", async () => {
      const app = await createTestApp({ rateLimit: false })
      trackDatabase(app.database)
      const browser = app.openBrowser()
      await verifySignupEmailAddress(app, browser, emailAddress)

      const restoreFetch = stubHibpFailure(stub)

      try {
        const result = await browser.run("set_signup_password", { password })
        expect(result).toBe("unexpected_error")
      } finally {
        restoreFetch()
      }

      expect(await app.database.count("user")).toBe(0)
      expect(await app.database.count("session")).toBe(0)
      expect(browser.cookies.has("__Host-session_token")).toBe(false)

      expect(app.logs).toContainEqual(
        expect.objectContaining({
          type: "action_internal_error",
          action: "set_signup_password",
          message: expect.stringContaining(expectedLogMessage)
        })
      )
    })

    test("password update fails closed without changing the password", async () => {
      const app = await createTestApp({ rateLimit: false })
      trackDatabase(app.database)
      const browser = app.openBrowser()
      await signUp(app, browser)

      await expectOk(browser.run("start_password_update"))
      await expectOk(browser.run("verify_password_update_user_password", { password }))
      app.emails.length = 0

      const restoreFetch = stubHibpFailure(stub)

      try {
        const result = await browser.run("set_password_update_new_password", { newPassword })
        expect(result).toBe("unexpected_error")
      } finally {
        restoreFetch()
      }

      expect(app.emails.filter(({ type }) => type === "sendPasswordUpdatedEmail")).toHaveLength(0)

      expect(app.logs).toContainEqual(
        expect.objectContaining({
          type: "action_internal_error",
          action: "set_password_update_new_password",
          message: expect.stringContaining(expectedLogMessage)
        })
      )

      expect(await app.openBrowser().run("sign_in", { emailAddress, password: newPassword })).toBe(
        "incorrect_password"
      )

      expect(await app.openBrowser().run("sign_in", { emailAddress, password })).toBe("ok")
    })

    test("password reset fails closed without changing the password or issuing a session", async () => {
      const app = await createTestApp({ rateLimit: false })
      trackDatabase(app.database)
      await signUp(app, app.openBrowser())

      const resetBrowser = app.openBrowser()
      await expectOk(resetBrowser.run("start_password_reset", { emailAddress }))

      await expectOk(
        resetBrowser.run("verify_password_reset_email_code", {
          emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
        })
      )

      app.emails.length = 0

      const restoreFetch = stubHibpFailure(stub)

      try {
        const result = await resetBrowser.run("set_password_reset_new_password", { newPassword })
        expect(result).toBe("unexpected_error")
      } finally {
        restoreFetch()
      }

      expect(resetBrowser.cookies.has("__Host-session_token")).toBe(false)
      expect(app.emails.filter(({ type }) => type === "sendPasswordUpdatedEmail")).toHaveLength(0)

      expect(app.logs).toContainEqual(
        expect.objectContaining({
          type: "action_internal_error",
          action: "set_password_reset_new_password",
          message: expect.stringContaining(expectedLogMessage)
        })
      )

      expect(await app.openBrowser().run("sign_in", { emailAddress, password: newPassword })).toBe(
        "incorrect_password"
      )

      expect(await app.openBrowser().run("sign_in", { emailAddress, password })).toBe("ok")
    })
  })
})

describe("Semaphore", () => {
  test.each([1, 2, 3])("never exceeds max concurrency of %i", async (limit) => {
    const semaphore = new Semaphore(limit)
    let active = 0
    let maxActive = 0
    let completed = 0

    const tasks = Array.from({ length: limit * 4 }, async (_, index) => {
      await semaphore.acquire()

      try {
        active++
        maxActive = Math.max(maxActive, active)
        expect(active).toBeLessThanOrEqual(limit)

        // Yield across microtasks/timers so concurrent tasks overlap if concurrency is violated.
        await new Promise((resolve) => setTimeout(resolve, (index % 3) + 1))
        completed++
      } finally {
        active--
        semaphore.release()
      }
    })

    await Promise.all(tasks)

    expect(active).toBe(0)
    expect(maxActive).toBe(limit)
    expect(completed).toBe(limit * 4)
  })

  test("wakes waiting callers in strict FIFO order on release", async () => {
    const semaphore = new Semaphore(2)
    await semaphore.acquire()
    await semaphore.acquire()

    const acquired: number[] = []

    const waiters = [1, 2, 3, 4].map((id) =>
      semaphore.acquire().then(() => {
        acquired.push(id)
      })
    )

    await Promise.resolve()
    expect(acquired).toEqual([])

    for (const expectedId of [1, 2, 3, 4]) {
      semaphore.release()
      await waiters[expectedId - 1]
      expect(acquired).toEqual(Array.from({ length: expectedId }, (_, index) => index + 1))
    }

    // Releasing the remaining held permits restores capacity for immediate acquisition.
    semaphore.release()
    semaphore.release()

    let immediateAcquired = false

    const immediate = semaphore.acquire().then(() => {
      immediateAcquired = true
    })

    await immediate
    expect(immediateAcquired).toBe(true)
    semaphore.release()
  })
})

describe("Custom rateLimit callback throwing an error", () => {
  const throwModes = [
    {
      name: "throws synchronously",
      fail: (message: string): never => {
        throw new Error(message)
      }
    },
    {
      name: "rejects asynchronously",
      fail: async (message: string): Promise<boolean> => {
        throw new Error(message)
      }
    }
  ]

  describe.each(throwModes)("when custom rateLimit $name", ({ fail }) => {
    test("fails closed on start_signup without sending emails or creating verifications", async () => {
      const app = await createTestApp({
        rateLimit: () => fail("rate limit store unavailable")
      })

      trackDatabase(app.database)
      const browser = app.openBrowser()
      const result = await browser.run("start_signup", { emailAddress })

      expect(result).toBe("unexpected_error")
      expect(app.emails).toEqual([])
      expect(await app.database.count("verification")).toBe(0)
      expect(browser.cookies.size).toBe(0)

      expect(app.logs).toContainEqual(
        expect.objectContaining({
          type: "action_internal_error",
          action: "start_signup",
          message: expect.stringContaining("rate limit store unavailable")
        })
      )
    })

    test("fails closed on set_signup_password without creating a user or session", async () => {
      const app = await createTestApp({
        rateLimit: (key) => {
          if (key.startsWith("userSetPasswordRateLimit:")) {
            return fail("redis connection lost")
          }

          return true
        }
      })

      trackDatabase(app.database)
      const browser = app.openBrowser()
      await verifySignupEmailAddress(app, browser, emailAddress)

      const result = await browser.run("set_signup_password", { password })
      expect(result).toBe("unexpected_error")
      expect(await app.database.count("user")).toBe(0)
      expect(await app.database.count("session")).toBe(0)
      expect(browser.cookies.has("__Host-session_token")).toBe(false)

      expect(app.logs).toContainEqual(
        expect.objectContaining({
          type: "action_internal_error",
          action: "set_signup_password",
          message: expect.stringContaining("redis connection lost")
        })
      )
    })

    test("fails closed on sign_in without issuing a session", async () => {
      let shouldFail = false

      const app: TestApp = await createTestApp({
        rateLimit: (key) => {
          if (shouldFail && key.startsWith("userPasswordAuthenticationRateLimit:")) {
            return fail("rate limiter exploded")
          }

          return true
        }
      })

      trackDatabase(app.database)
      await signUp(app, app.openBrowser())
      expect(await app.database.count("session")).toBe(1)

      shouldFail = true
      const visitor = app.openBrowser()
      const result = await visitor.run("sign_in", { emailAddress, password })

      expect(result).toBe("unexpected_error")
      expect(visitor.cookies.has("__Host-session_token")).toBe(false)
      expect(await app.database.count("session")).toBe(1)

      expect(app.logs).toContainEqual(
        expect.objectContaining({
          type: "action_internal_error",
          action: "sign_in",
          message: expect.stringContaining("rate limiter exploded")
        })
      )
    })
  })
})

describe("Core hardening controls", () => {
  const send = async () => {}

  const minimalOptions = () => ({
    database: new DocumentDatabase(),
    emailAddress: {
      sendSignupEmailAddressVerificationCodeEmail: send,
      sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send
    },
    password: { sendPasswordResetEmailCodeEmail: send }
  })

  test("the leaked password check refuses redirects", async () => {
    const app = await createTestApp({ rateLimit: false })
    trackDatabase(app.database)
    const browser = app.openBrowser()
    await verifySignupEmailAddress(app, browser, emailAddress)

    const previousFetch = globalThis.fetch
    let hibpRedirect: RequestRedirect | undefined

    let redirected = true

    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      if (String(input).startsWith("https://api.pwnedpasswords.com/range/")) {
        hibpRedirect = init?.redirect

        if (redirected) {
          return new Response(null, { status: 302, headers: { Location: "https://example.com" } })
        }
      }

      return await previousFetch(input, init)
    })

    expect(await browser.run("set_signup_password", { password })).toBe("unexpected_error")
    expect(hibpRedirect).toBe("manual")
    redirected = false
    await expectOk(browser.run("set_signup_password", { password }))
  })

  test("Cloudflare Workers support the redirect option of our requests", async () => {
    const miniflare = new Miniflare(
      convertV4MiniflareOptions({
        modules: true,
        compatibilityDate: "2026-11-01",
        script: `export default {
          fetch: () => Response.json(new Request("https://example.com", { redirect: "manual" }).redirect)
        }`
      })
    )

    try {
      const response = await miniflare.dispatchFetch("https://example.com")
      expect(await response.json()).toBe("manual")
    } finally {
      await miniflare.dispose()
    }
  })

  test("validates cookies.prefix at startup", () => {
    for (const prefix of ["a", "myapp", "my_app-2", "2app", "a".repeat(64)]) {
      expect(() => createAuth({ ...minimalOptions(), cookies: { prefix } })).not.toThrow()
    }

    for (const prefix of [
      "",
      " ",
      "my app",
      "my.app",
      "a;b",
      "a=b",
      "a,b",
      "a\r\nb",
      "a\n",
      "é",
      "_a",
      "-a",
      "__Host-",
      "__Secure-a",
      "a".repeat(65),
      true,
      false,
      1,
      null
    ]) {
      expect(
        () => createAuth({ ...minimalOptions(), cookies: { prefix: prefix as string } }),
        String(prefix)
      ).toThrow("cookies.prefix must be")
    }
  })

  test("validates cookies.domain at startup", () => {
    const longest = `${"a.".repeat(126)}a`

    for (const valid of ["example.com", ".example.com", "sub.example.com", "localhost", longest]) {
      expect(() => createAuth({ ...minimalOptions(), cookies: { domain: valid } })).not.toThrow()
    }

    for (const invalid of [
      "",
      "example.com; Secure",
      "example.com\r\nSet-Cookie: a=1",
      "..example.com",
      ".example..com",
      "-example.com",
      "example-.com",
      "example.com.",
      `${"a".repeat(64)}.com`,
      `${longest}a`,
      false,
      42,
      null,
      ["example.com"]
    ]) {
      expect(
        () => createAuth({ ...minimalOptions(), cookies: { domain: invalid as string } }),
        String(invalid)
      ).toThrow("cookies.domain must be a valid domain name")
    }
  })

  test("guards hardwareConcurrency 0/undefined and serializes hashUserPassword via cpuIntensiveSemaphore", async () => {
    for (const navValue of [
      { hardwareConcurrency: 0 },
      { hardwareConcurrency: undefined },
      undefined
    ]) {
      vi.stubGlobal("navigator", navValue)
      const shared = createSharedServer(minimalOptions())
      const server = await createServer(shared, new Request(origin))
      const salt = new Uint8Array(32).fill(1)

      const originalAcquire = server.cpuIntensiveSemaphore.acquire.bind(
        server.cpuIntensiveSemaphore
      )

      const originalRelease = server.cpuIntensiveSemaphore.release.bind(
        server.cpuIntensiveSemaphore
      )

      let active = 0
      let maxActive = 0

      server.cpuIntensiveSemaphore.acquire = async () => {
        await originalAcquire()
        active++
        maxActive = Math.max(maxActive, active)
        await new Promise((resolve) => setTimeout(resolve, 10))
      }

      server.cpuIntensiveSemaphore.release = () => {
        active--
        originalRelease()
      }

      const hashes = await Promise.all([
        hashUserPassword(server, password, salt),
        hashUserPassword(server, newPassword, salt),
        hashUserPassword(server, `${password}!`, salt)
      ])

      expect(active).toBe(0)
      expect(maxActive).toBe(1)
      expect(hashes).toHaveLength(3)

      for (const hash of hashes) {
        expect(hash).toHaveLength(32)
      }
    }
  })

  test("rejects unsafe Postgres BIGINT coercion and unknown comparison operators", async () => {
    const unsafeValues: unknown[] = ["9007199254740992", 9007199254740992n, "", "NaN", "Infinity"]

    for (const unsafe of unsafeValues) {
      const db = createAuthDatabase({
        dialect: "postgresql",
        query: async () => [[unsafe]],
        transaction: async () => [[[unsafe]]]
      })

      await expect(
        db.findOne("user", { where: { id: "u1" }, select: ["createdAt"] })
      ).rejects.toThrow("the field 'createdAt' is not a safe integer")
    }

    // Safe string and bigint values coerce cleanly.
    for (const safe of ["1700000000", 1700000000n]) {
      const db = createAuthDatabase({
        dialect: "postgresql",
        query: async () => [[safe]],
        transaction: async () => [[[safe]]]
      })

      expect(await db.findOne("user", { where: { id: "u1" }, select: ["createdAt"] })).toEqual({
        createdAt: 1700000000
      })
    }

    // Prototype keys in comparison operators are rejected instead of compiling Object.prototype methods.
    for (const op of ["toString", "constructor", "valueOf"]) {
      expect(() =>
        compileStep(
          {
            findOne: "user",
            where: { createdAt: { [op]: 1 } as never },
            select: ["id"]
          },
          "sqlite"
        )
      ).toThrow(`unknown comparison operator '${op}'`)
    }
  })

  test("redacts .params in AuthDatabase errors and keeps cloneWithoutParams __proto__-safe", async () => {
    const sentinel = "custom-driver-secret-value"

    const driverError = Object.assign(new Error("query failed"), {
      params: [sentinel],
      code: "E_CUSTOM"
    })

    const db = createAuthDatabase({
      dialect: "sqlite",
      query: async () => {
        throw driverError
      },
      transaction: async () => {
        throw driverError
      }
    })

    const caught = await db
      .findOne("user", { where: { id: "u1" }, select: ["id"] })
      .catch((error: unknown) => error)

    expect(caught).toBeInstanceOf(Error)
    expect("params" in (caught as object)).toBe(false)
    expect((caught as { code?: string }).code).toBe("E_CUSTOM")
    expect(serializeError(caught)).not.toContain(sentinel)

    // The query that looks for an optional column runs first, and also redacts .params.
    const caughtOptional = await db
      .findOne("user", {
        where: { id: "u1" },
        select: ["id"],
        optional: ["twoFactorEnabled"]
      })
      .catch((error: unknown) => error)

    expect(caughtOptional).toBeInstanceOf(Error)
    expect("params" in (caughtOptional as object)).toBe(false)
    expect((caughtOptional as { code?: string }).code).toBe("E_CUSTOM")

    // Constraint errors also redact .params from their cause.
    const constraintErr = Object.assign(new Error("UNIQUE constraint failed: user.email_address"), {
      params: [sentinel]
    })

    const constraintDb = createAuthDatabase({
      dialect: "sqlite",
      query: async () => {
        throw constraintErr
      },
      transaction: async () => {
        throw constraintErr
      }
    })

    const caughtConstraint = await constraintDb
      .insert("user", { values: { id: "u1", createdAt: 1, updatedAt: 1 } })
      .catch((error: unknown) => error)

    expect(serializeError(caughtConstraint)).not.toContain(sentinel)

    // __proto__ own property must not mutate prototype chain of cloned error/object.
    const rawObj: Record<string, unknown> = { params: [sentinel], code: "X" }
    const pollutedProto = { polluted: true }

    Object.defineProperty(rawObj, "__proto__", {
      value: pollutedProto,
      enumerable: true,
      configurable: true
    })

    const sanitizedObj = stripErrorParams(rawObj) as Record<string, unknown>
    expect(Object.getPrototypeOf(sanitizedObj)).toBe(Object.prototype)
    expect("params" in sanitizedObj).toBe(false)
    expect("polluted" in sanitizedObj).toBe(false)
  })

  test("escapes \\r, \\n, \\u2028, and \\u2029 in logs and records UTC epoch seconds", () => {
    const lines: string[] = []

    const spy = vi.spyOn(console, "log").mockImplementation((line: string) => {
      lines.push(line)
    })

    const before = Math.floor(Date.now() / 1000)

    try {
      logActionErrorResult(
        {
          logging: {
            internalError: true,
            backgroundJob: true,
            actionResult: true,
            requestEmail: false,
            requestPhoneMessage: false,
            requestEvent: false
          }
        },
        "req-1",
        "127.0.0.1",
        "sign_in",
        "bad\r\nline\u2028sep\u2029para"
      )
    } finally {
      spy.mockRestore()
    }

    const after = Math.floor(Date.now() / 1000)
    expect(lines).toHaveLength(1)
    const raw = lines[0]!
    expect(raw).not.toMatch(/[\r\n\u2028\u2029]/)
    expect(raw).toContain("\\r\\n")
    expect(raw).toContain("\\u2028")
    expect(raw).toContain("\\u2029")

    const parsed = JSON.parse(raw) as { timestamp: number; errorCode: string }
    expect(parsed.timestamp).toBeGreaterThanOrEqual(before)
    expect(parsed.timestamp).toBeLessThanOrEqual(after)
    expect(parsed.errorCode).toBe("bad\r\nline\u2028sep\u2029para")
  })
})
