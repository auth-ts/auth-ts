import { afterEach, describe, expect, onTestFinished, test, vi } from "vitest"
import type { ActionName } from "../src/client"
import {
  type AuthDatabase,
  createAuth,
  InvalidSessionTokenError,
  type TwoFactorMethod
} from "../src/index"
import { createSigninMethodLockStep } from "../src/signin_method"
import {
  advanceTime,
  applyResponse,
  copyBrowser,
  allMethodsWithOAuth,
  type Browser,
  createSignupPasskeyCredential,
  createTestApp,
  day,
  expectOk,
  generateRecoveryCodes,
  getSessionDeletionValues,
  getSessionId,
  getUserId,
  hour,
  minute,
  newPassword,
  password,
  registerAccountRecoveryPasskey,
  registerPasskey,
  signInWithOAuth,
  signUp,
  startApplicationAction,
  startOAuthSignin,
  openCallback,
  type TestApp,
  type TestAppOptions,
  updatePasskeyOnly,
  verifyIdentityWithEmailCode,
  verifySignupEmailAddress,
  verifySignupPhoneNumber
} from "./helpers/app"
import {
  createDrizzleD1Database,
  createDrizzlePostgresDatabase,
  createSQLiteDatabase,
  createSQLiteDatabaseWithoutForeignKeys
} from "./helpers/databases"
import { createPasskey, type TestPasskey } from "./helpers/passkey"
import { recordSteps } from "./helpers/steps"
import { getTOTP, verifyTwoFactorRegistration } from "./helpers/two_factor"

const session = { accountSwitching: true }
const first = "first@example.com"
const second = "second@example.com"
const third = "third@example.com"
const phoneNumber = "+14155550123"
const mainCookie = "__Host-session_token"
const renewedCookie = "__Host-session_token_renewed"
const apps: TestApp[] = []

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.database.close()))
})

async function createApp(options: TestAppOptions = {}): Promise<TestApp> {
  const app = await createTestApp({
    methods: allMethodsWithOAuth,
    rateLimit: false,
    session,
    ...options
  })

  apps.push(app)
  return app
}

// Signs up the first and then the second account in one browser.
async function setup(options: TestAppOptions = {}) {
  const app = await createApp(options)
  const browser = app.openBrowser()
  const firstUserId = await signUp(app, browser, { emailAddress: first })
  const firstId = getSessionId(browser)
  const secondUserId = await signUp(app, browser, { emailAddress: second })
  const secondId = getSessionId(browser)
  return { app, browser, firstUserId, firstId, secondUserId, secondId }
}

// The active account first and marked, then the others by email address.
async function getAccounts(app: TestApp, browser: Browser): Promise<(string | null)[]> {
  const sessions = await app.auth.getDeviceSessions(browser.openPage())
  const active = sessions.filter(({ current }) => current)
  expect(active).toEqual(sessions.slice(0, active.length))
  expect(active.length).toBeLessThanOrEqual(1)

  return [
    ...active.map(({ emailAddress }) => `*${emailAddress}`),
    ...sessions
      .slice(active.length)
      .map(({ emailAddress }) => emailAddress)
      .sort((a, b) => String(a).localeCompare(String(b)))
  ]
}

function getAuthCookies(browser: Browser): string[] {
  return [...browser.cookies.keys()].filter((name) => name.startsWith(mainCookie)).sort()
}

// Signs in to each account from the same cookies, as when the requests are sent at the same time.
async function signInAtOnce(app: TestApp, browser: Browser, emailAddresses: string[]) {
  const requests = emailAddresses.map((emailAddress) => ({
    emailAddress,
    request: copyBrowser(app, browser)
  }))

  await Promise.all(
    requests.map(({ emailAddress, request }) =>
      expectOk(request.run("sign_in", { emailAddress, password }))
    )
  )

  requests.forEach(({ request }) => applyResponse(browser, request))
}

async function registerTwoFactor(app: TestApp, browser: Browser, method: TwoFactorMethod) {
  await expectOk(browser.run("start_two_factor_registration"))
  await verifyIdentityWithEmailCode(app, browser)
  return await verifyTwoFactorRegistration(app, browser, method)
}

async function signInWithPasskey(browser: Browser, passkey: TestPasskey) {
  const result = await browser.sendAction("start_passkey_signin")

  if (!result.ok) {
    throw new Error(result.errorCode)
  }

  const { passkeySigninAttemptId, webauthnChallenge } = result.values
  const signature = passkey.sign(Buffer.from(webauthnChallenge, "base64"))

  return await browser.run("verify_passkey_signin_webauthn_signature", {
    passkeySigninAttemptId,
    ...signature
  })
}

describe("when it is off", () => {
  test.each([
    ["by default", undefined],
    ["explicitly", { accountSwitching: false }],
    ["with other session options", { expiresIn: 60 * 60 }]
  ])("%s, a browser has one account and one cookie", async (_, options) => {
    const { app, browser, firstId } = await setup({ session: options })
    expect([...browser.cookies.keys()]).toEqual([mainCookie])
    expect(await getAccounts(app, browser)).toEqual([`*${second}`])

    // Signing in to the second account ended the first session.
    expect(await app.database.count("session")).toBe(1)

    for (const action of ["switch_account", "sign_out", "sign_out_all_accounts"] as const) {
      await expect(browser.run(action, { sessionId: firstId })).rejects.toThrow("400")
    }

    expect(await getAccounts(app, browser)).toEqual([`*${second}`])
    await expectOk(browser.run("sign_out"))
    expect([...browser.cookies.keys()]).toEqual([])
  })
})

describe.each([
  ["SQLite", createSQLiteDatabase],
  ["Drizzle on D1", createDrizzleD1Database],
  ["Drizzle on Postgres", createDrizzlePostgresDatabase]
])("on %s", (_, createDatabase) => {
  test("adds, lists, switches and signs out", async () => {
    const { app, browser, firstUserId, firstId, secondUserId, secondId } = await setup({
      createDatabase,
      phoneNumber: true,
      username: true,
      names: { plural: true, camelCase: true }
    })

    expect(await getUserId(app, browser)).toBe(secondUserId)

    expect(getAuthCookies(browser)).toEqual(
      [mainCookie, `${mainCookie}_${firstId}`, `${mainCookie}_${secondId}`].sort()
    )

    await expectOk(browser.run("set_username", { username: "Second_Name" }))
    const profile = { emailAddress: null, phoneNumber: null, displayUsername: null }

    expect(await app.auth.getDeviceSessions(browser.openPage())).toEqual([
      {
        ...profile,
        id: secondId,
        userId: secondUserId,
        emailAddress: second,
        displayUsername: "Second_Name",
        name: null,
        picture: null,
        current: true
      },
      {
        ...profile,
        id: firstId,
        userId: firstUserId,
        emailAddress: first,
        name: null,
        picture: null,
        current: false
      }
    ])

    await expectOk(browser.run("switch_account", { sessionId: firstId }))
    expect(await getUserId(app, browser)).toBe(firstUserId)
    expect(await getAccounts(app, browser)).toEqual([`*${first}`, second])

    const name = { name: "A", picture: "/a.png" }
    await app.database.query(`UPDATE user SET name = 'A', picture = '/a.png'`)
    expect(await app.auth.getDeviceSessions(browser.openPage())).toMatchObject([name, name])

    await verifySignupPhoneNumber(app, browser, phoneNumber)
    await expectOk(browser.run("set_signup_password", { password }))
    expect(await getAccounts(app, browser)).toHaveLength(3)

    await expectOk(browser.run("sign_out", { sessionId: secondId }))
    await expectOk(browser.run("sign_out_all_accounts"))
    expect(await getAccounts(app, browser)).toEqual([])
    expect(browser.cookies.size).toBe(0)
    expect(await app.database.count("session")).toBe(0)
    expect(app.logs).toEqual([])
  })

  test.each(["another account", "the current account", "the current account by its ID"])(
    "signs out every session here of %s",
    async (chosen) => {
      const app = await createApp({ createDatabase })
      const browser = app.openBrowser()
      const phone = app.openBrowser()
      const secondUserId = await signUp(app, phone, { emailAddress: second })
      await signUp(app, browser, { emailAddress: first })
      const firstId = getSessionId(browser)

      await signInAtOnce(app, browser, [second, second])
      expect(await app.auth.getUserSessions(secondUserId)).toHaveLength(3)
      expect(await getAccounts(app, browser)).toEqual([`*${second}`, first])

      if (chosen === "another account") {
        await expectOk(browser.run("switch_account", { sessionId: firstId }))
      }

      const accounts = await app.auth.getDeviceSessions(browser.openPage())
      const { id } = accounts.find(({ emailAddress }) => emailAddress === second)!

      await expectOk(
        chosen === "the current account"
          ? browser.run("sign_out")
          : browser.run("sign_out", { sessionId: id })
      )

      const active = chosen === "another account"
      expect(await getAccounts(app, browser)).toEqual([active ? `*${first}` : first])

      expect(getAuthCookies(browser)).toEqual(
        active ? [mainCookie, `${mainCookie}_${firstId}`] : [`${mainCookie}_${firstId}`]
      )

      expect(await app.auth.getUserSessions(secondUserId)).toHaveLength(1)
      expect(await getAccounts(app, phone)).toEqual([`*${second}`])
    }
  )

  test("keeps a sixth account from sign-ins at the same time until one is signed out", async () => {
    const app = await createApp({ createDatabase })
    const emailAddresses = ["a", "b", "c", "d", "e", "f", "g"].map((name) => `${name}@example.com`)

    for (const emailAddress of emailAddresses) {
      await signUp(app, app.openBrowser(), { emailAddress })
    }

    const browser = app.openBrowser()
    const signIn = (emailAddress: string) => browser.run("sign_in", { emailAddress, password })

    for (const emailAddress of emailAddresses.slice(0, 4)) {
      await expectOk(signIn(emailAddress))
    }

    const firstId = getSessionId(browser)
    await signInAtOnce(app, browser, emailAddresses.slice(4, 6))
    expect(await getAccounts(app, browser)).toHaveLength(6)

    await expectOk(browser.run("switch_account", { sessionId: firstId }))
    await expectOk(signIn("a@example.com"))
    expect(await getAccounts(app, browser)).toHaveLength(6)
    expect(await signIn("g@example.com")).toBe("account_limit_reached")

    await expectOk(browser.run("sign_out"))
    expect(await signIn("g@example.com")).toBe("account_limit_reached")
    await expectOk(signIn("b@example.com"))
    await expectOk(browser.run("sign_out"))
    await expectOk(signIn("g@example.com"))
    expect(await getAccounts(app, browser)).toHaveLength(5)
  })

  test("asks allowSignin before switching, and calls nothing else", async () => {
    const answers = new Map<string, boolean | "throws">()
    const checks: { userId: string; request: Request }[] = []
    const onSignup = vi.fn()
    const onSignin = vi.fn()

    const { app, browser, firstUserId, firstId, secondUserId, secondId } = await setup({
      createDatabase,
      onSignup,
      onSignin,
      allowSignin: async (info) => {
        checks.push(info)
        const answer = answers.get(info.userId) ?? true
        if (answer === "throws") throw new Error("the suspensions are down")
        return answer
      }
    })

    expect(onSignup).toHaveBeenCalledTimes(2)
    onSignup.mockClear()
    const emails = app.emails.length
    const cookies = new Map(browser.cookies)
    // Long enough for switching to extend the session.
    advanceTime(2 * hour)
    const [before] = await app.auth.getUserSessions(firstUserId)

    for (const [answer, errorCode] of [
      [false, "signin_not_allowed"],
      ["throws", "unexpected_error"]
    ] as const) {
      answers.set(firstUserId, answer)
      expect(await browser.run("switch_account", { sessionId: firstId })).toBe(errorCode)
      expect(browser.setCookies).toEqual([])
      expect(browser.cookies).toEqual(cookies)
    }

    expect(await app.auth.getUserSessions(firstUserId)).toEqual([before])
    expect(app.logs).toMatchObject([{ type: "action_internal_error", action: "switch_account" }])

    // Neither listing accounts nor using or signing out of one asks.
    answers.set(secondUserId, false)
    checks.length = 0
    expect(await getAccounts(app, browser)).toEqual([`*${second}`, first])
    expect(await getUserId(app, browser)).toBe(secondUserId)
    expect(checks).toEqual([])

    answers.set(firstUserId, true)
    await expectOk(browser.run("switch_account", { sessionId: firstId }))
    expect(checks).toEqual([{ userId: firstUserId, request: expect.any(Request) }])
    const [after] = await app.auth.getUserSessions(firstUserId)
    expect(after!.expiresAt.getTime()).toBeGreaterThan(before!.expiresAt.getTime())
    await expectOk(browser.run("sign_out", { sessionId: secondId }))
    expect(checks).toHaveLength(1)

    expect(onSignup).not.toHaveBeenCalled()
    expect(onSignin).not.toHaveBeenCalled()
    expect(app.emails).toHaveLength(emails)
  })
})

test("an account that is signed out while allowSignin runs doesn't become active", async () => {
  let revoke: (() => Promise<void>) | undefined

  const { app, browser, firstId, firstUserId } = await setup({
    allowSignin: async () => {
      await revoke?.()
      return true
    }
  })

  revoke = () => app.auth.deleteUserSessions(firstUserId)

  expect(await browser.run("switch_account", { sessionId: firstId })).toBe("session_not_found")

  expect(await getAccounts(app, browser)).toEqual([`*${second}`])
})

test("allowSignin refuses an account before the limit does", async () => {
  const suspended = new Set<string>()
  const app = await createApp({ allowSignin: ({ userId }) => !suspended.has(userId) })
  suspended.add(await signUp(app, app.openBrowser(), { emailAddress: first }))
  const browser = app.openBrowser()

  for (const name of ["a", "b", "c", "d", "e"]) {
    await signUp(app, browser, { emailAddress: `${name}@example.com` })
  }

  expect(await browser.run("sign_in", { emailAddress: first, password })).toBe("signin_not_allowed")
  expect(await signInWithOAuth(app, browser, { emailAddress: first })).toBe("signin_not_allowed")
  suspended.clear()

  expect(await browser.run("sign_in", { emailAddress: first, password })).toBe(
    "account_limit_reached"
  )

  expect(await signInWithOAuth(app, browser, { emailAddress: first })).toBe("account_limit_reached")
})

test("adding an account calls onSignup or onSignin once", async () => {
  const onSignup = vi.fn()
  const onSignin = vi.fn()
  const app = await createApp({ onSignup, onSignin })
  await signUp(app, app.openBrowser(), { emailAddress: first })
  const browser = app.openBrowser()
  const userId = await signUp(app, browser, { emailAddress: second })
  expect(onSignup.mock.calls).toMatchObject([[{ emailAddress: first }], [{ userId }]])
  await expectOk(browser.run("sign_in", { emailAddress: first, password }))
  expect(onSignin.mock.calls).toMatchObject([[{ sessionId: getSessionId(browser) }]])
  expect(onSignup).toHaveBeenCalledTimes(2)
})

test.each([
  ["SQLite", createSQLiteDatabase],
  ["Drizzle on Postgres", createDrizzlePostgresDatabase]
])("lists accounts without phone numbers and usernames, on %s", async (_, createDatabase) => {
  const { app, browser, firstId, firstUserId } = await setup({ createDatabase })
  await expectOk(browser.run("switch_account", { sessionId: firstId }))
  const [session] = await app.auth.getDeviceSessions(browser.openPage())

  expect(session).toEqual({
    id: firstId,
    userId: firstUserId,
    emailAddress: first,
    phoneNumber: null,
    displayUsername: null,
    name: null,
    picture: null,
    current: true
  })
})

describe("cookies", () => {
  test("keep the settings of the session cookie", async () => {
    const app = await createApp({ cookies: { domain: "example.com" } })
    const browser = app.openBrowser()
    await signUp(app, browser, { emailAddress: first })

    const cookies = browser.setCookies.filter((cookie) =>
      /^__Secure-session_token\w*=[^;]/.test(cookie)
    )

    expect(cookies).toHaveLength(2)

    for (const cookie of cookies) {
      expect(cookie).toContain(
        "; Max-Age=34560000; HttpOnly; SameSite=Lax; Path=/; Domain=example.com; Secure"
      )
    }
  })

  test("never reach the page", async () => {
    const { app, browser, firstId } = await setup()
    const result = await browser.sendAction("switch_account", { sessionId: firstId })
    expect(result).toEqual({ ok: true, requestId: expect.any(String), values: {} })
    const accounts = JSON.stringify(await app.auth.getDeviceSessions(browser.openPage()))

    for (const token of browser.cookies.values()) {
      expect(accounts).not.toContain(token.split(".")[1])
    }
  })

  test("of sessions that ended are deleted with the next sign-in or switch", async () => {
    const { app, browser, firstId, secondId, secondUserId } = await setup()
    await signUp(app, browser, { emailAddress: third })
    await app.auth.deleteUserSessions(secondUserId)
    browser.cookies.set(`${mainCookie}_junk`, "junk")
    expect(await getAccounts(app, browser)).toEqual([`*${third}`, first])
    await expectOk(browser.run("switch_account", { sessionId: firstId }))
    expect(browser.cookies.has(`${mainCookie}_${secondId}`)).toBe(false)
    expect(browser.cookies.has(`${mainCookie}_junk`)).toBe(false)
    expect(getAuthCookies(browser)).toHaveLength(3)
  })

  test("with a session ID alone, or somebody else's ID, sign nobody in", async () => {
    const { app, browser, firstId, secondId } = await setup()
    const other = app.openBrowser()
    await signUp(app, other, { emailAddress: third })
    const wrongSecret = `${firstId}.${Buffer.alloc(32).toString("base64")}`

    for (const [name, value] of [
      [`${mainCookie}_${firstId}`, firstId],
      [`${mainCookie}_${firstId}`, wrongSecret],
      [`${mainCookie}_a`, browser.cookies.get(`${mainCookie}_${firstId}`)!]
    ] as const) {
      const cookies = other.cookies.get(name)
      expect(cookies).toBeUndefined()
      other.cookies.set(name, value)
      expect(await getAccounts(app, other)).toEqual([`*${third}`])

      for (const sessionId of [firstId, secondId, "a", ""]) {
        expect(await other.run("switch_account", { sessionId })).toBe("session_not_found")
        expect(await other.run("sign_out", { sessionId })).toBe("session_not_found")
      }

      other.cookies.delete(name)
    }

    expect(await getAccounts(app, other)).toEqual([`*${third}`])
    expect(await getAccounts(app, browser)).toEqual([`*${second}`, first])
  })

  test("a request can't ask for any number of sessions", async () => {
    const { app, browser } = await setup()
    const token = browser.cookies.get(mainCookie)!.split(".")[1]

    for (let i = 0; i < 200; i++) {
      browser.cookies.set(`${mainCookie}_a${i}`, `a${i}.${token}`)
    }

    expect(await getAccounts(app, browser)).toEqual([`*${second}`, first])
  })
})

describe("adding an account", () => {
  const passkey = createPasskey()

  // Everyone has an account already, made in another browser.
  const signins: Record<string, (app: TestApp, browser: Browser) => Promise<string>> = {
    "an email address and password": (_, browser) =>
      browser.run("sign_in", { emailAddress: third, password }),
    "a phone number and password": (_, browser) =>
      browser.run("sign_in", { phoneNumber, password }),
    "a username and password": (_, browser) =>
      browser.run("sign_in", { username: "third", password }),
    "an email code": async (app, browser) => {
      await expectOk(browser.run("start_email_code_signin", { emailAddress: third }))
      const emailCode = app.lastCode("sendSigninEmailCode")
      return await browser.run("verify_email_code_signin_email_code", { emailCode })
    },
    "a phone code": async (app, browser) => {
      await expectOk(browser.run("start_phone_code_signin", { phoneNumber }))
      const phoneCode = app.lastCode("sendSigninPhoneCode")
      return await browser.run("verify_phone_code_signin_phone_code", { phoneCode })
    },
    "a passkey": (_, browser) => signInWithPasskey(browser, passkey),
    OAuth: (app, browser) => signInWithOAuth(app, browser, { emailAddress: third }),
    "a password reset": async (app, browser) => {
      await expectOk(browser.run("start_password_reset", { emailAddress: third }))
      const emailCode = app.lastCode("sendPasswordResetEmailCodeEmail")
      await expectOk(browser.run("verify_password_reset_email_code", { emailCode }))
      return await browser.run("set_password_reset_new_password", { newPassword })
    }
  }

  async function setupThird() {
    const { app, browser, ...ids } = await setup({ phoneNumber: true, username: true })
    const other = app.openBrowser()
    const userId = await signUp(app, other, { emailAddress: third })
    await expectOk(other.run("set_username", { username: "third" }))
    await registerPasskey(app, other, passkey)

    await app.database.query(
      `UPDATE user SET phone_number = '${phoneNumber}' WHERE id = '${userId}'`
    )

    return { app, browser, other, userId, ...ids }
  }

  test.each(Object.entries(signins))("works with %s, and again", async (_, signIn) => {
    const { app, browser, userId, firstId } = await setupThird()
    await expectOk(signIn(app, browser))
    expect(await getUserId(app, browser)).toBe(userId)
    expect(await getAccounts(app, browser)).toEqual([`*${third}`, first, second])

    // Signing in again replaces the session, whether or not the account is active.
    await expectOk(signIn(app, browser))
    expect(await getAccounts(app, browser)).toEqual([`*${third}`, first, second])
    expect(getAuthCookies(browser)).toHaveLength(4)
    await expectOk(browser.run("switch_account", { sessionId: firstId }))
    await expectOk(signIn(app, browser))
    expect(await getAccounts(app, browser)).toEqual([`*${third}`, first, second])
    expect(getAuthCookies(browser)).toHaveLength(4)

    // The other browser keeps its own session, except after a password reset.
    const sessions = await app.auth.getUserSessions(userId)
    expect(sessions.length).toBeLessThanOrEqual(2)
    expect(app.logs).toEqual([])
  })

  test.each(["email_code", "totp"] as const)("works with a second step, %s", async (method) => {
    const app = await createApp({ twoFactor: { methods: [method] } })
    const other = app.openBrowser()
    await signUp(app, other, { emailAddress: second })
    const { totpKey, recoveryCodes } = await registerTwoFactor(app, other, method)
    // An authenticator code can only be used once.
    advanceTime(minute)
    const browser = app.openBrowser()
    await signUp(app, browser, { emailAddress: first })

    expect(await browser.run("sign_in", { emailAddress: second, password })).toBe(
      "two_factor_required"
    )

    expect(await getAccounts(app, browser)).toEqual([`*${first}`])
    await expectOk(browser.run("cancel_two_factor_verification"))
    expect(await getAccounts(app, browser)).toEqual([`*${first}`])
    await browser.run("sign_in", { emailAddress: second, password })

    if (method === "totp") {
      const totp = getTOTP(totpKey)
      await expectOk(browser.run("verify_two_factor_verification_totp", { totp }))
    } else {
      await expectOk(browser.run("issue_two_factor_verification_email_code"))
      const emailCode = app.lastCode("sendTwoFactorEmailCode")
      await expectOk(browser.run("verify_two_factor_verification_email_code", { emailCode }))
    }

    expect(await getAccounts(app, browser)).toEqual([`*${second}`, first])
    expect(recoveryCodes).toHaveLength(10)
    const userId = await getUserId(app, browser)
    expect(await app.auth.getUserTwoFactorMethods(userId)).toEqual([method])
  })

  test("works with sign-up, by passkey, code and OAuth", async () => {
    const { app, browser } = await setup()
    await signUp(app, browser, { emailAddress: third, passkey: createPasskey() })
    await signUp(app, browser, { emailAddress: "fourth@example.com", password: null })
    await expectOk(signInWithOAuth(app, browser, { id: "5", emailAddress: "fifth@example.com" }))

    expect(await getAccounts(app, browser)).toEqual([
      "*fifth@example.com",
      first,
      "fourth@example.com",
      second,
      third
    ])
  })

  test("leaves the active account alone when it fails or is cancelled", async () => {
    const { app, browser, secondUserId } = await setup()
    const cookies = new Map(browser.cookies)

    expect(await browser.run("sign_in", { emailAddress: first, password: newPassword })).toBe(
      "incorrect_password"
    )

    await expectOk(browser.run("start_email_code_signin", { emailAddress: first }))

    expect(
      await browser.run("verify_email_code_signin_email_code", { emailCode: "AAAAAAAA" })
    ).toBe("incorrect_email_code")

    await expectOk(browser.run("cancel_email_code_signin"))
    await verifySignupEmailAddress(app, browser, third)
    await expectOk(browser.run("cancel_signup"))
    const authorizationURL = await startOAuthSignin(browser)
    const state = new URL(authorizationURL).searchParams.get("state")

    expect(
      await openCallback(
        browser,
        `https://example.com/api/auth/callback/acme?error=access_denied&state=${state}`
      )
    ).toBe("access_denied")

    expect(browser.cookies).toEqual(cookies)
    expect(await getUserId(app, browser)).toBe(secondUserId)
  })

  test("works for an account without an email address or password", async () => {
    const { app, browser } = await setup()

    await expectOk(signInWithOAuth(app, browser, { id: "3", emailAddress: null }))
    expect(await getAccounts(app, browser)).toEqual(["*null", first, second])
  })

  test("still works if the other sessions can't be updated", async () => {
    const { app, browser, firstId } = await setup()
    const database = app.database.database as AuthDatabase
    const transaction = database.transaction.bind(database)

    database.transaction = async (steps) => {
      if (steps.some((step) => "delete" in step)) {
        throw new Error("the database is down")
      }

      return await transaction(steps)
    }

    await expectOk(browser.run("switch_account", { sessionId: firstId }))
    database.transaction = transaction
    expect(await getAccounts(app, browser)).toEqual([`*${first}`, second])
    expect(app.logs).toMatchObject([{ type: "action_internal_error", action: "switch_account" }])
  })
})

test("switching keeps accounts above the limit of cookies that are checked", async () => {
  const { app, browser, firstId, secondId } = await setup()
  const token = browser.cookies.get(`${mainCookie}_${firstId}`)!
  browser.cookies.delete(`${mainCookie}_${firstId}`)

  for (let index = 0; index < 25; index++) {
    const fake = `fake${index}.${Buffer.alloc(32).toString("base64")}`
    browser.cookies.set(`${mainCookie}_fake${index}`, fake)
  }

  browser.cookies.set(`${mainCookie}_${firstId}`, token)
  expect(await getAccounts(app, browser)).toEqual([`*${second}`])
  await expectOk(browser.run("switch_account", { sessionId: secondId }))
  // The ones that were checked are gone, so there is room for it.
  expect(await getAccounts(app, browser)).toEqual([`*${second}`, first])
})

test("signing out doesn't send the token of a session that was ended elsewhere", async () => {
  const { app, browser, firstUserId, firstId, secondId } = await setup()
  await expectOk(browser.run("switch_account", { sessionId: firstId }))
  advanceTime(120 * minute)
  const database = app.database.database as AuthDatabase
  const update = database.update.bind(database)

  // Right after the sign-out extended it.
  database.update = async (...input) => {
    const count = await update(...input)
    await app.auth.deleteUserSessions(firstUserId)
    return count
  }

  browser.setCookies.length = 0
  expect(await browser.run("sign_out")).toBe("conflict")
  expect(browser.setCookies.filter((text) => text.includes(`=${firstId}.`))).toEqual([])
  expect(browser.cookies.has(`${mainCookie}_${firstId}`)).toBe(false)
  expect(browser.cookies.has(`${mainCookie}_${secondId}`)).toBe(true)
})

describe("account recovery", () => {
  test("adds a passkey-only account, and refuses the sixth", async () => {
    const app = await createApp({ allowPasskeyOnly: true })
    const other = app.openBrowser()
    const passkey = createPasskey()
    await signUp(app, other, { emailAddress: third, passkey })
    const [code, otherCode] = await generateRecoveryCodes(app, other, passkey)
    await updatePasskeyOnly(app, other, passkey, true)

    const browser = app.openBrowser()
    await signUp(app, browser, { emailAddress: first })
    await expectOk(browser.run("start_account_recovery", { recoveryCode: code! }))
    expect(await getAccounts(app, browser)).toEqual([`*${first}`])
    await registerAccountRecoveryPasskey(app, browser, createPasskey())

    for (const name of ["a", "b", "c", "d"]) {
      await signUp(app, browser, { emailAddress: `${name}@example.com` })
    }

    const passkeyName = "New passkey"

    expect(await browser.run("set_account_recovery_passkey_name", { passkeyName })).toBe(
      "account_limit_reached"
    )

    expect(await browser.run("start_account_recovery", { recoveryCode: otherCode! })).toBe(
      "account_limit_reached"
    )

    await expectOk(browser.run("sign_out"))
    await expectOk(browser.run("set_account_recovery_passkey_name", { passkeyName }))
    expect((await getAccounts(app, browser))[0]).toBe(`*${third}`)
  })
})

describe("queries", () => {
  async function setupAccounts() {
    const app = await createApp({
      phoneNumber: true,
      username: true,
      applicationActions: ["export_data"],
      twoFactor: { methods: ["totp"] },
      allowPasskeyOnly: true
    })

    const browser = app.openBrowser()

    for (const name of ["a", "b", "c", "d", "e"]) {
      await signUp(app, browser, { emailAddress: `${name}@example.com` })
    }

    const recorded = recordSteps()
    onTestFinished(recorded.restore)

    const count = () => ({
      reads: recorded
        .getSingleSteps()
        .filter(
          (step) =>
            ("findOne" in step && step.findOne === "session") ||
            ("findMany" in step && step.findMany === "session")
        ).length,
      transactions: recorded.getTransactions().map((steps) => steps.length)
    })

    return { app, browser, recorded, count }
  }

  test("switching reads the sessions twice", async () => {
    const { app, browser, recorded, count } = await setupAccounts()
    const [, { id }] = (await app.auth.getDeviceSessions(browser.openPage())) as [any, any]
    recorded.clear()
    await expectOk(browser.run("switch_account", { sessionId: id }))
    expect(count()).toEqual({ reads: 2, transactions: [2] })
  })

  test("signing out of all accounts takes one transaction", async () => {
    const { app, browser, recorded, count } = await setupAccounts()
    const users = await app.database.query("SELECT id FROM user")
    recorded.clear()
    await expectOk(browser.run("sign_out_all_accounts"))
    expect(count()).toEqual({ reads: 1, transactions: [7] })

    // Always in this order, or two browsers with the same accounts could wait for each other.
    expect(recorded.getTransactions()[0]!.slice(0, 5)).toEqual(
      users
        .map(({ id }) => String(id))
        .sort()
        .map(createSigninMethodLockStep)
    )

    expect(await app.database.count("session")).toBe(0)
  })
})

describe("the limit of five accounts", () => {
  const passkey = createPasskey()

  async function setupFive() {
    const app = await createApp({ phoneNumber: true, twoFactor: { methods: ["email_code"] } })
    const other = app.openBrowser()
    const userId = await signUp(app, other, { emailAddress: "sixth@example.com" })
    await registerPasskey(app, other, passkey)

    await app.database.query(
      `UPDATE user SET phone_number = '${phoneNumber}' WHERE id = '${userId}'`
    )

    const browser = app.openBrowser()
    const ids: string[] = []

    // Verified, but not finished before the browser has five accounts.
    await verifySignupEmailAddress(app, browser, "seventh@example.com")
    const signup = browser.cookies.get("__Host-signup_session_token")!

    for (const name of ["a", "b", "c", "d", "e"]) {
      await signUp(app, browser, { emailAddress: `${name}@example.com` })
      ids.push(getSessionId(browser))
    }

    browser.cookies.set("__Host-signup_session_token", signup)
    return { app, browser, other, userId, ids }
  }

  test("refuses every way to add another, before changing anything", async () => {
    const { app, browser, other, userId } = await setupFive()
    const accounts = await getAccounts(app, browser)
    const sixth = "sixth@example.com"
    const limit = "account_limit_reached"
    const before = await Promise.all(["user", "session"].map((t) => app.database.count(t)))

    expect(await browser.run("start_signup", { emailAddress: "new@example.com" })).toBe(limit)
    expect(await browser.run("start_signup", { phoneNumber: "+14155550199" })).toBe(limit)
    expect(await browser.run("set_signup_password", { password })).toBe(limit)
    expect(await browser.run("complete_signup_without_passkey_registration")).toBe(limit)

    await expectOk(
      browser.run(
        "set_signup_passkey_webauthn_credential",
        await createSignupPasskeyCredential(app, browser)
      )
    )

    expect(await browser.run("set_signup_passkey_name", { passkeyName: "A" })).toBe(limit)
    expect(await browser.run("sign_in", { emailAddress: sixth, password })).toBe(limit)
    expect(await browser.run("sign_in", { phoneNumber, password })).toBe(limit)

    // Only someone with the password finds out.
    expect(await browser.run("sign_in", { emailAddress: sixth, password: newPassword })).toBe(
      "incorrect_password"
    )

    await expectOk(browser.run("start_email_code_signin", { emailAddress: sixth }))
    const emailCode = app.lastCode("sendSigninEmailCode")
    expect(await browser.run("verify_email_code_signin_email_code", { emailCode })).toBe(limit)
    await expectOk(browser.run("start_phone_code_signin", { phoneNumber }))
    const phoneCode = app.lastCode("sendSigninPhoneCode")
    expect(await browser.run("verify_phone_code_signin_phone_code", { phoneCode })).toBe(limit)
    expect(await signInWithPasskey(browser, passkey)).toBe(limit)
    expect(await signInWithOAuth(app, browser, { emailAddress: sixth })).toBe(limit)

    expect(await signInWithOAuth(app, browser, { id: "9", emailAddress: "n@example.com" })).toBe(
      limit
    )

    expect(await app.auth.getUserOAuthAccounts(userId)).toEqual([])

    await expectOk(browser.run("start_password_reset", { emailAddress: sixth }))
    const resetCode = app.lastCode("sendPasswordResetEmailCodeEmail")
    await expectOk(browser.run("verify_password_reset_email_code", { emailCode: resetCode }))
    expect(await browser.run("set_password_reset_new_password", { newPassword })).toBe(limit)

    expect(await getAccounts(app, browser)).toEqual(accounts)

    expect(await Promise.all(["user", "session"].map((t) => app.database.count(t)))).toEqual(before)

    // Everything that was started can be finished once there is room.
    await expectOk(browser.run("sign_out"))
    await expectOk(browser.run("verify_email_code_signin_email_code", { emailCode }))
    expect((await getAccounts(app, browser))[0]).toBe(`*${sixth}`)
    expect(await browser.run("set_signup_passkey_name", { passkeyName: "A" })).toBe(limit)
    expect(await getUserId(app, other)).toBe(userId)
    expect(app.logs).toEqual([])
  })

  test("is checked before a second step uses anything up", async () => {
    const { app, browser, other, userId, ids } = await setupFive()
    const { recoveryCodes } = await registerTwoFactor(app, other, "email_code")
    const values = { emailAddress: "sixth@example.com", password }
    const recoveryCode = recoveryCodes![0]!
    const removed = copyBrowser(app, browser)
    await expectOk(removed.run("sign_out", { sessionId: ids[0]! }))
    expect(await removed.run("sign_in", values)).toBe("two_factor_required")
    await signUp(app, removed, { emailAddress: "f@example.com" })

    expect(
      await removed.run("verify_two_factor_verification_recovery_code", { recoveryCode })
    ).toBe("account_limit_reached")

    expect(await app.auth.getUserRecoveryCodeCount(userId)).toBe(10)
  })

  test("allows an account that is already here", async () => {
    const { app, browser } = await setupFive()
    await expectOk(browser.run("sign_in", { emailAddress: "a@example.com", password }))
    expect((await getAccounts(app, browser))[0]).toBe("*a@example.com")
    expect(await getAccounts(app, browser)).toHaveLength(5)
  })

  test("doesn't count sessions that expired", async () => {
    const { app, browser, ids } = await setupFive()
    await app.database.query(`UPDATE session SET expires_at = 1 WHERE id = '${ids[1]}'`)
    await signUp(app, browser, { emailAddress: "new@example.com" })
    expect(await getAccounts(app, browser)).toHaveLength(5)
    expect(browser.cookies.has(`${mainCookie}_${ids[1]}`)).toBe(false)
  })
})

describe("switching", () => {
  test("lists the active account first, then the newest", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01") })
    const app = await createApp()
    const browser = app.openBrowser()

    for (const emailAddress of [first, second, third]) {
      await signUp(app, browser, { emailAddress })
      advanceTime(1000)
    }

    const list = async () =>
      (await app.auth.getDeviceSessions(browser.openPage())).map((a) => a.emailAddress)

    expect(await list()).toEqual([third, second, first])

    const [, , { id }] = (await app.auth.getDeviceSessions(browser.openPage())) as [any, any, any]

    await expectOk(browser.run("switch_account", { sessionId: id }))
    expect(await list()).toEqual([first, third, second])
  })

  test("isn't a sign-in", async () => {
    const { app, browser, firstUserId, firstId } = await setup()
    const [before] = await app.auth.getUserSessions(firstUserId)
    const emails = app.emails.length
    advanceTime(60 * 1000)
    await expectOk(browser.run("switch_account", { sessionId: firstId }))
    expect(await app.auth.getUserSessions(firstUserId)).toEqual([before])
    expect(app.emails).toHaveLength(emails)
    expect(await app.database.count("session")).toBe(2)
  })

  test("to the active account changes nothing", async () => {
    const { app, browser, secondId } = await setup()
    await expectOk(browser.run("start_email_address_update"))
    const cookies = new Map(browser.cookies)
    await expectOk(browser.run("switch_account", { sessionId: secondId }))
    expect(browser.cookies).toEqual(cookies)
    await verifyIdentityWithEmailCode(app, browser)
  })

  test("to an account that expired or was signed out keeps the active one", async () => {
    const { app, browser, firstId, firstUserId } = await setup()
    await app.auth.deleteUserSessions(firstUserId)
    const cookies = new Map(browser.cookies)

    expect(await browser.run("switch_account", { sessionId: firstId })).toBe("session_not_found")

    expect(browser.cookies).toEqual(cookies)
    expect(await getAccounts(app, browser)).toEqual([`*${second}`])
  })

  test("only accepts a string", async () => {
    const { browser } = await setup()

    for (const sessionId of [undefined, null, 1, ["a"]]) {
      await expect(browser.run("switch_account", { sessionId } as never)).rejects.toThrow("400")
    }

    for (const sessionId of [null, 1, ["a"]]) {
      await expect(browser.run("sign_out", { sessionId } as never)).rejects.toThrow("400")
    }
  })

  test("needs a request from the site itself or a trusted origin", async () => {
    const { app, browser, firstId } = await setup({ trustedOrigins: ["https://app.example.com"] })

    const send = async (origin: string) => {
      const request = new Request("https://example.com/api/auth/action", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Sec-Fetch-Site": "same-site",
          Origin: origin,
          Cookie: browser.openPage().headers.get("Cookie")!
        },
        body: JSON.stringify({ action: "switch_account", values: { sessionId: firstId } })
      })

      return (await app.auth.handleRequest({ request })).status
    }

    expect(await send("https://evil.example.com")).toBe(403)
    expect(await send("https://app.example.com")).toBe(200)
  })
})

describe("sessions expire on their own", () => {
  test("loading the accounts doesn't extend any, and switching extends the chosen one", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01") })
    const setCookie = vi.fn()
    const { app, browser, firstId, firstUserId, secondUserId } = await setup({ setCookie })
    const load = async (userId: string) => (await app.auth.getUserSessions(userId))[0]!
    const before = await Promise.all([firstUserId, secondUserId].map(load))
    advanceTime(2 * hour)
    expect(await getAccounts(app, browser)).toEqual([`*${second}`, first])
    expect(await Promise.all([firstUserId, secondUserId].map(load))).toEqual(before)
    expect(setCookie).not.toHaveBeenCalled()

    await expectOk(browser.run("switch_account", { sessionId: firstId }))
    const extended = await load(firstUserId)
    expect(extended.expiresAt.getTime()).toBe(before[0]!.expiresAt.getTime() + 2 * hour)
    expect(extended.createdAt).toEqual(before[0]!.createdAt)
    expect(await load(secondUserId)).toEqual(before[1])
    expect(browser.cookies.has(renewedCookie)).toBe(false)

    // The second account ends 7 days after its last use. The first is in use.
    advanceTime(6 * day)
    await getUserId(app, browser)
    advanceTime(day)
    expect(await getAccounts(app, browser)).toEqual([`*${first}`])
  })

  test("an expired active account leaves the others to choose from", async () => {
    const { app, browser, firstId, secondId } = await setup()
    await app.database.query(`UPDATE session SET expires_at = 1 WHERE id = '${secondId}'`)
    expect(await getAccounts(app, browser)).toEqual([first])

    await expect(app.auth.validateRequestSessionToken(browser.openPage())).rejects.toThrow(
      InvalidSessionTokenError
    )

    expect(await browser.run("start_password_update")).toBe("invalid_session_token")
    expect(await getAccounts(app, browser)).toEqual([first])
    await expectOk(browser.run("switch_account", { sessionId: firstId }))
    expect(await getAccounts(app, browser)).toEqual([`*${first}`])
  })

  test("extending keeps custom settings", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01") })

    const { app, browser, firstId, firstUserId } = await setup({
      session: { ...session, expiresIn: 60 * 60, updateAge: 60 }
    })

    advanceTime(61 * 1000)
    await expectOk(browser.run("switch_account", { sessionId: firstId }))
    const [extended] = await app.auth.getUserSessions(firstUserId)
    expect(extended!.expiresAt.getTime()).toBe(Date.now() + hour)
  })
})

describe("renewing cookies", () => {
  test("keeps someone signed in after the browser drops the first cookie", async () => {
    const setCookie = vi.fn()
    const { app, browser, secondId, secondUserId } = await setup({ setCookie })
    advanceTime(2 * hour)
    await app.auth.validateRequestSessionToken(browser.openPage())
    const token = browser.cookies.get(mainCookie)!

    expect(setCookie.mock.calls).toEqual([
      [`${mainCookie}_${secondId}`, token, expect.objectContaining({ maxAge: 400 * 86400 })],
      [renewedCookie, token, expect.objectContaining({ maxAge: 400 * 86400, httpOnly: true })]
    ])

    setCookie.mock.calls.forEach(([name, value]) => browser.cookies.set(name, value))
    browser.cookies.delete(mainCookie)
    expect(await getUserId(app, browser)).toBe(secondUserId)
    expect(await getAccounts(app, browser)).toEqual([`*${second}`, first])
    await expectOk(browser.run("sign_out"))
    expect(await getAccounts(app, browser)).toEqual([first])
    expect(getAuthCookies(browser)).toHaveLength(1)
  })

  test("a slow response doesn't change the account back", async () => {
    const { app, browser, firstId, firstUserId, secondId } = await setup()
    advanceTime(2 * hour)
    const slow = copyBrowser(app, browser)
    await expectOk(slow.run("start_email_address_update"))
    await expectOk(browser.run("switch_account", { sessionId: firstId }))
    applyResponse(browser, slow)
    expect(await getUserId(app, browser)).toBe(firstUserId)

    // The change that response started belongs to the other account.
    expect(await browser.run("cancel_email_address_update")).toMatch(/session_mismatch|invalid_/)
    expect(await getUserId(app, browser)).toBe(firstUserId)

    // Neither does the response for a session that ended.
    const signedOut = copyBrowser(app, browser)
    await expectOk(browser.run("switch_account", { sessionId: secondId }))
    await app.auth.deleteUserSessions(firstUserId)
    expect(await signedOut.run("start_password_update")).toBe("invalid_session_token")
    applyResponse(browser, signedOut)
    expect(await getAccounts(app, browser)).toEqual([`*${second}`])
  })
})

describe("signing out", () => {
  test("of the current account never picks another", async () => {
    const { app, browser, firstId } = await setup()
    await expectOk(browser.run("sign_out"))
    expect(await getAccounts(app, browser)).toEqual([first])
    expect(getAuthCookies(browser)).toEqual([`${mainCookie}_${firstId}`])

    await expect(app.auth.validateRequestSessionToken(browser.openPage())).rejects.toThrow(
      InvalidSessionTokenError
    )

    expect(await browser.run("sign_out")).toBe("invalid_session_token")
    await expectOk(browser.run("sign_out", { sessionId: firstId }))
    expect(await getAccounts(app, browser)).toEqual([])
    expect(browser.cookies.size).toBe(0)
  })

  test("of the current account by its ID is the same", async () => {
    const { app, browser, firstId, secondId } = await setup()
    await expectOk(browser.run("sign_out", { sessionId: secondId }))
    expect(await getAccounts(app, browser)).toEqual([first])
    expect(getAuthCookies(browser)).toEqual([`${mainCookie}_${firstId}`])
  })

  test("of another account keeps the current one and its unfinished changes", async () => {
    const { app, browser, firstId, firstUserId } = await setup()
    const phone = app.openBrowser()
    await expectOk(phone.run("sign_in", { emailAddress: first, password }))
    await expectOk(browser.run("start_email_address_update"))
    await expectOk(browser.run("sign_out", { sessionId: firstId }))
    expect(await getAccounts(app, browser)).toEqual([`*${second}`])
    await verifyIdentityWithEmailCode(app, browser)
    expect(await app.auth.getUserSessions(firstUserId)).toHaveLength(1)
    expect(await getAccounts(app, phone)).toEqual([`*${first}`])
  })

  test("of all accounts here keeps them signed in elsewhere", async () => {
    const { app, browser } = await setup()
    const phone = app.openBrowser()
    await expectOk(phone.run("sign_in", { emailAddress: first, password }))
    await expectOk(phone.run("sign_in", { emailAddress: second, password }))
    await expectOk(browser.run("sign_out_all_accounts"))
    expect(browser.cookies.size).toBe(0)
    expect(await getAccounts(app, browser)).toEqual([])
    expect(await getAccounts(app, phone)).toEqual([`*${second}`, first])
    await expectOk(browser.run("sign_out_all_accounts"))
  })

  test("of all accounts here signs out all of them or none", async () => {
    const { app, browser } = await setup()
    const cookies = new Map(browser.cookies)
    const database = app.database.database as AuthDatabase
    vi.spyOn(database, "transaction").mockRejectedValueOnce(new Error("the database is down"))
    expect(await browser.run("sign_out_all_accounts")).toBe("unexpected_error")
    expect(browser.cookies).toEqual(cookies)
    expect(await getAccounts(app, browser)).toEqual([`*${second}`, first])
    await expectOk(browser.run("sign_out_all_accounts"))
    expect(browser.cookies.size).toBe(0)
  })

  test("of all devices only affects the current account", async () => {
    const { app, browser } = await setup()
    const phone = app.openBrowser()
    await expectOk(phone.run("sign_in", { emailAddress: first, password }))
    await expectOk(phone.run("sign_in", { emailAddress: second, password }))
    await expectOk(browser.run("sign_out_all_devices"))
    expect(await getAccounts(app, browser)).toEqual([first])
    expect(await getAccounts(app, phone)).toEqual([first])
  })

  test("from another device removes the account here", async () => {
    const { app, browser, firstId, firstUserId } = await setup()
    const phone = app.openBrowser()
    await expectOk(phone.run("sign_in", { emailAddress: first, password }))
    await expectOk(phone.run("start_session_deletion", { sessionId: firstId }))
    await verifyIdentityWithEmailCode(app, phone)

    await expectOk(phone.run("confirm_session_deletion", getSessionDeletionValues(phone)))
    expect(await getAccounts(app, browser)).toEqual([`*${second}`])
    await app.auth.deleteUserSessions(firstUserId)
    expect(await getAccounts(app, phone)).toEqual([])
  })

  test("by deleting the account keeps the others", async () => {
    const { app, browser } = await setup()
    await expectOk(browser.run("start_account_deletion"))
    await verifyIdentityWithEmailCode(app, browser)
    await expectOk(browser.run("confirm_account_deletion"))
    expect(await getAccounts(app, browser)).toEqual([first])
    expect(getAuthCookies(browser)).toHaveLength(1)
  })
})

describe("unfinished account changes", () => {
  const starts: [ActionName, object][] = [
    ["start_email_address_update", {}],
    ["start_phone_number_update", {}],
    ["start_username_update", {}],
    ["start_password_update", {}],
    ["start_passkey_registration", {}],
    ["start_passkey_only_update", { passkeyOnly: true }],
    ["start_recovery_code_generation", {}],
    ["start_two_factor_registration", {}],
    ["start_session_deletion", { allOtherDevices: true }],
    ["start_account_deletion", {}],
    ["start_oauth_account_connection", { provider: "acme", redirectURL: "/", errorURL: "/" }]
  ]

  const options: TestAppOptions = {
    phoneNumber: true,
    username: true,
    allowPasskeyOnly: true,
    twoFactor: { methods: ["email_code"] },
    applicationActions: ["export_data"]
  }

  test("end when switching, for good", async () => {
    const { app, browser, firstId, secondId } = await setup(options)
    await expectOk(browser.run("set_username", { username: "second" }))
    const authCookies = getAuthCookies(browser)
    const passkeyId = await registerPasskey(app, browser)
    await generateRecoveryCodes(app, browser)
    const flows: [ActionName, object][] = [...starts, ["start_passkey_deletion", { passkeyId }]]

    for (const [action, values] of flows) {
      await expectOk(browser.run(action, values as never))
      await verifyIdentityWithEmailCode(app, browser).catch(() => {})
    }

    await startApplicationAction(app, browser, "a")
    const stale = copyBrowser(app, browser)
    await expectOk(browser.run("switch_account", { sessionId: firstId }))
    expect([...browser.cookies.keys()].sort()).toEqual(authCookies)

    const kept = ["user", "session", "passkey", "recovery_code"]
    const tables = (await app.database.tables()).filter((table) => !kept.includes(table))
    expect(tables).toContain("verification")

    for (const table of tables) {
      expect(await app.database.count(table), table).toBe(0)
    }

    // Not even with the old cookies, for either account.
    stale.cookies.forEach((value, name) => {
      if (!name.startsWith(mainCookie)) {
        browser.cookies.set(name, value)
      }
    })

    for (const sessionId of [firstId, secondId]) {
      const cookies = new Map(browser.cookies)
      browser.cookies.set(mainCookie, cookies.get(`${mainCookie}_${sessionId}`)!)

      expect(await browser.run("confirm_account_deletion")).toBe(
        "invalid_account_deletion_session_token"
      )

      cookies.forEach((value, name) => browser.cookies.set(name, value))

      expect(
        await browser.run("set_email_address_update_new_email_address", {
          newEmailAddress: "new@example.com"
        })
      ).toBe("invalid_email_address_update_session_token")
    }

    expect(await getAccounts(app, browser)).toHaveLength(2)
  })

  test.each([
    ["SQLite without foreign keys", createSQLiteDatabaseWithoutForeignKeys],
    ["Drizzle on D1", createDrizzleD1Database],
    ["Drizzle on Postgres", createDrizzlePostgresDatabase]
  ])("of every account end when signing out of all, on %s", async (_, createDatabase) => {
    const { app, browser, firstId, secondId } = await setup({ ...options, createDatabase })
    const phone = app.openBrowser()
    await expectOk(phone.run("sign_in", { emailAddress: first, password }))
    await expectOk(phone.run("start_account_deletion"))
    await expectOk(phone.run("start_session_deletion", { sessionId: firstId }))

    for (const sessionId of [firstId, secondId]) {
      const page = copyBrowser(app, browser)
      page.cookies.set(mainCookie, browser.cookies.get(`${mainCookie}_${sessionId}`)!)
      const username = sessionId === firstId ? "first" : "second"
      await expectOk(page.run("set_username", { username }))
      await registerPasskey(app, page)
      await generateRecoveryCodes(app, page)

      for (const [action, values] of starts) {
        await expectOk(page.run(action, values as never))
      }
    }

    expect(await app.database.countOperations("account_deletion")).toBe(3)
    await expectOk(browser.run("sign_out_all_accounts"))

    const kept = ["user", "session", "passkey", "recovery_code"]

    const tables = (await app.database.tables()).filter(
      (table) => !kept.includes(table) && table !== "verification"
    )

    for (const table of tables) {
      expect(await app.database.count(table), table).toBe(0)
    }

    // The phone keeps its session and the change that isn't about this browser.
    expect(await getAccounts(app, phone)).toEqual([`*${first}`])
    expect(await app.database.count("session")).toBe(1)
    expect(await app.database.countOperations("account_deletion")).toBe(1)

    expect(
      await app.database.query("SELECT action, identifier FROM verification ORDER BY action")
    ).toEqual([
      { action: "account_deletion", identifier: null },
      { action: "identity_verification", identifier: "account_deletion" }
    ])
  })

  test("end when another account is added", async () => {
    const { app, browser } = await setup(options)
    await expectOk(browser.run("start_account_deletion"))
    await verifyIdentityWithEmailCode(app, browser)
    await signUp(app, browser, { emailAddress: third })
    expect(browser.cookies.has("__Host-account_deletion_session_token")).toBe(false)
    expect(await app.database.countOperations("account_deletion")).toBe(0)
  })

  test("a verified operation of the app can't be finished as another account", async () => {
    const { app, browser, firstId } = await setup(options)
    await startApplicationAction(app, browser, "a")
    await verifyIdentityWithEmailCode(app, browser)
    const token = browser.cookies.get("__Host-application_action_session_token")!
    await expectOk(browser.run("switch_account", { sessionId: firstId }))
    browser.cookies.set("__Host-application_action_session_token", token)

    await expect(
      app.auth.completeApplicationAction(browser.submitPage(), {
        action: "export_data",
        operationId: "a"
      })
    ).rejects.toThrow("application action")
  })
})

describe("a page that still shows another account", () => {
  test("can't change the active one", async () => {
    const { app, browser, firstId, firstUserId, secondId } = await setup()
    const page = app.openBrowser({ sessionId: secondId })
    page.cookies = browser.cookies
    await expectOk(page.run("start_password_update"))

    await expectOk(browser.run("switch_account", { sessionId: firstId }))
    await expectOk(browser.run("start_email_address_update"))
    await verifyIdentityWithEmailCode(app, browser)
    const cookies = new Map(browser.cookies)

    for (const [action, values] of [
      ["start_account_deletion", {}],
      ["sign_out", {}],
      ["sign_out_all_devices", {}],
      ["set_email_address_update_new_email_address", { newEmailAddress: "new@example.com" }]
    ] as const) {
      expect(await page.run(action, values as never)).toBe("invalid_session_token")
    }

    // The active account can carry on.
    expect(browser.cookies).toEqual(cookies)
    expect(await getUserId(app, browser)).toBe(firstUserId)

    // These say which account they are for.
    await expectOk(page.run("sign_out", { sessionId: secondId }))
    expect(await getAccounts(app, browser)).toEqual([`*${first}`])
    await expectOk(page.run("sign_in", { emailAddress: second, password }))
    expect(await getAccounts(app, browser)).toEqual([`*${second}`, first])
  })

  test("a page from before authSessionId was renamed can't act on another account", async () => {
    const { app, browser, firstId, secondId } = await setup()

    const send = async (body: object) => {
      const request = new Request("https://example.com/api/auth/action", {
        method: "POST",
        headers: {
          ...Object.fromEntries(browser.submitPage().headers),
          "Content-Type": "application/json"
        },
        body: JSON.stringify(body)
      })

      return (await app.auth.handleRequest({ request })).status
    }

    // The page still shows the first account.
    const page = { authSessionId: firstId, values: {} }
    expect(await send({ ...page, action: "start_email_address_update" })).toBe(400)
    expect(await send({ ...page, action: "sign_out" })).toBe(400)
    expect(await send({ action: "sign_out", values: { authSessionId: firstId } })).toBe(400)

    expect(
      await send({ action: "sign_out", values: { sessionId: firstId, authSessionId: secondId } })
    ).toBe(400)

    expect(await getAccounts(app, browser)).toEqual([`*${second}`, first])
    expect(await app.database.countOperations("email_address_update")).toBe(0)
  })

  test("only sends an ID as text", async () => {
    const { app, browser } = await setup()

    const request = new Request("https://example.com/api/auth/action", {
      method: "POST",
      headers: {
        ...Object.fromEntries(browser.submitPage().headers),
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ action: "sign_out", sessionId: 1, values: {} })
    })

    expect((await app.auth.handleRequest({ request })).status).toBe(400)
  })
})

describe("turning it on or off for an app in use", () => {
  function redeploy(app: TestApp, accountSwitching: boolean) {
    const send = async () => {}

    return createAuth({
      database: app.database.database,
      rateLimit: false,
      session: { accountSwitching },
      emailAddress: {
        sendSignupEmailAddressVerificationCodeEmail: send,
        sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send
      },
      password: { sendPasswordResetEmailCodeEmail: send }
    })
  }

  test("keeps the active account signed in", async () => {
    const app = await createApp({ methods: ["password"], session: undefined })
    const browser = app.openBrowser()
    const firstUserId = await signUp(app, browser, { emailAddress: first })
    const other = app.openBrowser()
    await signUp(app, other, { emailAddress: second })

    const on = redeploy(app, true)

    const send = async (auth: typeof on, action: string, values: object) => {
      const response = await auth.handleRequest({
        request: new Request("https://example.com/api/auth/action", {
          method: "POST",
          headers: {
            ...Object.fromEntries(browser.submitPage().headers),
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ action, values })
        })
      })

      browser.saveCookies(response.headers)
      return await response.json()
    }

    expect(await on.getDeviceSessions(browser.openPage())).toMatchObject([
      { emailAddress: first, current: true }
    ])

    // The account from before gets a cookie of its own.
    expect(await send(on, "sign_in", { emailAddress: second, password })).toMatchObject({
      ok: true
    })

    const accounts = await on.getDeviceSessions(browser.openPage())
    expect(accounts.map(({ emailAddress }) => emailAddress)).toEqual([second, first])

    expect(await send(on, "switch_account", { sessionId: accounts[1]!.id })).toMatchObject({
      ok: true
    })

    const off = redeploy(app, false)
    const { session } = await off.validateRequestSessionToken(browser.openPage())
    expect(session.userId).toBe(firstUserId)
    expect(await off.getDeviceSessions(browser.openPage())).toHaveLength(1)
    expect(await send(off, "sign_out", {})).toMatchObject({ ok: true })
    expect(await off.getDeviceSessions(browser.openPage())).toEqual([])

    // The other session is still valid, so turning it on again brings it back.
    const again = await on.getDeviceSessions(browser.openPage())
    expect(again).toMatchObject([{ emailAddress: second, current: false }])
  })

  test.each([true, false])(
    "keeps a sign-in that ends with the browser, turned on: %s",
    async (accountSwitching) => {
      const app = await createApp({ session: { accountSwitching: !accountSwitching } })
      const browser = app.openBrowser()
      const userId = await signUp(app, browser)

      await expectOk(
        browser.run("sign_in", { emailAddress: "user@example.com", password, rememberMe: false })
      )

      const auth = redeploy(app, accountSwitching)
      const { session } = await auth.validateRequestSessionToken(browser.openPage())
      expect(session.userId).toBe(userId)
      browser.close()

      await expect(auth.validateRequestSessionToken(browser.openPage())).rejects.toThrow(
        InvalidSessionTokenError
      )
    }
  )

  test.each(["user@example.com", second])(
    "a slow response from before signing in as %s stays out once it's turned on",
    async (emailAddress) => {
      const app = await createApp({ session: { accountSwitching: false } })
      await signUp(app, app.openBrowser(), { emailAddress: second })
      const browser = app.openBrowser()
      await signUp(app, browser)
      advanceTime(2 * hour)
      const slow = copyBrowser(app, browser)
      await expectOk(slow.run("get_webauthn_credential_ids"))

      await expectOk(browser.run("sign_in", { emailAddress, password, rememberMe: false }))
      applyResponse(browser, slow)
      browser.close()

      await expect(
        redeploy(app, true).validateRequestSessionToken(browser.openPage())
      ).rejects.toThrow(InvalidSessionTokenError)
    }
  )
})
