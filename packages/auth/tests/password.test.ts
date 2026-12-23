import { describe, expect, test, vi } from "vitest"
import {
  advanceTime,
  type Browser,
  createTestApp,
  expectOk,
  hour,
  leakedPassword,
  newPassword,
  password,
  signUp
} from "./helpers/app"
import {
  createDrizzleD1Database,
  createDrizzlePostgresDatabase,
  createSQLiteDatabase,
  createSQLiteDatabaseWithoutForeignKeys
} from "./helpers/databases"
import { recordSteps, runBefore } from "./helpers/steps"
import { setTwoFactorMethods } from "./helpers/two_factor"

const emailAddress = "user@example.com"

describe("password update", () => {
  test("changes the password", async () => {
    const app = await createTestApp()
    const browser = app.openBrowser()
    await signUp(app, browser)
    await expectOk(browser.run("start_password_update"))

    expect(await browser.run("set_password_update_new_password", { newPassword })).toBe(
      "user_identity_not_verified"
    )

    expect(
      await browser.run("verify_password_update_user_password", { password: "wrong password" })
    ).toBe("incorrect_password")

    await expectOk(browser.run("verify_password_update_user_password", { password }))

    expect(await browser.run("verify_password_update_user_password", { password })).toBe(
      "user_identity_already_verified"
    )

    expect(await browser.run("set_password_update_new_password", { newPassword: "short" })).toBe(
      "invalid_password"
    )

    expect(
      await browser.run("set_password_update_new_password", { newPassword: leakedPassword })
    ).toBe("weak_password")

    expect(await browser.run("set_password_update_new_password", { newPassword })).toBe("ok")
    expect([...browser.cookies.keys()]).toEqual(["auth_session_token"])
    expect(app.emails.at(-1)).toEqual({ type: "sendPasswordUpdatedEmail", emailAddress })

    const otherBrowser = app.openBrowser()

    expect(await otherBrowser.run("sign_in", { emailAddress, password })).toBe("incorrect_password")

    expect(await otherBrowser.run("sign_in", { emailAddress, password: newPassword })).toBe("ok")
  })

  test("can be cancelled and ends after an hour", async () => {
    const app = await createTestApp()
    const browser = app.openBrowser()
    await signUp(app, browser)
    await expectOk(browser.run("start_password_update"))
    await expectOk(browser.run("cancel_password_update"))
    expect([...browser.cookies.keys()]).toEqual(["auth_session_token"])
    await expectOk(browser.run("start_password_update"))
    advanceTime(hour)

    expect(await browser.run("verify_password_update_user_password", { password })).toBe(
      "invalid_password_update_session_token"
    )
  })
})

describe("password reset", () => {
  test("sets a new password and signs in", async () => {
    const app = await createTestApp()
    const userId = await signUp(app, app.openBrowser())
    const browser = app.openBrowser()

    expect(await browser.run("start_password_reset", { emailAddress })).toBe("ok")

    const { passwordResetSession } = await app.auth.validateRequestPasswordResetToken(
      browser.openPage()
    )

    expect(await app.auth.getPasswordResetUserEmailAddress(passwordResetSession.id)).toBe(
      emailAddress
    )

    expect(await browser.run("set_password_reset_new_password", { newPassword })).toBe(
      "verification_code_not_verified"
    )

    expect(await browser.run("verify_password_reset_email_code", { emailCode: "A" })).toBe(
      "incorrect_email_code"
    )

    const emailCode = app.lastCode("sendPasswordResetEmailCodeEmail")
    await expectOk(browser.run("verify_password_reset_email_code", { emailCode }))

    expect(await browser.run("verify_password_reset_email_code", { emailCode })).toBe(
      "user_identity_already_verified"
    )

    expect(await browser.run("set_password_reset_new_password", { newPassword: "short" })).toBe(
      "invalid_password"
    )

    expect(
      await browser.run("set_password_reset_new_password", { newPassword: leakedPassword })
    ).toBe("weak_password")

    expect(await browser.run("set_password_reset_new_password", { newPassword })).toBe("ok")
    expect([...browser.cookies.keys()]).toEqual(["auth_session_token"])
    expect(app.emails.at(-1)).toEqual({ type: "sendPasswordUpdatedEmail", emailAddress })

    const { authSession } = await app.auth.validateRequestAuthSessionToken(browser.openPage())
    expect(authSession.userId).toBe(userId)

    expect(await app.openBrowser().run("sign_in", { emailAddress, password: newPassword })).toBe(
      "ok"
    )
  })

  test("signs out other devices while keeping the new session signed in", async () => {
    const app = await createTestApp()
    const signedInBrowser = app.openBrowser()
    await signUp(app, signedInBrowser)
    const browser = app.openBrowser()
    await expectOk(browser.run("start_password_reset", { emailAddress }))

    await expectOk(
      browser.run("verify_password_reset_email_code", {
        emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
      })
    )

    await expectOk(browser.run("set_password_reset_new_password", { newPassword }))
    expect(await signedInBrowser.run("sign_out")).toBe("invalid_auth_session_token")
    expect(await browser.run("sign_out")).toBe("ok")
  })

  test("can't start without an account", async () => {
    const app = await createTestApp()
    const browser = app.openBrowser()

    expect(await browser.run("start_password_reset", { emailAddress: "user" })).toBe(
      "invalid_email_address"
    )

    expect(await browser.run("start_password_reset", { emailAddress })).toBe("user_not_found")
  })

  test("can be cancelled and ends after an hour", async () => {
    const app = await createTestApp()
    await signUp(app, app.openBrowser())
    const browser = app.openBrowser()
    await expectOk(browser.run("start_password_reset", { emailAddress }))
    await expectOk(browser.run("cancel_password_reset"))
    expect(browser.cookies.size).toBe(0)
    await expectOk(browser.run("start_password_reset", { emailAddress }))
    advanceTime(hour)

    expect(
      await browser.run("verify_password_reset_email_code", {
        emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
      })
    ).toBe("invalid_password_reset_session_token")
  })
})

describe.each([
  { name: "SQLite", createDatabase: createSQLiteDatabase },
  { name: "SQLite without foreign keys", createDatabase: createSQLiteDatabaseWithoutForeignKeys },
  { name: "D1", createDatabase: createDrizzleD1Database },
  { name: "Postgres", createDatabase: createDrizzlePostgresDatabase }
])("finishing a password reset on $name", ({ name, createDatabase }) => {
  const phoneNumber = "+14155550123"

  async function setup(withTwoFactor: boolean) {
    const app = await createTestApp({
      createDatabase,
      phoneNumber: true,
      ...(withTwoFactor && {
        twoFactor: { methods: ["totp"] }
      })
    })

    await signUp(app, app.openBrowser())
    await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}'`)
    const browser = app.openBrowser()
    await expectOk(browser.run("start_password_reset", { phoneNumber }))
    const phoneCode = app.lastCode("sendPasswordResetPhoneCode")
    await expectOk(browser.run("verify_password_reset_phone_code", { phoneCode }))
    return { app, browser }
  }

  const finish = (browser: Browser) =>
    browser.run("set_password_reset_new_password", { newPassword })

  test.each([true, false])("reads the user with the reset, two-factor: %s", async (twoFactor) => {
    const { app, browser } = await setup(twoFactor)

    const { passwordResetSession } = await app.auth.validateRequestPasswordResetToken(
      browser.openPage()
    )

    expect(passwordResetSession).not.toHaveProperty("user")

    const recorded = recordSteps()
    await expectOk(finish(browser))
    const reads = recorded.getSingleSteps().filter((step) => "findOne" in step)

    expect(reads).toEqual([
      expect.objectContaining({
        findOne: "verification",
        include: expect.objectContaining({
          user: expect.objectContaining({ select: twoFactor ? ["twoFactorEnabled"] : [] })
        })
      })
    ])

    expect(recorded.getTransactions()).toHaveLength(1)
    recorded.restore()
    await app.database.close()
  })

  test("asks for the second step, also if it was turned on at the last moment", async () => {
    const { app, browser } = await setup(true)

    const change = runBefore(
      (step) => "update" in step && step.update === "user" && "passwordHash" in step.set,
      () => setTwoFactorMethods(app, ["totp"])
    )

    expect(await finish(browser)).toBe("conflict")
    vi.restoreAllMocks()
    expect(change.hasRun()).toBe(true)
    expect(await finish(browser)).toBe("two_factor_not_verified")
    await app.database.close()
  })

  test("tells the address the user has once the password is saved", async () => {
    const { app, browser } = await setup(false)

    const change = runBefore(
      (step) => "update" in step && step.update === "user" && "passwordHash" in step.set,
      () => app.database.query("UPDATE user SET email_address = 'new@example.com'")
    )

    await expectOk(finish(browser))
    vi.restoreAllMocks()
    expect(change.hasRun()).toBe(true)

    expect(app.emails.findLast(({ type }) => type === "sendPasswordUpdatedEmail")).toEqual({
      type: "sendPasswordUpdatedEmail",
      emailAddress: "new@example.com"
    })

    await app.database.close()
  })

  test("is refused once the user is gone", async () => {
    const { app, browser } = await setup(true)
    await app.database.query("DELETE FROM user")

    expect(await finish(browser)).toBe(
      name === "SQLite without foreign keys" ? "conflict" : "invalid_password_reset_session_token"
    )

    expect(app.logs).toEqual([])
    await app.database.close()
  })
})
