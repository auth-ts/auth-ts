import { openAsBlob } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { PGlite, types } from "@electric-sql/pglite"
import { drizzle as drizzleNodeSQLite } from "drizzle-orm/node-sqlite"
import { drizzle as drizzlePGlite } from "drizzle-orm/pglite"
import { afterEach, describe, expect, inject, test, vi } from "vitest"
import { type ActionName, createAuthClient } from "../src/client"
import { createDrizzleAuthDatabase } from "../src/drizzle"
import { type Auth, createAuth } from "../src/index"
import { generateSQL } from "../src/schema"
import { Semaphore } from "../src/semaphore"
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
  verifySignupEmailAddress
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

function createBrowserForAuth(auth: Auth) {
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
      const result = await client.sendAction(action, ...([values] as any))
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
    [[""]]
  ])("throws when encryptionKey array contains a key shorter than 32 characters (%j)", (keys) => {
    expect(() => createAuth(createTOTPAuthOptions(new DocumentDatabase(), keys))).toThrow(
      "password.twoFactor.totp.encryptionKey must have at least 32 characters"
    )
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
    expect(visitor.cookies.has("auth_session_token")).toBe(false)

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
      expect(browser.cookies.has("auth_session_token")).toBe(false)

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

      expect(resetBrowser.cookies.has("auth_session_token")).toBe(false)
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
      expect(browser.cookies.has("auth_session_token")).toBe(false)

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
      expect(visitor.cookies.has("auth_session_token")).toBe(false)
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
