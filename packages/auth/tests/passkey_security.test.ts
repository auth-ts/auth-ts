import { afterAll, beforeAll, describe, expect, test, vi } from "vitest"
import { type DatabaseAdapter, DatabaseConstraintError } from "../src/adapters"
import { encodeId } from "../src/session_token"
import {
  advanceTime,
  applyResponse,
  type Browser,
  copyBrowser,
  createAccountRecoveryPasskeyCredential,
  createPasskeyRegistrationCredential,
  createPasskeySigninAttempt,
  createSignupPasskeyCredential,
  createTestApp,
  expectOk,
  generateRecoveryCodes,
  getUserId,
  registerAccountRecoveryPasskey,
  registerPasskey,
  signInWithPasskey,
  signUp,
  type TestApp,
  updatePasskeyOnly,
  verifyIdentityWithEmailCode,
  verifySignupEmailAddress
} from "./helpers/app"
import { createD1Database } from "./helpers/d1"
import {
  type CreateTestDatabase,
  createDrizzlePostgresDatabase,
  createSQLiteDatabase
} from "./helpers/databases"
import { createDocumentDatabase } from "./helpers/document_database"
import {
  createMongoDatabase,
  type MongoServer,
  startMongo,
  startMongoTimeout
} from "./helpers/mongo_database"
import { toNamedId } from "./helpers/named_ids"
import {
  createPasskey,
  type CredentialOptions,
  type PasskeyCredential,
  type SignatureOptions,
  type TestPasskey
} from "./helpers/passkey"

// From the passkey audit of USENIX Security 2026. Each of these was accepted before.
const emailAddress = "user@example.com"
const otherEmailAddress = "other@example.com"
const signatureAction = "verify_identity_verification_passkey_webauthn_signature"
const cookiePrefix = "__Host-passkey_signin_attempt_token_"

let mongo: MongoServer | null = null

beforeAll(async () => {
  mongo = await startMongo()
}, startMongoTimeout)

afterAll(async () => {
  await mongo?.stop()
})

const databases: [string, CreateTestDatabase][] = [
  ["SQLite", createSQLiteDatabase],
  ["D1", createD1Database],
  ["Postgres", createDrizzlePostgresDatabase],
  ["documents", createDocumentDatabase],
  ["MongoDB", ({ id }) => createMongoDatabase(mongo!, id)]
]

const createApp = (createDatabase?: CreateTestDatabase) =>
  createTestApp({ allowPasskeyOnly: true, rateLimit: false, createDatabase })

// Every way to add a passkey, up to where the browser makes it.
interface Registration {
  browser: Browser
  createCredential(passkey: TestPasskey, options?: CredentialOptions): Promise<PasskeyCredential>
  setCredential(credential: PasskeyCredential): Promise<string>
  complete(): Promise<string>
}

const registrations: [string, (app: TestApp) => Promise<Registration>][] = [
  [
    "a sign-up",
    async (app) => {
      const browser = app.openBrowser()
      await verifySignupEmailAddress(app, browser, otherEmailAddress)

      return {
        browser,
        createCredential: (passkey, options) =>
          createSignupPasskeyCredential(app, browser, passkey, options),
        setCredential: (credential) =>
          browser.run("set_signup_passkey_webauthn_credential", credential),
        complete: () => browser.run("set_signup_passkey_name", { passkeyName: "Copy" })
      }
    }
  ],
  [
    "a signed-in user",
    async (app) => {
      const browser = app.openBrowser()
      await signUp(app, browser, { emailAddress: otherEmailAddress })
      await expectOk(browser.run("start_passkey_registration"))
      await verifyIdentityWithEmailCode(app, browser)

      return {
        browser,
        createCredential: (passkey, options) =>
          createPasskeyRegistrationCredential(app, browser, passkey, options),
        setCredential: (credential) =>
          browser.run("set_passkey_registration_passkey_webauthn_credential", credential),
        complete: () =>
          browser.run("set_passkey_registration_passkey_name", { passkeyName: "Copy" })
      }
    }
  ],
  [
    "an account recovery",
    async (app) => {
      const { browser } = await startAccountRecovery(app)

      return {
        browser,
        createCredential: (passkey, options) =>
          createAccountRecoveryPasskeyCredential(app, browser, passkey, options),
        setCredential: (credential) =>
          browser.run("set_account_recovery_passkey_webauthn_credential", credential),
        complete: () => browser.run("set_account_recovery_passkey_name", { passkeyName: "Copy" })
      }
    }
  ]
]

async function startAccountRecovery(app: TestApp) {
  const owner = app.openBrowser()
  const passkey = createPasskey()
  const userId = await signUp(app, owner, { emailAddress: otherEmailAddress, passkey })
  const [recoveryCode] = await generateRecoveryCodes(app, owner, passkey)
  await updatePasskeyOnly(app, owner, passkey, true)
  const browser = app.openBrowser()
  await expectOk(browser.run("start_account_recovery", { recoveryCode: recoveryCode! }))
  return { browser, passkey, userId }
}

async function verifyAccountRecoveryPasskey(
  app: TestApp,
  browser: Browser,
  passkey: TestPasskey,
  options?: SignatureOptions
): Promise<string> {
  const { accountRecoverySession } = await app.auth.validateRequestAccountRecoverySessionToken(
    browser.openPage()
  )

  const { webauthnCredentialId: _, ...signature } = passkey.sign(
    accountRecoverySession.passkeyVerificationChallenge,
    options
  )

  return await browser.run("verify_account_recovery_passkey_webauthn_signature", signature)
}

/** Registers a passkey to a new user, whose authenticator returns these options. */
async function signUpWith(
  app: TestApp,
  options: CredentialOptions
): Promise<{ browser: Browser; passkey: TestPasskey; userId: string }> {
  const browser = app.openBrowser()
  const passkey = createPasskey()
  await verifySignupEmailAddress(app, browser, emailAddress)

  await expectOk(
    browser.run(
      "set_signup_passkey_webauthn_credential",
      await createSignupPasskeyCredential(app, browser, passkey, options)
    )
  )

  await expectOk(browser.run("set_signup_passkey_name", { passkeyName: "Laptop" }))
  return { browser, passkey, userId: await getUserId(app, browser) }
}

// getUserPasskeys leaves these out.
async function getSavedCredential(app: TestApp, userId: string) {
  return (await app.database.database.findOne("passkey", {
    where: { userId },
    select: ["cosePublicKey", "backupEligible", "signCount"]
  }))!
}

const getSignCount = async (app: TestApp, userId: string) =>
  (await getSavedCredential(app, userId)).signCount

const signIn = (app: TestApp, passkey: TestPasskey, options?: SignatureOptions) =>
  signInWithPasskey(app, app.openBrowser(), passkey, options)

// Each of these checks a signature and what it says about the passkey.
const verifications: [
  string,
  (
    app: TestApp,
    browser: Browser,
    passkey: TestPasskey,
    options: SignatureOptions
  ) => Promise<string>
][] = [
  ["a sign-in", (app, _, passkey, options) => signIn(app, passkey, options)],
  [
    "an identity check",
    async (app, browser, passkey, options) => {
      await expectOk(browser.run("start_account_deletion"))

      const { identityVerificationSession } =
        await app.auth.validateRequestIdentityVerificationSessionToken(browser.openPage())

      return await browser.run(
        signatureAction,
        passkey.sign(identityVerificationSession.passkeyVerificationChallenge!, options)
      )
    }
  ]
]

describe.each(databases)("the key of another passkey on %s", (_, createDatabase) => {
  test.each(registrations)("can't be registered again by %s", async (_, start) => {
    const app = await createApp(createDatabase)
    const passkey = createPasskey()
    const userId = await signUp(app, app.openBrowser(), { passkey })
    const { createCredential, setCredential, complete, browser } = await start(app)
    const copy = createPasskey({ key: passkey.key })
    expect(copy.credentialId).not.toBe(passkey.credentialId)

    expect(await setCredential(await createCredential(copy))).toBe(
      "webauthn_credential_id_already_used"
    )

    expect(await complete()).not.toBe("ok")
    expect(await signIn(app, copy)).toBe("passkey_not_found")

    // Another one still works, and so does the first passkey.
    expect(await setCredential(await createCredential(createPasskey()))).toBe("ok")
    const visitor = app.openBrowser()
    expect(await signInWithPasskey(app, visitor, passkey)).toBe("ok")
    expect(await getUserId(app, visitor)).toBe(userId)
    expect(browser.cookies.size).toBeGreaterThan(0)
    await app.database.close()
  })

  // Both were free when they were checked, so only the index of the table notices it.
  test.each(registrations)("can't be saved if it was free before, by %s", async (_, start) => {
    const app = await createApp(createDatabase)
    const { createCredential, setCredential, complete, browser } = await start(app)
    const copy = createPasskey()
    await expectOk(setCredential(await createCredential(copy)))

    if (browser.cookies.has("__Host-account_recovery_session_token")) {
      await expectOk(verifyAccountRecoveryPasskey(app, browser, copy))
    }

    const passkey = createPasskey({ key: copy.key })
    const userId = await signUp(app, app.openBrowser(), { passkey })
    app.logs.length = 0
    expect(["conflict", "webauthn_credential_id_already_used"]).toContain(await complete())
    expect(app.logs.map(({ type }) => type)).not.toContain("action_internal_error")
    expect(await signIn(app, copy)).toBe("passkey_not_found")
    expect(await signIn(app, passkey)).toBe("ok")
    expect(await app.auth.getUserPasskeyCount(userId)).toBe(1)
    await app.database.close()
  })

  test("can't be saved by the database", async () => {
    const app = await createApp(createDatabase)
    const passkey = createPasskey()
    const userId = await signUp(app, app.openBrowser(), { passkey })
    const saved = await getSavedCredential(app, userId)
    const { database, ids } = app.database
    await app.database.acceptOwnIds()

    const insert = (cosePublicKey: Uint8Array, id: string) =>
      database.transaction([
        {
          insert: "passkey",
          values: {
            id: toNamedId(id, ids.passkey.storage),
            userId,
            webauthnCredentialId: new TextEncoder().encode(id),
            webauthnAuthenticatorId: new Uint8Array(16),
            cosePublicKey,
            backupEligible: false,
            signCount: 0,
            name: "Copy",
            createdAt: new Date()
          }
        }
      ])

    await expect(insert(saved.cosePublicKey, "copy")).rejects.toThrow(DatabaseConstraintError)
    await insert(new Uint8Array([1]), "other")
    await app.database.close()
  })
})

test("a user can't add the key of their own passkey again", async () => {
  const app = await createApp()
  const browser = app.openBrowser()
  const passkey = createPasskey()
  const userId = await signUp(app, browser, { passkey })
  await expectOk(browser.run("start_passkey_registration"))
  await verifyIdentityWithEmailCode(app, browser)

  expect(
    await browser.run(
      "set_passkey_registration_passkey_webauthn_credential",
      await createPasskeyRegistrationCredential(app, browser, createPasskey({ key: passkey.key }))
    )
  ).toBe("webauthn_credential_id_already_used")

  expect(await app.auth.getUserPasskeyCount(userId)).toBe(1)
})

describe("a page in a frame of another site", () => {
  // Some browsers leave out crossOrigin or say false. Any topOrigin means that there is a frame.
  const clients: Record<string, unknown>[] = [
    { topOrigin: "https://evil.com" },
    { topOrigin: "https://example.com" },
    { topOrigin: "" },
    { topOrigin: null },
    { topOrigin: 1 },
    { topOrigin: ["https://evil.com"] },
    { topOrigin: "https://evil.com", crossOrigin: undefined },
    { topOrigin: "https://evil.com", crossOrigin: true },
    { crossOrigin: true }
  ]

  test.each(registrations)("can't register a passkey for %s", async (_, start) => {
    const app = await createApp()
    const { createCredential, setCredential } = await start(app)
    const passkey = createPasskey()

    for (const clientData of clients) {
      expect(
        await setCredential(await createCredential(passkey, { clientData })),
        JSON.stringify(clientData)
      ).toBe("invalid_webauthn_client_data_json")
    }

    await expectOk(setCredential(await createCredential(passkey)))
  })

  test.each(verifications)("can't use one for %s", async (_, verify) => {
    const app = await createApp()
    const { browser, passkey } = await signUpWith(app, {})

    for (const clientData of clients) {
      expect(await verify(app, browser, passkey, { clientData }), JSON.stringify(clientData)).toBe(
        "invalid_webauthn_client_data_json"
      )
    }

    expect(await verify(app, browser, passkey, {})).toBe("ok")
  })

  test("can't use one for an account recovery", async () => {
    const app = await createApp()
    const { browser } = await startAccountRecovery(app)
    const passkey = createPasskey()

    await expectOk(
      browser.run(
        "set_account_recovery_passkey_webauthn_credential",
        await createAccountRecoveryPasskeyCredential(app, browser, passkey)
      )
    )

    for (const clientData of clients) {
      expect(await verifyAccountRecoveryPasskey(app, browser, passkey, { clientData })).toBe(
        "invalid_webauthn_client_data_json"
      )
    }

    expect(await verifyAccountRecoveryPasskey(app, browser, passkey)).toBe("ok")
  })
})

test.each(verifications)("%s says which part of the signed data is wrong", async (_, verify) => {
  const app = await createApp()
  const { browser, passkey } = await signUpWith(app, {})

  for (const clientData of [
    { type: "webauthn.create" },
    { origin: "https://evil.com" },
    { challenge: "AAAA" }
  ]) {
    expect(await verify(app, browser, passkey, { clientData })).toBe(
      "invalid_webauthn_client_data_json"
    )
  }

  expect(await verify(app, browser, passkey, { relyingPartyId: "evil.com" })).toBe(
    "invalid_webauthn_authenticator_data"
  )
})

describe("a passkey sign-in belongs to the browser that started it", () => {
  const getAttemptCookies = (browser: Browser) =>
    [...browser.cookies.keys()].filter((name) => name.startsWith(cookiePrefix))

  const verify = (
    browser: Browser,
    passkey: TestPasskey,
    { id, challenge }: { id: string; challenge: Uint8Array }
  ) =>
    browser.run("verify_passkey_signin_webauthn_signature", {
      passkeySigninAttemptId: id,
      ...passkey.sign(challenge)
    })

  test("another browser can't finish or cancel it", async () => {
    const app = await createApp()
    const passkey = createPasskey()
    await signUp(app, app.openBrowser(), { passkey })
    const attacker = app.openBrowser()
    const attempt = await createPasskeySigninAttempt(app, attacker)
    const victim = app.openBrowser()
    // One of its own doesn't help.
    const own = await createPasskeySigninAttempt(app, victim)
    const cookies = new Map(victim.cookies)
    expect(await verify(victim, passkey, attempt)).toBe("passkey_signin_attempt_not_found")

    expect(await victim.run("cancel_passkey_signin", { passkeySigninAttemptId: attempt.id })).toBe(
      "passkey_signin_attempt_not_found"
    )

    expect(victim.cookies).toEqual(cookies)
    expect(await verify(attacker, passkey, attempt)).toBe("ok")
    expect(await verify(victim, passkey, own)).toBe("ok")
  })

  test("an ID that someone can guess isn't enough, and neither is another secret", async () => {
    let count = 0

    const app = await createTestApp({
      id: { verification: () => String((count += 1)) },
      rateLimit: false
    })

    const passkey = createPasskey()
    await signUp(app, app.openBrowser(), { passkey })
    const browser = app.openBrowser()
    const attempt = await createPasskeySigninAttempt(app, browser)
    const token = browser.cookies.get(cookiePrefix + encodeId(attempt.id))!
    const [id, secret, time] = token.split(".")
    expect(id).toBe(attempt.id)
    expect(time).toBe(String(attempt.createdAt.getTime()))
    const visitor = app.openBrowser()
    const own = await createPasskeySigninAttempt(app, visitor)
    const [, ownSecret] = visitor.cookies.get(cookiePrefix + encodeId(own.id))!.split(".")

    for (const value of [
      undefined,
      "",
      attempt.id,
      `${attempt.id}.${time}`,
      `${attempt.id}..${time}`,
      `${attempt.id}.a.${time}`,
      `${attempt.id}.${ownSecret}.${time}`,
      `${own.id}.${ownSecret}.${time}`,
      `${own.id}.${secret}.${time}`,
      // Without the time.
      `${attempt.id}.${secret}`
    ]) {
      if (value !== undefined) {
        visitor.cookies.set(cookiePrefix + encodeId(attempt.id), value)
      }

      expect(await verify(visitor, passkey, attempt), value).toBe(
        "passkey_signin_attempt_not_found"
      )
    }

    // The secret only goes to the browser that started it, in a cookie.
    expect(JSON.stringify([attempt, app.logs])).not.toContain(secret)

    const { secretHash } = (await app.database.database.findOne("verification", {
      where: { id: attempt.id },
      select: ["secretHash"]
    }))!

    expect(Buffer.from(secretHash!).toString("base64")).not.toBe(secret)
    expect(await verify(browser, passkey, attempt)).toBe("ok")
  })

  // Browsers show passkeys in the autofill of every open sign-in page.
  test("each tab can finish its own", async () => {
    const app = await createApp()
    const passkey = createPasskey()
    await signUp(app, app.openBrowser(), { passkey })
    const browser = app.openBrowser()
    const start = await browser.sendAction("start_passkey_signin")
    const second = await createPasskeySigninAttempt(app, browser)
    const third = await createPasskeySigninAttempt(app, browser)
    expect(getAttemptCookies(browser)).toHaveLength(3)

    if (!start.ok) {
      throw new Error(start.errorCode)
    }

    const first = {
      id: start.values.passkeySigninAttemptId,
      challenge: Buffer.from(start.values.webauthnChallenge, "base64")
    }

    // The challenge of one doesn't work for another.
    expect(await verify(browser, passkey, { ...first, challenge: second.challenge })).toBe(
      "invalid_webauthn_client_data_json"
    )

    expect(await verify(browser, passkey, second)).toBe("ok")
    expect(await verify(browser, passkey, second)).toBe("passkey_signin_attempt_not_found")
    expect(getAttemptCookies(browser)).toHaveLength(2)
    await expectOk(browser.run("cancel_passkey_signin", { passkeySigninAttemptId: third.id }))
    expect(await verify(browser, passkey, first)).toBe("ok")
    expect(getAttemptCookies(browser)).toEqual([])
  })

  test("the cookie can't be read by the page, lasts an hour and is deleted when it's over", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    const result = await browser.sendAction("start_passkey_signin")

    if (!result.ok) {
      throw new Error(result.errorCode)
    }

    const { passkeySigninAttemptId } = result.values
    expect(Object.keys(result.values)).toEqual(["passkeySigninAttemptId", "webauthnChallenge"])
    const [cookie, ...others] = browser.setCookies
    expect(others).toEqual([])
    const [pair, ...attributes] = cookie!.split("; ")
    expect(pair).toMatch(new RegExp(`^${cookiePrefix}${encodeId(passkeySigninAttemptId)}=`))

    expect(attributes.toSorted()).toEqual([
      "HttpOnly",
      "Max-Age=3600",
      "Path=/",
      "SameSite=Lax",
      "Secure"
    ])

    const copy = copyBrowser(app, browser)
    await expectOk(browser.run("cancel_passkey_signin", { passkeySigninAttemptId }))
    expect(browser.cookies.size).toBe(0)

    // The cookie of one that is over is deleted when it's used.
    expect(await copy.run("cancel_passkey_signin", { passkeySigninAttemptId })).toBe(
      "passkey_signin_attempt_not_found"
    )

    expect(copy.cookies.size).toBe(0)
  })

  const getAttemptCookieName = ({ id }: { id: string }) => cookiePrefix + encodeId(id)

  // Pages and actions both start them.
  async function startAttempt(app: TestApp, browser: Browser, onServer: boolean) {
    if (onServer) {
      return await createPasskeySigninAttempt(app, browser)
    }

    const result = await browser.sendAction("start_passkey_signin")

    if (!result.ok) {
      throw new Error(result.errorCode)
    }

    return {
      id: result.values.passkeySigninAttemptId,
      challenge: Buffer.from(result.values.webauthnChallenge, "base64")
    }
  }

  function sortCookies(browser: Browser, compare: (a: string, b: string) => number) {
    const cookies = [...browser.cookies].sort(([a], [b]) => compare(a, b))
    browser.cookies.clear()
    cookies.forEach(([name, value]) => browser.cookies.set(name, value))
  }

  function reverseCookies(browser: Browser) {
    const time = (name: string) => Number(browser.cookies.get(name)!.split(".")[2])
    sortCookies(browser, (a, b) => time(b) - time(a))
  }

  // Browsers can send cookies in any order.
  test.each<[string, (browser: Browser) => void]>([
    ["the oldest first", () => {}],
    ["the newest first", reverseCookies],
    ["by name", (browser) => sortCookies(browser, (a, b) => (a < b ? -1 : 1))],
    ["by name, backwards", (browser) => sortCookies(browser, (a, b) => (a < b ? 1 : -1))]
  ])("a browser that sends %s keeps the ten newest", async (_, sort) => {
    const app = await createApp()
    const passkey = createPasskey()
    await signUp(app, app.openBrowser(), { passkey })
    const browser = app.openBrowser()
    const attempts: Awaited<ReturnType<typeof startAttempt>>[] = []

    for (let index = 0; index < 14; index++) {
      advanceTime(1)
      attempts.push(await startAttempt(app, browser, index % 2 === 0))

      expect(getAttemptCookies(browser).toSorted()).toEqual(
        attempts.slice(-10).map(getAttemptCookieName).toSorted()
      )

      sort(browser)
    }

    expect(await verify(browser, passkey, attempts[3]!)).toBe("passkey_signin_attempt_not_found")
    expect(await verify(browser, passkey, attempts[4]!)).toBe("ok")
    expect(await verify(browser, passkey, attempts[13]!)).toBe("ok")
  })

  test("a cookie without a time is the first to go", async () => {
    const app = await createApp()
    const browser = app.openBrowser()

    for (let index = 0; index < 9; index++) {
      await createPasskeySigninAttempt(app, browser)
    }

    browser.cookies.set(`${cookiePrefix}zzz`, "broken")
    await createPasskeySigninAttempt(app, browser)
    expect(getAttemptCookies(browser)).toHaveLength(10)
    expect(browser.cookies.has(`${cookiePrefix}zzz`)).toBe(false)
  })

  test("attempts from the same millisecond are deleted in one order", async () => {
    const app = await createApp()
    const browser = app.openBrowser()
    advanceTime(0)

    for (let index = 0; index < 10; index++) {
      await createPasskeySigninAttempt(app, browser)
    }

    const names = getAttemptCookies(browser)
    const other = copyBrowser(app, browser)
    sortCookies(browser, (a, b) => (a < b ? -1 : 1))
    sortCookies(other, (a, b) => (a < b ? 1 : -1))

    const kept = await Promise.all(
      [browser, other].map(async (browser) => {
        const attempt = await createPasskeySigninAttempt(app, browser)
        expect(browser.cookies.has(getAttemptCookieName(attempt))).toBe(true)
        return names.filter((name) => browser.cookies.has(name)).toSorted()
      })
    )

    expect(kept[0]).toHaveLength(9)
    expect(kept[0]).toEqual(kept[1])
  })

  // None of them has the cookies of the others in its request yet.
  test("attempts that start at once can go over ten until the next one", async () => {
    const app = await createApp()
    const passkey = createPasskey()
    await signUp(app, app.openBrowser(), { passkey })
    const browser = app.openBrowser()
    const attempts = []

    for (let index = 0; index < 10; index++) {
      attempts.push(await createPasskeySigninAttempt(app, browser))
      advanceTime(1)
    }

    const tabs = [1, 2, 3].map(() => copyBrowser(app, browser))

    const started = await Promise.all(tabs.map((tab, index) => startAttempt(app, tab, index === 0)))

    tabs.forEach((tab) => applyResponse(browser, tab))

    expect(getAttemptCookies(browser).toSorted()).toEqual(
      [...attempts.slice(1), ...started].map(getAttemptCookieName).toSorted()
    )

    advanceTime(1)
    const last = await createPasskeySigninAttempt(app, browser)

    expect(getAttemptCookies(browser).toSorted()).toEqual(
      [...attempts.slice(4), ...started, last].map(getAttemptCookieName).toSorted()
    )

    for (const attempt of [...started, last]) {
      expect(await verify(browser, passkey, attempt)).toBe("ok")
    }
  })

  test("the user handle has to be there and be the user's", async () => {
    const app = await createApp()
    const passkey = createPasskey()
    await signUp(app, app.openBrowser(), { passkey })
    const browser = app.openBrowser()
    const { id, challenge } = await createPasskeySigninAttempt(app, browser)
    const values = { passkeySigninAttemptId: id, ...passkey.sign(challenge) }
    const action = "verify_passkey_signin_webauthn_signature"
    const { webauthnUserHandle: _, ...withoutHandle } = values
    await expect(browser.run(action, withoutHandle as never)).rejects.toThrow("400")

    for (const handle of ["", "b3RoZXI="]) {
      expect(await browser.run(action, { ...values, webauthnUserHandle: handle })).toBe(
        "passkey_not_found"
      )
    }

    expect(await browser.run(action, values)).toBe("ok")
  })
})

describe.each(databases)("the counter of a passkey on %s", (_, createDatabase) => {
  test.each(verifications)("has to go up for %s", async (_, verify) => {
    const app = await createApp(createDatabase)
    const { browser, passkey, userId } = await signUpWith(app, { signCount: 5 })
    expect(await getSignCount(app, userId)).toBe(5)

    // The same one, one from before, and one that stopped counting.
    for (const signCount of [5, 4, 1, 0]) {
      expect(await verify(app, browser, passkey, { signCount }), String(signCount)).toBe(
        "invalid_webauthn_authenticator_data"
      )
    }

    expect(await getSignCount(app, userId)).toBe(5)
    expect(await verify(app, browser, passkey, { signCount: 6 })).toBe("ok")
    expect(await getSignCount(app, userId)).toBe(6)

    expect(await verify(app, browser, passkey, { signCount: 6 })).toBe(
      "invalid_webauthn_authenticator_data"
    )

    // It can skip some, up to the largest one there is.
    expect(await verify(app, browser, passkey, { signCount: 0xffffffff })).toBe("ok")
    expect(await getSignCount(app, userId)).toBe(0xffffffff)
    await app.database.close()
  })

  test.each(verifications)("can stay at 0 for %s", async (_, verify) => {
    const app = await createApp(createDatabase)
    const { browser, passkey, userId } = await signUpWith(app, { signCount: 0 })
    expect(await verify(app, browser, passkey, { signCount: 0 })).toBe("ok")
    expect(await verify(app, browser, passkey, { signCount: 0 })).toBe("ok")

    // From here on it counts.
    expect(await verify(app, browser, passkey, { signCount: 1 })).toBe("ok")
    expect(await getSignCount(app, userId)).toBe(1)

    expect(await verify(app, browser, passkey, { signCount: 0 })).toBe(
      "invalid_webauthn_authenticator_data"
    )

    await app.database.close()
  })

  // The two that don't count can be too late, but the other one never is.
  test("isn't set back by a request that doesn't count", async () => {
    const app = await createApp(createDatabase)
    const { passkey, userId } = await signUpWith(app, { signCount: 0 })

    const signins = await Promise.all(
      [0, 0, 1].map(async (signCount) => {
        const visitor = app.openBrowser()
        const { id, challenge } = await createPasskeySigninAttempt(app, visitor)
        const signature = passkey.sign(challenge, { signCount })
        return { visitor, values: { passkeySigninAttemptId: id, ...signature } }
      })
    )

    const results = await Promise.all(
      signins.map(({ visitor, values }) =>
        visitor.run("verify_passkey_signin_webauthn_signature", values)
      )
    )

    expect(results[2]).toBe("ok")

    for (const result of results.slice(0, 2)) {
      expect(["ok", "conflict", "invalid_webauthn_authenticator_data"]).toContain(result)
    }

    expect(await getSignCount(app, userId)).toBe(1)
    expect(await signIn(app, passkey, { signCount: 0 })).toBe("invalid_webauthn_authenticator_data")
    await app.database.close()
  })

  // It's read before the transaction, so only the database can notice this.
  test.each(verifications)(
    "can't be 0 if it changed after it was read, for %s",
    async (_, verify) => {
      const app = await createApp(createDatabase)
      const { browser, passkey, userId } = await signUpWith(app, { signCount: 0 })
      const database = app.database.database as DatabaseAdapter
      const transaction = database.transaction.bind(database)

      database.transaction = async (steps) => {
        if (
          steps.some((step) => "when" in step && JSON.stringify(step.when).includes("signCount"))
        ) {
          database.transaction = transaction
          await transaction([{ update: "passkey", where: { userId }, set: { signCount: 1 } }])
        }

        return await transaction(steps)
      }

      const sessionCount = await app.database.count("session")
      expect(await verify(app, browser, passkey, { signCount: 0 })).toBe("conflict")
      expect(database.transaction).toBe(transaction)
      expect(await app.database.count("session")).toBe(sessionCount)
      expect(await getSignCount(app, userId)).toBe(1)
      await app.database.close()
    }
  )

  test("is only used once by requests at the same time", async () => {
    const app = await createApp(createDatabase)
    const { browser, passkey, userId } = await signUpWith(app, { signCount: 1 })
    await expectOk(browser.run("start_account_deletion"))

    const { identityVerificationSession } =
      await app.auth.validateRequestIdentityVerificationSessionToken(browser.openPage())

    const identitySignature = passkey.sign(
      identityVerificationSession.passkeyVerificationChallenge!,
      { signCount: 2 }
    )

    const visitors = [app.openBrowser(), app.openBrowser(), app.openBrowser()]

    const signins = await Promise.all(
      visitors.map(async (visitor) => {
        const { id, challenge } = await createPasskeySigninAttempt(app, visitor)
        const signature = passkey.sign(challenge, { signCount: 2 })
        return { visitor, values: { passkeySigninAttemptId: id, ...signature } }
      })
    )

    const results = await Promise.all([
      browser.run(signatureAction, identitySignature),
      ...signins.map(({ visitor, values }) =>
        visitor.run("verify_passkey_signin_webauthn_signature", values)
      )
    ])

    expect(results.filter((result) => result === "ok")).toHaveLength(1)

    for (const result of results.filter((result) => result !== "ok")) {
      expect(["conflict", "invalid_webauthn_authenticator_data"]).toContain(result)
    }

    expect(await getSignCount(app, userId)).toBe(2)
    await app.database.close()
  })

  test("a passkey that doesn't count can sign in several browsers at once", async () => {
    const app = await createApp(createDatabase)
    const { passkey } = await signUpWith(app, {})
    const results = await Promise.all([1, 2, 3].map(() => signIn(app, passkey)))
    expect(results).toEqual(["ok", "ok", "ok"])
    await app.database.close()
  })

  test("a wrong signature doesn't change it", async () => {
    const app = await createApp(createDatabase)
    const { passkey, userId } = await signUpWith(app, { signCount: 1 })
    const browser = app.openBrowser()
    const { id, challenge } = await createPasskeySigninAttempt(app, browser)

    expect(
      await browser.run("verify_passkey_signin_webauthn_signature", {
        passkeySigninAttemptId: id,
        ...passkey.sign(challenge, { signCount: 100 }),
        webauthnSignature: createPasskey().sign(challenge).webauthnSignature
      })
    ).toBe("invalid_webauthn_signature")

    expect(await getSignCount(app, userId)).toBe(1)
    await app.database.close()
  })

  test("is checked and kept when recovering an account", async () => {
    const app = await createApp(createDatabase)
    const { browser, userId } = await startAccountRecovery(app)
    const passkey = createPasskey()

    await expectOk(
      browser.run(
        "set_account_recovery_passkey_webauthn_credential",
        await createAccountRecoveryPasskeyCredential(app, browser, passkey, { signCount: 7 })
      )
    )

    for (const signCount of [7, 6, 0]) {
      expect(await verifyAccountRecoveryPasskey(app, browser, passkey, { signCount })).toBe(
        "invalid_webauthn_authenticator_data"
      )
    }

    await expectOk(verifyAccountRecoveryPasskey(app, browser, passkey, { signCount: 8 }))
    await expectOk(browser.run("set_account_recovery_passkey_name", { passkeyName: "Phone" }))
    expect(await getSignCount(app, userId)).toBe(8)

    expect(await signIn(app, passkey, { signCount: 8 })).toBe("invalid_webauthn_authenticator_data")

    expect(await signIn(app, passkey, { signCount: 9 })).toBe("ok")
    await app.database.close()
  })
})

test.each(verifications)("a counter that stays at 0 isn't written by %s", async (_, verify) => {
  const app = await createApp()
  const { browser, passkey } = await signUpWith(app, { signCount: 0 })
  const transaction = vi.spyOn(app.database.database, "transaction")

  for (const [signCount, writes] of [
    [0, []],
    [1, [{ signCount: 1 }]],
    [5, [{ signCount: 5 }]]
  ] as const) {
    transaction.mockClear()
    expect(await verify(app, browser, passkey, { signCount })).toBe("ok")

    expect(
      transaction.mock.calls
        .flatMap(([steps]) => steps)
        .flatMap((step) => ("update" in step && step.update === "passkey" ? [step.set] : []))
    ).toEqual(writes)
  }
})

test("a counter from registering a passkey while signed in is saved", async () => {
  const app = await createApp()
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  await expectOk(browser.run("start_passkey_registration"))
  await verifyIdentityWithEmailCode(app, browser)
  const passkey = createPasskey()

  await expectOk(
    browser.run(
      "set_passkey_registration_passkey_webauthn_credential",
      await createPasskeyRegistrationCredential(app, browser, passkey, {
        signCount: 3,
        flags: 0x4d
      })
    )
  )

  await expectOk(browser.run("set_passkey_registration_passkey_name", { passkeyName: "Laptop" }))

  expect(await getSavedCredential(app, userId)).toMatchObject({
    signCount: 3,
    backupEligible: true
  })
})

describe("whether a passkey can be synced", () => {
  // User present and verified, with BE (0x08) and BS (0x10).
  const [device, eligible, backedUp] = [0x05, 0x0d, 0x1d]
  const attested = 0x40

  test.each(verifications)("can't change for %s", async (_, verify) => {
    for (const [registered, same, changed] of [
      [device, [device], [eligible, backedUp]],
      // Being backed up can change, if it's allowed to.
      [eligible, [eligible, backedUp], [device]],
      [backedUp, [eligible, backedUp], [device]]
    ] as const) {
      const app = await createApp()

      const { browser, passkey, userId } = await signUpWith(app, {
        flags: registered | attested
      })

      expect(await getSavedCredential(app, userId)).toMatchObject({
        backupEligible: registered !== device
      })

      for (const flags of changed) {
        expect(await verify(app, browser, passkey, { flags })).toBe(
          "invalid_webauthn_authenticator_data"
        )
      }

      for (const flags of same) {
        expect(await verify(app, browser, passkey, { flags })).toBe("ok")
      }
    }
  })

  test.each([
    [device, eligible],
    [eligible, device]
  ])("can't change when recovering an account (%i to %i)", async (registered, changed) => {
    const app = await createApp()
    const { browser, userId } = await startAccountRecovery(app)
    const passkey = createPasskey()

    await expectOk(
      browser.run(
        "set_account_recovery_passkey_webauthn_credential",
        await createAccountRecoveryPasskeyCredential(app, browser, passkey, {
          flags: registered | attested
        })
      )
    )

    expect(await verifyAccountRecoveryPasskey(app, browser, passkey, { flags: changed })).toBe(
      "invalid_webauthn_authenticator_data"
    )

    await expectOk(verifyAccountRecoveryPasskey(app, browser, passkey, { flags: registered }))
    await expectOk(browser.run("set_account_recovery_passkey_name", { passkeyName: "Phone" }))

    expect(await getSavedCredential(app, userId)).toMatchObject({
      backupEligible: registered === eligible
    })

    expect(await signIn(app, passkey, { flags: changed })).toBe(
      "invalid_webauthn_authenticator_data"
    )

    expect(await signIn(app, passkey, { flags: registered })).toBe("ok")
  })
})
