import { describe, expect, test } from "vitest"
import {
  advanceTime,
  createTestApp,
  expectOk,
  hour,
  leakedPassword,
  newPassword,
  password,
  signUp
} from "./helpers/app"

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

  test("keeps other devices signed in", async () => {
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
    expect(await signedInBrowser.run("sign_out")).toBe("ok")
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
