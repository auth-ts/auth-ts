import { describe, expect, test, vi } from "vitest"
import { getIdentityVerificationMethods as getD1Methods } from "../../../examples/tanstack-start-d1/src/lib/identity"
import { getIdentityVerificationMethods as getMongoDBMethods } from "../../../examples/tanstack-start-mongodb/src/lib/identity"
import { getIdentityVerificationMethods as getNeonMethods } from "../../../examples/tanstack-start-neon/src/lib/identity"
import {
  allMethodsWithOAuth,
  type Browser,
  connectOAuthAccount,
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
  verifyIdentityWithPasskey,
  verifyIdentityWithPhoneCode,
  verifySignupPhoneNumber,
  getPageSessionIds
} from "./helpers/app"
import {
  createDrizzleD1Database,
  createDrizzlePostgresDatabase,
  createSQLiteDatabase
} from "./helpers/databases"
import { getAuthDatabase } from "../src/server"
import { createPasskey } from "./helpers/passkey"
import { setTwoFactorMethods } from "./helpers/two_factor"
import { createProviderServer } from "./helpers/provider"
import { runBefore } from "./helpers/steps"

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
  {
    name: "email_address",
    key: "emailAddress",
    action: "set_email_address_update_new_email_address",
    valueKey: "newEmailAddress",
    event: "email_address_removal_completed"
  },
  {
    name: "phone_number",
    key: "phoneNumber",
    action: "set_phone_number_update_new_phone_number",
    valueKey: "newPhoneNumber",
    event: "phone_number_removal_completed"
  },
  {
    name: "username",
    key: "username",
    action: "set_username_update_new_username",
    valueKey: "newUsername",
    event: "username_removal_completed"
  },
  {
    name: "password",
    key: "passwordHash",
    action: "set_password_update_new_password",
    valueKey: "newPassword",
    event: "password_removal_completed"
  }
] as const

type Kind = (typeof kinds)[number]["name"]

async function getCredentials(app: TestApp, id: string) {
  const user = await getAuthDatabase(app.database).findOne("user", {
    where: { id },
    select: ["passwordHash", "username", "emailAddress", "phoneNumber", "displayUsername"]
  })

  return user!
}

function startUpdate(browser: Browser, kind: Kind): Promise<string> {
  return browser.run(`start_${kind}_update`)
}

function remove(browser: Browser, kind: Kind): Promise<string> {
  switch (kind) {
    case "email_address":
      return browser.run("set_email_address_update_new_email_address", { newEmailAddress: null })
    case "phone_number":
      return browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: null })
    case "username":
      return browser.run("set_username_update_new_username", { newUsername: null })
    case "password":
      return browser.run("set_password_update_new_password", { newPassword: null })
  }
}

// Removing a password needs the current one.
async function verifyUpdate(app: TestApp, browser: Browser, kind: Kind): Promise<void> {
  if (kind === "password") {
    await expectOk(browser.run("verify_password_update_user_password", { password }))
  } else {
    await verifyIdentityWithEmailCode(app, browser)
  }
}

async function startVerifiedUpdate(app: TestApp, browser: Browser, kind: Kind): Promise<void> {
  await expectOk(startUpdate(browser, kind))
  await verifyUpdate(app, browser, kind)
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

    await expectOk(startUpdate(browser, name))

    expect(await remove(browser, name)).toBe(
      name === "password" ? "user_identity_not_verified" : "identity_not_verified"
    )

    await verifyUpdate(app, browser, name)
    const cookies = new Map(browser.cookies)
    const { length: emailCount } = app.emails
    const { length: textCount } = app.texts
    await expectOk(remove(browser, name))
    expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
    expect(await app.database.countOperations(`${name}_update`)).toBe(0)
    expect(app.texts).toHaveLength(textCount)

    expect(app.emails.slice(emailCount)).toEqual(
      name === "email_address"
        ? [{ type: "sendEmailAddressRemovedNotificationEmail", emailAddress }]
        : name === "password"
          ? [{ type: "sendPasswordRemovedEmail", emailAddress }]
          : []
    )

    const user = await getCredentials(app, userId)
    expect(user[key]).toBeNull()

    for (const other of kinds.filter((kind) => kind.name !== name)) {
      expect(user[other.key], other.name).toBeTruthy()
    }

    if (name === "username") {
      expect(user.displayUsername).toBeNull()
    }

    if (name === "password") {
      expect(await app.database.query("SELECT password_hash, password_salt FROM user")).toEqual([
        { password_hash: null, password_salt: null }
      ])
    }

    expect(JSON.stringify(app.logs)).toContain(event)

    // The same update can't be used again.
    const usedBrowser = app.openBrowser()
    cookies.forEach((value, cookie) => usedBrowser.cookies.set(cookie, value))
    expect(await remove(usedBrowser, name)).toBe(`invalid_${name}_update_session_token`)

    if (name === "username") {
      expect(await startUpdate(browser, name)).toBe("username_not_set")
    } else {
      await expectOk(startUpdate(browser, name))

      await (name === "email_address"
        ? verifyIdentityWithPhoneCode(app, browser)
        : verifyIdentityWithEmailCode(app, browser))

      expect(await remove(browser, name)).toBe(
        name === "password" ? "user_identity_not_verified" : `${name}_not_set`
      )

      expect(browser.cookies.has(`__Host-${name}_update_session_token`)).toBe(true)
    }

    await app.database.close()
  })

  test("a new address or number that is waiting for its code can't become a removal", async () => {
    const app = await createTestApp({ ...everything, createDatabase })
    const browser = app.openBrowser()
    const userId = await createFullAccount(app, browser)

    await startVerifiedUpdate(app, browser, "email_address")

    await expectOk(
      browser.run("set_email_address_update_new_email_address", {
        newEmailAddress: "new@example.com"
      })
    )

    expect(browser.cookies.has("__Host-email_address_update_session_token")).toBe(true)
    expect(await remove(browser, "email_address")).toBe("new_email_address_already_set")

    await expectOk(
      browser.run("verify_email_address_update_new_email_address_verification_code", {
        verificationCode: app.lastCode("sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail")
      })
    )

    expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])

    await startVerifiedUpdate(app, browser, "phone_number")

    await expectOk(
      browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: "+14155550199" })
    )

    expect(browser.cookies.has("__Host-phone_number_update_session_token")).toBe(true)
    expect(await remove(browser, "phone_number")).toBe("new_phone_number_already_set")

    await expectOk(
      browser.run("verify_phone_number_update_new_phone_number_verification_code", {
        verificationCode: app.lastCode("sendPhoneNumberUpdateNewPhoneNumberVerificationCode")
      })
    )

    expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])

    expect(await app.auth.getUser(userId)).toMatchObject({
      emailAddress: "new@example.com",
      phoneNumber: "+14155550199"
    })

    await app.database.close()
  })

  test("a removal and a new address sent at once can't both work", async () => {
    const app = await createTestApp({ ...everything, createDatabase })
    const browser = app.openBrowser()
    const userId = await createFullAccount(app, browser)
    await startVerifiedUpdate(app, browser, "email_address")

    const change = () =>
      browser.run("set_email_address_update_new_email_address", {
        newEmailAddress: "new@example.com"
      })

    const results = await Promise.all([
      change(),
      remove(browser, "email_address"),
      change(),
      remove(browser, "email_address")
    ])

    expect(results.filter((result) => result === "ok")).toHaveLength(1)
    const removed = results[1] === "ok" || results[3] === "ok"
    expect((await app.auth.getUser(userId)).emailAddress).toBe(removed ? null : emailAddress)
    expect(await app.database.countOperations("email_address_update")).toBe(removed ? 0 : 1)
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

    await startVerifiedUpdate(app, browsers[0]!, "email_address")
    await startVerifiedUpdate(app, browsers[1]!, "phone_number")

    const results = await Promise.all([
      remove(browsers[0]!, "email_address"),
      remove(browsers[1]!, "phone_number")
    ])

    // The first one also ends the other removal.
    expect(results.sort()).toEqual(["conflict", "ok"])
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

    expect(passwordUpdateSession).not.toHaveProperty("initialPassword")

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

  const cookies = new Map(browser.cookies)

  // It can't be removed without the current password either.
  for (const value of [newPassword, null]) {
    cookies.forEach((token, name) => browser.cookies.set(name, token))

    expect(await browser.run("set_password_update_new_password", { newPassword: value })).toBe(
      "invalid_password_update_session_token"
    )
  }

  await expectOk(app.openBrowser().run("sign_in", { emailAddress, password }))

  // One that was only added in the database doesn't end anything, so the action has to notice.
  const otherBrowser = app.openBrowser()

  const otherUserId = await signUp(app, otherBrowser, {
    emailAddress: "b@example.com",
    password: null
  })

  await expectOk(otherBrowser.run("start_password_update"))
  await verifyIdentityWithEmailCode(app, otherBrowser)

  await app.database.query(
    `UPDATE user SET password_hash = (SELECT password_hash FROM user WHERE password_hash IS NOT NULL), password_salt = (SELECT password_salt FROM user WHERE password_salt IS NOT NULL) WHERE id = '${otherUserId}'`
  )

  expect(await remove(otherBrowser, "password")).toBe("user_identity_not_verified")

  expect(await otherBrowser.run("set_password_update_new_password", { newPassword })).toBe(
    "conflict"
  )
})

test("changing a password can use the current one", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  await expectOk(browser.run("start_password_update"))
  expect(browser.cookies.has("__Host-identity_verification_session_token")).toBe(true)
  expect(await app.database.countOperations("identity_verification")).toBe(1)

  expect(await browser.run("verify_password_update_user_password", { password: newPassword })).toBe(
    "incorrect_password"
  )

  await expectOk(browser.run("verify_password_update_user_password", { password }))
  await expectOk(browser.run("set_password_update_new_password", { newPassword }))
})

async function readPasswordUpdate(app: TestApp, browser: Browser) {
  const { passwordUpdateSession } = await app.auth.validateRequestPasswordUpdateSessionToken(
    browser.openPage()
  )

  expect(Object.keys(passwordUpdateSession).sort()).toEqual([
    "createdAt",
    "id",
    "identityVerified",
    "sessionId",
    "userPasswordVerified"
  ])

  return passwordUpdateSession
}

test("removing a password needs the current one", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  await expectOk(startUpdate(browser, "password"))
  expect(browser.cookies.has("__Host-identity_verification_session_token")).toBe(true)
  expect(await app.database.countOperations("identity_verification")).toBe(1)

  expect(await browser.run("verify_password_update_user_password", { password: newPassword })).toBe(
    "incorrect_password"
  )

  expect(await remove(browser, "password")).toBe("user_identity_not_verified")
  await expectOk(browser.run("verify_password_update_user_password", { password }))
  const verified = await readPasswordUpdate(app, browser)
  expect(verified).toMatchObject({ identityVerified: true, userPasswordVerified: true })
  expect(await readPasswordUpdate(app, browser)).toEqual(verified)
  await expectOk(remove(browser, "password"))

  expect(await app.openBrowser().run("sign_in", { emailAddress, password })).toBe(
    "incorrect_password"
  )
})

test("removal checks the password proof again in the transaction", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  await startVerifiedUpdate(app, browser, "password")
  const { id } = await readPasswordUpdate(app, browser)

  const interleaving = runBefore(
    (step) => "update" in step && step.update === "user" && step.set.passwordHash === null,
    () =>
      getAuthDatabase(app.database).update("verification", {
        where: { id },
        set: { identifier: null }
      })
  )

  try {
    expect(await remove(browser, "password")).toBe("conflict")
    expect(interleaving.hasRun()).toBe(true)
  } finally {
    interleaving.restore()
  }

  await expectOk(app.openBrowser().run("sign_in", { emailAddress, password }))
})

test("a removed password can be set again with a reset", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  await startVerifiedUpdate(app, browser, "password")
  await expectOk(remove(browser, "password"))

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

test.each(kinds)("only null removes the $name", async ({ name, key, action, valueKey }) => {
  const app = await createTestApp(everything)
  const browser = app.openBrowser()
  const userId = await createFullAccount(app, browser)
  await startVerifiedUpdate(app, browser, name)

  const send = (values: object): Promise<Response> =>
    app.auth.handleRequest({
      request: new Request(new URL("/api/auth/action", browser.openPage().url), {
        method: "POST",
        headers: {
          ...Object.fromEntries(browser.openPage().headers),
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ action, values: { ...getPageSessionIds(browser), ...values } })
      })
    })

  for (const value of [undefined, false, true, 0, [], {}, [null]]) {
    expect((await send({ [valueKey]: value })).status, JSON.stringify(value)).toBe(400)
  }

  expect((await send({ removal: true })).status).toBe(400)

  for (const value of ["", " ", "null"]) {
    const response = await send({ [valueKey]: value })
    expect(response.status).toBe(200)

    if (value !== "null" || name !== "username") {
      expect(await response.json(), value).toMatchObject({
        ok: false,
        errorCode: `invalid_${name}`
      })
    }
  }

  expect((await getCredentials(app, userId))[key]).toBeTruthy()
})

test.each(kinds)("a $name can only be removed by its own update", async ({ name, key }) => {
  const app = await createTestApp(everything)
  const browser = app.openBrowser()
  const userId = await createFullAccount(app, browser)
  const cookie = `__Host-${name}_update_session_token`
  await startVerifiedUpdate(app, browser, name)

  // Signed in to the same account somewhere else.
  const otherBrowser = app.openBrowser()
  await expectOk(otherBrowser.run("sign_in", { emailAddress, password }))
  otherBrowser.cookies.set(cookie, browser.cookies.get(cookie)!)
  expect(await remove(otherBrowser, name)).toBe("session_mismatch")

  // Verified for something else.
  for (const other of kinds.filter((kind) => kind.name !== name)) {
    await expectOk(startUpdate(otherBrowser, name))
    await startVerifiedUpdate(app, otherBrowser, other.name)

    expect(await remove(otherBrowser, name)).toBe(
      name === "password" ? "user_identity_not_verified" : "identity_not_verified"
    )
  }

  await app.database.query(
    "UPDATE verification SET created_at = created_at - 3600, expires_at = expires_at - 3600"
  )

  expect(await remove(browser, name)).toBe(`invalid_${name}_update_session_token`)
  expect(browser.cookies.has(cookie)).toBe(false)
  expect((await getCredentials(app, userId))[key]).toBeTruthy()
})

// Such as while an environment variable is missing after a deployment.
test("a provider that can't start a sign-in doesn't replace the password", async () => {
  const app = await createTestApp({ methods: ["password", "oauth"], passwordReset: false })
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  expect(await connectOAuthAccount(app, browser)).toBe("ok")

  app.redeployProvider({ tokenEncryptionKey: undefined })
  await startVerifiedUpdate(app, browser, "password")
  expect(await remove(browser, "password")).toBe("last_signin_method")
  expect(await app.auth.getUserOAuthAccounts(userId)).toHaveLength(1)

  app.redeployProvider({ tokenEncryptionKey: "a".repeat(32) })
  await startVerifiedUpdate(app, browser, "password")
  await expectOk(remove(browser, "password"))
})

test("refuses to remove the last way to sign in", async () => {
  const app = await createTestApp({ methods: ["password"], username: true })
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)

  await expectOk(startUpdate(browser, "email_address"))
  await expectOk(browser.run("verify_email_address_update_user_password", { password }))
  expect(await remove(browser, "email_address")).toBe("last_signin_method")
  expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])

  await expectOk(browser.run("set_username", { username }))
  await startVerifiedUpdate(app, browser, "password")
  expect(await remove(browser, "password")).toBe("last_signin_method")
  expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])

  // The username and password are still enough.
  await expectOk(startUpdate(browser, "email_address"))
  await expectOk(browser.run("verify_email_address_update_user_password", { password }))
  await expectOk(remove(browser, "email_address"))

  await expectOk(startUpdate(browser, "username"))
  await expectOk(browser.run("verify_username_update_user_password", { password }))
  expect(await remove(browser, "username")).toBe("last_signin_method")
  expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])

  const user = await app.auth.getUser(userId)
  expect(user.username).not.toBeNull()
  await expectOk(app.openBrowser().run("sign_in", { username, password }))
})

test("password-only apps confirm with the password", async () => {
  const app = await createTestApp({ methods: ["password"], username: true })
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  await expectOk(browser.run("set_username", { username }))
  await expectOk(startUpdate(browser, "username"))
  expect(browser.cookies.has("__Host-identity_verification_session_token")).toBe(false)

  expect(await browser.run("verify_username_update_user_password", { password: newPassword })).toBe(
    "incorrect_password"
  )

  await expectOk(browser.run("verify_username_update_user_password", { password }))

  expect(await browser.run("verify_username_update_user_password", { password })).toBe(
    "user_identity_already_verified"
  )

  await expectOk(remove(browser, "username"))
  expect((await app.auth.getUser(userId)).username).toBeNull()

  await expectOk(browser.run("set_username", { username }))
  await expectOk(startUpdate(browser, "email_address"))
  await expectOk(browser.run("verify_email_address_update_user_password", { password }))
  await expectOk(remove(browser, "email_address"))
  await expectOk(app.openBrowser().run("sign_in", { username, password }))
})

test("without identity verification a first password needs a reset", async () => {
  const app = await createTestApp({ methods: ["password"] })
  const browser = app.openBrowser()
  await signUp(app, browser)
  await app.database.query("UPDATE user SET password_hash = NULL, password_salt = NULL")
  await expectOk(browser.run("start_password_update"))

  expect(await browser.run("verify_password_update_user_password", { password })).toBe(
    "incorrect_password"
  )

  expect(await browser.run("set_password_update_new_password", { newPassword })).toBe(
    "user_identity_not_verified"
  )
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
  await expectOk(startUpdate(browser, "email_address"))

  const laterBrowser = app.openBrowser()
  browser.cookies.forEach((value, name) => laterBrowser.cookies.set(name, value))

  await app.database.query(
    "UPDATE verification SET identity_verified = TRUE WHERE action = 'email_address_update'"
  )

  expect(await remove(laterBrowser, "email_address")).toBe("last_signin_method")
  expect(await app.database.countOperations("email_address_update")).toBe(0)
})

test("an OAuth-only app can remove the email address, and sign-in doesn't link it again", async () => {
  const app = await createTestApp({ methods: ["oauth"], rateLimit: false })
  const browser = app.openBrowser()
  expect(await signInWithOAuth(app, browser, { id: "1", emailAddress })).toBe("ok")
  await expectOk(startUpdate(browser, "email_address"))
  expect(await verifyIdentityWithOAuth(app, browser, { id: "1", emailAddress })).toBe("ok")
  await expectOk(remove(browser, "email_address"))

  const returning = app.openBrowser()
  expect(await signInWithOAuth(app, returning, { id: "1", emailAddress })).toBe("ok")
  expect(await app.database.count("user")).toBe(1)

  const { session } = await app.auth.validateRequestSessionToken(returning.openPage())
  expect((await app.auth.getUser(session.userId)).emailAddress).toBeNull()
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

  await expectOk(startUpdate(browser, "email_address"))
  await verifyIdentityWithPhoneCode(app, browser)
  await expectOk(remove(browser, "email_address"))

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

  await expectOk(startUpdate(browser, "phone_number"))
  await verifyIdentityWithEmailCode(app, browser)
  await expectOk(remove(browser, "phone_number"))

  expect(await signinBrowser.run("verify_phone_code_signin_phone_code", { phoneCode })).toBe(
    "invalid_phone_code_signin_session_token"
  )

  await verifySignupPhoneNumber(app, app.openBrowser(), phoneNumber)
})

test.each(kinds)("a $name removal can be cancelled", async ({ name, key }) => {
  const app = await createTestApp(everything)
  const browser = app.openBrowser()
  const userId = await createFullAccount(app, browser)
  await expectOk(startUpdate(browser, name))

  await expectOk(
    browser.run(name === "password" ? "cancel_password_update" : "cancel_identity_verification")
  )

  expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
  expect(await app.database.countOperations(`${name}_update`)).toBe(0)

  await startVerifiedUpdate(app, browser, name)
  await expectOk(browser.run(`cancel_${name}_update`))
  expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
  expect(await app.database.countOperations(`${name}_update`)).toBe(0)
  expect((await getCredentials(app, userId))[key]).toBeTruthy()
})

test("sending a removal four times removes it once", async () => {
  const app = await createTestApp(everything)
  const browser = app.openBrowser()
  await createFullAccount(app, browser)

  for (const { name } of kinds.filter((kind) => kind.name !== "email_address")) {
    await startVerifiedUpdate(app, browser, name)

    const results = await Promise.all(Array.from({ length: 4 }, () => remove(browser, name)))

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
  const app = await createTestApp({ ...everything, allowPasskeyOnly: true })
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  await expectOk(browser.run("set_username", { username }))
  await expectOk(startUpdate(browser, "email_address"))
  await verifyIdentityWithEmailCode(app, browser)
  await expectOk(remove(browser, "email_address"))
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

    expect(getMongoDBMethods(options)).toEqual(getD1Methods(options))
    expect(getNeonMethods(options)).toEqual(getD1Methods(options))
    return getD1Methods(options)
  }

  const none = {
    passkey: false,
    totp: false,
    emailCode: false,
    phoneCode: false,
    recoveryCode: false,
    oauthProviders: []
  }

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

test("an app with 100 providers can still remove an email address", async () => {
  const app = await createTestApp({
    ...everything,
    allowPasskeyOnly: true,
    twoFactor: { methods: ["totp", "email_code", "phone_code"] },
    oauth: Object.fromEntries(
      Array.from({ length: 100 }, (_, index) => [`acme${index}`, createProviderServer().config])
    )
  })

  const browser = app.openBrowser()
  const userId = await createFullAccount(app, browser)
  await startVerifiedUpdate(app, browser, "email_address")
  await expectOk(remove(browser, "email_address"))
  expect((await app.auth.getUser(userId)).emailAddress).toBeNull()
})

describe.each([
  ["SQLite", createSQLiteDatabase],
  ["Postgres", createDrizzlePostgresDatabase],
  ["D1", createDrizzleD1Database]
])("an older username removal (%s)", (_, createDatabase) => {
  async function startRemoval() {
    const app = await createTestApp({ ...everything, createDatabase })
    const browser = app.openBrowser()
    const other = app.openBrowser()
    const userId = await createFullAccount(app, browser)
    await expectOk(other.run("sign_in", { emailAddress, password }))
    await startVerifiedUpdate(app, browser, "username")

    const getUsernames = async () => {
      const user = await app.auth.getUser(userId)
      return [user.username, user.displayUsername]
    }

    expect(await getUsernames()).toEqual(["davey", "Davey"])
    return { app, browser, other, getUsernames }
  }

  const changes = [
    {
      newUsername: "NewerName",
      change: async (app: TestApp, browser: Browser) => {
        await startVerifiedUpdate(app, browser, "username")

        await expectOk(
          browser.run("set_username_update_new_username", { newUsername: "NewerName" })
        )
      }
    },
    {
      newUsername: "DAVEY",
      change: (_: TestApp, browser: Browser) =>
        expectOk(browser.run("set_username", { username: "DAVEY" }))
    }
  ]

  test.each(changes)(
    "keeps $newUsername, saved right before it",
    async ({ newUsername, change }) => {
      const { app, browser, other, getUsernames } = await startRemoval()

      const interleaving = runBefore(
        (step) => "update" in step && step.update === "user" && step.set.username === null,
        async () => {
          await change(app, other)
          expect(await getUsernames()).toEqual([newUsername.toLowerCase(), newUsername])
        }
      )

      expect(await remove(browser, "username")).toBe("conflict")
      expect(interleaving.hasRun()).toBe(true)
      vi.restoreAllMocks()
      expect(await getUsernames()).toEqual([newUsername.toLowerCase(), newUsername])
      await app.database.close()
    }
  )

  test.each(changes)("keeps $newUsername, saved earlier", async ({ newUsername, change }) => {
    const { app, browser, other, getUsernames } = await startRemoval()
    await expectOk(startUpdate(browser, "phone_number"))
    await change(app, other)
    await expectOk(startUpdate(other, "password"))

    expect(await remove(browser, "username")).toBe("conflict")
    expect(await getUsernames()).toEqual([newUsername.toLowerCase(), newUsername])
    expect(await app.database.countOperations("username_update")).toBe(0)
    expect(await app.database.countOperations("phone_number_update", "password_update")).toBe(2)

    // Starting again removes the new one.
    await startVerifiedUpdate(app, browser, "username")
    await expectOk(remove(browser, "username"))
    expect(await getUsernames()).toEqual([null, null])
    await app.database.close()
  })

  test("still works for a username without capitals of its own", async () => {
    const app = await createTestApp({ ...everything, createDatabase })
    const browser = app.openBrowser()
    const userId = await createFullAccount(app, browser)
    await app.database.query("UPDATE user SET display_username = NULL")
    await startVerifiedUpdate(app, browser, "username")
    await expectOk(remove(browser, "username"))
    expect((await app.auth.getUser(userId)).username).toBeNull()
    await app.database.close()
  })
})

describe.each(["first password", "replacement"])(
  "signed-in password update without two-step verification (%s)",
  (kind) => {
    test.each(["passkey", "oauth", "email", "phone"])("verify with %s", async (method) => {
      const app = await createTestApp({ ...everything, twoFactor: { methods: ["totp"] } })
      const browser = app.openBrowser()

      const userId = await signUp(app, browser, {
        password: kind === "first password" ? null : password
      })

      await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}'`)
      const passkey = createPasskey()
      await registerPasskey(app, browser, passkey)
      await expectOk(connectOAuthAccount(app, browser))

      const user = await app.auth.getUser(userId)
      expect(user).not.toHaveProperty("hasPassword")

      const methods = getD1Methods({
        user,
        verifyingAction: "password_update",
        passkeyCount: 1,
        oauthAccounts: await app.auth.getUserOAuthAccounts(userId),
        enabledOAuthProviders: ["acme"],
        canSendCodes: true
      })

      expect(methods).toMatchObject({
        passkey: true,
        oauthProviders: ["acme"],
        emailCode: true,
        phoneCode: true,
        passwordVerificationPath: "/update-password/verify-password"
      })

      await expectOk(browser.run("start_password_update"))

      expect(await readPasswordUpdate(app, browser)).toMatchObject({
        identityVerified: false,
        userPasswordVerified: false
      })

      expect(await browser.run("set_password_update_new_password", { newPassword })).toBe(
        "user_identity_not_verified"
      )

      if (method === "passkey") {
        await verifyIdentityWithPasskey(app, browser, passkey)
      } else if (method === "oauth") {
        await expectOk(verifyIdentityWithOAuth(app, browser))
      } else if (method === "email") {
        await verifyIdentityWithEmailCode(app, browser)
      } else {
        await verifyIdentityWithPhoneCode(app, browser)
      }

      expect(await readPasswordUpdate(app, browser)).toMatchObject({
        identityVerified: true,
        userPasswordVerified: false
      })

      expect(await remove(browser, "password")).toBe("user_identity_not_verified")
      await expectOk(browser.run("set_password_update_new_password", { newPassword }))
      expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
      expect((await app.auth.getUser(userId)).twoFactorEnabled).toBe(false)

      expect(await app.openBrowser().run("sign_in", { emailAddress, password: newPassword })).toBe(
        "ok"
      )
    })
  }
)

test.each([
  { methods: ["totp"] },
  { methods: ["totp", "email_code"] },
  { methods: ["totp", "phone_code"] },
  { methods: ["email_code"] },
  { methods: ["phone_code"] }
] as const)(
  "password updates require both steps or a passkey with $methods",
  async ({ methods }) => {
    const app = await createTestApp({ ...everything, twoFactor: { methods: [...methods] } })
    const browser = app.openBrowser()
    const userId = await createFullAccount(app, browser)
    const passkey = createPasskey()
    await registerPasskey(app, browser, passkey)
    await expectOk(connectOAuthAccount(app, browser))
    await setTwoFactorMethods(app, [...methods])

    await expectOk(browser.run("start_password_update"))
    expect(await browser.run("issue_identity_verification_email_code")).toBe("two_factor_required")
    expect(await browser.run("issue_identity_verification_phone_code")).toBe("two_factor_required")

    expect(
      await browser.run("verify_identity_verification_email_code", { emailCode: "00000000" })
    ).toBe("two_factor_required")

    expect(
      await browser.run("verify_identity_verification_phone_code", { phoneCode: "000000" })
    ).toBe("two_factor_required")

    expect(
      await browser.run("issue_identity_verification_oauth_authorization_url", {
        provider: "acme",
        ...oauthURLs
      })
    ).toBe("two_factor_required")

    expect(await browser.run("set_password_update_new_password", { newPassword })).toBe(
      "user_identity_not_verified"
    )

    const { identityVerificationSession } =
      await app.auth.validateRequestIdentityVerificationSessionToken(browser.openPage())

    const options = {
      user: await app.auth.getUser(userId),
      verifyingAction: identityVerificationSession.verifyingAction,
      twoFactorMethods: identityVerificationSession.twoFactorMethods,
      passkeyCount: 1,
      oauthAccounts: await app.auth.getUserOAuthAccounts(userId),
      enabledOAuthProviders: ["acme"],
      canSendCodes: true
    }

    for (const getMethods of [getD1Methods, getMongoDBMethods, getNeonMethods]) {
      expect(getMethods(options)).toMatchObject({
        passkey: true,
        passwordVerificationPath: "/verify-identity/verify-password",
        emailCode: false,
        phoneCode: false,
        oauthProviders: []
      })
    }

    await verifyIdentityWithPasskey(app, browser, passkey)

    expect(await readPasswordUpdate(app, browser)).toMatchObject({
      identityVerified: true,
      userPasswordVerified: false
    })

    expect(await remove(browser, "password")).toBe("user_identity_not_verified")
    await expectOk(browser.run("set_password_update_new_password", { newPassword }))

    expect(await app.openBrowser().run("sign_in", { emailAddress, password: newPassword })).toBe(
      "two_factor_required"
    )
  }
)

test("a password alone cannot authorize an update when a second step is required", async () => {
  const app = await createTestApp({ ...everything, twoFactor: { methods: ["email_code"] } })
  const browser = app.openBrowser()
  await createFullAccount(app, browser)
  await setTwoFactorMethods(app, ["email_code"])
  await expectOk(browser.run("start_password_update"))

  expect(await browser.run("verify_password_update_user_password", { password })).toBe(
    "two_factor_required"
  )

  await expectOk(browser.run("verify_identity_verification_user_password", { password }))

  expect(await readPasswordUpdate(app, browser)).toMatchObject({
    identityVerified: false,
    userPasswordVerified: false
  })

  expect(await browser.run("set_password_update_new_password", { newPassword })).toBe(
    "user_identity_not_verified"
  )

  expect(await remove(browser, "password")).toBe("user_identity_not_verified")
  expect(await browser.run("issue_identity_verification_phone_code")).toBe("two_factor_required")
  await verifyIdentityWithEmailCode(app, browser)

  expect(await readPasswordUpdate(app, browser)).toMatchObject({
    identityVerified: true,
    userPasswordVerified: true
  })

  await expectOk(remove(browser, "password"))
})

test("a password-only app's second step cannot verify a password update on its own", async () => {
  const app = await createTestApp({ methods: ["password"], twoFactor: { methods: ["email_code"] } })
  const browser = app.openBrowser()
  await signUp(app, browser)
  await setTwoFactorMethods(app, ["email_code"])
  await expectOk(browser.run("start_password_update"))
  expect(await browser.run("issue_identity_verification_email_code")).toBe("two_factor_required")
  await expectOk(browser.run("verify_identity_verification_user_password", { password }))
  await verifyIdentityWithEmailCode(app, browser)
  await expectOk(browser.run("set_password_update_new_password", { newPassword }))
})

test("cancelling a password update keeps a newer identity check", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  await expectOk(browser.run("start_password_update"))
  await expectOk(browser.run("start_account_deletion"))
  await expectOk(browser.run("cancel_password_update"))
  await verifyIdentityWithEmailCode(app, browser)
})
