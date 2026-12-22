import { describe, expect, test } from "vitest"
import {
  advanceTime,
  allMethodsWithOAuth,
  type Browser,
  createTestApp,
  day,
  expectOk,
  getAuthSessionDeletionValues,
  hour,
  minute,
  password,
  signIdentityVerification,
  signInWithOAuth,
  signUp,
  type TestApp,
  type TestAppOptions,
  verifyIdentityWithEmailCode,
  verifyIdentityWithOAuth,
  verifyIdentityWithPhoneCode
} from "./helpers/app"
import {
  createDrizzlePostgresDatabase,
  createSQLiteDatabase,
  createSQLiteDatabaseWithoutForeignKeys
} from "./helpers/databases"
import { createPasskey } from "./helpers/passkey"

const emailAddress = "user@example.com"
const cookie = "auth_session_deletion_session_token"
const identityCookie = "identity_verification_session_token"

async function getId(app: TestApp, browser: Browser): Promise<string> {
  const { authSession } = await app.auth.validateRequestAuthSessionToken(browser.openPage())
  return authSession.id
}

async function signIn(app: TestApp): Promise<Browser> {
  const browser = app.openBrowser()
  await expectOk(browser.run("sign_in", { emailAddress, password }))
  return browser
}

// A laptop, and a phone and a tablet to sign out.
async function setup(options: TestAppOptions = {}) {
  const app = await createTestApp({ rateLimit: false, ...options })
  const laptop = app.openBrowser()
  const userId = await signUp(app, laptop)
  const phone = await signIn(app)
  const tablet = await signIn(app)

  const listIds = async () =>
    (await app.auth.getUserAuthSessions(userId)).map((authSession) => authSession.id).sort()

  return { app, userId, laptop, phone, tablet, listIds }
}

const databases = {
  SQLite: createSQLiteDatabase,
  "SQLite without foreign keys": createSQLiteDatabaseWithoutForeignKeys,
  Postgres: createDrizzlePostgresDatabase
}

describe.each(Object.entries(databases))("on %s", (_, createDatabase) => {
  test("signs out one device", async () => {
    const { app, laptop, phone, tablet, listIds } = await setup({ createDatabase })
    const authSessionId = await getId(app, phone)
    await expectOk(phone.run("start_email_address_update"))
    await expectOk(phone.run("start_account_deletion"))
    await expectOk(phone.run("start_auth_session_deletion", { allOtherDevices: true }))
    await expectOk(tablet.run("start_auth_session_deletion", { authSessionId }))
    await expectOk(tablet.run("start_password_update"))
    await expectOk(laptop.run("start_auth_session_deletion", { authSessionId }))

    expect(
      await laptop.run("confirm_auth_session_deletion", getAuthSessionDeletionValues(laptop))
    ).toBe("identity_not_verified")

    await verifyIdentityWithEmailCode(app, laptop)

    expect(
      await laptop.run("confirm_auth_session_deletion", getAuthSessionDeletionValues(laptop))
    ).toBe("ok")

    expect([...laptop.cookies.keys()]).toEqual(["auth_session_token"])

    expect(await phone.run("sign_out")).toBe("invalid_auth_session_token")
    expect(await listIds()).toEqual([await getId(app, laptop), await getId(app, tablet)].sort())

    // What the phone started is gone, and so is the tablet's request to sign it out.
    expect(await app.database.count("auth_session_deletion_session")).toBe(0)
    expect(await app.database.count("email_address_update_session")).toBe(0)
    expect(await app.database.count("account_deletion_session")).toBe(0)
    expect(await app.database.count("password_update_session")).toBe(1)
    await app.database.close()
  })

  test("signs out all other devices", async () => {
    const { app, laptop, phone, tablet, listIds } = await setup({ createDatabase })
    const otherBrowser = app.openBrowser()
    await signUp(app, otherBrowser, { emailAddress: "other@example.com" })
    await expectOk(otherBrowser.run("start_account_deletion"))
    await expectOk(phone.run("start_account_deletion"))
    await expectOk(tablet.run("start_auth_session_deletion", { allOtherDevices: true }))
    await expectOk(laptop.run("start_email_address_update"))
    await expectOk(laptop.run("start_auth_session_deletion", { allOtherDevices: true }))
    await verifyIdentityWithEmailCode(app, laptop)
    // Signed in after the laptop started.
    const newPhone = await signIn(app)

    expect(
      await laptop.run("confirm_auth_session_deletion", getAuthSessionDeletionValues(laptop))
    ).toBe("ok")

    for (const browser of [phone, tablet, newPhone]) {
      expect(await browser.run("sign_out")).toBe("invalid_auth_session_token")
    }

    expect(await listIds()).toEqual([await getId(app, laptop)])
    expect(await app.database.count("auth_session")).toBe(2)
    expect(await app.database.count("auth_session_deletion_session")).toBe(0)
    expect(await app.database.count("account_deletion_session")).toBe(1)
    expect(await app.database.count("email_address_update_session")).toBe(1)
    await expectOk(otherBrowser.run("sign_out"))
    await app.database.close()
  })

  test("a device that signs out by itself ends the flow, and no other is signed out", async () => {
    const { app, laptop, phone, tablet, listIds } = await setup({ createDatabase })

    await expectOk(
      laptop.run("start_auth_session_deletion", { authSessionId: await getId(app, phone) })
    )

    await verifyIdentityWithEmailCode(app, laptop)
    await expectOk(phone.run("sign_out"))

    expect(
      await laptop.run("confirm_auth_session_deletion", getAuthSessionDeletionValues(laptop))
    ).toBe("invalid_auth_session_deletion_session_token")

    expect(await listIds()).toEqual([await getId(app, laptop), await getId(app, tablet)].sort())
    await app.database.close()
  })

  test.each(["the device signs out", "another device signs it out first"])(
    "nothing is left of a request when %s",
    async (reason) => {
      const { app, laptop, phone, tablet } = await setup({ createDatabase })
      const authSessionId = await getId(app, phone)
      await expectOk(laptop.run("start_auth_session_deletion", { authSessionId }))
      await expectOk(laptop.run("start_account_deletion"))
      const accountDeletionIdentityToken = laptop.cookies.get(identityCookie)!
      await expectOk(laptop.run("start_auth_session_deletion", { authSessionId }))

      if (reason === "the device signs out") {
        await expectOk(phone.run("sign_out"))
      } else {
        await expectOk(tablet.run("start_auth_session_deletion", { authSessionId }))
        await verifyIdentityWithEmailCode(app, tablet)

        await expectOk(
          tablet.run("confirm_auth_session_deletion", getAuthSessionDeletionValues(tablet))
        )
      }

      expect(await app.database.count("auth_session_deletion_session")).toBe(0)
      expect(await app.database.count("identity_verification_session")).toBe(1)

      expect(await laptop.run("issue_identity_verification_email_code")).toBe(
        "invalid_identity_verification_session_token"
      )

      laptop.cookies.set(identityCookie, accountDeletionIdentityToken)
      await expectOk(laptop.run("cancel_identity_verification"))
      await app.database.close()
    }
  )

  test("nothing is left of a request when the device's session expires", async () => {
    const { app, laptop, phone, tablet } = await setup({ createDatabase })
    const authSessionId = await getId(app, phone)
    advanceTime(7 * day - 5 * minute)
    // Being used extends these two.
    await expectOk(tablet.run("start_auth_session_deletion", { allOtherDevices: true }))
    await expectOk(laptop.run("start_account_deletion"))
    const accountDeletionIdentityToken = laptop.cookies.get(identityCookie)!
    await expectOk(laptop.run("start_auth_session_deletion", { authSessionId }))

    await app.auth.cleanDatabase()
    expect(await app.database.count("auth_session_deletion_session")).toBe(2)
    expect(await app.database.count("identity_verification_session")).toBe(3)

    advanceTime(6 * minute)
    await app.auth.cleanDatabase()
    expect(await app.database.count("auth_session")).toBe(2)
    expect(await app.database.count("auth_session_deletion_session")).toBe(1)
    expect(await app.database.count("identity_verification_session")).toBe(2)

    expect(await laptop.run("issue_identity_verification_email_code")).toBe(
      "invalid_identity_verification_session_token"
    )

    laptop.cookies.set(identityCookie, accountDeletionIdentityToken)
    await expectOk(laptop.run("cancel_identity_verification"))
    await expectOk(tablet.run("cancel_identity_verification"))
    await app.database.close()
  })

  test("two devices can sign each other out at once", async () => {
    const { app, laptop, phone } = await setup({ createDatabase })

    for (const browser of [laptop, phone]) {
      await expectOk(browser.run("start_auth_session_deletion", { allOtherDevices: true }))
      await verifyIdentityWithEmailCode(app, browser)
    }

    const results = await Promise.all([
      laptop.run("confirm_auth_session_deletion", getAuthSessionDeletionValues(laptop)),
      phone.run("confirm_auth_session_deletion", getAuthSessionDeletionValues(phone))
    ])

    expect(results.filter((result) => result === "ok")).toHaveLength(1)
    expect(results).not.toContain("unexpected_error")
    expect(await app.database.count("auth_session")).toBe(1)
    await app.database.close()
  })

  test("only one of four confirmations succeeds", async () => {
    const { app, laptop, phone } = await setup({ createDatabase })

    for (const values of [
      { authSessionId: await getId(app, phone) },
      { allOtherDevices: true }
    ] as const) {
      await expectOk(laptop.run("start_auth_session_deletion", values))
      await verifyIdentityWithEmailCode(app, laptop)

      const results = await Promise.all(
        Array.from({ length: 4 }, () =>
          laptop.run("confirm_auth_session_deletion", getAuthSessionDeletionValues(laptop))
        )
      )

      expect(results.filter((result) => result === "ok")).toHaveLength(1)
      expect(results).not.toContain("unexpected_error")
    }

    expect(await app.database.count("auth_session")).toBe(1)
    await app.database.close()
  })
})

test("a session deleted some other way leaves a conflict without foreign keys", async () => {
  const { app, laptop, phone, listIds } = await setup({
    createDatabase: createSQLiteDatabaseWithoutForeignKeys
  })

  const authSessionId = await getId(app, phone)
  await expectOk(laptop.run("start_auth_session_deletion", { authSessionId }))
  await verifyIdentityWithEmailCode(app, laptop)
  await app.database.query(`DELETE FROM auth_session WHERE id = '${authSessionId}'`)

  expect(
    await laptop.run("confirm_auth_session_deletion", getAuthSessionDeletionValues(laptop))
  ).toBe("conflict")

  expect(await listIds()).toHaveLength(2)
})

test("all other devices works when there are none", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  await expectOk(browser.run("start_auth_session_deletion", { allOtherDevices: true }))
  await verifyIdentityWithEmailCode(app, browser)

  expect(
    await browser.run("confirm_auth_session_deletion", getAuthSessionDeletionValues(browser))
  ).toBe("ok")

  await expectOk(browser.run("sign_out"))
})

describe("two tabs in one browser", () => {
  test("a page can't confirm or cancel what another tab chose", async () => {
    const { app, laptop, phone, listIds } = await setup()
    const before = await listIds()

    await expectOk(
      laptop.run("start_auth_session_deletion", { authSessionId: await getId(app, phone) })
    )

    await verifyIdentityWithEmailCode(app, laptop)
    const firstTab = getAuthSessionDeletionValues(laptop)

    await expectOk(laptop.run("start_auth_session_deletion", { allOtherDevices: true }))
    expect(await laptop.run("confirm_auth_session_deletion", firstTab)).toBe("conflict")
    await verifyIdentityWithEmailCode(app, laptop)
    const token = laptop.cookies.get(cookie)
    expect(await laptop.run("confirm_auth_session_deletion", firstTab)).toBe("conflict")
    expect(await laptop.run("cancel_auth_session_deletion", firstTab)).toBe("conflict")
    expect(await listIds()).toEqual(before)

    // The first tab can load the current choice and confirm that.
    expect(laptop.cookies.get(cookie)).toBe(token)
    const secondTab = getAuthSessionDeletionValues(laptop)
    expect(await laptop.run("confirm_auth_session_deletion", secondTab)).toBe("ok")
    expect(await listIds()).toEqual([await getId(app, laptop)])
  })

  test("the ID is required", async () => {
    const { laptop } = await setup()
    await expectOk(laptop.run("start_auth_session_deletion", { allOtherDevices: true }))

    for (const action of [
      "confirm_auth_session_deletion",
      "cancel_auth_session_deletion"
    ] as const) {
      await expect(laptop.run(action, {} as any)).rejects.toThrow(
        "Unexpected response status code 400"
      )
    }
  })
})

describe("choosing what to sign out", () => {
  test("refuses missing, mixed and invalid values", async () => {
    const { app, laptop, phone } = await setup()
    const authSessionId = await getId(app, phone)

    for (const values of [
      {},
      { authSessionId, allOtherDevices: true },
      { authSessionId, allOtherDevices: false },
      { authSessionId: null, allOtherDevices: true },
      { allOtherDevices: false },
      { allOtherDevices: "true" },
      { allOtherDevices: 1 },
      { authSessionId: 1 },
      { authSessionId: [authSessionId] }
    ]) {
      await expect(laptop.run("start_auth_session_deletion", values as any)).rejects.toThrow(
        "Unexpected response status code 400"
      )
    }

    expect(await app.database.count("auth_session_deletion_session")).toBe(0)
  })

  test("only finds your other sessions", async () => {
    const { app, laptop, phone } = await setup()
    const otherBrowser = app.openBrowser()
    await signUp(app, otherBrowser, { emailAddress: "other@example.com" })
    const expired = await getId(app, phone)
    await app.database.query(`UPDATE auth_session SET expires_at = 0 WHERE id = '${expired}'`)

    for (const authSessionId of [
      "",
      "a",
      expired,
      await getId(app, laptop),
      await getId(app, otherBrowser)
    ]) {
      expect(await laptop.run("start_auth_session_deletion", { authSessionId })).toBe(
        "auth_session_not_found"
      )
    }

    expect(await app.database.count("auth_session_deletion_session")).toBe(0)
    expect(await app.database.count("identity_verification_session")).toBe(0)
  })

  test("is stored when it starts, for the confirmation page", async () => {
    const { app, laptop, phone } = await setup()
    const authSessionId = await getId(app, phone)

    const getSession = async () =>
      (await app.auth.validateRequestAuthSessionDeletionSessionToken(laptop.openPage()))
        .authSessionDeletionSession

    await expectOk(laptop.run("start_auth_session_deletion", { authSessionId }))

    expect(await getSession()).toMatchObject({
      authSessionId: await getId(app, laptop),
      targetAuthSessionId: authSessionId,
      allOtherDevices: false,
      identityVerified: false
    })

    await expectOk(laptop.run("start_auth_session_deletion", { allOtherDevices: true }))

    expect(await getSession()).toMatchObject({ targetAuthSessionId: null, allOtherDevices: true })
  })
})

describe("confirming it's you", () => {
  async function expectSignsOut(app: TestApp, browser: Browser) {
    expect(
      await browser.run("confirm_auth_session_deletion", getAuthSessionDeletionValues(browser))
    ).toBe("ok")

    expect([...browser.cookies.keys()]).toEqual(["auth_session_token"])
    expect(await app.database.count("auth_session")).toBe(1)
    expect(await app.database.count("auth_session_deletion_session")).toBe(0)
    expect(await app.database.count("identity_verification_session")).toBe(0)
  }

  test("with the password", async () => {
    const { app, laptop } = await setup()
    await expectOk(laptop.run("start_auth_session_deletion", { allOtherDevices: true }))
    const action = "verify_auth_session_deletion_user_password"
    expect(await laptop.run(action, { password: "wrong password" })).toBe("incorrect_password")

    expect(
      await laptop.run("confirm_auth_session_deletion", getAuthSessionDeletionValues(laptop))
    ).toBe("identity_not_verified")

    await expectOk(laptop.run(action, { password }))
    expect(laptop.cookies.has(identityCookie)).toBe(false)
    expect(await app.database.count("identity_verification_session")).toBe(0)
    expect(await laptop.run(action, { password })).toBe("user_identity_already_verified")
    await expectSignsOut(app, laptop)
  })

  test("with the password in an app that has nothing else", async () => {
    const app = await createTestApp({ methods: ["password"] })
    const browser = app.openBrowser()
    await signUp(app, browser)
    await signIn(app)
    await expectOk(browser.run("start_auth_session_deletion", { allOtherDevices: true }))
    expect(browser.cookies.has(identityCookie)).toBe(false)
    await expectOk(browser.run("verify_auth_session_deletion_user_password", { password }))

    expect(
      await browser.run("confirm_auth_session_deletion", getAuthSessionDeletionValues(browser))
    ).toBe("ok")

    expect(await app.database.count("auth_session")).toBe(1)
  })

  test("limits password attempts", async () => {
    const { laptop } = await setup({ rateLimit: "database" })
    await expectOk(laptop.run("start_auth_session_deletion", { allOtherDevices: true }))
    const results: string[] = []

    for (let index = 0; index < 6; index++) {
      results.push(
        await laptop.run("verify_auth_session_deletion_user_password", { password: "wrong" })
      )
    }

    expect(results).toContain("incorrect_password")
    expect(results.at(-1)).toBe("rate_limited")
  })

  test("with a text", async () => {
    const { app, laptop } = await setup({ phoneNumber: true })
    await app.database.query(`UPDATE "user" SET phone_number = '+14155550123'`)
    await expectOk(laptop.run("start_auth_session_deletion", { allOtherDevices: true }))
    await verifyIdentityWithPhoneCode(app, laptop)
    await expectSignsOut(app, laptop)
  })

  test("with a passkey", async () => {
    const app = await createTestApp()
    const browser = app.openBrowser()
    const passkey = createPasskey()
    await signUp(app, browser, { passkey })
    const phone = app.openBrowser()
    await expectOk(phone.run("start_email_code_signin", { emailAddress }))
    const emailCode = app.lastCode("sendSigninEmailCode")
    await expectOk(phone.run("verify_email_code_signin_email_code", { emailCode }))
    await expectOk(browser.run("start_auth_session_deletion", { allOtherDevices: true }))
    const signature = await signIdentityVerification(app, browser, passkey)

    await expectOk(
      browser.run("verify_identity_verification_passkey_webauthn_signature", signature)
    )

    await expectSignsOut(app, browser)
  })

  test("with an OAuth account", async () => {
    const app = await createTestApp({ methods: allMethodsWithOAuth })
    const browser = app.openBrowser()
    expect(await signInWithOAuth(app, browser)).toBe("ok")
    expect(await signInWithOAuth(app, app.openBrowser())).toBe("ok")
    await expectOk(browser.run("start_auth_session_deletion", { allOtherDevices: true }))
    expect(await verifyIdentityWithOAuth(app, browser)).toBe("ok")
    await expectSignsOut(app, browser)
  })

  test("only counts for the session that started, and the flow it was for", async () => {
    const { app, laptop, phone } = await setup()
    await expectOk(laptop.run("start_auth_session_deletion", { allOtherDevices: true }))
    const unverified = laptop.cookies.get(cookie)!
    await expectOk(laptop.run("start_auth_session_deletion", { allOtherDevices: true }))
    await verifyIdentityWithEmailCode(app, laptop)
    const verified = laptop.cookies.get(cookie)!

    laptop.cookies.set(cookie, unverified)

    expect(
      await laptop.run("confirm_auth_session_deletion", getAuthSessionDeletionValues(laptop))
    ).toBe("identity_not_verified")

    phone.cookies.set(cookie, verified)

    expect(
      await phone.run("confirm_auth_session_deletion", getAuthSessionDeletionValues(phone))
    ).toBe("session_mismatch")

    await expectOk(laptop.run("start_account_deletion"))
    expect(await laptop.run("confirm_account_deletion")).toBe("identity_not_verified")
    expect(await app.database.count("auth_session")).toBe(3)
  })
})

test("can't be confirmed again, after it is cancelled, or after an hour", async () => {
  const { app, laptop } = await setup()
  const error = "invalid_auth_session_deletion_session_token"

  for (const end of [
    () => laptop.run("confirm_auth_session_deletion", getAuthSessionDeletionValues(laptop)),
    () => laptop.run("cancel_auth_session_deletion", getAuthSessionDeletionValues(laptop)),
    async () => {
      advanceTime(hour)
      return "ok"
    }
  ]) {
    const phone = await signIn(app)
    await expectOk(laptop.run("start_auth_session_deletion", { allOtherDevices: true }))
    await verifyIdentityWithEmailCode(app, laptop)
    const token = laptop.cookies.get(cookie)!
    await expectOk(end())
    laptop.cookies.set(cookie, token)
    const count = await app.database.count("auth_session")

    expect(
      await laptop.run("confirm_auth_session_deletion", getAuthSessionDeletionValues(laptop))
    ).toBe(error)

    expect(await app.database.count("auth_session")).toBe(count)
    await phone.run("sign_out")
  }
})

test("logs what happened", async () => {
  const { app, userId, laptop, phone } = await setup({ logs: { requestEvent: true } })
  const authSessionId = await getId(app, laptop)
  const targetAuthSessionId = await getId(app, phone)
  app.logs.length = 0

  await expectOk(laptop.run("start_auth_session_deletion", { authSessionId: targetAuthSessionId }))

  await expectOk(laptop.run("verify_auth_session_deletion_user_password", { password }))
  await expectOk(laptop.run("confirm_auth_session_deletion", getAuthSessionDeletionValues(laptop)))

  expect(app.logs.map(({ event }) => event)).toEqual([
    "auth_session_deletion_started",
    "auth_session_deletion_user_password_verified",
    "auth_session_deletion_completed"
  ])

  expect(app.logs[2]!.tags).toEqual({
    authSessionId,
    userId,
    authSessionDeletionSessionId: expect.any(String),
    targetAuthSessionId
  })
})

test("sign_out and sign_out_all_devices need no confirmation", async () => {
  const { app, laptop, phone, tablet } = await setup()
  await expectOk(phone.run("sign_out"))
  expect(await app.database.count("auth_session")).toBe(2)
  await expectOk(tablet.run("sign_out_all_devices"))
  expect(await laptop.run("sign_out")).toBe("invalid_auth_session_token")
  expect(await app.database.count("auth_session")).toBe(0)
})
