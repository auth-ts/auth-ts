import { describe, expect, test, vi } from "vitest"
import {
  createTestApp,
  expectOk,
  password,
  signUp,
  verifyIdentityWithEmailCode
} from "./helpers/app"
import {
  createDrizzleD1Database,
  createDrizzlePostgresDatabase,
  createSQLiteDatabase
} from "./helpers/databases"
import { recordSteps, runBefore } from "./helpers/steps"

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

  expect([...browser.cookies.keys()]).toEqual(["__Host-auth_session_token"])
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
  expect(browser.cookies.has("__Host-identity_verification_session_token")).toBe(false)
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

describe.each([
  { name: "SQLite", createDatabase: createSQLiteDatabase },
  { name: "D1", createDatabase: createDrizzleD1Database },
  { name: "Postgres", createDatabase: createDrizzlePostgresDatabase }
])("finishing the change on $name", ({ createDatabase }) => {
  async function setup() {
    const app = await createTestApp({ createDatabase, notices: false })
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    await signUp(app, app.openBrowser(), { emailAddress: "other@example.com" })
    await expectOk(browser.run("start_email_address_update"))
    await expectOk(browser.run("verify_email_address_update_user_password", { password }))
    await expectOk(browser.run("set_email_address_update_new_email_address", { newEmailAddress }))

    const finish = (
      verificationCode = app.lastCode("sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail")
    ) =>
      browser.run("verify_email_address_update_new_email_address_verification_code", {
        verificationCode
      })

    const setAddress = (from: string, to: string) =>
      app.database.query(`UPDATE user SET email_address = '${to}' WHERE email_address = '${from}'`)

    const getAddress = async () => (await app.auth.getUser(userId)).emailAddress

    return { app, browser, finish, setAddress, getAddress }
  }

  test("an address that is taken after it was looked up stays with its user", async () => {
    const { app, finish, setAddress, getAddress } = await setup()
    const code = app.lastCode("sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail")

    const other = runBefore(
      (step) => "update" in step && step.update === "user" && "emailAddress" in step.set,
      () => setAddress("other@example.com", newEmailAddress)
    )

    expect(await finish(code)).toBe("conflict")
    vi.restoreAllMocks()
    expect(other.hasRun()).toBe(true)
    expect(app.logs).toEqual([])
    expect(await getAddress()).toBe(emailAddress)
    expect(await app.database.countOperations("email_address_update")).toBe(1)

    // The other user changes it again.
    expect(await finish(code)).toBe("email_address_already_used")
    await setAddress(newEmailAddress, "other@example.com")
    expect(await finish(code)).toBe("ok")
    expect(await getAddress()).toBe(newEmailAddress)
    await app.database.close()
  })

  test("an address that is used is only refused with the right code", async () => {
    const { app, finish, setAddress, getAddress } = await setup()
    await setAddress("other@example.com", newEmailAddress)
    expect(await finish("x")).toBe("incorrect_verification_code")
    expect(await finish()).toBe("email_address_already_used")
    expect(await getAddress()).toBe(emailAddress)
    await app.database.close()
  })

  test("the user's own address counts as used", async () => {
    const { app, finish, setAddress, getAddress } = await setup()
    await setAddress(emailAddress, newEmailAddress)
    expect(await finish()).toBe("email_address_already_used")
    expect(await getAddress()).toBe(newEmailAddress)
    await app.database.close()
  })

  test("only one of two changes adds the user's first address", async () => {
    const app = await createTestApp({ createDatabase, logs: { requestEvent: true } })
    const browsers = [app.openBrowser(), app.openBrowser()]
    await signUp(app, browsers[0]!)
    await expectOk(browsers[1]!.run("sign_in", { emailAddress, password }))
    await app.database.query("UPDATE user SET email_address = NULL")

    const finishes: (() => Promise<string>)[] = []

    for (const browser of browsers) {
      await expectOk(browser.run("start_email_address_update"))
      await expectOk(browser.run("verify_email_address_update_user_password", { password }))
      await expectOk(browser.run("set_email_address_update_new_email_address", { newEmailAddress }))

      const verificationCode = app.lastCode(
        "sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail"
      )

      finishes.push(() =>
        browser.run("verify_email_address_update_new_email_address_verification_code", {
          verificationCode
        })
      )
    }

    const other = runBefore(
      (step) => "update" in step && step.update === "user" && "emailAddress" in step.set,
      () => expectOk(finishes[0]!())
    )

    expect(await finishes[1]!()).toBe("email_address_already_used")
    vi.restoreAllMocks()
    expect(other.hasRun()).toBe(true)
    expect(app.emails.at(-1)!.type).not.toBe("sendEmailAddressUpdatedNotificationEmail")

    expect(
      app.logs.filter((log) => JSON.stringify(log).includes("email_address_update_completed"))
    ).toHaveLength(1)

    expect(await app.database.countOperations("email_address_update")).toBe(0)

    for (const browser of browsers) {
      expect([...browser.cookies.keys()]).toEqual(["__Host-auth_session_token"])
    }

    await app.database.close()
  })

  test("only one of two requests at once changes it", async () => {
    const { app, finish, getAddress } = await setup()
    const results = await Promise.all([finish(), finish()])
    expect(results.filter((result) => result === "ok")).toHaveLength(1)
    expect(results).not.toContain("unexpected_error")
    expect(await getAddress()).toBe(newEmailAddress)
    await app.database.close()
  })

  test("the address is looked up together with the change, and only then", async () => {
    const { app, browser, finish } = await setup()

    const { emailAddressUpdateSession } =
      await app.auth.validateRequestEmailAddressUpdateSessionToken(browser.openPage())

    expect(emailAddressUpdateSession).not.toHaveProperty("newEmailAddressAvailable")

    const recorded = recordSteps()

    const getLookups = () =>
      recorded
        .getSingleSteps()
        .filter((step) => "findOne" in step && step.findOne === "verification")
        .map((step) => "include" in step && Object.keys(step.include ?? {}))

    expect(await finish("x")).toBe("incorrect_verification_code")
    await expectOk(finish())
    expect(getLookups()).toEqual([["newEmailAddressUser"], ["newEmailAddressUser"]])
    expect(recorded.getSingleSteps().filter((step) => "count" in step)).toEqual([])

    recorded.clear()
    await expectOk(browser.run("start_email_address_update"))
    await browser.run("send_email_address_update_new_email_address_verification_code")
    expect(getLookups()).toEqual([[]])
    recorded.restore()
    await app.database.close()
  })
})
