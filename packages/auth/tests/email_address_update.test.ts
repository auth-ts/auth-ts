import { expect, test } from "vitest"
import {
  createTestApp,
  expectOk,
  password,
  signUp,
  verifyIdentityWithEmailCode
} from "./helpers/app"

const emailAddress = "user@example.com"
const newEmailAddress = "new@example.com"

test("changes the email address", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  await expectOk(browser.run("start_email_address_update"))

  expect(await browser.run("set_email_address_update_new_email_address", { newEmailAddress })).toBe(
    "identity_not_verified"
  )

  await verifyIdentityWithEmailCode(app, browser)

  expect(await browser.run("send_email_address_update_new_email_address_verification_code")).toBe(
    "new_email_address_not_set"
  )

  expect(await browser.run("set_email_address_update_new_email_address", { newEmailAddress })).toBe(
    "ok"
  )

  expect(app.emails.at(-1)).toEqual({
    type: "sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail",
    emailAddress: newEmailAddress,
    value: expect.stringMatching(/^\d{8}$/)
  })

  expect(
    await browser.run("verify_email_address_update_new_email_address_verification_code", {
      verificationCode: "x"
    })
  ).toBe("incorrect_verification_code")

  await expectOk(browser.run("send_email_address_update_new_email_address_verification_code"))

  expect(
    await browser.run("verify_email_address_update_new_email_address_verification_code", {
      verificationCode: app.lastCode("sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail")
    })
  ).toBe("ok")

  expect((await app.auth.getUser(userId)).emailAddress).toBe(newEmailAddress)

  expect(app.emails.at(-1)).toEqual({
    type: "sendEmailAddressUpdatedNotificationEmail",
    emailAddress
  })

  expect([...browser.cookies.keys()]).toEqual(["auth_session_token"])
  expect(await app.database.countOperations("email_address_update")).toBe(0)

  const otherBrowser = app.openBrowser()
  expect(await otherBrowser.run("sign_in", { emailAddress, password })).toBe("user_not_found")

  expect(await otherBrowser.run("sign_in", { emailAddress: newEmailAddress, password })).toBe("ok")
})

test("can be confirmed with the password", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  await expectOk(browser.run("start_email_address_update"))

  expect(
    await browser.run("verify_email_address_update_user_password", { password: "wrong password" })
  ).toBe("incorrect_password")

  expect(await browser.run("verify_email_address_update_user_password", { password })).toBe("ok")
  expect(browser.cookies.has("identity_verification_session_token")).toBe(false)
  expect(await app.database.countOperations("identity_verification")).toBe(0)

  expect(await browser.run("verify_email_address_update_user_password", { password })).toBe(
    "user_identity_already_verified"
  )
})

test("refuses an email address that isn't valid or available", async () => {
  const app = await createTestApp()
  await signUp(app, app.openBrowser(), { emailAddress: "other@example.com" })
  const browser = app.openBrowser()
  await signUp(app, browser)
  await expectOk(browser.run("start_email_address_update"))
  await expectOk(browser.run("verify_email_address_update_user_password", { password }))
  const action = "set_email_address_update_new_email_address"
  expect(await browser.run(action, { newEmailAddress: "new" })).toBe("invalid_email_address")

  expect(await browser.run(action, { newEmailAddress: "other@example.com" })).toBe(
    "email_address_already_used"
  )

  await expectOk(browser.run(action, { newEmailAddress }))
  expect(await browser.run(action, { newEmailAddress })).toBe("new_email_address_already_set")
})

test("takes the steps in order", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  await expectOk(browser.run("start_email_address_update"))
  const send = "send_email_address_update_new_email_address_verification_code"
  const verify = "verify_email_address_update_new_email_address_verification_code"
  const verificationCode = "00000000"
  expect(await browser.run(send)).toBe("identity_not_verified")
  expect(await browser.run(verify, { verificationCode })).toBe("identity_not_verified")
  await expectOk(browser.run("verify_email_address_update_user_password", { password }))
  expect(await browser.run(verify, { verificationCode })).toBe("new_email_address_not_set")
})

test("fails if someone takes the new email address first", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  await expectOk(browser.run("start_email_address_update"))
  await expectOk(browser.run("verify_email_address_update_user_password", { password }))
  await expectOk(browser.run("set_email_address_update_new_email_address", { newEmailAddress }))

  const verificationCode = app.lastCode(
    "sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail"
  )

  await signUp(app, app.openBrowser(), { emailAddress: newEmailAddress })

  expect(
    await browser.run("verify_email_address_update_new_email_address_verification_code", {
      verificationCode
    })
  ).toBe("email_address_already_used")

  expect((await app.auth.getUser(userId)).emailAddress).toBe(emailAddress)
})

test("ends codes sent to the old email address", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  const otherBrowser = app.openBrowser()
  await expectOk(otherBrowser.run("start_email_code_signin", { emailAddress }))
  await expectOk(otherBrowser.run("start_password_reset", { emailAddress }))

  await expectOk(browser.run("start_email_address_update"))
  await expectOk(browser.run("verify_email_address_update_user_password", { password }))
  await expectOk(browser.run("set_email_address_update_new_email_address", { newEmailAddress }))

  await expectOk(
    browser.run("verify_email_address_update_new_email_address_verification_code", {
      verificationCode: app.lastCode("sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail")
    })
  )

  expect(
    await otherBrowser.run("verify_email_code_signin_email_code", {
      emailCode: app.lastCode("sendSigninEmailCode")
    })
  ).toBe("invalid_email_code_signin_session_token")

  expect(
    await otherBrowser.run("verify_password_reset_email_code", {
      emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
    })
  ).toBe("invalid_password_reset_session_token")
})
