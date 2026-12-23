import { describe, expect, test, vi } from "vitest"
import { AuthDatabase } from "../src/database"
import type { Dialect } from "../src/database_names"
import { compileStep, type DatabaseStatement } from "../src/database_statements"
import {
  type Browser,
  createTestApp,
  expectOk,
  newPassword,
  password,
  signUp,
  type TestApp,
  type TestAppOptions
} from "./helpers/app"
import { createDrizzlePostgresDatabase, createSQLiteDatabase } from "./helpers/databases"
import { setTwoFactorMethods } from "./helpers/two_factor"

const emailAddress = "user@example.com"
const phoneNumber = "+14155550123"
const otherUserCount = 10_000

const allowPasskeyOnly: TestAppOptions = { phoneNumber: true, allowPasskeyOnly: true }

const withTwoFactor: TestAppOptions = {
  ...allowPasskeyOnly,
  twoFactor: { methods: ["email_code", "phone_code"] }
}

async function startEmailCodeSignin(app: TestApp, browser: Browser) {
  await expectOk(browser.run("start_email_code_signin", { emailAddress }))
  const emailCode = app.lastCode("sendSigninEmailCode")
  return () => browser.run("verify_email_code_signin_email_code", { emailCode })
}

async function startPhoneCodeSignin(app: TestApp, browser: Browser) {
  await expectOk(browser.run("start_phone_code_signin", { phoneNumber }))
  const phoneCode = app.lastCode("sendSigninPhoneCode")
  return () => browser.run("verify_phone_code_signin_phone_code", { phoneCode })
}

async function startPasswordReset(app: TestApp, browser: Browser) {
  await expectOk(browser.run("start_password_reset", { emailAddress }))

  await expectOk(
    browser.run("verify_password_reset_email_code", {
      emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
    })
  )

  return () => browser.run("set_password_reset_new_password", { newPassword })
}

async function startTwoFactorSignin(app: TestApp, browser: Browser) {
  await setTwoFactorMethods(app, ["phone_code"])

  expect(await browser.run("sign_in", { emailAddress, password })).toBe("two_factor_required")

  await expectOk(browser.run("issue_two_factor_verification_phone_code"))
  const phoneCode = app.lastCode("sendTwoFactorPhoneCode")
  return () => browser.run("verify_two_factor_verification_phone_code", { phoneCode })
}

const flows = [
  { flow: "an email code sign-in", options: allowPasskeyOnly, start: startEmailCodeSignin },
  { flow: "a phone code sign-in", options: allowPasskeyOnly, start: startPhoneCodeSignin },
  { flow: "a password reset", options: allowPasskeyOnly, start: startPasswordReset },
  {
    flow: "a password reset with two-step verification",
    options: withTwoFactor,
    start: startPasswordReset
  },
  {
    flow: "a sign-in with two-step verification",
    options: withTwoFactor,
    start: startTwoFactorSignin
  }
]

// Nobody else has two-step verification or only allows passkeys.
async function createOtherUsers(app: TestApp, count: number) {
  const values = Array.from({ length: count }, (_, index) => `('other${index}', 0, 0)`).join(", ")
  await app.database.query(`INSERT INTO user (id, created_at, updated_at) VALUES ${values}`)
}

function toLiteral(param: unknown): string {
  if (param === null) {
    return "NULL"
  }

  if (typeof param === "number" || typeof param === "boolean") {
    // In capitals, because it isn't a name to convert.
    return String(param).toUpperCase()
  }

  // The plan doesn't depend on the bytes of a hash.
  return typeof param === "string" ? `'${param}'` : "''"
}

// The access to the user table in the plan of each statement.
async function getUserAccess(
  app: TestApp,
  prefix: string,
  { statement, params }: DatabaseStatement
) {
  let index = 0

  const query = statement.replace(/'[^']*'|\?/g, (match: string) =>
    match === "?" ? toLiteral(params[index++]) : match
  )

  const rows = await app.database.query(`${prefix} ${query}`)

  return rows
    .map((row) => String(row.detail ?? row["QUERY PLAN"]))
    .filter((step) => /\b(SCAN|SEARCH) user\b|(Scan|Update).* on "user"/.test(step))
}

describe.each([
  {
    database: "SQLite",
    dialect: "sqlite" as Dialect,
    createDatabase: createSQLiteDatabase,
    prefix: "EXPLAIN QUERY PLAN"
  },
  {
    database: "Postgres",
    dialect: "postgresql" as Dialect,
    createDatabase: createDrizzlePostgresDatabase,
    prefix: "EXPLAIN"
  }
])("$database", ({ dialect, createDatabase, prefix }) => {
  test.each(flows)("$flow only reads its own user", async ({ options, start }) => {
    const app = await createTestApp({ ...options, createDatabase })
    const userId = await signUp(app, app.openBrowser())
    await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}'`)
    const browser = app.openBrowser()
    const complete = await start(app, browser)
    await createOtherUsers(app, otherUserCount)
    await app.database.query("ANALYZE")

    const transaction = vi.spyOn(AuthDatabase.prototype, "transaction")
    await expectOk(complete())

    const statements = transaction.mock.calls.flatMap(([list]) =>
      list.map((step) => compileStep(step, dialect))
    )

    const steps: string[] = []

    for (const statement of statements) {
      steps.push(...(await getUserAccess(app, prefix, statement)))
    }

    expect(steps.length).toBeGreaterThan(0)
    expect(steps.filter((step) => /SCAN|Seq Scan/.test(step))).toEqual([])

    const { authSession } = await app.auth.validateRequestAuthSessionToken(browser.openPage())
    expect(authSession.userId).toBe(userId)
    await app.database.close()
  })

  // The other users would be allowed.
  test.each(flows)("$flow is refused when its own user only allows passkeys", async (flow) => {
    const app = await createTestApp({ ...flow.options, createDatabase })
    const userId = await signUp(app, app.openBrowser())
    await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}'`)
    const complete = await flow.start(app, app.openBrowser())
    await createOtherUsers(app, 10)
    const sessionCount = await app.database.count("session")

    await app.database.query(`UPDATE user SET passkey_only = TRUE WHERE id = '${userId}'`)
    expect(await complete()).toBe("conflict")
    expect(await app.database.count("session")).toBe(sessionCount)

    await app.database.query("UPDATE user SET passkey_only = FALSE")

    if (flow.options.twoFactor !== undefined) {
      await setTwoFactorMethods(app, [])
    }

    await expectOk(app.openBrowser().run("sign_in", { emailAddress, password }))
    await app.database.close()
  })

  test("a password reset is refused when its own user needs a second step", async () => {
    const app = await createTestApp({ ...withTwoFactor, createDatabase })
    const userId = await signUp(app, app.openBrowser())
    await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}'`)
    const complete = await startPasswordReset(app, app.openBrowser())
    await createOtherUsers(app, 10)
    const sessionCount = await app.database.count("session")

    // The action has already checked the user when this runs.
    vi.spyOn(AuthDatabase.prototype, "transaction").mockImplementationOnce(async function (
      this: AuthDatabase,
      statements
    ) {
      await app.database.query(`UPDATE user SET two_factor_enabled = TRUE WHERE id = '${userId}'`)

      return this.transaction(statements)
    })

    expect(await complete()).toBe("conflict")
    expect(await app.database.count("session")).toBe(sessionCount)

    await setTwoFactorMethods(app, [])
    await expectOk(app.openBrowser().run("sign_in", { emailAddress, password }))
    await app.database.close()
  })
})
