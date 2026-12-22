import { describe, expect, test } from "vitest"
import { getIdentityVerificationMethods as getD1Methods } from "../../../examples/tanstack-start-d1/src/lib/identity"
import { getIdentityVerificationMethods as getNeonMethods } from "../../../examples/tanstack-start-neon/src/lib/identity"
import {
  allMethodsWithOAuth,
  type Browser,
  createTestApp,
  expectOk,
  leakedPassword,
  newPassword,
  oauthURLs,
  password,
  registerPasskey,
  signInWithOAuth,
  signUp,
  type TestApp,
  type TestAppOptions,
  verifyIdentityWithEmailCode,
  verifyIdentityWithOAuth,
  verifyIdentityWithPhoneCode,
  verifySignupPhoneNumber
} from "./helpers/app"
import { createDrizzlePostgresDatabase, createSQLiteDatabase } from "./helpers/databases"

const emailAddress = "user@example.com"
const phoneNumber = "+14155550123"
const username = "Davey"

const everything: TestAppOptions = {
  methods: allMethodsWithOAuth,
  phoneNumber: true,
  username: true,
  rateLimit: false
}

const kinds = [
  { name: "email_address", key: "emailAddress", event: "email_address_removal_completed" },
  { name: "phone_number", key: "phoneNumber", event: "phone_number_removal_completed" },
  { name: "username", key: "username", event: "username_removal_completed" },
  { name: "password", key: "passwordHash", event: "password_removal_completed" }
] as const

type Kind = (typeof kinds)[number]["name"]

function startRemoval(browser: Browser, kind: Kind): Promise<string> {
  return browser.run(`start_${kind}_update`, { removal: true })
}

function confirmRemoval(browser: Browser, kind: Kind): Promise<string> {
  return browser.run(`confirm_${kind}_removal`)
}

async function createFullAccount(
  app: TestApp,
  browser: Browser,
  number = phoneNumber
): Promise<string> {
  const userId = await signUp(app, browser)
  await expectOk(browser.run("set_username", { username }))

  await app.database.query(`UPDATE user SET phone_number = '${number}' WHERE id = '${userId}'`)

  return userId
}

describe.each([
  ["SQLite", createSQLiteDatabase],
  ["Postgres", createDrizzlePostgresDatabase]
])("removals (%s)", (_, createDatabase) => {
  test.each(kinds)("removes the $name after verification", async ({ name, key, event }) => {
    const app = await createTestApp({ ...everything, createDatabase, logs: { requestEvent: true } })
    const browser = app.openBrowser()
    const userId = await createFullAccount(app, browser)

    await expectOk(startRemoval(browser, name))

    expect(await confirmRemoval(browser, name)).toBe(
      name === "password" ? "user_identity_not_verified" : "identity_not_verified"
    )

    await verifyIdentityWithEmailCode(app, browser)
    await expectOk(confirmRemoval(browser, name))
    expect([...browser.cookies.keys()]).toEqual(["auth_session_token"])

    const user = await app.auth.getUser(userId)
    expect(user[key]).toBeNull()

    for (const other of kinds.filter((kind) => kind.name !== name)) {
      expect(user[other.key], other.name).not.toBeNull()
    }

    if (name === "username") {
      expect(user.displayUsername).toBeNull()
    }

    if (name === "password") {
      expect(user.passwordSalt).toBeNull()
    }

    expect(JSON.stringify(app.logs)).toContain(event)
    expect(await startRemoval(browser, name)).toBe(`${name}_not_set`)
    await app.database.close()
  })

  test("two removals at once can't leave an account without a way in", async () => {
    const app = await createTestApp({
      methods: ["password", "signinCode"],
      phoneNumber: true,
      username: true,
      rateLimit: false,
      createDatabase
    })

    const browsers = [app.openBrowser(), app.openBrowser()]
    const userId = await signUp(app, browsers[0]!, { password: null })
    await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}'`)
    await expectOk(browsers[1]!.run("start_email_code_signin", { emailAddress }))

    await expectOk(
      browsers[1]!.run("verify_email_code_signin_email_code", {
        emailCode: app.lastCode("sendSigninEmailCode")
      })
    )

    await expectOk(startRemoval(browsers[0]!, "email_address"))
    await verifyIdentityWithEmailCode(app, browsers[0]!)
    await expectOk(startRemoval(browsers[1]!, "phone_number"))
    await verifyIdentityWithEmailCode(app, browsers[1]!)

    const results = await Promise.all([
      confirmRemoval(browsers[0]!, "email_address"),
      confirmRemoval(browsers[1]!, "phone_number")
    ])

    expect(results.sort()).toEqual(["last_signin_method", "ok"])
    const user = await app.auth.getUser(userId)
    expect([user.emailAddress, user.phoneNumber].filter((value) => value !== null)).toHaveLength(1)
    await app.database.close()
  })

  test("a password can be set for the first time while signed in", async () => {
    const app = await createTestApp({ createDatabase })
    const browser = app.openBrowser()
    await signUp(app, browser, { password: null })
    await expectOk(browser.run("start_password_update"))

    const { passwordUpdateSession } = await app.auth.validateRequestPasswordUpdateSessionToken(
      browser.openPage()
    )

    expect(passwordUpdateSession).toMatchObject({ initialPassword: true, removal: false })

    expect(await browser.run("set_password_update_new_password", { newPassword })).toBe(
      "user_identity_not_verified"
    )

    await verifyIdentityWithEmailCode(app, browser)

    expect(
      await browser.run("set_password_update_new_password", { newPassword: leakedPassword })
    ).toBe("weak_password")

    await expectOk(browser.run("set_password_update_new_password", { newPassword }))
    await expectOk(app.openBrowser().run("sign_in", { emailAddress, password: newPassword }))
    expect(app.emails.map(({ type }) => type)).toContain("sendPasswordUpdatedEmail")
    await app.database.close()
  })
})

test("a first password can't replace one that was set in the meantime", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser, { password: null })
  await expectOk(browser.run("start_password_update"))
  await verifyIdentityWithEmailCode(app, browser)

  const resetBrowser = app.openBrowser()
  await expectOk(resetBrowser.run("start_password_reset", { emailAddress }))

  await expectOk(
    resetBrowser.run("verify_password_reset_email_code", {
      emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
    })
  )

  await expectOk(resetBrowser.run("set_password_reset_new_password", { newPassword: password }))

  expect(await browser.run("set_password_update_new_password", { newPassword })).toBe("conflict")
  await expectOk(app.openBrowser().run("sign_in", { emailAddress, password }))
})

test("changing a password still needs the current one", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  await expectOk(browser.run("start_password_update"))
  expect(browser.cookies.has("identity_verification_session_token")).toBe(false)
  expect(await app.database.count("identity_verification_session")).toBe(0)

  expect(await browser.run("verify_password_update_user_password", { password: newPassword })).toBe(
    "incorrect_password"
  )

  await expectOk(browser.run("verify_password_update_user_password", { password }))
  await expectOk(browser.run("set_password_update_new_password", { newPassword }))
})

test("the current password also confirms removing it", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  await expectOk(startRemoval(browser, "password"))
  await expectOk(browser.run("verify_password_update_user_password", { password }))
  expect(browser.cookies.has("identity_verification_session_token")).toBe(false)
  expect(await app.database.count("identity_verification_session")).toBe(0)
  await expectOk(confirmRemoval(browser, "password"))
  expect(app.emails.at(-1)).toEqual({ type: "sendPasswordRemovedEmail", emailAddress })

  expect(await app.openBrowser().run("sign_in", { emailAddress, password })).toBe(
    "incorrect_password"
  )
})

test("a removed password can be set again with a reset", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  await expectOk(startRemoval(browser, "password"))
  await verifyIdentityWithEmailCode(app, browser)
  await expectOk(confirmRemoval(browser, "password"))

  const resetBrowser = app.openBrowser()
  await expectOk(resetBrowser.run("start_password_reset", { emailAddress }))

  await expectOk(
    resetBrowser.run("verify_password_reset_email_code", {
      emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
    })
  )

  await expectOk(resetBrowser.run("set_password_reset_new_password", { newPassword }))
  await expectOk(app.openBrowser().run("sign_in", { emailAddress, password: newPassword }))
})

test("a session started to change a value can't remove it, or the other way around", async () => {
  const app = await createTestApp(everything)
  const browser = app.openBrowser()
  await createFullAccount(app, browser)

  for (const { name } of kinds) {
    await expectOk(browser.run(`start_${name}_update`))
    const table = `${name}_update_session`
    await app.database.query(`UPDATE ${table} SET identity_verified = 1`)
    expect(await confirmRemoval(browser, name), name).toBe("conflict")
    await expectOk(startRemoval(browser, name))
    await app.database.query(`UPDATE ${table} SET identity_verified = 1`)
  }

  expect(
    await browser.run("set_email_address_update_new_email_address", {
      newEmailAddress: "new@example.com"
    })
  ).toBe("conflict")

  expect(
    await browser.run("set_phone_number_update_new_phone_number", {
      newPhoneNumber: "+14155550199"
    })
  ).toBe("conflict")

  expect(await browser.run("set_username_update_new_username", { newUsername: "Other" })).toBe(
    "conflict"
  )

  expect(await browser.run("set_password_update_new_password", { newPassword })).toBe("conflict")
})

test("refuses to remove the last way to sign in before asking for verification", async () => {
  const app = await createTestApp({ methods: ["password"], username: true })
  const browser = app.openBrowser()
  await signUp(app, browser)
  expect(await startRemoval(browser, "email_address")).toBe("last_signin_method")
  expect(await startRemoval(browser, "password")).toBe("last_signin_method")
  await expectOk(browser.run("set_username", { username }))
  // The username and password are still enough.
  await expectOk(startRemoval(browser, "email_address"))
  await expectOk(startRemoval(browser, "username"))
  expect(await startRemoval(browser, "password")).toBe("last_signin_method")
})

test("password-only apps confirm with the password", async () => {
  const app = await createTestApp({ methods: ["password"], username: true })
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  await expectOk(browser.run("set_username", { username }))
  await expectOk(startRemoval(browser, "username"))
  expect(browser.cookies.has("identity_verification_session_token")).toBe(false)

  expect(await browser.run("verify_username_update_user_password", { password: newPassword })).toBe(
    "incorrect_password"
  )

  await expectOk(browser.run("verify_username_update_user_password", { password }))

  expect(await browser.run("verify_username_update_user_password", { password })).toBe(
    "user_identity_already_verified"
  )

  await expectOk(confirmRemoval(browser, "username"))
  expect((await app.auth.getUser(userId)).username).toBeNull()

  await expectOk(browser.run("set_username", { username }))
  await expectOk(startRemoval(browser, "email_address"))
  await expectOk(browser.run("verify_email_address_update_user_password", { password }))
  await expectOk(confirmRemoval(browser, "email_address"))
  await expectOk(app.openBrowser().run("sign_in", { username, password }))
})

test("without identity verification a first password needs a reset", async () => {
  const app = await createTestApp({ methods: ["password"] })
  const browser = app.openBrowser()
  await signUp(app, browser)
  await app.database.query("UPDATE user SET password_hash = NULL, password_salt = NULL")
  expect(await browser.run("start_password_update")).toBe("password_not_set")
})

test("a sign-in method that is turned off doesn't count", async () => {
  const app = await createTestApp({
    methods: ["signinCode", "oauth"],
    disabledMethods: ["passkey"],
    rateLimit: false
  })

  const earlierApp = await createTestApp({
    methods: ["signinCode", "passkey", "oauth"],
    createDatabase: async () => app.database,
    rateLimit: false
  })

  const browser = earlierApp.openBrowser()
  await signUp(earlierApp, browser, { password: null })
  await registerPasskey(earlierApp, browser)
  await expectOk(startRemoval(browser, "email_address"))

  const laterBrowser = app.openBrowser()
  browser.cookies.forEach((value, name) => laterBrowser.cookies.set(name, value))
  expect(await startRemoval(laterBrowser, "email_address")).toBe("last_signin_method")
  await app.database.query("UPDATE email_address_update_session SET identity_verified = 1")
  expect(await confirmRemoval(laterBrowser, "email_address")).toBe("last_signin_method")
  expect(await app.database.count("email_address_update_session")).toBe(0)
})

test("an OAuth-only app can remove the email address, and sign-in doesn't link it again", async () => {
  const app = await createTestApp({ methods: ["oauth"], rateLimit: false })
  const browser = app.openBrowser()
  expect(await signInWithOAuth(app, browser, { id: "1", emailAddress })).toBe("ok")
  await expectOk(startRemoval(browser, "email_address"))
  expect(await verifyIdentityWithOAuth(app, browser, { id: "1", emailAddress })).toBe("ok")
  await expectOk(confirmRemoval(browser, "email_address"))

  const returning = app.openBrowser()
  expect(await signInWithOAuth(app, returning, { id: "1", emailAddress })).toBe("ok")
  expect(await app.database.count("user")).toBe(1)

  const { authSession } = await app.auth.validateRequestAuthSessionToken(returning.openPage())
  expect((await app.auth.getUser(authSession.userId)).emailAddress).toBeNull()
})

test("removing an email address ends what was sent to it", async () => {
  const app = await createTestApp(everything)
  const browser = app.openBrowser()
  await createFullAccount(app, browser)

  const signinBrowser = app.openBrowser()
  await expectOk(signinBrowser.run("start_email_code_signin", { emailAddress }))
  const signinCode = app.lastCode("sendSigninEmailCode")
  const resetBrowser = app.openBrowser()
  await expectOk(resetBrowser.run("start_password_reset", { emailAddress }))
  const phoneResetBrowser = app.openBrowser()
  await expectOk(phoneResetBrowser.run("start_password_reset", { phoneNumber }))

  const otherBrowser = app.openBrowser()
  await expectOk(otherBrowser.run("sign_in", { emailAddress, password }))
  await expectOk(otherBrowser.run("start_account_deletion"))
  await expectOk(otherBrowser.run("issue_identity_verification_email_code"))
  const identityCode = app.lastCode("sendIdentityVerificationEmailCode")

  await expectOk(startRemoval(browser, "email_address"))
  await verifyIdentityWithPhoneCode(app, browser)
  await expectOk(confirmRemoval(browser, "email_address"))

  expect(app.emails.at(-1)).toEqual({
    type: "sendEmailAddressRemovedNotificationEmail",
    emailAddress
  })

  expect(
    await signinBrowser.run("verify_email_code_signin_email_code", { emailCode: signinCode })
  ).toBe("invalid_email_code_signin_session_token")

  expect(
    await resetBrowser.run("verify_password_reset_email_code", { emailCode: "AAAAAAAA" })
  ).toBe("invalid_password_reset_session_token")

  expect(
    await otherBrowser.run("verify_identity_verification_email_code", { emailCode: identityCode })
  ).not.toBe("ok")

  // The reset by text isn't related.
  await expectOk(
    phoneResetBrowser.run("verify_password_reset_phone_code", {
      phoneCode: app.lastCode("sendPasswordResetPhoneCode")
    })
  )

  await signUp(app, app.openBrowser())
})

test("removing a phone number ends what was sent to it", async () => {
  const app = await createTestApp(everything)
  const browser = app.openBrowser()
  await createFullAccount(app, browser)
  const signinBrowser = app.openBrowser()
  await expectOk(signinBrowser.run("start_phone_code_signin", { phoneNumber }))
  const phoneCode = app.lastCode("sendSigninPhoneCode")

  await expectOk(startRemoval(browser, "phone_number"))
  await verifyIdentityWithEmailCode(app, browser)
  await expectOk(confirmRemoval(browser, "phone_number"))

  expect(await signinBrowser.run("verify_phone_code_signin_phone_code", { phoneCode })).toBe(
    "invalid_phone_code_signin_session_token"
  )

  await verifySignupPhoneNumber(app, app.openBrowser(), phoneNumber)
})

test.each(kinds)("a $name removal can be cancelled", async ({ name, key }) => {
  const app = await createTestApp(everything)
  const browser = app.openBrowser()
  const userId = await createFullAccount(app, browser)
  await expectOk(startRemoval(browser, name))
  await expectOk(browser.run("cancel_identity_verification"))
  expect([...browser.cookies.keys()]).toEqual(["auth_session_token"])
  expect(await app.database.count(`${name}_update_session`)).toBe(0)

  await expectOk(startRemoval(browser, name))
  await verifyIdentityWithEmailCode(app, browser)
  await expectOk(browser.run(`cancel_${name}_update`))
  expect([...browser.cookies.keys()]).toEqual(["auth_session_token"])
  expect(await app.database.count(`${name}_update_session`)).toBe(0)
  expect((await app.auth.getUser(userId))[key]).not.toBeNull()
})

test("sending a removal four times removes it once", async () => {
  const app = await createTestApp(everything)
  const browser = app.openBrowser()
  await createFullAccount(app, browser)

  for (const { name } of kinds.filter((kind) => kind.name !== "email_address")) {
    await expectOk(startRemoval(browser, name))
    await verifyIdentityWithEmailCode(app, browser)

    const results = await Promise.all(
      Array.from({ length: 4 }, () => confirmRemoval(browser, name))
    )

    expect(
      results.filter((result) => result === "ok"),
      name
    ).toHaveLength(1)

    expect(results).not.toContain("unexpected_error")
    expect(results).not.toContain("last_signin_method")
  }
})

test("changing the username needs verification, and its capitals don't", async () => {
  const app = await createTestApp({ username: true })
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  expect(await browser.run("start_username_update")).toBe("username_not_set")
  await expectOk(browser.run("set_username", { username }))
  await expectOk(browser.run("set_username", { username: "DAVEY" }))
  expect((await app.auth.getUser(userId)).displayUsername).toBe("DAVEY")

  await expectOk(browser.run("start_username_update"))

  expect(await browser.run("set_username_update_new_username", { newUsername: "Other" })).toBe(
    "identity_not_verified"
  )

  await verifyIdentityWithEmailCode(app, browser)

  const otherBrowser = app.openBrowser()
  await signUp(app, otherBrowser, { emailAddress: "other@example.com" })
  await expectOk(otherBrowser.run("set_username", { username: "Taken" }))

  expect(await browser.run("set_username_update_new_username", { newUsername: "taken" })).toBe(
    "username_already_used"
  )

  expect(await browser.run("set_username_update_new_username", { newUsername: "a b" })).toBe(
    "invalid_username"
  )

  await expectOk(browser.run("set_username_update_new_username", { newUsername: "Other" }))

  expect(await app.auth.getUser(userId)).toMatchObject({
    username: "other",
    displayUsername: "Other"
  })
})

test("passkeys can be renamed by their owner", async () => {
  const app = await createTestApp({ logs: { requestEvent: true } })
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  const passkeyId = await registerPasskey(app, browser)
  const before = await app.auth.getPasskey(passkeyId)

  await expectOk(browser.run("rename_passkey", { passkeyId, passkeyName: "Laptop" }))
  expect(await app.auth.getPasskey(passkeyId)).toEqual({ ...before, name: "Laptop" })
  expect(JSON.stringify(app.logs.at(-1))).toContain("passkey_renamed")
  expect(before.userId).toBe(userId)

  expect(await browser.run("rename_passkey", { passkeyId, passkeyName: "" })).toBe(
    "invalid_passkey_name"
  )

  const otherBrowser = app.openBrowser()
  await signUp(app, otherBrowser, { emailAddress: "other@example.com" })

  expect(await otherBrowser.run("rename_passkey", { passkeyId, passkeyName: "Mine" })).toBe(
    "passkey_not_found"
  )

  expect((await app.auth.getPasskey(passkeyId)).name).toBe("Laptop")
})

test("an account with only a username and password has to add an email address before other methods", async () => {
  const app = await createTestApp(everything)
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  await expectOk(browser.run("set_username", { username }))
  await expectOk(startRemoval(browser, "email_address"))
  await verifyIdentityWithEmailCode(app, browser)
  await expectOk(confirmRemoval(browser, "email_address"))
  await expectOk(browser.run("sign_out"))
  await expectOk(browser.run("sign_in", { username, password }))

  const getMethods = async () => {
    const options = {
      user: await app.auth.getUser(userId),
      passkeyCount: await app.auth.getUserPasskeyCount(userId),
      oauthAccounts: await app.auth.getUserOAuthAccounts(userId),
      enabledOAuthProviders: ["acme"],
      canSendCodes: true
    }

    expect(getNeonMethods(options)).toEqual(getD1Methods(options))
    return getD1Methods(options)
  }

  const none = { passkey: false, emailCode: false, phoneCode: false, oauthProviders: [] }
  expect(await getMethods()).toEqual(none)

  for (const start of [
    () => browser.run("start_passkey_registration"),
    () => browser.run("start_recovery_code_generation"),
    () => browser.run("start_oauth_account_connection", { provider: "acme", ...oauthURLs })
  ]) {
    await expectOk(start())

    expect(await browser.run("issue_identity_verification_email_code")).toBe(
      "email_address_not_set"
    )

    expect(await browser.run("issue_identity_verification_phone_code")).toBe("phone_number_not_set")
  }

  await expectOk(browser.run("start_email_address_update"))
  await expectOk(browser.run("verify_email_address_update_user_password", { password }))

  await expectOk(
    browser.run("set_email_address_update_new_email_address", { newEmailAddress: emailAddress })
  )

  await expectOk(
    browser.run("verify_email_address_update_new_email_address_verification_code", {
      verificationCode: app.lastCode("sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail")
    })
  )

  expect(await getMethods()).toEqual({ ...none, emailCode: true })
  await registerPasskey(app, browser)
  expect(await getMethods()).toEqual({ ...none, passkey: true, emailCode: true })
})
