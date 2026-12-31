import { afterEach, describe, expect, test, vi } from "vitest"
import type { DatabaseAdapter } from "../src/adapters"
import type { TwoFactorMethod } from "../src/index"
import { decodeId, encodeId } from "../src/session_token"
import {
  advanceTime,
  type Browser,
  createTestApp,
  day,
  expectOk,
  generateRecoveryCodes,
  getSessionDeletionValues,
  getSessionId,
  minute,
  newPassword,
  password,
  registerAccountRecoveryPasskey,
  registerPasskey,
  signInWithOAuth,
  signUp,
  type TestApp,
  sortCookies,
  type TestAppOptions,
  updatePasskeyOnly,
  verifySignupPhoneNumber,
  verifyIdentityWithEmailCode,
  getTwoFactorDeletionValues
} from "./helpers/app"
import {
  createDrizzleD1Database,
  createDrizzleNodeSQLiteDatabase,
  createDrizzlePostgresDatabase,
  createDrizzleStablePostgresDatabase,
  createDrizzleStableSQLiteProxyDatabase,
  createSQLiteDatabase,
  createSQLiteDatabaseWithoutForeignKeys,
  defaultId
} from "./helpers/databases"
import { createPasskey } from "./helpers/passkey"
import { recordSteps, runBefore, singleSteps } from "./helpers/steps"
import {
  getTOTP,
  setTwoFactorMethods,
  verifySecondStep,
  verifyTwoFactorRegistration
} from "./helpers/two_factor"

const emailAddress = "user@example.com"
const otherEmailAddress = "other@example.com"
const phoneNumber = "+14155550123"
const username = "davey"
const methods: TwoFactorMethod[] = ["email_code", "phone_code", "totp"]
const session = { accountSwitching: true }

const options: TestAppOptions = {
  methods: ["password", "passkey", "signinCode", "oauth"],
  phoneNumber: true,
  username: true,
  rateLimit: false,
  twoFactor: { methods, allowRememberDevice: true }
}

let app: TestApp

afterEach(() => app.database.close())

interface Account {
  browser: Browser
  userId: string
  recoveryCodes: string[]
  totpKey: string
}

async function createAccount(
  method: TwoFactorMethod = "totp",
  address = emailAddress
): Promise<Account> {
  const browser = app.openBrowser()
  const userId = await signUp(app, browser, { emailAddress: address })

  if (address === emailAddress) {
    await app.database.query(
      `UPDATE user SET phone_number = '${phoneNumber}' WHERE id = '${userId}'`
    )

    await expectOk(browser.run("set_username", { username }))
  }

  await expectOk(browser.run("start_two_factor_registration"))
  await verifyIdentityWithEmailCode(app, browser)
  const { recoveryCodes, totpKey } = await verifyTwoFactorRegistration(app, browser, method)
  advanceTime(minute)
  return { browser, userId, recoveryCodes: recoveryCodes!, totpKey }
}

const signIn = (browser: Browser, address = emailAddress) =>
  browser.run("sign_in", { emailAddress: address, password })

async function signInWithSecondStep(
  browser: Browser,
  { totpKey }: Account,
  { method = "totp" as TwoFactorMethod, address = emailAddress, rememberDevice = true } = {}
): Promise<void> {
  expect(await signIn(browser, address)).toBe("two_factor_required")
  advanceTime(minute)
  await expectOk(verifySecondStep(app, browser, method, totpKey, { rememberDevice }))
}

// Signs in to the account from another browser, which is remembered.
async function rememberDevice(account: Account, method?: TwoFactorMethod): Promise<Browser> {
  const browser = app.openBrowser()
  await signInWithSecondStep(browser, account, { method })
  return browser
}

const getCookieName = ({ userId }: Account) => `__Host-remembered_device_token_${encodeId(userId)}`
const countDevices = () => app.database.countOperations("remembered_device")

function getDevices(): Promise<Record<string, unknown>[]> {
  return app.database.query(
    "SELECT * FROM verification WHERE action = 'remembered_device' ORDER BY created_at, id"
  )
}

async function verifyIdentity(browser: Browser, totpKey: string): Promise<void> {
  await expectOk(browser.run("verify_identity_verification_user_password", { password }))
  advanceTime(minute)
  await expectOk(browser.run("verify_identity_verification_totp", { totp: getTOTP(totpKey) }))
}

function copyBrowser(browser: Browser, copy = app.openBrowser()): Browser {
  browser.cookies.forEach((value, name) => copy.cookies.set(name, value))
  return copy
}

const databases = {
  SQLite: { createDatabase: createSQLiteDatabase },
  "SQLite without foreign keys": { createDatabase: createSQLiteDatabaseWithoutForeignKeys },
  D1: { createDatabase: createDrizzleD1Database },
  "Drizzle on SQLite": { createDatabase: createDrizzleNodeSQLiteDatabase },
  "stable Drizzle on SQLite": { createDatabase: createDrizzleStableSQLiteProxyDatabase },
  Postgres: { createDatabase: createDrizzlePostgresDatabase },
  "Postgres with other names": {
    createDatabase: createDrizzleStablePostgresDatabase,
    names: { plural: true, camelCase: true }
  }
}

describe.each(Object.entries(databases))("on %s", (_, databaseOptions) => {
  test.each(methods)("%s remembers the browser until it is forgotten", async (method) => {
    app = await createTestApp({ ...options, ...databaseOptions })
    const account = await createAccount(method)
    const browser = await rememberDevice(account, method)
    expect(await countDevices()).toBe(1)

    for (const identifier of [{ emailAddress }, { phoneNumber }, { username }]) {
      await expectOk(browser.run("sign_out"))
      app.emails.length = 0
      await expectOk(browser.run("sign_in", { ...identifier, password }))
      expect(app.emails.map(({ type }) => type)).toEqual(["sendSignedInNotificationEmail"])
      const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
      expect(session.userId).toBe(account.userId)
      expect(await countDevices()).toBe(1)
    }

    expect(await signIn(app.openBrowser())).toBe("two_factor_required")
    await expectOk(browser.run("sign_out", { forgetDevice: true }))
    expect(await countDevices()).toBe(0)
    expect(browser.cookies.has(getCookieName(account))).toBe(false)
    expect(await signIn(browser)).toBe("two_factor_required")
  })

  test("ending sessions and changing credentials forgets devices", async () => {
    app = await createTestApp({ ...options, ...databaseOptions })
    const account = await createAccount("email_code")
    const { browser, userId } = account
    const remember = () => rememberDevice(account, "email_code")

    await remember()
    await app.auth.deleteUserSessions(userId)
    expect(await countDevices()).toBe(0)

    await signInWithSecondStep(browser, account, { method: "email_code" })
    const other = await remember()
    await remember()
    await expectOk(browser.run("start_session_deletion", { allOtherDevices: true }))
    await expectOk(browser.run("verify_identity_verification_user_password", { password }))
    await verifyIdentityWithEmailCode(app, browser)

    await expectOk(browser.run("confirm_session_deletion", getSessionDeletionValues(browser)))

    expect(await countDevices()).toBe(1)
    expect(await signIn(other)).toBe("two_factor_required")

    await expectOk(browser.run("start_email_address_update"))
    await expectOk(browser.run("verify_identity_verification_user_password", { password }))
    await verifyIdentityWithEmailCode(app, browser)

    await expectOk(
      browser.run("set_email_address_update_new_email_address", {
        newEmailAddress: "new@example.com"
      })
    )

    await expectOk(
      browser.run("verify_email_address_update_new_email_address_verification_code", {
        verificationCode: app.lastCode("sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail")
      })
    )

    expect(await countDevices()).toBe(0)
  })

  test("signing in and forgetting at the same time ends in one or the other", async () => {
    app = await createTestApp({ ...options, ...databaseOptions })
    const account = await createAccount()
    const browser = await rememberDevice(account)

    await Promise.all([
      ...Array.from({ length: 3 }, () => signIn(copyBrowser(browser))),
      app.auth.deleteUserSessions(account.userId)
    ])

    expect(await countDevices()).toBe(0)
    expect(await signIn(browser)).toBe("two_factor_required")
  })
})

describe("the server setting", () => {
  test.each([undefined, false])("remembers nothing when it is %s", async (allowRememberDevice) => {
    app = await createTestApp({ ...options, twoFactor: { methods, allowRememberDevice } })
    const account = await createAccount()
    const browser = await rememberDevice(account)
    expect(await countDevices()).toBe(0)
    expect(browser.cookies.has(getCookieName(account))).toBe(false)
    await expectOk(browser.run("sign_out"))
    expect(await signIn(browser)).toBe("two_factor_required")
  })

  test("without it, signing in runs the same queries, whatever the browser sends", async () => {
    const countQueries = async (allowRememberDevice: boolean, cookie: boolean) => {
      app = await createTestApp({ ...options, twoFactor: { methods, allowRememberDevice } })
      const account = await createAccount()
      const browser = app.openBrowser()

      if (cookie) {
        browser.cookies.set(getCookieName(account), "a.AAAA.1")
      }

      const recorded = recordSteps()

      const count = async (run: () => Promise<unknown>) => {
        recorded.clear()
        await run()

        return [
          recorded.getSingleSteps().length,
          ...recorded.getTransactions().map((steps) => steps.length)
        ]
      }

      const counts = [
        await count(() => signIn(browser)),
        await count(() =>
          browser.run("verify_two_factor_verification_totp", { totp: getTOTP(account.totpKey) })
        ),
        await count(() => browser.run("sign_out"))
      ]

      vi.restoreAllMocks()
      return counts
    }

    const off = await countQueries(false, false)
    await app.database.close()
    expect(await countQueries(false, true)).toEqual(off)
    await app.database.close()
    expect(await countQueries(true, false)).toEqual(off)
  })

  test("turning it off stops honoring devices, and cleanup deletes them", async () => {
    app = await createTestApp(options)
    const account = await createAccount()
    const browser = await rememberDevice(account)
    await expectOk(browser.run("sign_out"))

    const reopen = (allowRememberDevice: boolean) =>
      createTestApp({
        ...options,
        twoFactor: { methods, allowRememberDevice },
        createDatabase: async () => app.database
      })

    const withoutDevices = await reopen(false)
    const visitor = copyBrowser(browser, withoutDevices.openBrowser())
    expect(await signIn(visitor)).toBe("two_factor_required")
    expect(visitor.cookies.has(getCookieName(account))).toBe(true)

    await app.auth.cleanDatabase()
    expect(await countDevices()).toBe(1)
    await withoutDevices.auth.cleanDatabase()
    expect(await countDevices()).toBe(0)

    const withDevices = await reopen(true)

    expect(await signIn(copyBrowser(browser, withDevices.openBrowser()))).toBe(
      "two_factor_required"
    )
  })

  test("a password change while it is off still counts", async () => {
    app = await createTestApp(options)
    await rememberDevice(await createAccount())

    const later = await createTestApp({
      ...options,
      twoFactor: { methods },
      createDatabase: async () => app.database
    })

    const browser = later.openBrowser()
    await resetPassword(later, browser)
    expect(await countDevices()).toBe(0)
  })
})

async function resetPassword(app: TestApp, browser: Browser): Promise<void> {
  await setTwoFactorMethods(app, ["email_code"])
  await expectOk(browser.run("start_password_reset", { emailAddress }))

  await expectOk(
    browser.run("verify_password_reset_email_code", {
      emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
    })
  )

  await expectOk(browser.run("set_password_reset_new_password", { newPassword }))
}

describe("the choice", () => {
  test.each([{}, { rememberDevice: false }])("%o remembers nothing", async (values) => {
    app = await createTestApp(options)
    const account = await createAccount()
    const browser = app.openBrowser()
    await signIn(browser)
    await expectOk(verifySecondStep(app, browser, "totp", account.totpKey, values))
    expect(await countDevices()).toBe(0)
    expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
  })

  test("only accepts a boolean", async () => {
    app = await createTestApp(options)
    const { browser, totpKey } = await createAccount()
    const visitor = app.openBrowser()
    await signIn(visitor)

    await expect(
      visitor.run("verify_two_factor_verification_totp", {
        totp: getTOTP(totpKey),
        rememberDevice: "yes" as unknown as boolean
      })
    ).rejects.toThrow("400")

    await expect(
      browser.run("sign_out", { forgetDevice: 1 as unknown as boolean })
    ).rejects.toThrow("400")

    expect(await app.database.count("session")).toBe(1)
  })

  test("a wrong code remembers nothing", async () => {
    app = await createTestApp(options)
    await createAccount()
    const browser = app.openBrowser()
    await signIn(browser)

    expect(
      await browser.run("verify_two_factor_verification_totp", {
        totp: "000000",
        rememberDevice: true
      })
    ).toBe("incorrect_totp")

    expect(await countDevices()).toBe(0)
  })

  test("a recovery code remembers nothing", async () => {
    app = await createTestApp(options)
    const { recoveryCodes } = await createAccount()
    const browser = app.openBrowser()
    await signIn(browser)

    await expectOk(
      browser.run("verify_two_factor_verification_recovery_code", {
        recoveryCode: recoveryCodes[0]!,
        rememberDevice: true
      } as { recoveryCode: string })
    )

    expect(await countDevices()).toBe(0)
    expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
  })

  test("a password reset remembers nothing, and still needs the second step", async () => {
    app = await createTestApp(options)
    const account = await createAccount()
    const browser = await rememberDevice(account)
    const cookie = browser.cookies.get(getCookieName(account))
    await expectOk(browser.run("sign_out"))
    await expectOk(browser.run("start_password_reset", { emailAddress }))

    expect(
      await browser.run("verify_password_reset_email_code", {
        emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
      })
    ).toBe("two_factor_required")

    advanceTime(minute)

    await expectOk(
      verifySecondStep(app, browser, "totp", account.totpKey, { rememberDevice: true })
    )

    expect(browser.cookies.get(getCookieName(account))).toBe(cookie)
    expect(await countDevices()).toBe(1)
    await expectOk(browser.run("set_password_reset_new_password", { newPassword }))
    expect(await countDevices()).toBe(0)
    await expectOk(browser.run("sign_out"))

    expect(await browser.run("sign_in", { emailAddress, password: newPassword })).toBe(
      "two_factor_required"
    )
  })
})

describe("the token", () => {
  test("is stored as a hash, in a cookie the page can't read", async () => {
    app = await createTestApp({ ...options, cookies: { domain: "example.com" } })
    const account = await createAccount()
    const browser = app.openBrowser()
    await signIn(browser)
    advanceTime(minute)

    const result = await browser.sendAction("verify_two_factor_verification_totp", {
      totp: getTOTP(account.totpKey),
      rememberDevice: true
    })

    expect(result).toMatchObject({ ok: true, values: { verifiedAction: "signin" } })
    const cookieName = `__Secure-remembered_device_token_${encodeId(account.userId)}`
    const token = browser.cookies.get(cookieName)!
    const [encodedId, secret] = token.split(".")

    expect(token).toBe(`${encodedId}.${secret}.${Date.now()}`)

    expect(browser.setCookies).toContain(
      `${cookieName}=${token}; Max-Age=2592000; HttpOnly; SameSite=Lax; Path=/; Domain=example.com; Secure`
    )

    const [device] = await getDevices()

    const {
      created_at: createdAt,
      updated_at: updatedAt,
      secret_hash: secretHash,
      ...columns
    } = device!

    expect(updatedAt).toEqual(createdAt)

    expect(columns).toEqual({
      id: decodeId(encodedId!),
      action: "remembered_device",
      target_id: getSessionId(browser),
      user_id: account.userId,
      session_id: null,
      expires_at: new Date(Number(createdAt) + 30 * day),
      identity_verified: 0,
      identifier: null,
      code_hash: null,
      code_salt: null,
      passkey_verification_challenge: null,
      webauthn_credential_id: null,
      webauthn_authenticator_id: null,
      cose_public_key: null,
      backup_eligible: null,
      sign_count: null,
      totp_key: null,
      state: null,
      code_verifier: null,
      redirect_url: null,
      error_url: null
    })

    const digest = await crypto.subtle.digest("SHA-256", Buffer.from(secret!, "base64"))
    expect(Buffer.from(secretHash as Uint8Array)).toEqual(Buffer.from(digest))
    expect(JSON.stringify([result, app.logs])).not.toContain(secret)

    // Any text can have a short number in it.
    if (app.database.ids.verification.storage === "text") {
      expect(token).not.toContain(encodeId(getSessionId(browser)))
      expect(JSON.stringify([result, app.logs])).not.toContain(columns.id)
    }
  })

  test("never signs anyone in by itself", async () => {
    app = await createTestApp({ ...options, session })
    const account = await createAccount()
    const browser = await rememberDevice(account)
    const token = browser.cookies.get(getCookieName(account))!
    const thief = app.openBrowser()
    thief.cookies.set(getCookieName(account), token)
    thief.cookies.set("__Host-session_token", token)
    thief.cookies.set(`__Host-session_token_${token.split(".")[0]}`, token)

    await expect(app.auth.validateRequestSessionToken(thief.openPage())).rejects.toThrow(
      "invalid session token"
    )

    expect(await app.auth.getDeviceSessions(thief.openPage())).toEqual([])

    expect(await thief.run("sign_in", { emailAddress, password: "wrong password" })).toBe(
      "incorrect_password"
    )
  })

  test.each([
    ["another secret", (token: string) => token.replace(/\..+\./, `.${"A".repeat(43)}=.`)],
    ["another ID", (token: string) => token.replace(/^[^.]+/, "a")],
    ["no secret", (token: string) => token.replace(/\..+\./, ".")],
    ["an invalid secret", (token: string) => token.replace(/\..+\./, ".!.")],
    ["no time", (token: string) => token.replace(/\.\d+$/, "")],
    ["an empty time", (token: string) => token.replace(/\d+$/, "")],
    ["an invalid time", (token: string) => token.replace(/\d+$/, "now")],
    ["nothing", () => ""]
  ])("with %s, it asks for the second step", async (_, change) => {
    app = await createTestApp(options)
    const account = await createAccount()
    const browser = await rememberDevice(account)
    const token = browser.cookies.get(getCookieName(account))!
    const visitor = app.openBrowser()
    visitor.cookies.set(getCookieName(account), change(token))
    expect(await signIn(visitor)).toBe("two_factor_required")
    expect(visitor.cookies.has(getCookieName(account))).toBe(false)
    expect(await countDevices()).toBe(1)
    // The unchanged cookie still works.
    await expectOk(signIn(browser))
  })

  test("a failed read is an internal error, and keeps the cookie", async () => {
    app = await createTestApp(options)
    const account = await createAccount()
    const browser = await rememberDevice(account)
    const cookies = new Map(browser.cookies)
    app.logs.length = 0

    const read = runBefore(
      (step) => "findOne" in step && step.findOne === "verification",
      () => Promise.reject(new Error("the database is down"))
    )

    expect(await signIn(browser)).toBe("unexpected_error")
    expect(read.hasRun()).toBe(true)
    expect(browser.cookies).toEqual(cookies)

    expect(app.logs).toMatchObject([
      {
        type: "action_internal_error",
        action: "sign_in",
        message: "Error: failed to get remembered device: Error: the database is down"
      }
    ])

    read.restore()
    await expectOk(signIn(browser))
  })

  test("of another account doesn't count", async () => {
    app = await createTestApp(options)
    const account = await createAccount()
    const other = await createAccount("totp", otherEmailAddress)
    const browser = await rememberDevice(account)
    const visitor = app.openBrowser()
    visitor.cookies.set(getCookieName(other), browser.cookies.get(getCookieName(account))!)
    expect(await signIn(visitor, otherEmailAddress)).toBe("two_factor_required")
  })

  test("ends after 30 days, however often it is used", async () => {
    app = await createTestApp(options)
    const account = await createAccount()
    const browser = await rememberDevice(account)
    const [device] = await getDevices()

    for (let index = 0; index < 29; index++) {
      advanceTime(day)
      await expectOk(signIn(browser))
      expect(browser.setCookies.join()).not.toContain("remembered_device")
      await app.auth.validateRequestSessionToken(browser.openPage())
    }

    expect(await getDevices()).toMatchObject([
      { id: device!.id, expires_at: device!.expires_at, target_id: getSessionId(browser) }
    ])

    advanceTime(day)
    expect(await signIn(browser)).toBe("two_factor_required")
    expect(browser.cookies.has(getCookieName(account))).toBe(false)
    expect(await countDevices()).toBe(1)
    await app.auth.cleanDatabase()
    expect(await countDevices()).toBe(0)
  })

  test("outlives the session it came with", async () => {
    app = await createTestApp(options)
    const account = await createAccount()
    const browser = await rememberDevice(account)
    advanceTime(8 * day)
    await app.auth.cleanDatabase()
    expect(await app.database.count("session")).toBe(0)
    expect(await countDevices()).toBe(1)
    await expectOk(signIn(browser))
  })

  test("is replaced when the same browser is remembered again", async () => {
    app = await createTestApp(options)
    const account = await createAccount()
    const browser = app.openBrowser()
    await signIn(browser)
    const tab = app.openBrowser()
    await signIn(tab)
    advanceTime(minute)

    await expectOk(
      verifySecondStep(app, browser, "totp", account.totpKey, { rememberDevice: true })
    )

    const token = browser.cookies.get(getCookieName(account))!
    tab.cookies.set(getCookieName(account), token)
    advanceTime(minute)
    await expectOk(verifySecondStep(app, tab, "totp", account.totpKey, { rememberDevice: true }))
    expect(await countDevices()).toBe(1)
    expect(tab.cookies.get(getCookieName(account))).not.toBe(token)
    expect(await signIn(browser)).toBe("two_factor_required")
    await expectOk(signIn(tab))
  })

  test.each([
    createSQLiteDatabase,
    createSQLiteDatabaseWithoutForeignKeys,
    createDrizzleD1Database,
    createDrizzlePostgresDatabase
  ])("a sixth account replaces another one and its record, %#", async (createDatabase) => {
    app = await createTestApp({ ...options, createDatabase })
    const browser = app.openBrowser()
    const accounts: { account: Account; address: string }[] = []

    for (let index = 0; index < 6; index++) {
      const address = `user${index}@example.com`
      const account = await createAccount("totp", address)
      accounts.push({ account, address })
      await signInWithSecondStep(browser, account, { address })
      await expectOk(browser.run("sign_out"))
    }

    const remembered = (...indexes: number[]) => indexes.map((index) => accounts[index]!.account)
    const getUserIds = async () => new Set((await getDevices()).map((device) => device.user_id))
    const getExpected = (kept: Account[]) => new Set(kept.map(({ userId }) => userId))
    expect(await countDevices()).toBe(5)
    expect(await getUserIds()).toEqual(getExpected(remembered(1, 2, 3, 4, 5)))
    expect(browser.cookies.has(getCookieName(accounts[0]!.account))).toBe(false)

    const { account, address } = accounts[0]!
    await signInWithSecondStep(browser, account, { address })
    expect(await countDevices()).toBe(5)
    expect(await getUserIds()).toEqual(getExpected(remembered(0, 2, 3, 4, 5)))
    await expectOk(signIn(browser, accounts[5]!.address))
  })

  test("a replaced cookie without the right secret deletes nothing", async () => {
    app = await createTestApp(options)
    const other = await createAccount("totp", otherEmailAddress)
    const otherBrowser = app.openBrowser()
    await signInWithSecondStep(otherBrowser, other, { address: otherEmailAddress })
    const [device] = await getDevices()
    const account = await createAccount()
    const browser = app.openBrowser()

    browser.cookies.set(
      "__Host-remembered_device_token_other",
      `${encodeId(device!.id as string)}.AAAA.1`
    )

    for (let index = 0; index < 4; index++) {
      browser.cookies.set(`__Host-remembered_device_token_other${index}`, "a.AAAA.1")
    }

    await signInWithSecondStep(browser, account)
    expect(browser.cookies.has("__Host-remembered_device_token_other")).toBe(false)
    expect(await countDevices()).toBe(2)
    await expectOk(signIn(otherBrowser, otherEmailAddress))
  })

  test("a browser keeps five", async () => {
    app = await createTestApp(options)
    const account = await createAccount()
    const browser = app.openBrowser()

    for (let index = 0; index < 6; index++) {
      browser.cookies.set(`__Host-remembered_device_token_other${index}`, "a.AAAA")
    }

    await signInWithSecondStep(browser, account)

    expect(
      [...browser.cookies.keys()].filter((name) => name.startsWith("__Host-remembered"))
    ).toEqual([
      ...[2, 3, 4, 5].map((index) => `__Host-remembered_device_token_other${index}`),
      getCookieName(account)
    ])
  })
})

describe("the oldest device", () => {
  interface RememberedAccount {
    account: Account
    address: string
  }

  const getTime = (browser: Browser, name: string) =>
    Number(browser.cookies.get(name)!.split(".")[2] ?? 0)

  const getDeviceCookies = (browser: Browser) =>
    [...browser.cookies.keys()].filter((name) => name.startsWith("__Host-remembered")).toSorted()

  const getCookieNames = (accounts: RememberedAccount[]) =>
    accounts.map(({ account }) => getCookieName(account)).toSorted()

  const getUserIds = async () => (await getDevices()).map((device) => device.user_id).toSorted()

  const getExpectedUserIds = (accounts: RememberedAccount[]) =>
    accounts.map(({ account }) => account.userId).toSorted()

  async function createAccounts(count: number): Promise<RememberedAccount[]> {
    const accounts: RememberedAccount[] = []

    for (let index = 0; index < count; index++) {
      const address = `user${index}@example.com`
      accounts.push({ account: await createAccount("totp", address), address })
    }

    return accounts
  }

  async function remember(browser: Browser, { account, address }: RememberedAccount) {
    await signInWithSecondStep(browser, account, { address })
    await expectOk(browser.run("sign_out"))
  }

  const sortNewestFirst = (browser: Browser) =>
    sortCookies(browser, (a, b) => getTime(browser, b) - getTime(browser, a))

  const orders: [string, (browser: Browser) => void][] = [
    ["the oldest first", () => {}],
    ["the newest first", sortNewestFirst],
    ["by name", (browser) => sortCookies(browser, (a, b) => (a < b ? -1 : 1))],
    ["by name, backwards", (browser) => sortCookies(browser, (a, b) => (a < b ? 1 : -1))]
  ]

  type Case = [string, (browser: Browser) => void, TestAppOptions]
  const cases = orders.map(([name, sort]): Case => [name, sort, {}])

  // These choose their own IDs, so they'd be the same when the tests run again with integers.
  if (defaultId === undefined) {
    cases.push(
      [
        "the newest first, with UUIDs from Postgres",
        sortNewestFirst,
        { id: "uuid", createDatabase: createDrizzlePostgresDatabase }
      ],
      [
        "the newest first, with custom text as IDs",
        sortNewestFirst,
        { id: (table) => `${table}_É.${crypto.randomUUID()}` }
      ]
    )
  }

  test.each(cases)("is the only one to go if a browser sends %s", async (_, sort, idOption) => {
    app = await createTestApp({ ...options, ...idOption })
    const accounts = await createAccounts(7)
    const browser = app.openBrowser()

    for (const [index, account] of accounts.entries()) {
      sort(browser)
      await remember(browser, account)
      const kept = accounts.slice(Math.max(0, index - 4), index + 1)
      expect(getDeviceCookies(browser)).toEqual(getCookieNames(kept))
      expect(await getUserIds()).toEqual(getExpectedUserIds(kept))
    }

    sort(browser)

    for (const { address } of accounts.slice(2)) {
      await expectOk(signIn(browser, address))
      await expectOk(browser.run("sign_out"))
    }

    expect(await signIn(browser, accounts[1]!.address)).toBe("two_factor_required")
  })

  test.each(orders)(
    "isn't an account that was remembered again, if a browser sends %s",
    async (_, sort) => {
      app = await createTestApp(options)
      const accounts = await createAccounts(6)
      const browser = app.openBrowser()

      for (const account of accounts.slice(0, 5)) {
        await remember(browser, account)
      }

      const name = getCookieName(accounts[0]!.account)
      const { [name]: replaced, ...others } = Object.fromEntries(browser.cookies)
      sort(browser)

      // It has to ask for the second step again, so the cookie has the wrong secret.
      const [id, , time] = replaced!.split(".")
      const visitor = copyBrowser(browser)
      visitor.cookies.set(name, `${id}.${"A".repeat(43)}=.${time}`)
      expect(await signIn(visitor, accounts[0]!.address)).toBe("two_factor_required")
      visitor.cookies.set(name, replaced!)
      sort(visitor)
      advanceTime(minute)

      await expectOk(
        verifySecondStep(app, visitor, "totp", accounts[0]!.account.totpKey, {
          rememberDevice: true
        })
      )

      await expectOk(visitor.run("sign_out"))

      // At the limit, it only replaces itself.
      expect(Object.fromEntries(visitor.cookies)).toMatchObject(others)
      expect(getTime(visitor, name)).toBeGreaterThan(Number(time))
      expect(await getUserIds()).toEqual(getExpectedUserIds(accounts.slice(0, 5)))

      sort(visitor)
      await remember(visitor, accounts[5]!)
      const kept = accounts.filter((_, index) => index !== 1)
      expect(getDeviceCookies(visitor)).toEqual(getCookieNames(kept))
      expect(await getUserIds()).toEqual(getExpectedUserIds(kept))
    }
  )

  test("is the same one in every order when all are from the same millisecond", async () => {
    app = await createTestApp(options)
    const accounts = await createAccounts(6)
    const browser = app.openBrowser()

    for (const account of accounts.slice(0, 5)) {
      await remember(browser, account)
    }

    for (const [name, value] of browser.cookies) {
      browser.cookies.set(name, value.replace(/\d+$/, "1"))
    }

    // The first name goes.
    const [first, ...others] = getDeviceCookies(browser)
    const replaced = accounts.find(({ account }) => getCookieName(account) === first)
    const kept = accounts.filter((account) => account !== replaced)

    for (const [, sort] of orders) {
      const copy = copyBrowser(browser)
      sort(copy)
      await remember(copy, accounts[5]!)

      expect(getDeviceCookies(copy)).toEqual(
        [...others, getCookieName(accounts[5]!.account)].toSorted()
      )

      expect(new Set(await getUserIds())).toEqual(new Set(getExpectedUserIds(kept)))
    }
  })

  test("is one without a time, which is replaced first", async () => {
    app = await createTestApp(options)
    const accounts = await createAccounts(6)
    const browser = app.openBrowser()

    for (const account of accounts.slice(0, 5)) {
      await remember(browser, account)
    }

    const name = getCookieName(accounts[4]!.account)
    browser.cookies.set(name, browser.cookies.get(name)!.replace(/\.\d+$/, ""))
    await remember(browser, accounts[5]!)
    const kept = accounts.filter((_, index) => index !== 4)
    expect(getDeviceCookies(browser)).toEqual(getCookieNames(kept))
    // A cookie without a time isn't read, so its record stays until it expires.
    expect(await getUserIds()).toEqual(getExpectedUserIds(accounts))
  })
})

describe("signing in on a remembered device", () => {
  test("keeps every other check", async () => {
    let signinAllowed = true
    const onSignin = vi.fn()

    app = await createTestApp({
      ...options,
      rateLimit: "memory",
      allowSignin: () => signinAllowed,
      onSignin
    })

    const account = await createAccount()
    const browser = await rememberDevice(account)
    onSignin.mockClear()

    signinAllowed = false
    expect(await signIn(browser)).toBe("signin_not_allowed")
    signinAllowed = true
    await expectOk(signIn(browser))

    expect(onSignin.mock.calls).toMatchObject([
      [{ userId: account.userId, sessionId: getSessionId(browser) }]
    ])

    for (let index = 0; index < 5; index++) {
      await browser.run("sign_in", { emailAddress, password: "wrong password" })
    }

    expect(await signIn(browser)).toBe("rate_limited")
  })

  test("keeps the account limit", async () => {
    app = await createTestApp({ ...options, session })
    const account = await createAccount()
    const browser = await rememberDevice(account)
    await expectOk(browser.run("sign_out"))

    for (let index = 0; index < 5; index++) {
      await signUp(app, browser, { emailAddress: `${index}@example.com` })
    }

    expect(await signIn(browser)).toBe("account_limit_reached")
  })

  test.each([false, true])(
    "asks for the second step if it is forgotten in the meantime, with allowPasskeyOnly: %s",
    async (allowPasskeyOnly) => {
      app = await createTestApp({ ...options, allowPasskeyOnly })
      const account = await createAccount()
      const browser = await rememberDevice(account)
      const { run } = singleSteps

      vi.spyOn(singleSteps, "run").mockImplementation(async function (this: DatabaseAdapter, step) {
        const result = await run.call(this as never, step)

        if (JSON.stringify(step).includes("remembered_device")) {
          await app.auth.deleteUserSessions(account.userId)
        }

        return result
      })

      expect(await signIn(browser)).toBe("two_factor_required")
      expect(await app.database.count("session")).toBe(0)
      expect(await countDevices()).toBe(0)
    }
  )

  test("other ways to sign in are the same, and don't use it up", async () => {
    app = await createTestApp(options)
    const account = await createAccount()
    const browser = await rememberDevice(account)
    const [before] = await getDevices()
    await expectOk(browser.run("sign_out"))
    await expectOk(browser.run("start_email_code_signin", { emailAddress }))

    await expectOk(
      browser.run("verify_email_code_signin_email_code", {
        emailCode: app.lastCode("sendSigninEmailCode")
      })
    )

    expect(await getDevices()).toEqual([before])
    expect(await signInWithOAuth(app, browser, { emailAddress })).toBe("ok")
    expect(await getDevices()).toEqual([before])
  })

  test("remembering a device never replaces the second step of a password check", async () => {
    app = await createTestApp(options)
    const account = await createAccount()
    const browser = await rememberDevice(account)

    for (const action of [
      "start_password_update",
      "start_email_address_update",
      "start_phone_number_update",
      "start_username_update",
      "start_passkey_registration",
      "start_two_factor_registration",
      "start_two_factor_deletion",
      "start_recovery_code_generation",
      "start_account_deletion"
    ] as const) {
      await expectOk(
        action === "start_two_factor_deletion"
          ? browser.run(action, { twoFactorMethod: "totp" })
          : browser.run(action)
      )

      expect(await browser.run("issue_identity_verification_email_code")).toBe(
        "two_factor_required"
      )

      await expectOk(browser.run("verify_identity_verification_user_password", { password }))

      if (action === "start_password_update") {
        expect(await browser.run("set_password_update_new_password", { newPassword })).toBe(
          "user_identity_not_verified"
        )
      }

      const { identityVerificationSession } =
        await app.auth.validateRequestIdentityVerificationSessionToken(browser.openPage())

      expect(identityVerificationSession.id).toBeTypeOf("string")
      await expectOk(browser.run("cancel_identity_verification"))
    }
  })
})

describe("forgetting", () => {
  test("only forgets the account's device in this browser", async () => {
    app = await createTestApp(options)
    const account = await createAccount()
    const browser = await rememberDevice(account)
    const other = await rememberDevice(account)
    await expectOk(browser.run("sign_out", { forgetDevice: true }))
    expect(await countDevices()).toBe(1)
    await expectOk(signIn(other))
  })

  test("works without the cookie, and after signing in another way", async () => {
    app = await createTestApp(options)
    const account = await createAccount()
    const browser = await rememberDevice(account)
    browser.cookies.delete(getCookieName(account))
    await expectOk(browser.run("sign_out", { forgetDevice: true }))
    expect(await countDevices()).toBe(0)

    const other = await rememberDevice(account)
    await expectOk(other.run("sign_out", { forgetDevice: false }))
    expect(await signInWithOAuth(app, other, { emailAddress })).toBe("ok")
    await expectOk(other.run("sign_out", { forgetDevice: true }))
    expect(await countDevices()).toBe(0)
  })

  test("signing out one other session forgets its device, and no other", async () => {
    app = await createTestApp(options)
    const account = await createAccount()
    const { browser, totpKey } = account
    const first = await rememberDevice(account)
    const second = await rememberDevice(account)
    await expectOk(signIn(first))

    await expectOk(browser.run("start_session_deletion", { sessionId: getSessionId(first) }))

    await verifyIdentity(browser, totpKey)

    await expectOk(browser.run("confirm_session_deletion", getSessionDeletionValues(browser)))

    expect(await signIn(first)).toBe("two_factor_required")
    await expectOk(signIn(second))
  })

  test("signing out all others keeps this browser, also after signing in another way", async () => {
    app = await createTestApp(options)
    const account = await createAccount()
    const browser = await rememberDevice(account)
    const signedOut = await rememberDevice(account)
    await expectOk(signedOut.run("sign_out"))
    expect(await signInWithOAuth(app, browser, { emailAddress })).toBe("ok")
    await expectOk(browser.run("start_session_deletion", { allOtherDevices: true }))
    await verifyIdentity(browser, account.totpKey)

    await expectOk(browser.run("confirm_session_deletion", getSessionDeletionValues(browser)))

    expect(await countDevices()).toBe(1)
    await expectOk(signIn(browser))
    expect(await signIn(signedOut)).toBe("two_factor_required")
  })

  test("signing out all devices forgets signed-out ones too, but not other accounts", async () => {
    app = await createTestApp(options)
    const account = await createAccount()
    const other = await createAccount("totp", otherEmailAddress)
    const browser = await rememberDevice(account)
    const signedOut = await rememberDevice(account)
    await expectOk(signedOut.run("sign_out"))
    const otherBrowser = app.openBrowser()
    await signInWithSecondStep(otherBrowser, other, { address: otherEmailAddress })
    expect(await countDevices()).toBe(3)
    await expectOk(browser.run("sign_out_all_devices"))
    expect(await getDevices()).toMatchObject([{ user_id: other.userId }])
  })
})

describe("changes to the account", () => {
  test.each<[string, (account: Account) => Promise<void>, number]>([
    [
      "changing the password",
      async ({ browser, totpKey }) => {
        await expectOk(browser.run("start_password_update"))
        await verifyIdentity(browser, totpKey)
        await expectOk(browser.run("set_password_update_new_password", { newPassword }))
      },
      0
    ],
    [
      "removing the password",
      async ({ browser, totpKey }) => {
        await expectOk(browser.run("start_password_update"))
        await verifyIdentity(browser, totpKey)
        await expectOk(browser.run("set_password_update_new_password", { newPassword: null }))
      },
      0
    ],
    [
      "changing the second step",
      async ({ browser, totpKey }) => {
        await expectOk(browser.run("start_two_factor_registration"))
        await verifyIdentity(browser, totpKey)
        await verifyTwoFactorRegistration(app, browser, "email_code")
      },
      0
    ],
    [
      "turning off the second step",
      async ({ browser, totpKey }) => {
        await expectOk(browser.run("start_two_factor_deletion", { twoFactorMethod: "totp" }))
        await verifyIdentity(browser, totpKey)

        await expectOk(
          browser.run("confirm_two_factor_deletion", getTwoFactorDeletionValues(browser))
        )
      },
      0
    ],
    [
      "deleting the account",
      async ({ browser, totpKey }) => {
        await expectOk(browser.run("start_account_deletion"))
        await verifyIdentity(browser, totpKey)
        await expectOk(browser.run("confirm_account_deletion"))
      },
      0
    ],
    [
      "changing an email address that isn't the second step",
      async ({ browser, totpKey }) => {
        await expectOk(browser.run("start_email_address_update"))
        await verifyIdentity(browser, totpKey)
        await updateEmailAddress(browser)
      },
      1
    ],
    [
      "changing a phone number that isn't the second step",
      async ({ browser, totpKey }) => {
        await expectOk(browser.run("start_phone_number_update"))
        await verifyIdentity(browser, totpKey)
        await updatePhoneNumber(browser)
      },
      1
    ]
  ])("%s", async (_, change, count) => {
    app = await createTestApp(options)
    const account = await createAccount()
    await rememberDevice(account)
    await change(account)
    expect(await countDevices()).toBe(count)
  })

  async function updateEmailAddress(browser: Browser): Promise<void> {
    await expectOk(
      browser.run("set_email_address_update_new_email_address", {
        newEmailAddress: "new@example.com"
      })
    )

    await expectOk(
      browser.run("verify_email_address_update_new_email_address_verification_code", {
        verificationCode: app.lastCode("sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail")
      })
    )
  }

  async function updatePhoneNumber(browser: Browser): Promise<void> {
    await expectOk(
      browser.run("set_phone_number_update_new_phone_number", { newPhoneNumber: "+14155550124" })
    )

    await expectOk(
      browser.run("verify_phone_number_update_new_phone_number_verification_code", {
        verificationCode: app.lastCode("sendPhoneNumberUpdateNewPhoneNumberVerificationCode")
      })
    )
  }

  test("changing the phone number that gets the codes", async () => {
    app = await createTestApp(options)
    const account = await createAccount("phone_code")
    const { browser } = account
    await rememberDevice(account, "phone_code")
    await expectOk(browser.run("start_phone_number_update"))
    await expectOk(browser.run("verify_identity_verification_user_password", { password }))
    await expectOk(browser.run("issue_identity_verification_phone_code"))

    await expectOk(
      browser.run("verify_identity_verification_phone_code", {
        phoneCode: app.lastCode("sendIdentityVerificationPhoneCode")
      })
    )

    await updatePhoneNumber(browser)
    expect(await countDevices()).toBe(0)
  })

  test("signing in with only a passkey, and recovering the account", async () => {
    app = await createTestApp({ ...options, twoFactor: undefined, allowPasskeyOnly: true })
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    const passkey = createPasskey()
    await registerPasskey(app, browser, passkey)
    const [recoveryCode] = await generateRecoveryCodes(app, browser)

    const insertDevice = () =>
      app.database.query(
        `INSERT INTO verification (id, action, target_id, user_id, secret_hash, created_at, updated_at, expires_at) VALUES ('1001', 'remembered_device', 'b', '${userId}', x'00', 0, 0, 9999999999999)`
      )

    await insertDevice()
    await updatePasskeyOnly(app, browser, passkey, true)
    expect(await countDevices()).toBe(0)

    await insertDevice()
    const visitor = app.openBrowser()
    await expectOk(visitor.run("start_account_recovery", { recoveryCode: recoveryCode! }))
    await registerAccountRecoveryPasskey(app, visitor, createPasskey())

    await expectOk(visitor.run("set_account_recovery_passkey_name", { passkeyName: "New passkey" }))

    expect(await countDevices()).toBe(0)
  })
})

describe("account switching", () => {
  async function setup() {
    app = await createTestApp({ ...options, session })
    const first = await createAccount()
    const second = await createAccount("totp", otherEmailAddress)
    const browser = await rememberDevice(first)
    const firstId = getSessionId(browser)
    return { first, second, browser, firstId }
  }

  test("each account in a browser is remembered separately", async () => {
    const { first, second, browser, firstId } = await setup()
    await signInWithSecondStep(browser, second, { address: otherEmailAddress })
    const secondId = getSessionId(browser)
    const devices = await getDevices()
    expect(new Set(devices.map((device) => device.target_id))).toEqual(new Set([firstId, secondId]))

    await expectOk(browser.run("switch_account", { sessionId: firstId }))
    expect(await getDevices()).toEqual(devices)

    await expectOk(browser.run("sign_out", { sessionId: firstId, forgetDevice: true }))
    expect(await getDevices()).toMatchObject([{ user_id: second.userId, target_id: secondId }])
    expect(browser.cookies.has(getCookieName(first))).toBe(false)
    expect(browser.cookies.has(getCookieName(second))).toBe(true)
    expect(await signIn(browser)).toBe("two_factor_required")
    await expectOk(signIn(browser, otherEmailAddress))
  })

  test("signing in to one account doesn't remember another", async () => {
    const { browser } = await setup()
    expect(await signIn(browser, otherEmailAddress)).toBe("two_factor_required")
  })

  test("signing in again moves the device to the new session", async () => {
    const { browser, firstId } = await setup()
    await expectOk(signIn(browser))
    expect(getSessionId(browser)).not.toBe(firstId)
    expect(await getDevices()).toMatchObject([{ target_id: getSessionId(browser) }])
  })

  test("signing out one or all accounts keeps the devices", async () => {
    const { second, browser, firstId } = await setup()
    await signInWithSecondStep(browser, second, { address: otherEmailAddress })
    await expectOk(browser.run("sign_out", { sessionId: firstId }))
    await expectOk(signIn(browser))
    await expectOk(browser.run("sign_out_all_accounts"))
    expect(await countDevices()).toBe(2)
    await expectOk(signIn(browser))
    await expectOk(signIn(browser, otherEmailAddress))
  })

  test("forgetting an account in a browser ends all of its sessions there", async () => {
    const { first, browser, firstId } = await setup()
    const tab = copyBrowser(browser)
    await expectOk(signIn(tab))

    tab.cookies.set(
      `__Host-session_token_${encodeId(firstId)}`,
      browser.cookies.get("__Host-session_token")!
    )

    const elsewhere = await rememberDevice(first)
    await expectOk(tab.run("sign_out", { forgetDevice: true }))
    expect(await getDevices()).toMatchObject([{ target_id: getSessionId(elsewhere) }])
    expect(await signIn(browser)).toBe("two_factor_required")
    await expectOk(signIn(elsewhere))
  })

  test("signing out all others or everywhere keeps the devices of other accounts", async () => {
    const { first, second, browser } = await setup()
    await rememberDevice(first)
    await signInWithSecondStep(browser, second, { address: otherEmailAddress })
    await expectOk(signIn(browser))
    await expectOk(browser.run("start_session_deletion", { allOtherDevices: true }))
    await verifyIdentity(browser, first.totpKey)

    await expectOk(browser.run("confirm_session_deletion", getSessionDeletionValues(browser)))

    expect((await getDevices()).map((device) => device.user_id)).toEqual([
      first.userId,
      second.userId
    ])

    await expectOk(browser.run("sign_out_all_devices"))
    expect(await getDevices()).toMatchObject([{ user_id: second.userId }])
    await expectOk(signIn(browser, otherEmailAddress))
  })
})

test.each([createSQLiteDatabase, createDrizzleD1Database, createDrizzlePostgresDatabase])(
  "works with only the columns for phone numbers and passwords, %#",
  async (createDatabase) => {
    app = await createTestApp({
      createDatabase,
      methods: ["password"],
      emailAddress: false,
      phoneNumber: true,
      rateLimit: false,
      twoFactor: { methods: ["phone_code"], allowRememberDevice: true }
    })

    const browser = app.openBrowser()
    await verifySignupPhoneNumber(app, browser, phoneNumber)
    await expectOk(browser.run("set_signup_password", { password }))
    await setTwoFactorMethods(app, ["phone_code"])
    const signInWithPhoneNumber = () => browser.run("sign_in", { phoneNumber, password })
    expect(await signInWithPhoneNumber()).toBe("two_factor_required")
    await expectOk(verifySecondStep(app, browser, "phone_code", "", { rememberDevice: true }))
    await expectOk(browser.run("sign_out"))
    await expectOk(signInWithPhoneNumber())
    await expectOk(browser.run("sign_out", { forgetDevice: true }))
    expect(await signInWithPhoneNumber()).toBe("two_factor_required")
  }
)
