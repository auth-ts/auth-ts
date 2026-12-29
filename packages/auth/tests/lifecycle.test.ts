import { afterEach, describe, expect, expectTypeOf, test } from "vitest"
import type { ActionErrorCode } from "../src/client"
import {
  type AccountDeletedInfo,
  type AuthDatabase,
  type AuthOptions,
  createAuth,
  type OAuthCallbackErrorCode,
  type SigninCompletedInfo,
  type SigninInfo,
  type SignupCompletedInfo,
  type TwoFactorMethod
} from "../src/index"
import {
  advanceTime,
  allMethodsWithOAuth,
  type Browser,
  connectOAuthAccount,
  createSignupPasskeyCredential,
  createTestApp,
  expectOk,
  generateRecoveryCodes,
  getUserId,
  hour,
  minute,
  newPassword,
  openCallback,
  origin,
  password,
  registerAccountRecoveryPasskey,
  registerPasskey,
  signInWithOAuth,
  signUp,
  startOAuthSignin,
  type TestApp,
  type TestAppOptions,
  updatePasskeyOnly,
  verifyIdentityWithEmailCode,
  verifyIdentityWithPasskey,
  verifySignupEmailAddress,
  verifySignupPhoneNumber
} from "./helpers/app"
import {
  createDrizzleD1Database,
  createDrizzlePostgresDatabase,
  createSQLiteDatabase
} from "./helpers/databases"
import { createPasskey, type TestPasskey } from "./helpers/passkey"
import { getTOTP, verifyTwoFactorRegistration } from "./helpers/two_factor"

const emailAddress = "user@example.com"
const phoneNumber = "+14155550123"
const username = "Ada"
const clientIPAddress = "192.0.2.1"
const passkeyName = "New laptop"
const apps: TestApp[] = []

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.database.close()))
})

type Event =
  | { callback: "onSignup"; info: Omit<SignupCompletedInfo, "request"> }
  | { callback: "onSignin"; info: Omit<SigninCompletedInfo, "request"> }
  | { callback: "onAccountDeleted"; info: Omit<AccountDeletedInfo, "request"> }

interface LifecycleApp extends TestApp {
  events: Event[]
  requests: Request[]
  checkedUserIds: string[]
  signin: { answer: boolean | "throws" }
  openVisitor(): Browser
}

async function createApp(options: TestAppOptions = {}): Promise<LifecycleApp> {
  const events: Event[] = []
  const requests: Request[] = []
  const checkedUserIds: string[] = []
  const signin: LifecycleApp["signin"] = { answer: true }

  const app = await createTestApp({
    methods: allMethodsWithOAuth,
    phoneNumber: true,
    username: true,
    rateLimit: false,
    allowSignin: async ({ userId, request }) => {
      checkedUserIds.push(userId)
      requests.push(request)

      if (signin.answer === "throws") {
        throw new Error("the suspensions are down")
      }

      return signin.answer
    },
    onSignup: async ({ request, ...info }) => {
      events.push({ callback: "onSignup", info })
      requests.push(request)
    },
    onSignin: ({ request, ...info }) => {
      events.push({ callback: "onSignin", info })
      requests.push(request)
    },
    onAccountDeleted: async ({ request, ...info }) => {
      events.push({ callback: "onAccountDeleted", info })
      requests.push(request)
    },
    ...options
  })

  apps.push(app)

  return {
    ...app,
    events,
    requests,
    checkedUserIds,
    signin,
    openVisitor: () => app.openBrowser({ headers: { "X-Real-IP": clientIPAddress } })
  }
}

interface Account {
  browser: Browser
  userId: string
  passkey: TestPasskey
  recoveryCodes: string[]
  totpKey: string
}

type AccountType = "ordinary" | "passkey-only" | TwoFactorMethod

async function createAccount(app: TestApp, type: AccountType = "ordinary"): Promise<Account> {
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}'`)
  await expectOk(browser.run("set_username", { username }))
  const passkey = createPasskey()
  await registerPasskey(app, browser, passkey)
  expect(await connectOAuthAccount(app, browser)).toBe("ok")
  let recoveryCodes: string[] = []
  let totpKey = ""

  if (type === "passkey-only") {
    recoveryCodes = await generateRecoveryCodes(app, browser)
    await updatePasskeyOnly(app, browser, passkey, true)
  } else if (type !== "ordinary") {
    await expectOk(browser.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, browser)
    const registration = await verifyTwoFactorRegistration(app, browser, type)
    recoveryCodes = registration.recoveryCodes!
    totpKey = registration.totpKey
    advanceTime(minute)
  }

  return { browser, userId, passkey, recoveryCodes, totpKey }
}

async function getRows(app: TestApp, tables: string[]): Promise<unknown[]> {
  const rows = tables.map((table) => app.database.query(`SELECT * FROM ${table} ORDER BY id`))
  return await Promise.all(rows)
}

const twoFactorOptions: TestAppOptions = {
  twoFactor: { methods: ["email_code", "phone_code", "totp"] }
}

const recoveryOptions: TestAppOptions = { allowPasskeyOnly: true }

interface Signin {
  options?: TestAppOptions
  account?: AccountType
  // The provider sends someone back once.
  startsOver?: boolean
  repeatable?: boolean
  // Returns the step that signs in.
  start(app: TestApp, browser: Browser, account: Account): Promise<() => Promise<string>>
}

async function startSecondStep(browser: Browser): Promise<void> {
  expect(await browser.run("sign_in", { emailAddress, password })).toBe("two_factor_required")
}

const signins: Record<string, Signin> = {
  "an email address and password": {
    repeatable: true,
    start: async (_, browser) => () => browser.run("sign_in", { emailAddress, password })
  },
  "a phone number and password": {
    repeatable: true,
    start: async (_, browser) => () => browser.run("sign_in", { phoneNumber, password })
  },
  "a username and password": {
    repeatable: true,
    start: async (_, browser) => () => browser.run("sign_in", { username, password })
  },
  "an email code": {
    async start(app, browser) {
      await expectOk(browser.run("start_email_code_signin", { emailAddress }))
      const emailCode = app.lastCode("sendSigninEmailCode")
      return () => browser.run("verify_email_code_signin_email_code", { emailCode })
    }
  },
  "a phone code": {
    async start(app, browser) {
      await expectOk(browser.run("start_phone_code_signin", { phoneNumber }))
      const phoneCode = app.lastCode("sendSigninPhoneCode")
      return () => browser.run("verify_phone_code_signin_phone_code", { phoneCode })
    }
  },
  "a passkey": {
    async start(app, browser, { passkey }) {
      const { id, challenge } = await app.auth.createPasskeySigninAttempt()
      const values = { passkeySigninAttemptId: id, ...passkey.sign(challenge) }
      return () => browser.run("verify_passkey_signin_webauthn_signature", values)
    }
  },
  "a connected OAuth account": {
    startsOver: true,
    async start(app, browser) {
      const callbackURL = app.provider.authorize(await startOAuthSignin(browser), { name: "New" })
      return () => openCallback(browser, callbackURL)
    }
  },
  "an OAuth account that gets connected": {
    startsOver: true,
    async start(app, browser) {
      const callbackURL = app.provider.authorize(await startOAuthSignin(browser), { id: "2" })
      return () => openCallback(browser, callbackURL)
    }
  },
  "an email code as the second step": {
    options: twoFactorOptions,
    account: "email_code",
    async start(app, browser) {
      await startSecondStep(browser)
      await expectOk(browser.run("issue_two_factor_verification_email_code"))
      const emailCode = app.lastCode("sendTwoFactorEmailCode")
      return () => browser.run("verify_two_factor_verification_email_code", { emailCode })
    }
  },
  "a phone code as the second step": {
    options: twoFactorOptions,
    account: "phone_code",
    async start(app, browser) {
      await startSecondStep(browser)
      await expectOk(browser.run("issue_two_factor_verification_phone_code"))
      const phoneCode = app.lastCode("sendTwoFactorPhoneCode")
      return () => browser.run("verify_two_factor_verification_phone_code", { phoneCode })
    }
  },
  "an authenticator app as the second step": {
    options: twoFactorOptions,
    account: "totp",
    async start(_, browser, { totpKey }) {
      await startSecondStep(browser)
      const totp = getTOTP(totpKey)
      return () => browser.run("verify_two_factor_verification_totp", { totp })
    }
  },
  "a recovery code as the second step": {
    options: twoFactorOptions,
    account: "totp",
    async start(_, browser, { recoveryCodes }) {
      await startSecondStep(browser)
      const recoveryCode = recoveryCodes[0]!
      return () => browser.run("verify_two_factor_verification_recovery_code", { recoveryCode })
    }
  },
  "a password reset by email": {
    async start(app, browser) {
      await expectOk(browser.run("start_password_reset", { emailAddress }))
      const emailCode = app.lastCode("sendPasswordResetEmailCodeEmail")
      await expectOk(browser.run("verify_password_reset_email_code", { emailCode }))
      return () => browser.run("set_password_reset_new_password", { newPassword })
    }
  },
  "a password reset by text": {
    async start(app, browser) {
      await expectOk(browser.run("start_password_reset", { phoneNumber }))
      const phoneCode = app.lastCode("sendPasswordResetPhoneCode")
      await expectOk(browser.run("verify_password_reset_phone_code", { phoneCode }))
      return () => browser.run("set_password_reset_new_password", { newPassword })
    }
  },
  "account recovery": {
    options: recoveryOptions,
    account: "passkey-only",
    async start(app, browser, { recoveryCodes }) {
      const recoveryCode = recoveryCodes[0]!
      await expectOk(browser.run("start_account_recovery", { recoveryCode }))
      await registerAccountRecoveryPasskey(app, browser, createPasskey())
      return () => browser.run("set_account_recovery_passkey_name", { passkeyName })
    }
  }
}

interface Signup {
  info: Omit<SignupCompletedInfo, "request" | "userId">
  run: (app: TestApp, browser: Browser) => Promise<string>
}

const byEmail = { emailAddress, phoneNumber: null }
const byPhone = { emailAddress: null, phoneNumber }

const signups: Record<string, Signup> = {
  "an email address and password": {
    info: byEmail,
    async run(app, browser) {
      await verifySignupEmailAddress(app, browser, emailAddress)
      return await browser.run("set_signup_password", { password })
    }
  },
  "only an email address": {
    info: byEmail,
    async run(app, browser) {
      await verifySignupEmailAddress(app, browser, emailAddress)
      return await browser.run("complete_signup_without_passkey_registration")
    }
  },
  "an email address and passkey": {
    info: byEmail,
    async run(app, browser) {
      await verifySignupEmailAddress(app, browser, emailAddress)
      const values = await createSignupPasskeyCredential(app, browser)
      await expectOk(browser.run("set_signup_passkey_webauthn_credential", values))
      return await browser.run("set_signup_passkey_name", { passkeyName })
    }
  },
  "a phone number and password": {
    info: byPhone,
    async run(app, browser) {
      await verifySignupPhoneNumber(app, browser, phoneNumber)
      return await browser.run("set_signup_password", { password })
    }
  },
  "only a phone number": {
    info: byPhone,
    async run(app, browser) {
      await verifySignupPhoneNumber(app, browser, phoneNumber)
      return await browser.run("complete_signup_without_passkey_registration")
    }
  },
  "a phone number and passkey": {
    info: byPhone,
    async run(app, browser) {
      await verifySignupPhoneNumber(app, browser, phoneNumber)
      const values = await createSignupPasskeyCredential(app, browser)
      await expectOk(browser.run("set_signup_passkey_webauthn_credential", values))
      return await browser.run("set_signup_passkey_name", { passkeyName })
    }
  },
  OAuth: { info: byEmail, run: (app, browser) => signInWithOAuth(app, browser) },
  "OAuth with an unverified email address": {
    info: { emailAddress: null, phoneNumber: null },
    run: (app, browser) => signInWithOAuth(app, browser, { emailAddressVerified: false })
  },
  "OAuth without an email address": {
    info: { emailAddress: null, phoneNumber: null },
    run: (app, browser) => signInWithOAuth(app, browser, { emailAddress: null })
  }
}

const throwError = () => {
  throw new Error("the queue is down")
}

const reject = async () => throwError()

const rejectWithoutText = async () => {
  throw Object.create(null)
}

describe.each([
  ["SQLite", createSQLiteDatabase],
  ["D1", createDrizzleD1Database],
  ["Postgres", createDrizzlePostgresDatabase]
])("on %s", (_, createDatabase) => {
  test.each(Object.entries(signins))("signing in with %s", async (_, signin) => {
    const app = await createApp({ createDatabase, ...signin.options })
    const account = await createAccount(app, signin.account)
    const { userId } = account
    expect(app.events.map(({ callback }) => callback)).toEqual(["onSignup"])
    app.events.length = 0

    const browser = app.openVisitor()
    let finish = await signin.start(app, browser, account)
    expect(app.events).toEqual([])

    const cookies = [...browser.cookies.keys()]
    const emails = app.emails.length

    const tables = [
      "user",
      "session",
      "passkey",
      "oauth_account",
      ...(signin.options === undefined ? [] : ["recovery_code"]),
      ...(signin.options === twoFactorOptions ? ["two_factor"] : [])
    ]

    const rows = await getRows(app, tables)

    for (const [answer, errorCode] of [
      [false, "signin_not_allowed"],
      ["throws", "unexpected_error"]
    ] as const) {
      app.checkedUserIds.length = 0
      app.signin.answer = answer
      expect(await finish()).toBe(errorCode)
      expect(app.checkedUserIds).toEqual([userId])
      expect(await getRows(app, tables)).toEqual(rows)
      app.signin.answer = true

      if (signin.startsOver) {
        expect(browser.cookies.size).toBe(0)
        expect(await app.database.countOperations("oauth_signin")).toBe(0)
        finish = await signin.start(app, browser, account)
      } else {
        expect([...browser.cookies.keys()]).toEqual(cookies)
      }
    }

    expect(app.logs.at(-1)).toMatchObject({
      type: "action_internal_error",
      message: "failed to check if signin is allowed: Error: the suspensions are down"
    })

    expect(app.events).toEqual([])
    expect(app.emails).toHaveLength(emails)

    app.requests.length = 0
    await expectOk(finish())

    const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
    const info = { userId, sessionId: session.id, clientIPAddress }
    expect(app.events).toEqual([{ callback: "onSignin", info }])
    expect(app.requests).toHaveLength(2)
    expect(app.emails.length).toBeGreaterThan(emails)

    for (const request of app.requests) {
      expect(request).toBeInstanceOf(Request)
      expect(request.url.startsWith(`${origin}/api/auth/`)).toBe(true)
      expect(request.headers.get("X-Real-IP")).toBe(clientIPAddress)
      expect(request.bodyUsed).toBe(request.method === "POST")
    }

    if (!signin.repeatable) {
      expect(await finish()).not.toBe("ok")
      expect(app.events).toHaveLength(1)
    }
  })

  test.each(Object.entries(signups))("signing up with %s", async (_, { info, run }) => {
    const app = await createApp({ createDatabase })
    app.signin.answer = false
    const browser = app.openVisitor()
    await expectOk(run(app, browser))
    const userId = await getUserId(app, browser)
    expect(app.events).toEqual([{ callback: "onSignup", info: { userId, ...info } }])
    expect(app.checkedUserIds).toEqual([])
    expect(app.requests).toHaveLength(1)
    expect(app.requests[0]!.headers.get("X-Real-IP")).toBe(clientIPAddress)
  })

  test("requests at the same time finish something once", async () => {
    const app = await createApp({ createDatabase })
    const signupBrowser = app.openBrowser()
    await verifySignupEmailAddress(app, signupBrowser, emailAddress)

    const runTwice = async (run: () => Promise<string>) => {
      app.events.length = 0
      const results = await Promise.all([run(), run()])
      expect(results.filter((result) => result === "ok")).toHaveLength(1)
      return app.events.map(({ callback }) => callback)
    }

    expect(await runTwice(() => signupBrowser.run("set_signup_password", { password }))).toEqual([
      "onSignup"
    ])

    const browser = app.openBrowser()

    for (const name of ["an email code", "a password reset by email"]) {
      const finish = await signins[name]!.start(app, browser, {} as Account)
      expect(await runTwice(finish)).toEqual(["onSignin"])
    }

    await expectOk(browser.run("start_account_deletion"))
    await verifyIdentityWithEmailCode(app, browser)

    expect(await runTwice(() => browser.run("confirm_account_deletion"))).toEqual([
      "onAccountDeleted"
    ])
  })

  test.each([
    ["throws", throwError, "Error: the queue is down"],
    ["rejects", reject, "Error: the queue is down"],
    ["rejects with a string", () => Promise.reject("the queue is down"), "the queue is down"],
    ["rejects with undefined", () => Promise.reject(undefined), "undefined"],
    ["rejects with a value that has no text", rejectWithoutText, "unknown error"]
  ])("everything still succeeds when a callback %s", async (_, callback, message) => {
    const app = await createApp({
      createDatabase,
      onSignup: callback,
      onSignin: callback,
      onAccountDeleted: callback
    })

    const browser = app.openBrowser()
    await signUp(app, browser)
    expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
    await expectOk(browser.run("sign_in", { emailAddress, password }))
    expect(await signInWithOAuth(app, app.openBrowser())).toBe("ok")

    const resetBrowser = app.openBrowser()
    const reset = signins["a password reset by email"]!
    await expectOk((await reset.start(app, resetBrowser, {} as Account))())
    expect([...resetBrowser.cookies.keys()]).toEqual(["__Host-session_token"])

    expect(app.emails.map(({ type }) => type)).toEqual([
      "sendSignupEmailAddressVerificationCodeEmail",
      "sendSignedInNotificationEmail",
      "sendOAuthAccountConnectedNotificationEmail",
      "sendSignedInNotificationEmail",
      "sendPasswordResetEmailCodeEmail",
      "sendPasswordUpdatedEmail"
    ])

    await expectOk(resetBrowser.run("start_account_deletion"))
    await verifyIdentityWithEmailCode(app, resetBrowser)
    await expectOk(resetBrowser.run("confirm_account_deletion"))
    expect(resetBrowser.cookies.size).toBe(0)
    expect(await app.database.count("user")).toBe(0)

    expect(app.logs.map(({ action, message }) => [action, message])).toEqual([
      ["set_signup_password", `failed to call onSignup: ${message}`],
      ["sign_in", `failed to call onSignin: ${message}`],
      ["oauth_callback", `failed to call onSignin: ${message}`],
      ["set_password_reset_new_password", `failed to call onSignin: ${message}`],
      ["confirm_account_deletion", `failed to call onAccountDeleted: ${message}`]
    ])
  })

  test("a suspended user is signed out, kept out and can come back", async () => {
    const suspended = new Set<string>()

    const app = await createApp({
      createDatabase,
      allowSignin: ({ userId }) => !suspended.has(userId)
    })

    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    const other = { emailAddress: "other@example.com" }
    await signUp(app, app.openBrowser(), other)

    suspended.add(userId)
    expect(await getUserId(app, browser)).toBe(userId)
    await app.auth.deleteUserSessions(userId)
    await expect(getUserId(app, browser)).rejects.toThrow("invalid session token")

    expect(await browser.run("sign_in", { emailAddress, password })).toBe("signin_not_allowed")
    await expectOk(app.openBrowser().run("sign_in", { ...other, password }))

    suspended.delete(userId)
    await expectOk(browser.run("sign_in", { emailAddress, password }))
  })
})

test.each<[string, TestAppOptions["allowSignin"], string]>([
  ["left out", undefined, "ok"],
  ["true", true, "ok"],
  ["a function that returns true", () => true, "ok"],
  ["a function that resolves to true", async () => true, "ok"],
  ["false", false, "signin_not_allowed"],
  ["a function that returns false", () => false, "signin_not_allowed"],
  ["a function that resolves to false", async () => false, "signin_not_allowed"],
  ["a function that throws", throwError, "unexpected_error"],
  ["a function that rejects", reject, "unexpected_error"],
  ["a function that rejects with a value that has no text", rejectWithoutText, "unexpected_error"]
])("allowSignin as %s", async (_, allowSignin, expected) => {
  const app = await createApp({ allowSignin })
  await signUp(app, app.openBrowser())
  const browser = app.openBrowser()
  const result = await browser.sendAction("sign_in", { emailAddress, password })

  if (expected === "ok") {
    expect(result.ok).toBe(true)
  } else {
    expect(result).toEqual({ ok: false, requestId: expect.any(String), errorCode: expected })
    expect(browser.cookies.size).toBe(0)
  }

  expect(await signInWithOAuth(app, app.openBrowser())).toBe(expected)
  await expectOk(app.openBrowser().run("start_signup", { emailAddress: "new@example.com" }))
})

test("allowSignup and allowSignin close different things", async () => {
  const app = await createApp({ allowSignup: false })
  const visitor = app.openBrowser()
  expect(await visitor.run("start_signup", { emailAddress })).toBe("signup_not_allowed")
  expect(await signInWithOAuth(app, visitor)).toBe("signup_not_allowed")
  expect(app.checkedUserIds).toEqual([])
  expect(app.events).toEqual([])
})

test("failed attempts get the same errors as before", async () => {
  const app = await createApp({ rateLimit: "database" })
  await createAccount(app)
  app.signin.answer = false
  app.events.length = 0
  app.checkedUserIds.length = 0
  const browser = app.openBrowser()
  const wrong = { password: "wrong password" }
  expect(await browser.run("sign_in", { emailAddress, ...wrong })).toBe("incorrect_password")

  expect(await browser.run("sign_in", { emailAddress: "a@example.com", password })).toBe(
    "user_not_found"
  )

  await expectOk(browser.run("start_email_code_signin", { emailAddress }))

  expect(await browser.run("verify_email_code_signin_email_code", { emailCode: "AAAAAAAA" })).toBe(
    "incorrect_email_code"
  )

  await expectOk(browser.run("cancel_email_code_signin"))

  const unverified = { id: "2", emailAddressVerified: false }
  expect(await signInWithOAuth(app, browser, unverified)).toBe("email_address_already_used")
  expect(app.checkedUserIds).toEqual([])

  for (let index = 0; index < 4; index++) {
    expect(await browser.run("sign_in", { emailAddress, password })).toBe("signin_not_allowed")
  }

  expect(await browser.run("sign_in", { emailAddress, password })).toBe("rate_limited")
  expect(app.checkedUserIds).toHaveLength(4)
  expect(app.events).toEqual([])
})

test("a suspended account keeps its recovery codes", async () => {
  const app = await createApp({ ...recoveryOptions, ...twoFactorOptions })
  const { userId, recoveryCodes } = await createAccount(app, "totp")
  const recoveryCode = recoveryCodes[0]!
  const count = () => app.database.count("recovery_code")
  const browser = app.openBrowser()

  await expectOk(browser.run("start_password_reset", { emailAddress }))
  const emailCode = app.lastCode("sendPasswordResetEmailCodeEmail")

  expect(await browser.run("verify_password_reset_email_code", { emailCode })).toBe(
    "two_factor_required"
  )

  app.signin.answer = false

  expect(await browser.run("verify_two_factor_verification_recovery_code", { recoveryCode })).toBe(
    "signin_not_allowed"
  )

  expect(await app.openBrowser().run("sign_in", { emailAddress, password })).toBe(
    "signin_not_allowed"
  )

  expect(await app.database.countOperations("two_factor_verification")).toBe(1)
  await expectOk(browser.run("cancel_two_factor_verification"))
  await app.database.query(`UPDATE user SET passkey_only = TRUE WHERE id = '${userId}'`)

  expect(await browser.run("start_account_recovery", { recoveryCode })).toBe("signin_not_allowed")
  expect(await count()).toBe(10)
  expect(await app.database.countOperations("account_recovery")).toBe(0)

  app.signin.answer = true
  await expectOk(browser.run("start_account_recovery", { recoveryCode }))
  expect(await count()).toBe(9)
})

test("a password reset with a second step signs in once", async () => {
  const app = await createApp(twoFactorOptions)
  const { totpKey } = await createAccount(app, "totp")
  app.events.length = 0
  const browser = app.openBrowser()
  await expectOk(browser.run("start_password_reset", { emailAddress }))
  const emailCode = app.lastCode("sendPasswordResetEmailCodeEmail")

  expect(await browser.run("verify_password_reset_email_code", { emailCode })).toBe(
    "two_factor_required"
  )

  await expectOk(browser.run("verify_two_factor_verification_totp", { totp: getTOTP(totpKey) }))
  expect(app.events).toEqual([])
  await expectOk(browser.run("set_password_reset_new_password", { newPassword }))
  expect(app.events.map(({ callback }) => callback)).toEqual(["onSignin"])
})

test("nothing else calls them", async () => {
  const app = await createApp({ ...twoFactorOptions, ...recoveryOptions })
  const cancelled = app.openBrowser()
  await verifySignupEmailAddress(app, cancelled, emailAddress)
  await expectOk(cancelled.run("cancel_signup"))
  expect(app.events).toEqual([])

  const { browser, passkey, totpKey } = await createAccount(app, "totp")
  expect(app.events.map(({ callback }) => callback)).toEqual(["onSignup"])
  app.events.length = 0
  app.checkedUserIds.length = 0
  app.signin.answer = false

  await expectOk(browser.run("start_passkey_registration"))
  await verifyIdentityWithPasskey(app, browser, passkey)
  await expectOk(browser.run("start_password_update"))

  expect(await browser.run("verify_password_update_user_password", { password })).toBe(
    "two_factor_required"
  )

  await expectOk(browser.run("start_username_update"))
  await expectOk(browser.run("verify_identity_verification_user_password", { password }))

  await expectOk(browser.run("verify_identity_verification_totp", { totp: getTOTP(totpKey) }))

  await expectOk(browser.run("start_account_deletion"))
  await verifyIdentityWithPasskey(app, browser, passkey)
  await expectOk(browser.run("cancel_account_deletion"))
  await expectOk(browser.run("start_account_deletion"))
  expect(await browser.run("confirm_account_deletion")).toBe("identity_not_verified")

  advanceTime(2 * hour)
  const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
  expect(session.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6.9 * 24 * hour)

  expect(await browser.run("confirm_account_deletion")).toBe(
    "invalid_account_deletion_session_token"
  )

  await expectOk(browser.run("sign_out"))

  expect(app.checkedUserIds).toEqual([])
  expect(app.events).toEqual([])
})

test("onAccountDeleted gets the user ID", async () => {
  const app = await createApp()
  const browser = app.openVisitor()
  const userId = await signUp(app, browser)
  app.events.length = 0
  app.requests.length = 0
  await expectOk(browser.run("start_account_deletion"))
  await verifyIdentityWithEmailCode(app, browser)
  await expectOk(browser.run("confirm_account_deletion"))
  expect(app.events).toEqual([{ callback: "onAccountDeleted", info: { userId } }])
  expect(app.requests).toHaveLength(1)
  expect(app.requests[0]!.headers.get("X-Real-IP")).toBe(clientIPAddress)
})

test("they run after the change is saved, and the response waits for them", async () => {
  const counts: [string, number][] = []

  const count = (callback: string) => async () => {
    await new Promise((resolve) => setTimeout(resolve, 10))
    counts.push([callback, await app.database.count("session")])
  }

  const app: TestApp = await createApp({
    onSignup: count("onSignup"),
    onSignin: count("onSignin"),
    onAccountDeleted: count("onAccountDeleted")
  })

  const browser = app.openBrowser()
  await signUp(app, browser)
  expect(counts).toEqual([["onSignup", 1]])
  await expectOk(browser.run("sign_in", { emailAddress, password }))
  expect(counts.at(-1)).toEqual(["onSignin", 2])
  await expectOk(browser.run("start_account_deletion"))
  await verifyIdentityWithEmailCode(app, browser)
  await expectOk(browser.run("confirm_account_deletion"))
  expect(counts.at(-1)).toEqual(["onAccountDeleted", 0])
})

test("they don't depend on logging", async () => {
  const app = await createApp({
    logs: { internalError: false, requestEvent: false, actionResult: false, backgroundJob: false },
    onSignup: throwError
  })

  await signUp(app, app.openBrowser())
  await expectOk(app.openBrowser().run("sign_in", { emailAddress, password }))
  expect(app.events.map(({ callback }) => callback)).toEqual(["onSignin"])
  expect(app.logs).toEqual([])
})

test("each works on its own, without access to the server", async () => {
  const receivers: unknown[] = []

  function onSignin(this: unknown) {
    receivers.push(this)
  }

  const app = await createTestApp({ onSignin })
  apps.push(app)
  await signUp(app, app.openBrowser())
  await expectOk(app.openBrowser().run("sign_in", { emailAddress, password }))
  expect(receivers).toEqual([undefined])
})

test("a method that is off doesn't ask", async () => {
  const app = await createApp({ methods: ["signinCode"], disabledMethods: ["password", "passkey"] })
  await signUp(app, app.openBrowser(), { password: null })
  const browser = app.openBrowser()
  await expect(browser.run("sign_in", { emailAddress, password })).rejects.toThrow()
  expect(app.checkedUserIds).toEqual([])
  const finish = await signins["an email code"]!.start(app, browser, {} as Account)
  app.signin.answer = false
  expect(await finish()).toBe("signin_not_allowed")
})

test("has types", () => {
  const check = (database: AuthDatabase, callbacks: Partial<AuthOptions>) => {
    const send = async () => {}

    const options = {
      database,
      emailAddress: {
        sendCode: send
      },
      signinCode: { emailAddress: true }
    }

    createAuth({ ...options, allowSignin: callbacks.allowSignin, onSignin: callbacks.onSignin })
    createAuth({ ...options, allowSignin: false })

    createAuth({
      ...options,
      allowSignin: (info) => {
        expectTypeOf(info).toEqualTypeOf<SigninInfo>()
        return true
      },
      onSignup: (info) => {
        expectTypeOf(info).toEqualTypeOf<SignupCompletedInfo>()
      },
      onSignin: async (info) => {
        expectTypeOf(info).toEqualTypeOf<SigninCompletedInfo>()
      },
      onAccountDeleted: async ({ userId, request }) => {
        expectTypeOf(userId).toEqualTypeOf<string>()
        expectTypeOf(request).toEqualTypeOf<Request>()
      }
    })

    // @ts-expect-error has to return a boolean
    createAuth({ ...options, allowSignin: ({ userId }) => userId })
    // @ts-expect-error has to be a function
    createAuth({ ...options, onSignin: true })
  }

  expect(check).toBeTypeOf("function")

  expectTypeOf<"signin_not_allowed">().toExtend<OAuthCallbackErrorCode>()
  expectTypeOf<"signin_not_allowed">().toExtend<ActionErrorCode<"sign_in">>()
  expectTypeOf<"signin_not_allowed">().not.toExtend<ActionErrorCode<"start_signup">>()
  expectTypeOf<"signin_not_allowed">().not.toExtend<ActionErrorCode<"start_email_code_signin">>()
})

test("only a function in an option gets it as this, and can't change it", async () => {
  const seen: Record<string, any> = {}

  const see = <Result>(name: string, result: Result) =>
    function (this: any): Result {
      seen[name] = this
      return result
    }

  // All of them would otherwise see what the server keeps for a request.
  const functions = {
    allowSignup: see("allowSignup", true),
    allowSignin: see("allowSignin", true),
    onSignup: see("onSignup", undefined),
    onSignin: see("onSignin", undefined),
    onAccountDeleted: see("onAccountDeleted", undefined),
    setCookie: see("setCookie", undefined),
    rateLimit: see("rateLimit", true)
  }

  const app = await createTestApp({
    session: { expiresIn: 60, updateAge: 1 },
    changeOptions: (options) =>
      ({
        ...options,
        ...functions,
        password: { reset: false, validate: see("validate", true) }
      }) as AuthOptions
  })

  apps.push(app)
  const browser = app.openBrowser()
  await signUp(app, browser)
  await expectOk(app.openBrowser().run("sign_in", { emailAddress, password }))
  advanceTime(2000)
  await app.auth.validateRequestSessionToken(browser.openPage())
  await expectOk(browser.run("start_account_deletion"))
  await verifyIdentityWithEmailCode(app, browser)
  await expectOk(browser.run("confirm_account_deletion"))

  const { validate, ...others } = seen

  expect(others).toEqual(
    Object.fromEntries(Object.keys(functions).map((name) => [name, undefined]))
  )

  expect(Object.keys(others)).toHaveLength(Object.keys(functions).length)
  expect(validate).toEqual({ reset: false, validate: expect.any(Function) })
  expect(() => (validate.reset = true)).toThrow(TypeError)
})
