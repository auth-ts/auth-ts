import { convertV4MiniflareOptions, Miniflare } from "miniflare"
import { expect, test, vi } from "vitest"
import { createAuthDatabase } from "../src/index"
import { generateSQL } from "../src/schema"
import {
  advanceTime,
  type Browser,
  createTestApp,
  expectOk,
  hour,
  minute,
  newPassword,
  password,
  registerPasskey,
  signUp,
  verifyIdentityWithEmailCode
} from "../tests/helpers/app"
import { type CreateTestDatabase, createTestDatabase } from "../tests/helpers/databases"
import { getTOTP, verifyTwoFactorRegistration } from "../tests/helpers/two_factor"

// Counts what each step costs on a local Cloudflare D1. It says nothing about how long they take.

interface Cost {
  roundTrips: number
  statements: number
  rowsRead: number
  rowsWritten: number
}

interface Result {
  results: Record<string, unknown>[]
  meta: { rows_read: number; rows_written: number }
}

const otherUserCount = 300
const emailAddress = "user@example.com"
const newEmailAddress = "new@example.com"

test("Cloudflare D1", async () => {
  const miniflare = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      compatibilityDate: "2026-11-01",
      host: "127.0.0.1",
      port: 0,
      modules: true,
      script: "export default { fetch: () => new Response() }",
      d1Databases: ["DB"]
    })
  )

  const d1 = await miniflare.getD1Database("DB")
  const cost: Cost = { roundTrips: 0, statements: 0, rowsRead: 0, rowsWritten: 0 }

  const prepare = (statement: string, params: unknown[]) => d1.prepare(statement).bind(...params)

  function readRows({ results, meta }: Result): unknown[][] {
    cost.statements++
    cost.rowsRead += meta.rows_read
    cost.rowsWritten += meta.rows_written
    return results.map((row) => Object.values(row))
  }

  const createDatabase: CreateTestDatabase = async (config) => {
    const statements = generateSQL({ ...config, dialect: "sqlite" }).split(";")
    const others = Array.from({ length: otherUserCount }, (_, index) => `other${index}`)

    await d1.batch([
      ...statements.filter((statement) => statement.trim() !== "").map((sql) => d1.prepare(sql)),
      ...others.flatMap((id) => [
        prepare("INSERT INTO user (id, created_at, updated_at) VALUES (?, 0, 0)", [id]),
        prepare(
          "INSERT INTO session (id, user_id, secret_hash, created_at, updated_at, expires_at) VALUES (?, ?, x'00', 0, 0, 99999999999)",
          [id, id]
        )
      ])
    ])

    return createTestDatabase(
      "sqlite",
      config,
      createAuthDatabase({
        async query(statement, params) {
          cost.roundTrips++
          return readRows((await prepare(statement, params).all()) as Result)
        },
        async transaction(list) {
          cost.roundTrips++

          const results = await d1.batch(
            list.map(({ statement, params }) => prepare(statement, params))
          )

          return (results as Result[]).map(readRows)
        }
      }),
      async (statement) => (await d1.prepare(statement).all()).results,
      () => miniflare.dispose()
    )
  }

  advanceTime(0)

  const app = await createTestApp({
    createDatabase,
    methods: ["password", "passkey", "signinCode"],
    twoFactor: { methods: ["totp"] }
  })

  const costs: Record<string, Cost> = {}

  async function measure(
    name: string,
    run: () => Promise<unknown>,
    expected = "ok"
  ): Promise<void> {
    const before = { ...cost }
    const result = await run()

    if (typeof result === "string") {
      expect(result, name).toBe(expected)
    }

    costs[name] = {
      roundTrips: cost.roundTrips - before.roundTrips,
      statements: cost.statements - before.statements,
      rowsRead: cost.rowsRead - before.rowsRead,
      rowsWritten: cost.rowsWritten - before.rowsWritten
    }
  }

  const loadPage = async (browser: Browser) => {
    await app.auth.validateRequestAuthSessionToken(browser.openPage())
  }

  const browser = app.openBrowser()
  const other = app.openBrowser()

  await measure("start sign-up", () => browser.run("start_signup", { emailAddress }))

  await measure("verify sign-up code", () =>
    browser.run("verify_signup_email_address_verification_code", {
      verificationCode: app.lastCode("sendSignupEmailAddressVerificationCodeEmail")
    })
  )

  await measure("finish sign-up", () => browser.run("set_signup_password", { password }))
  await measure("load a page", () => loadPage(browser))

  await measure(
    "sign in, wrong password",
    () => other.run("sign_in", { emailAddress, password: newPassword }),
    "incorrect_password"
  )

  await measure("sign in", () => other.run("sign_in", { emailAddress, password }))

  await measure("send sign-in code", () => other.run("start_email_code_signin", { emailAddress }))

  await measure("sign in with code", () =>
    other.run("verify_email_code_signin_email_code", {
      emailCode: app.lastCode("sendSigninEmailCode")
    })
  )

  await measure("start email address change", () => browser.run("start_email_address_update"))
  await measure("confirm it's you", () => verifyIdentityWithEmailCode(app, browser))

  await measure("set new email address", () =>
    browser.run("set_email_address_update_new_email_address", { newEmailAddress })
  )

  await measure("finish email address change", () =>
    browser.run("verify_email_address_update_new_email_address_verification_code", {
      verificationCode: app.lastCode("sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail")
    })
  )

  await measure("add a passkey", async () => {
    await registerPasskey(app, browser)
  })

  await measure("start password change", () => browser.run("start_password_update"))

  await measure("verify old password", () =>
    browser.run("verify_password_update_user_password", { password })
  )

  await measure("finish password change", () =>
    browser.run("set_password_update_new_password", { newPassword })
  )

  await measure("start password reset", () =>
    other.run("start_password_reset", { emailAddress: newEmailAddress })
  )

  await measure("verify password reset code", () =>
    other.run("verify_password_reset_email_code", {
      emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
    })
  )

  await measure("finish password reset", () =>
    other.run("set_password_reset_new_password", { newPassword: password })
  )

  advanceTime(hour)
  await measure("load a page, extending the session", () => loadPage(other))
  await expectOk(other.run("start_two_factor_registration"))
  await verifyIdentityWithEmailCode(app, other)
  let totpKey = ""

  await measure("add an authenticator app", async () => {
    ;({ totpKey } = await verifyTwoFactorRegistration(app, other, "totp"))
  })

  advanceTime(minute)
  const next = app.openBrowser()

  await measure(
    "sign in, first step",
    () => next.run("sign_in", { emailAddress: newEmailAddress, password }),
    "two_factor_required"
  )

  await measure("sign in, second step", () =>
    next.run("verify_two_factor_verification_totp", { totp: getTOTP(totpKey) })
  )

  await measure("sign out", () => next.run("sign_out"))
  await measure("clean the database", () => app.auth.cleanDatabase())

  const many = app.openBrowser()
  const userId = await signUp(app, many, { emailAddress: "many@example.com" })

  await d1.batch(
    Array.from({ length: 300 }, (_, index) =>
      prepare(
        "INSERT INTO session (id, user_id, secret_hash, created_at, updated_at, expires_at) VALUES (?, ?, x'00', 0, 0, 99999999999)",
        [`many${index}`, userId]
      )
    )
  )

  await measure("sign a user out of 301 sessions", () => app.auth.deleteUserAuthSessions(userId))

  const total = { roundTrips: 0, statements: 0, rowsRead: 0, rowsWritten: 0 }

  for (const step of Object.values(costs)) {
    for (const key of Object.keys(total) as (keyof Cost)[]) {
      total[key] += step[key]
    }
  }

  // The app logs to the console, which the tests read.
  vi.restoreAllMocks()
  console.table({ ...costs, total })
  await app.database.close()
})
