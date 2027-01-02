import {
  createHmac,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
  sign,
  verify
} from "node:crypto"
import { createLocalJWKSet, jwtVerify } from "jose"
import { beforeEach, describe, expect, test, vi } from "vitest"
import type { DatabaseAdapter } from "../src/adapters"
import {
  type Session,
  type SessionJWTInput,
  type SessionJWTValidation,
  InvalidSessionJWTError,
  InvalidSessionTokenError,
  type SessionJWTAlgorithm,
  type SessionJWTOptions,
  type SessionOptions,
  type SetCookie
} from "../src/index"
import { resolveSessionJWTOptions } from "../src/session_jwt"
import { encodeId } from "../src/session_token"
import {
  advanceTime,
  applyResponse,
  type Browser,
  copyBrowser,
  createTestApp,
  day,
  expectOk,
  minute,
  origin,
  generateRecoveryCodes,
  getSessionDeletionValues,
  password,
  registerAccountRecoveryPasskey,
  registerPasskey,
  signUp,
  type TestApp,
  type TestAppOptions,
  updatePasskeyOnly,
  verifyIdentityWithEmailCode
} from "./helpers/app"
import { type CreateTestDatabase, createSQLiteDatabase } from "./helpers/databases"
import { createPasskey } from "./helpers/passkey"

const jwtCookie = "__Host-session_jwt"
const secret = "a session jwt secret with 32 characters"
const otherSecret = "another secret with at least 32 characters"
const audience = "https://api.example.com"

const createPrivateKey = (key: KeyObject) =>
  key.export({ format: "der", type: "pkcs8" }).toString("base64")

const createRSAKey = (modulusLength = 2048) =>
  createPrivateKey(generateKeyPairSync("rsa", { modulusLength }).privateKey)

const privateKey = createRSAKey()

// Anyone could sign with a public key if it was used as a secret.
const otherKeyFormats: [string, string][] = [
  generateKeyPairSync("ec", { namedCurve: "P-256" }),
  generateKeyPairSync("ed25519"),
  generateKeyPairSync("rsa", { modulusLength: 2048 })
].flatMap(({ privateKey, publicKey }) => {
  const type = publicKey.asymmetricKeyType!
  const spki = publicKey.export({ format: "der", type: "spki" }).toString("base64")
  const pem = publicKey.export({ format: "pem", type: "spki" }).toString()

  const keys: [string, string][] = [
    [`a private ${type} key in base64`, createPrivateKey(privateKey)],
    [`a public ${type} key in base64`, spki],
    [`a public ${type} key in a PEM file`, pem],
    [`a public ${type} key as a JWK`, JSON.stringify(publicKey.export({ format: "jwk" }))],
    [
      `a public ${type} key as a JWKS`,
      JSON.stringify({ keys: [publicKey.export({ format: "jwk" })] }, null, 2)
    ]
  ]

  if (type === "ec") {
    const sec1 = privateKey.export({ format: "der", type: "sec1" }).toString("base64")
    keys.push(["a private ec key in SEC 1 format", sec1])
  }

  if (type === "rsa") {
    const pkcs1 = privateKey.export({ format: "der", type: "pkcs1" }).toString("base64")
    keys.push(["a private rsa key in PKCS #1 format", pkcs1])
  }

  return keys
})

for (const [type, length] of [
  ["ssh-ed25519", 51],
  ["ssh-rsa", 400],
  ["ecdsa-sha2-nistp256", 104],
  ["sk-ssh-ed25519@openssh.com", 74],
  ["sk-ecdsa-sha2-nistp256@openssh.com", 127]
] as const) {
  // The length of the type, the type, and the rest of the key.
  const content = Buffer.concat([
    Buffer.from([0, 0, 0, type.length]),
    Buffer.from(type),
    Buffer.alloc(length - type.length - 4, 7)
  ]).toString("base64")

  otherKeyFormats.push([`a public ${type} key for SSH`, `${type} ${content} user@example.com`])
  otherKeyFormats.push([`a public ${type} key for SSH without its type`, content])
}

// Version 1 of PKCS #8, which can have the public key too.
const [ed25519PrivateKey, ed25519PublicKey] = (({ privateKey, publicKey }) => [
  privateKey.export({ format: "der", type: "pkcs8" }).subarray(16),
  publicKey.export({ format: "der", type: "spki" }).subarray(12)
])(generateKeyPairSync("ed25519"))

otherKeyFormats.push([
  "a private ed25519 key with its public key",
  Buffer.concat([
    Buffer.from("3051020101300506032b657004220420", "hex"),
    ed25519PrivateKey!,
    Buffer.from("812100", "hex"),
    ed25519PublicKey!
  ]).toString("base64")
])

// The other ways to write base64.
for (const [name, key] of [...otherKeyFormats]) {
  if (/^[A-Za-z0-9+/]+=*$/.test(key)) {
    const base64url = Buffer.from(key, "base64").toString("base64url")
    otherKeyFormats.push([`${name} in base64url`, base64url])
    otherKeyFormats.push([`${name} without padding`, key.replace(/=+$/, "")])
  }
}

const allKeys: Record<SessionJWTAlgorithm, string> = { HS256: secret, RS256: privateKey }

const algorithms = Object.entries(allKeys).map(([algorithm, key]): SessionJWTOptions => ({
  algorithm: algorithm as SessionJWTAlgorithm,
  key
}))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01") })
})

type EndingAction =
  | "sign_out_all_devices"
  | "confirm_account_deletion"
  | "confirm_session_deletion"
  | "confirm_passkey_only_update"

interface Setup {
  app: TestApp
  browser: Browser
  userId: string
  setCookie: ReturnType<typeof vi.fn<SetCookie>>
  // The database queries of a check, which has to accept the user.
  check: (browser?: Browser) => Promise<number>
}

let queryCount = 0

const createCountedDatabase: CreateTestDatabase = async (config) => {
  const database = await createSQLiteDatabase(config)
  const adapter = database.database

  return {
    ...database,
    database: new Proxy(adapter, {
      get(target, property) {
        const value = Reflect.get(target, property, target)

        return typeof value !== "function"
          ? value
          : (...input: unknown[]) => {
              queryCount++
              return value.apply(target, input)
            }
      }
    })
  }
}

async function setup(
  jwt: SessionJWTOptions = { key: secret },
  options: TestAppOptions = {}
): Promise<Setup> {
  let current: Browser

  // Like a framework, this adds the cookie to the response of the request that is being handled.
  const setCookie = vi.fn<SetCookie>((name, value) => {
    current.cookies.set(name, value)
  })

  const app = await createTestApp({
    createDatabase: createCountedDatabase,
    setCookie,
    origin,
    ...options,
    jwt
  })

  const browser = app.openBrowser()
  current = browser
  const userId = await signUp(app, browser)

  return {
    app,
    browser,
    userId,
    setCookie,
    async check(checked = browser) {
      current = checked
      const before = queryCount
      const result = await app.auth.validateRequestSessionJWT(checked.openPage())
      expect(result.userId).toBe(userId)
      return queryCount - before
    }
  }
}

async function createJWTFor(app: TestApp, browser: Browser, input: SessionJWTInput) {
  const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
  return await app.auth.createSessionJWT(session, input)
}

const getSessionClaim = (session: Session) => ({
  id: session.id,
  user_id: session.userId,
  created_at: session.createdAt.getTime() / 1000,
  updated_at: session.updatedAt.getTime() / 1000,
  expires_at: session.expiresAt.getTime() / 1000
})

// Nothing that says where the user is or what they use.
const getValidatedSession = ({ id, userId, createdAt, updatedAt, expiresAt }: Session) => ({
  id,
  userId,
  createdAt,
  updatedAt,
  expiresAt
})

const expectSignedOut = (app: TestApp, browser: Browser) =>
  expect(app.auth.validateRequestSessionJWT(browser.openPage())).rejects.toBeInstanceOf(
    InvalidSessionTokenError
  )

const expectInvalid = (app: TestApp, jwt: string, options: SessionJWTValidation = { audience }) =>
  expect(app.auth.validateSessionJWT(jwt, options), jwt).rejects.toBeInstanceOf(
    InvalidSessionJWTError
  )

const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString())

function parse(jwt: string): { header: any; claims: any; content: string; signature: Buffer } {
  const [header, claims, signature] = jwt.split(".")

  return {
    header: decode(header!),
    claims: decode(claims!),
    content: `${header}.${claims}`,
    signature: Buffer.from(signature!, "base64url")
  }
}

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url")

function createJWT(header: object, claims: object, createSignature: (content: string) => Buffer) {
  const content = `${encode(header)}.${encode(claims)}`
  return `${content}.${createSignature(content).toString("base64url")}`
}

const createSecretSignature = (key: string) => (content: string) =>
  createHmac("sha256", key).update(content).digest()

async function get(app: TestApp, path: string, url = origin): Promise<Response> {
  return await app.auth.handleRequest({ request: new Request(`${url}/api/auth${path}`) })
}

async function getPublicKeys(app: TestApp): Promise<Record<string, string>[]> {
  return ((await (await get(app, "/jwks.json")).json()) as { keys: Record<string, string>[] }).keys
}

// Only uses what another service has.
async function verifyWithPublicKey(app: TestApp, jwt: string): Promise<boolean> {
  const { header, content, signature } = parse(jwt)
  const jwk = (await getPublicKeys(app)).find(({ kid }) => kid === header.kid)

  if (jwk === undefined) {
    return false
  }

  expect(jwk.alg).toBe(header.alg)

  return verify(
    "sha256",
    Buffer.from(content),
    createPublicKey({ key: jwk as JsonWebKey, format: "jwk" }),
    signature
  )
}

// Browsers refuse a cookie whose name, value and attributes have more than 4096 bytes.
test.each([
  ["HS256", secret, 43],
  ["RS256", createRSAKey(3072), 512]
] as const)("the cookie with %s fits in a browser", async (algorithm, key, signatureLength) => {
  const { browser, check } = await setup({ algorithm, key })
  await check()
  const jwt = browser.cookies.get(jwtCookie)!
  expect(jwt.split(".")[2]).toHaveLength(signatureLength)
  expect(jwtCookie.length + jwt.length).toBeLessThan(2048)
})

describe.each(algorithms)("the cookie with $algorithm", (jwt) => {
  test("replaces the database for 5 minutes", async () => {
    const { check, setCookie } = await setup(jwt)
    expect(await check()).toBe(1)

    expect(setCookie).toHaveBeenCalledExactlyOnceWith(jwtCookie, expect.any(String), {
      maxAge: 300,
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      domain: undefined,
      secure: true
    })

    advanceTime(5 * minute - 1)
    expect(await check()).toBe(0)
    advanceTime(1)
    expect(await check()).toBe(1)
    expect(await check()).toBe(0)
    expect(setCookie).toHaveBeenCalledTimes(2)
  })

  test("isn't accepted after any part of it changes", async () => {
    const { browser, check } = await setup(jwt)
    await check()

    const [header, claims, signature] = browser.cookies.get(jwtCookie)!.split(".") as [
      string,
      string,
      string
    ]

    const changed = {
      ...decode(claims),
      session: { ...decode(claims).session, user_id: "someone_else" }
    }

    const changedSignature = Buffer.from(signature, "base64url")
    changedSignature[5]! ^= 1

    for (const value of [
      `${header}.${encode(changed)}.${signature}`,
      `${encode({ ...decode(header), extra: true })}.${claims}.${signature}`,
      `${encode({ ...decode(header), alg: "none" })}.${claims}.`,
      `${header}.${claims}.${changedSignature.toString("base64url")}`,
      `${header}.${claims}.`,
      `${header}.${claims}`,
      `${header}.${claims}.${signature}.${signature}`,
      `${header}.${claims}.%%%`,
      "..",
      "null.null.null",
      `${encode([])}.${claims}.${signature}`,
      "a"
    ]) {
      browser.cookies.set(jwtCookie, value)
      expect(await check(), value).toBe(1)
    }
  })
})

test("a check returns the same session from the database and the JWT, without personal data", async () => {
  const { app, browser, userId } = await setup()
  const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
  const expected = getValidatedSession(session)
  expect(expected.userId).toBe(userId)
  expect(await app.auth.validateRequestSessionJWT(browser.openPage())).toEqual(expected)
  expect(await app.auth.validateRequestSessionJWT(browser.openPage())).toEqual(expected)
})

test("the other checks and the actions always read the database", async () => {
  const { app, browser, check, userId } = await setup({
    algorithm: "RS256",
    key: privateKey
  })

  await check()
  await app.auth.deleteUserSessions(userId)
  expect(await check()).toBe(0)

  await expect(app.auth.validateRequestSessionToken(browser.openPage())).rejects.toBeInstanceOf(
    InvalidSessionTokenError
  )

  await expect(createJWTFor(app, browser, { audience })).rejects.toBeInstanceOf(
    InvalidSessionTokenError
  )

  expect(await copyBrowser(app, browser).run("start_password_update")).toBe("invalid_session_token")
})

describe("ended sessions", () => {
  test("a session that was ended elsewhere passes for 5 minutes at most", async () => {
    const { app, browser, check, userId } = await setup()
    await check()
    await app.auth.deleteUserSessions(userId)
    advanceTime(5 * minute - 1)
    expect(await check()).toBe(0)
    advanceTime(1)
    await expectSignedOut(app, browser)
  })

  test("both kinds last as long as expirationTime", async () => {
    const { app, browser, check, setCookie, userId } = await setup({
      key: secret,
      expirationTime: "15m"
    })

    await check()
    expect(setCookie.mock.lastCall![2].maxAge).toBe(900)
    const jwt = await createJWTFor(app, browser, { audience })
    expect(parse(jwt).claims.exp).toBe(Date.now() / 1000 + 15 * 60)
    await app.auth.deleteUserSessions(userId)
    advanceTime(15 * minute - 1)
    expect(await check()).toBe(0)
    await app.auth.validateSessionJWT(jwt, { audience })
    advanceTime(1)
    await expectSignedOut(app, browser)
    await expectInvalid(app, jwt)
  })

  test("the cookie stops at once when expirationTime is lowered", async () => {
    const { app, browser, check, userId } = await setup({ key: secret, expirationTime: "1h" })
    await check()
    await app.auth.deleteUserSessions(userId)
    expect(await check()).toBe(0)

    const lowered = await createTestApp({
      origin,
      setCookie: vi.fn(),
      createDatabase: async () => ({ ...app.database, close: async () => {} }),
      jwt: { key: secret }
    })

    // Also not in its last minutes, when it has as little time left as a new one.
    for (let minutes = 0; minutes < 60; minutes++) {
      await expectSignedOut(lowered, browser)
      advanceTime(minute)
    }
  })

  test("the cookie stops at once when maxAge is lowered", async () => {
    const { app, browser, check } = await setup()
    advanceTime(40 * minute)
    await check()

    const createLowered = (maxAge: number) =>
      createTestApp({
        origin,
        setCookie: vi.fn(),
        createDatabase: async () => ({ ...app.database, close: async () => {} }),
        session: { expiresIn: 30 * 60, maxAge },
        jwt: { key: secret }
      })

    await expectSignedOut(await createLowered(40 * 60), browser)
    const accepted = await createLowered(40 * 60 + 1)
    const checked = await accepted.auth.validateRequestSessionJWT(browser.openPage())
    const { session } = await accepted.auth.validateRequestSessionToken(browser.openPage())
    expect(checked.expiresAt).toEqual(session.expiresAt)
    expect(checked.expiresAt.getTime()).toBe(session.createdAt.getTime() + (40 * 60 + 1) * 1000)
  })

  test.each([false, true])(
    "a late response that extends the session can't undo signing out, with accountSwitching %s",
    async (accountSwitching) => {
      const { app, browser, check, setCookie } = await setup(
        { key: secret },
        { session: { accountSwitching } }
      )

      advanceTime(2 * 60 * minute)
      setCookie.mockClear()
      await check()
      const lateCookies = setCookie.mock.calls.map(([name, value]) => [name, value] as const)
      expect(lateCookies.length).toBeGreaterThan(0)
      await expectOk(browser.run("sign_out"))
      lateCookies.forEach(([name, value]) => browser.cookies.set(name, value))
      await expectSignedOut(app, browser)
    }
  )

  // One response has the session cookie again, and the other a JWT for it.
  async function createLateResponses({
    app,
    browser,
    check,
    setCookie
  }: Setup): Promise<() => void> {
    advanceTime(2 * 60 * minute)
    setCookie.mockClear()
    await app.auth.validateRequestSessionToken(browser.openPage())
    expect(await check()).toBe(1)
    const lateCookies = setCookie.mock.calls.map(([name, value]) => [name, value] as const)
    expect(lateCookies.map(([name]) => name)).toContain(jwtCookie)
    browser.cookies.delete(jwtCookie)
    return () => lateCookies.forEach(([name, value]) => browser.cookies.set(name, value))
  }

  test.each([
    [false, "sign_out"],
    [false, "sign_out_all_devices"],
    [true, "sign_out"],
    [true, "sign_out_all_devices"],
    [true, "sign_out_all_accounts"]
  ] as const)(
    "two late responses can't undo signing out, with accountSwitching %s and %s",
    async (accountSwitching, action) => {
      const context = await setup({ key: secret }, { session: { accountSwitching } })
      const receiveLateResponses = await createLateResponses(context)
      await expectOk(context.browser.run(action))
      receiveLateResponses()
      await expectSignedOut(context.app, context.browser)
    }
  )

  test("late responses can't bring back an account after switching and signing out of all", async () => {
    const context = await setup({ key: secret }, { session: { accountSwitching: true } })
    const { app, browser } = context
    const receiveLateResponses = await createLateResponses(context)
    await signUp(app, browser, { emailAddress: "other@example.com" })
    await expectOk(browser.run("sign_out_all_accounts"))
    receiveLateResponses()
    await expectSignedOut(app, browser)
  })

  test.each([false, true])(
    "a second sign-out doesn't undo the first, with accountSwitching %s",
    async (accountSwitching) => {
      const context = await setup({ key: secret }, { session: { accountSwitching } })
      const { app, browser } = context
      const receiveLateResponses = await createLateResponses(context)
      await expectOk(browser.run("sign_out"))
      await signUp(app, browser, { emailAddress: "other@example.com" })
      await expectOk(browser.run("sign_out"))
      receiveLateResponses()
      await expectSignedOut(app, browser)
    }
  )

  test.each([
    ["sign_out_all_devices", () => ({})],
    ["confirm_account_deletion", () => ({})],
    ["confirm_session_deletion", (sessionId: string) => ({ sessionId })],
    ["confirm_session_deletion", () => ({ allOtherDevices: true })],
    ["confirm_passkey_only_update", () => ({})]
  ] as [EndingAction, (sessionId: string) => { sessionId: string }][])(
    "%s also ends another session of the same user in this browser",
    async (action, target) => {
      const context = await setup(
        { key: secret },
        { session: { accountSwitching: true }, allowPasskeyOnly: true }
      )

      const { app, browser } = context
      const passkey = createPasskey()

      if (action === "confirm_passkey_only_update") {
        await registerPasskey(app, browser, passkey)
        await generateRecoveryCodes(app, browser, passkey)
      }

      const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
      const sessionId = session.id
      await signUp(app, browser, { emailAddress: "other@example.com" })
      const { session: other } = await app.auth.validateRequestSessionToken(browser.openPage())
      await expectOk(browser.run("switch_account", { sessionId }))
      const receiveLateResponses = await createLateResponses(context)

      // Another sign-in that was sent at the same time as the first one.
      const page = app.openBrowser()
      await expectOk(page.run("sign_in", { emailAddress: "user@example.com", password }))
      applyResponse(browser, page)

      if (action === "confirm_account_deletion") {
        await expectOk(browser.run("start_account_deletion"))
        await verifyIdentityWithEmailCode(app, browser)
      }

      if (action === "confirm_session_deletion") {
        await expectOk(browser.run("start_session_deletion", target(sessionId)))
        await verifyIdentityWithEmailCode(app, browser)
        await expectOk(browser.run(action, getSessionDeletionValues(browser)))
      } else if (action === "confirm_passkey_only_update") {
        await updatePasskeyOnly(app, browser, passkey, true)
      } else {
        await expectOk(browser.run(action))
      }

      const names = [...browser.cookies.keys()]
      expect(names).toContain(`__Host-session_ended_${encodeId(sessionId)}`)
      expect(names).not.toContain(`__Host-session_token_${encodeId(sessionId)}`)
      // The other account stays signed in.
      expect(names).not.toContain(`__Host-session_ended_${encodeId(other.id)}`)
      expect(names).toContain(`__Host-session_token_${encodeId(other.id)}`)

      if (action === "confirm_session_deletion" || action === "confirm_passkey_only_update") {
        expect(await context.check()).toBeGreaterThan(0)
        await expectOk(browser.run("sign_out"))
      }

      receiveLateResponses()
      await expectSignedOut(app, browser)
    }
  )

  test.each([false, true])(
    "late responses can't bring back a session that account recovery ended, with accountSwitching %s",
    async (accountSwitching) => {
      const context = await setup(
        { key: secret },
        { session: { accountSwitching }, allowPasskeyOnly: true }
      )

      const { app, browser } = context
      await registerPasskey(app, browser, createPasskey())
      const [recoveryCode] = await generateRecoveryCodes(app, browser)
      await app.database.query("UPDATE user SET passkey_only = TRUE")
      const receiveLateResponses = await createLateResponses(context)
      await expectOk(browser.run("start_account_recovery", { recoveryCode: recoveryCode! }))
      await registerAccountRecoveryPasskey(app, browser, createPasskey())
      await expectOk(browser.run("set_account_recovery_passkey_name", { passkeyName: "New" }))
      expect(await context.check()).toBeGreaterThan(0)
      expect(await context.check()).toBe(0)
      await expectOk(browser.run("sign_out"))
      receiveLateResponses()
      await expectSignedOut(app, browser)
    }
  )

  test("signing out an account that isn't active ends its JWT too", async () => {
    const context = await setup({ key: secret }, { session: { accountSwitching: true } })
    const { app, browser } = context
    const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
    const receiveLateResponses = await createLateResponses(context)
    await signUp(app, browser, { emailAddress: "other@example.com" })
    await signUp(app, browser, { emailAddress: "third@example.com" })
    await expectOk(browser.run("sign_out", { sessionId: session.id }))
    await expectOk(browser.run("sign_out"))
    receiveLateResponses()
    await expectSignedOut(app, browser)
  })

  test.each([
    [false, "sign_out", false, "invalid_session_token"],
    [false, "sign_out_all_devices", false, "invalid_session_token"],
    [true, "sign_out", false, "invalid_session_token"],
    [true, "sign_out", true, "session_not_found"],
    [true, "sign_out_all_devices", false, "invalid_session_token"],
    [true, "sign_out_all_accounts", false, "ok"]
  ] as const)(
    "a session ended elsewhere can be signed out here, with accountSwitching %s, %s and its ID %s",
    async (accountSwitching, action, withId, result) => {
      const { app, browser, check, userId } = await setup(
        { key: secret },
        { session: { accountSwitching } }
      )

      const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
      await check()
      await app.auth.deleteUserSessions(userId)
      expect(await check()).toBe(0)
      const values = withId ? { sessionId: session.id } : undefined
      expect(await browser.run(action as "sign_out", values)).toBe(result)
      await expectSignedOut(app, browser)
    }
  )

  test.each([false, true])(
    "signing out works if the session is ended elsewhere at the same time, with accountSwitching %s",
    async (accountSwitching) => {
      const { app, browser, check, userId } = await setup(
        { key: secret },
        { session: { accountSwitching } }
      )

      await check()
      const database = app.database.database as DatabaseAdapter
      const transaction = database.transaction.bind(database)

      database.transaction = async (steps) => {
        database.transaction = transaction
        await app.auth.deleteUserSessions(userId)
        return await transaction(steps)
      }

      expect(await browser.run("sign_out")).toBe(accountSwitching ? "ok" : "conflict")
      expect(browser.cookies.has("__Host-session_token")).toBe(false)
      expect(browser.cookies.has(jwtCookie)).toBe(false)
      await expectSignedOut(app, browser)
    }
  )

  test.each(["none", "the active one", "the other one"] as const)(
    "signing out of all accounts marks every session here as ended, with %s ended elsewhere",
    async (endedElsewhere) => {
      const { app, browser, userId } = await setup(
        { key: secret },
        { session: { accountSwitching: true } }
      )

      // What a late response could bring back.
      const getActiveCookies = async () => {
        const { id } = await app.auth.validateRequestSessionJWT(browser.openPage())
        const names = ["__Host-session_token", jwtCookie]
        return { id, cookies: names.map((name) => [name, browser.cookies.get(name)!] as const) }
      }

      const first = await getActiveCookies()
      const otherUserId = await signUp(app, browser, { emailAddress: "other@example.com" })
      const active = await getActiveCookies()
      const phone = app.openBrowser()
      await expectOk(phone.run("sign_in", { emailAddress: "user@example.com", password }))

      if (endedElsewhere !== "none") {
        await app.auth.deleteUserSessions(
          endedElsewhere === "the active one" ? otherUserId : userId
        )
      }

      await expectOk(browser.run("sign_out_all_accounts"))

      // Not the session on the phone, and no tokens are left.
      expect([...browser.cookies.keys()].sort()).toEqual(
        [first.id, active.id].map((id) => `__Host-session_ended_${encodeId(id)}`).sort()
      )

      for (const { cookies } of [first, active]) {
        cookies.forEach(([name, value]) => browser.cookies.set(name, value))
        await expectSignedOut(app, browser)
      }
    }
  )

  test("a late switch can't undo signing out of all accounts", async () => {
    const { app, browser, check } = await setup(
      { key: secret },
      { session: { accountSwitching: true } }
    )

    const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
    await check()
    const jwt = browser.cookies.get(jwtCookie)!
    await signUp(app, browser, { emailAddress: "other@example.com" })
    const late = copyBrowser(app, browser)
    await expectOk(late.run("switch_account", { sessionId: session.id }))
    await expectOk(browser.run("sign_out_all_accounts"))
    applyResponse(browser, late)
    browser.cookies.set(jwtCookie, jwt)
    await expectSignedOut(app, browser)
  })

  test.each<[SessionJWTOptions, SessionOptions, number]>([
    [{ key: secret }, {}, 5 * 60],
    [{ key: secret, expirationTime: "15m" }, {}, 15 * 60],
    [{ key: secret, expirationTime: "7d" }, {}, 60 * 60],
    [{ key: secret, expirationTime: "7d" }, { updateAge: 2 * 60 * 60 }, 2 * 60 * 60]
  ])(
    "an ended session is remembered for longer than its JWT lasts",
    async (jwt, session, seconds) => {
      const { app, browser, check, setCookie } = await setup(jwt, { session })
      const { id } = (await app.auth.validateRequestSessionToken(browser.openPage())).session
      await check()
      expect(setCookie.mock.lastCall![2].maxAge).toBe(seconds)
      await expectOk(browser.run("sign_out"))

      const cookie = browser.setCookies.find((text) =>
        text.startsWith(`__Host-session_ended_${encodeId(id)}=`)
      )

      expect(cookie).toContain(`Max-Age=${seconds + 60};`)
    }
  )

  test("an account gets JWTs again after switching back to it", async () => {
    const { app, browser, check } = await setup(
      { key: secret },
      { session: { accountSwitching: true } }
    )

    const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
    await signUp(app, browser, { emailAddress: "other@example.com" })
    // The active session is gone, but the account is still in the list.
    browser.cookies.delete("__Host-session_token")
    await expectOk(browser.run("switch_account", { sessionId: session.id }))
    expect(await check()).toBe(1)
    expect(await check()).toBe(0)
  })

  test("only an app with JWTs remembers which session ended", async () => {
    const getNames = async (jwt: SessionJWTOptions) => {
      const { browser } = await setup(jwt)
      await expectOk(browser.run("sign_out"))
      return [...browser.cookies.keys()].filter((name) => name.includes("session_ended_"))
    }

    expect(await getNames({ key: secret })).toHaveLength(1)
    expect(await getNames({ key: secret, enabled: false })).toHaveLength(0)
  })

  test("the duration is right when a new second begins while it's worked out", async () => {
    vi.useRealTimers()
    const RealDate = Date
    const start = RealDate.UTC(2027, 0, 1)
    let time = start

    class TickingDate extends RealDate {
      constructor(...values: [] | [number]) {
        super(values.length > 0 ? values[0]! : (time += 400))
      }
    }

    vi.stubGlobal("Date", TickingDate)

    try {
      for (let offset = 0; offset < 1000; offset += 100) {
        time = start + offset
        const options = resolveSessionJWTOptions({ key: secret, expirationTime: "1s" })
        expect(options!.durationSeconds).toBe(1)
      }
    } finally {
      vi.stubGlobal("Date", RealDate)
    }
  })

  test.each([true, false])(
    "a check that extends the session saves a JWT too, with rememberMe %s",
    async (rememberMe) => {
      const { app, check } = await setup()
      const browser = app.openBrowser()

      await expectOk(
        browser.run("sign_in", { emailAddress: "user@example.com", password, rememberMe })
      )

      advanceTime(2 * 60 * minute)
      expect(await check(browser)).toBeGreaterThan(1)
      expect(await check(browser)).toBe(0)
    }
  )

  test("signing out only forgets the oldest of more than 20 ended sessions", async () => {
    const { app, browser } = await setup()
    const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
    const prefix = "__Host-session_ended_"
    const now = Date.now() / 1000

    // In another order than they ended in.
    for (let index = 0; index < 25; index++) {
      const age = (index * 7) % 25
      browser.cookies.set(`${prefix}ended${age}`, String(now - age - 1))
    }

    await expectOk(browser.run("sign_out"))

    const ids = [...browser.cookies.keys()]
      .filter((name) => name.startsWith(prefix))
      .map((name) => name.slice(prefix.length))

    expect(ids.sort()).toEqual(
      [encodeId(session.id), ...Array.from({ length: 19 }, (_, age) => `ended${age}`)].sort()
    )
  })

  test.each([
    ["no token", () => "not a token"],
    ["a short secret", (id: string) => `${id}.a`],
    ["part of a secret", (id: string) => `${id}.${Buffer.alloc(16).toString("base64")}`],
    ["a longer secret", (id: string) => `${id}.${Buffer.alloc(33).toString("base64")}`],
    ["a secret that isn't base64", (id: string) => `${id}.${"A".repeat(42)}B=`],
    ["another ID", () => `other.${Buffer.alloc(32).toString("base64")}`]
  ])(
    "made-up accounts with %s don't make it forget which sessions ended",
    async (_, createToken) => {
      const { app, browser } = await setup({ key: secret }, { session: { accountSwitching: true } })
      const endedCookie = "__Host-session_ended_real"
      browser.cookies.set(endedCookie, String(Date.now() / 1000 - 1))

      const ids = Array.from({ length: 30 }, (_, index) => `fake${index}`)
      const getName = (id: string) => `__Host-session_token_${id}`

      for (const id of ids) {
        browser.cookies.set(getName(id), createToken(id))
      }

      // By their exact names, because the random ID of a real account can contain "fake" too.
      const getMadeUp = () => ids.filter((id) => browser.cookies.has(getName(id)))

      // At most 20 are deleted at once.
      await signUp(app, browser, { emailAddress: "other@example.com" })
      expect(getMadeUp()).toHaveLength(10)
      await signUp(app, browser, { emailAddress: "third@example.com" })
      expect(getMadeUp()).toHaveLength(0)

      expect([...browser.cookies.keys()].filter((name) => name.includes("_ended_"))).toEqual([
        endedCookie
      ])
    }
  )

  test("a broken cookie with a real ID doesn't stop the cleanup of other sessions", async () => {
    const { app, browser } = await setup({ key: secret }, { session: { accountSwitching: true } })
    const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
    const visitor = app.openBrowser()
    await signUp(app, visitor, { emailAddress: "other@example.com" })
    const { session: other } = await app.auth.validateRequestSessionToken(visitor.openPage())
    const page = app.openBrowser()
    await expectOk(page.run("sign_in", { emailAddress: "user@example.com", password }))
    applyResponse(browser, page)
    browser.cookies.set(`__Host-session_token_${encodeId(other.id)}`, `${encodeId(other.id)}.a`)
    await expectOk(browser.run("sign_out_all_devices"))
    expect(app.logs).toEqual([])
    expect(browser.cookies.has(`__Host-session_ended_${encodeId(session.id)}`)).toBe(true)
    expect(browser.cookies.has(`__Host-session_token_${encodeId(session.id)}`)).toBe(false)
    expect(browser.cookies.has(`__Host-session_token_${encodeId(other.id)}`)).toBe(false)
  })

  test.each([
    ["sign_out", 20, "ok"],
    ["sign_out", 40, "ok"],
    ["sign_out", 40, "conflict"],
    ["sign_out_all_devices", 20, "ok"],
    ["sign_out_all_devices", 40, "ok"],
    ["sign_out_all_accounts", 40, "ok"]
  ] as const)(
    "%s keeps the 19 newest of %s ended sessions, with the result %s",
    async (action, count, result) => {
      const { app, browser, userId } = await setup(
        { key: secret },
        { session: { accountSwitching: true } }
      )

      const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
      const prefix = "__Host-session_ended_"

      for (let age = 0; age < count; age++) {
        browser.cookies.set(`${prefix}ended${age}`, String(Date.now() / 1000 - age - 1))
      }

      if (result === "conflict") {
        advanceTime(120 * minute)
        const database = app.database.database as DatabaseAdapter
        const findMany = database.findMany.bind(database)

        database.findMany = (async (...input: Parameters<typeof findMany>) => {
          await app.auth.deleteUserSessions(userId)
          return await findMany(...input)
        }) as typeof findMany
      }

      expect(await browser.run(action)).toBe(result)

      const ids = [...browser.cookies.keys()]
        .filter((name) => name.startsWith(prefix))
        .map((name) => name.slice(prefix.length))

      expect(ids.sort()).toEqual(
        [encodeId(session.id), ...Array.from({ length: 19 }, (_, age) => `ended${age}`)].sort()
      )
    }
  )

  test("it never remembers more than 20 ended sessions, also with several steps", async () => {
    const { app, browser } = await setup({ key: secret }, { session: { accountSwitching: true } })
    const { session } = await app.auth.validateRequestSessionToken(browser.openPage())

    for (let index = 0; index < 30; index++) {
      const token = `fake${index}.${Buffer.alloc(32).toString("base64")}`
      browser.cookies.set(`__Host-session_token_fake${index}`, token)
    }

    browser.setCookies.length = 0
    await expectOk(browser.run("sign_out_all_devices"))
    const ended = browser.setCookies.filter((text) => text.startsWith("__Host-session_ended_"))
    expect(ended).toHaveLength(20)
    expect(browser.cookies.has(`__Host-session_ended_${encodeId(session.id)}`)).toBe(true)
  })

  test("signing out deletes a JWT that arrives in the meantime", async () => {
    const { app, browser } = await setup()
    const signingOut = copyBrowser(app, browser)
    await expectOk(signingOut.run("sign_out"))
    browser.cookies.set(jwtCookie, "a JWT")
    applyResponse(browser, signingOut)
    expect(browser.cookies.has(jwtCookie)).toBe(false)
  })

  test("a session that has ended can't get a JWT", async () => {
    const { app, browser } = await setup()
    const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
    advanceTime(session.expiresAt.getTime() - Date.now() - 1000)
    await app.auth.createSessionJWT(session, { audience })
    advanceTime(1000)

    await expect(app.auth.createSessionJWT(session, { audience })).rejects.toBeInstanceOf(
      InvalidSessionTokenError
    )
  })

  test("signing out ends it at once in this browser and deletes the cookie", async () => {
    const { app, browser, check } = await setup()
    await check()
    const jwt = browser.cookies.get(jwtCookie)!
    await expectOk(browser.run("sign_out"))
    expect(browser.cookies.has(jwtCookie)).toBe(false)
    // A response that was still on its way.
    browser.cookies.set(jwtCookie, jwt)
    await expectSignedOut(app, browser)
  })

  test("it never outlives the session", async () => {
    const week = (7 * day) / 1000

    const { app, browser, check, setCookie } = await setup(
      { key: secret },
      { session: { expiresIn: week, updateAge: week - 1 } }
    )

    const [session] = await app.database.query("SELECT expires_at FROM session")
    advanceTime(Number(session!.expires_at) - Date.now() - 2 * minute)
    await check()
    expect(setCookie.mock.lastCall![2].maxAge).toBeLessThanOrEqual(120)
    advanceTime(2 * minute)
    await expectSignedOut(app, browser)
  })

  test.each<[string, SessionOptions]>([
    ["a short session", { expiresIn: 60, updateAge: 30 }],
    ["the shortest one", { expiresIn: 2, updateAge: 1 }],
    ["one of 5 minutes", { expiresIn: 300 }]
  ])("someone who stays active is never signed out with %s", async (_, session) => {
    const { check } = await setup({ key: secret }, { session })

    for (let second = 0; second < session.expiresIn! * 3; second++) {
      advanceTime(1000)
      await check()
    }
  })
})

describe("sessions are extended as if there were no JWTs", () => {
  test.each<[string, number, SessionJWTOptions, SessionOptions]>([
    ["every 20 seconds", 20, { key: secret }, { expiresIn: 60, updateAge: 30 }],
    ["every 29 seconds", 29, { key: secret }, { expiresIn: 60, updateAge: 30 }],
    ["every day", day / 1000, { key: secret, expirationTime: "7d" }, {}],
    ["every 6 days", (6 * day) / 1000, { key: secret, expirationTime: "7d" }, {}]
  ])("for someone who comes back %s", async (_, seconds, jwt, session) => {
    const { check } = await setup(jwt, { session })

    for (let visit = 0; visit < 20; visit++) {
      await check()

      // After a check that extended the session, the next one gets a JWT.
      if (seconds >= day / 1000) {
        await check()
      }

      advanceTime(seconds * 1000)
    }
  })

  test("a JWT ends when the session is due to be extended", async () => {
    const { check, setCookie } = await setup({ key: secret, expirationTime: "7d" })
    advanceTime(50 * minute)
    await check()
    expect(setCookie.mock.lastCall![2].maxAge).toBe(10 * 60)
    advanceTime(10 * minute - 1)
    expect(await check()).toBe(0)
    advanceTime(1)
    expect(await check()).toBeGreaterThan(1)
  })
})

test("a JWT that has already ended is never sent", async () => {
  const start = Date.now()

  // Smaller steps than the clock takes, so one of them has a new second at the wrong moment.
  for (let offset = 0; offset < 1000; offset += 50) {
    vi.useFakeTimers({ toFake: ["Date"], now: start })
    const { check, setCookie } = await setup()
    const FakeDate = Date
    let time = start + 60 * minute - 1000 + offset

    // Every look at the clock is a little later than the last.
    class TickingDate extends FakeDate {
      constructor(...values: [] | [number]) {
        super(values.length > 0 ? values[0]! : TickingDate.now())
      }

      static now() {
        return (time += 60)
      }
    }

    // stubGlobal would restore it after the fake timers have ended.
    globalThis.Date = TickingDate as DateConstructor

    try {
      await check()
    } finally {
      globalThis.Date = FakeDate
    }

    for (const [name, , options] of setCookie.mock.calls) {
      expect(options.maxAge, `${name} after ${offset}`).toBeGreaterThan(0)
    }
  }
})

test("the cookie doesn't have the hash that's in the database", async () => {
  const { app, browser, check } = await setup()
  await check()
  const [row] = await app.database.query("SELECT secret_hash FROM session")
  const hash = Buffer.from(row!.secret_hash as Uint8Array)
  const { claims } = parse(browser.cookies.get(jwtCookie)!)
  expect(hash).toHaveLength(32)
  expect(claims.tokenHash).toHaveLength(43)
  expect(claims.tokenHash).not.toBe(hash.toString("base64url"))
})

describe("it belongs to one session token", () => {
  test("another user's isn't accepted", async () => {
    const { app, browser, check } = await setup()
    await check()
    const other = app.openBrowser()
    const otherUserId = await signUp(app, other, { emailAddress: "other@example.com" })
    other.cookies.set(jwtCookie, browser.cookies.get(jwtCookie)!)
    const result = await app.auth.validateRequestSessionJWT(other.openPage())
    expect(result.userId).toBe(otherUserId)
  })

  test("the session ID in it isn't enough without the secret", async () => {
    const { app, browser, check } = await setup()
    await check()
    const token = browser.cookies.get("__Host-session_token")!
    const forged = `${token.split(".")[0]}.${Buffer.alloc(32).toString("base64")}`
    browser.cookies.set("__Host-session_token", forged)
    await expectSignedOut(app, browser)
    browser.cookies.set("__Host-session_token", "invalid")
    await expectSignedOut(app, browser)
    browser.cookies.delete("__Host-session_token")
    await expectSignedOut(app, browser)
  })

  test("switching accounts takes effect at once", async () => {
    const { app, browser, check, userId } = await setup(
      { key: secret },
      { session: { accountSwitching: true } }
    )

    const [first] = await app.auth.getDeviceSessions(browser.openPage())
    await check()
    const otherUserId = await signUp(app, browser, { emailAddress: "other@example.com" })

    const getUserId = async () =>
      (await app.auth.validateRequestSessionJWT(browser.openPage())).userId

    expect(await getUserId()).toBe(otherUserId)
    await expectOk(browser.run("switch_account", { sessionId: first!.id }))
    expect(browser.cookies.has(jwtCookie)).toBe(false)
    expect(await getUserId()).toBe(userId)
    await expectOk(browser.run("sign_out_all_accounts"))
    expect(browser.cookies.has(jwtCookie)).toBe(false)
    await expectSignedOut(app, browser)
  })

  test("signing in again deletes the one of the previous user", async () => {
    const { app, browser, check } = await setup()
    await check()
    expect(browser.cookies.has(jwtCookie)).toBe(true)
    await signUp(app, browser, { emailAddress: "other@example.com" })
    expect(browser.cookies.has(jwtCookie)).toBe(false)
  })

  test("only a remembered one stays after the browser closes", async () => {
    const { app, browser: remembered, check, setCookie } = await setup()
    const browser = app.openBrowser()

    await expectOk(
      browser.run("sign_in", { emailAddress: "user@example.com", password, rememberMe: false })
    )

    setCookie.mockClear()
    await check(remembered)
    await check(browser)

    expect(setCookie.mock.calls.map(([name, , options]) => [name, options.maxAge])).toEqual([
      [jwtCookie, 5 * 60],
      [jwtCookie, undefined]
    ])

    expect(setCookie.mock.calls[1]![2]).not.toHaveProperty("maxAge")
  })

  test("closing a browser that wasn't remembered makes it useless", async () => {
    const { app, check } = await setup()
    const browser = app.openBrowser()

    await expectOk(
      browser.run("sign_in", { emailAddress: "user@example.com", password, rememberMe: false })
    )

    await check(browser)
    expect(await check(browser)).toBe(0)
    const jwt = browser.cookies.get(jwtCookie)!
    browser.close()
    browser.cookies.set(jwtCookie, jwt)
    await expectSignedOut(app, browser)
  })
})

test("a first step that is waiting for the second one isn't enough", async () => {
  const { app, userId } = await setup({ key: secret }, { twoFactor: { methods: ["email_code"] } })
  await app.database.query(`UPDATE user SET two_factor_enabled = TRUE WHERE id = '${userId}'`)

  await app.database.query(
    `INSERT INTO two_factor (id, user_id, method, created_at) VALUES ('1001', '${userId}', 'email_code', 0)`
  )

  const browser = app.openBrowser()

  expect(await browser.run("sign_in", { emailAddress: "user@example.com", password })).toBe(
    "two_factor_required"
  )

  await expectSignedOut(app, browser)
  expect(browser.cookies.has(jwtCookie)).toBe(false)
})

test("it still extends the session once updateAge has passed", async () => {
  const { app, browser, check } = await setup()

  const getExpiration = async () =>
    Number((await app.database.query("SELECT expires_at FROM session"))[0]!.expires_at)

  const created = await getExpiration()

  for (let minutes = 0; minutes < 70; minutes++) {
    advanceTime(minute)
    await check(browser)
  }

  expect(await getExpiration()).toBeGreaterThanOrEqual(created + 60 * minute)
})

test("a page that can't set cookies still gets the user", async () => {
  const { check, setCookie } = await setup()

  setCookie.mockImplementation(() => {
    throw new Error("cookies can't be set while rendering")
  })

  expect(await check()).toBe(1)
  expect(await check()).toBe(1)
})

describe("changing the key", () => {
  test("a replaced secret only costs one more query", async () => {
    const { app, browser, userId, check } = await setup()
    await check()
    const claims = parse(browser.cookies.get(jwtCookie)!).claims
    const header = { alg: "HS256", typ: "session+jwt" }

    browser.cookies.set(jwtCookie, createJWT(header, claims, createSecretSignature(otherSecret)))
    expect(await check()).toBe(1)
    // Proves that the one above was only refused because of its secret.
    browser.cookies.set(jwtCookie, createJWT(header, claims, createSecretSignature(secret)))
    expect(await check()).toBe(0)
    expect(claims.session.user_id).toBe(userId)
    expect(app.logs).toEqual([])
  })

  test("every key in the list is accepted, and the first one signs", async () => {
    const { browser, check } = await setup({ key: [otherSecret, secret] })
    await check()
    const jwt = parse(browser.cookies.get(jwtCookie)!)
    expect(jwt.signature).toEqual(createSecretSignature(otherSecret)(jwt.content))

    browser.cookies.set(jwtCookie, createJWT(jwt.header, jwt.claims, createSecretSignature(secret)))
    expect(await check()).toBe(0)
  })

  test("the public keys are all published, and the first one signs", async () => {
    const [newKey, oldKey] = [createRSAKey(), privateKey]
    const before = await setup({ algorithm: "RS256", key: oldKey })
    const after = await setup({ algorithm: "RS256", key: [newKey, oldKey] })
    const [oldId] = (await getPublicKeys(before.app)).map(({ kid }) => kid)
    const ids = (await getPublicKeys(after.app)).map(({ kid }) => kid)
    expect(ids).toEqual([expect.any(String), oldId])
    expect(ids[0]).not.toBe(oldId)

    const oldJWT = await createJWTFor(before.app, before.browser, { audience })

    const newJWT = await createJWTFor(after.app, after.browser, { audience })

    expect(parse(newJWT).header.kid).toBe(ids[0])
    expect(await verifyWithPublicKey(after.app, oldJWT)).toBe(true)
    expect(await verifyWithPublicKey(after.app, newJWT)).toBe(true)
    expect(await verifyWithPublicKey(before.app, newJWT)).toBe(false)
  })
})

describe("for another service", () => {
  test("can be checked with the public key alone", async () => {
    const { app, browser, userId } = await setup({ algorithm: "RS256", key: privateKey })
    const claims = { role: "authenticated", name: "Zoë" }

    const jwt = await createJWTFor(app, browser, {
      audience,
      claims
    })

    const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
    const now = Date.now() / 1000
    expect(await verifyWithPublicKey(app, jwt)).toBe(true)
    expect(parse(jwt).claims.exp).toBe(Date.now() / 1000 + 5 * 60)
    expect(parse(jwt).header).toEqual({ alg: "RS256", typ: "JWT", kid: expect.any(String) })

    expect(parse(jwt).claims).toEqual({
      ...claims,
      iss: origin,
      sub: userId,
      aud: audience,
      session: getSessionClaim(session),
      iat: now,
      exp: now + 300
    })
  })

  test("nothing private is published", async () => {
    const { app } = await setup({ algorithm: "RS256", key: privateKey })
    const [key] = await getPublicKeys(app)

    expect(Object.keys(key!).sort()).toEqual(["alg", "e", "kid", "kty", "n", "use"])
  })

  test("isn't accepted as the cookie, even though the same key signed it", async () => {
    const { app, browser, check } = await setup({ algorithm: "RS256", key: privateKey })
    await check()
    const { tokenHash } = parse(browser.cookies.get(jwtCookie)!).claims

    const jwt = await createJWTFor(app, browser, {
      audience,
      claims: { tokenHash }
    })

    browser.cookies.set(jwtCookie, jwt)
    expect(await check()).toBe(1)
  })

  test("the public key isn't accepted as a secret", async () => {
    const { app, browser, check } = await setup({ algorithm: "RS256", key: privateKey })
    await check()
    const { header, claims } = parse(browser.cookies.get(jwtCookie)!)
    const [jwk] = await getPublicKeys(app)

    const pem = createPublicKey({ key: jwk as JsonWebKey, format: "jwk" })
      .export({ format: "pem", type: "spki" })
      .toString()

    browser.cookies.set(
      jwtCookie,
      createJWT({ ...header, alg: "HS256" }, claims, createSecretSignature(pem))
    )

    expect(await check()).toBe(1)
  })
})

test("another service's own key isn't accepted", async () => {
  const { browser, check } = await setup({ algorithm: "RS256", key: privateKey })
  await check()
  const { header, claims } = parse(browser.cookies.get(jwtCookie)!)
  const other = generateKeyPairSync("rsa", { modulusLength: 2048 })

  browser.cookies.set(
    jwtCookie,
    createJWT({ ...header, jwk: other.publicKey.export({ format: "jwk" }) }, claims, (content) =>
      sign("sha256", Buffer.from(content), other.privateKey)
    )
  )

  expect(await check()).toBe(1)
})

test("your own apps can check HS256 with the same secret, but not use it as the cookie", async () => {
  const { app, browser, check, userId } = await setup()
  const jwt = await createJWTFor(app, browser, { audience })
  const { header, claims, content, signature } = parse(jwt)
  expect(header).toEqual({ alg: "HS256", typ: "JWT" })
  expect(claims).toMatchObject({ sub: userId, aud: audience })
  expect(signature).toEqual(createSecretSignature(secret)(content))
  browser.cookies.set(jwtCookie, jwt)
  expect(await check()).toBe(1)
})

describe("public routes", () => {
  test("point Supabase to the keys", async () => {
    const { app } = await setup({ algorithm: "RS256", key: privateKey })
    const response = await get(app, "/.well-known/openid-configuration")
    expect(response.headers.get("Content-Type")).toBe("application/json")

    expect(await response.json()).toEqual({
      issuer: origin,
      jwks_uri: `${origin}/api/auth/jwks.json`,
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"]
    })

    const keys = await get(app, "/jwks.json")
    expect(keys.status).toBe(200)
    expect(keys.headers.get("Cache-Control")).toBe("public, max-age=300")
  })

  test("use the configured origin and path", async () => {
    const app = await createTestApp({
      basePath: "/auth",
      origin: "https://app.example.com",
      jwt: { algorithm: "RS256", key: privateKey }
    })

    const response = await app.auth.handleRequest({
      request: new Request("http://internal/auth/.well-known/openid-configuration")
    })

    expect(await response.json()).toMatchObject({
      issuer: "https://app.example.com",
      jwks_uri: "https://app.example.com/auth/jwks.json"
    })
  })

  test("have the keys that getJWKS returns", async () => {
    const { app } = await setup({ algorithm: "RS256", key: privateKey })
    const jwks = await app.auth.getJWKS()
    expect(jwks).toEqual(await (await get(app, "/jwks.json")).json())
    expect(jwks.keys).toHaveLength(1)
    expect(jwks.keys[0]).toMatchObject({ alg: "RS256", use: "sig", kid: expect.any(String) })

    for (const member of ["d", "p", "q", "dp", "dq", "qi", "k"]) {
      expect(jwks.keys[0]).not.toHaveProperty(member)
    }
  })

  test("a key that is in the list twice is published once", async () => {
    const key = privateKey
    const pem = `-----BEGIN PRIVATE KEY-----\n${key}\n-----END PRIVATE KEY-----`

    const { app, browser } = await setup({
      algorithm: "RS256",
      key: [key, key, pem, createRSAKey()]
    })

    const jwt = await createJWTFor(app, browser, { audience })
    const jwks = await app.auth.getJWKS()
    expect(jwks.keys).toHaveLength(2)
    expect((await jwtVerify(jwt, createLocalJWKSet(jwks))).payload.aud).toBe(audience)
    await app.auth.validateSessionJWT(jwt, { audience })
  })

  test("getJWKS says what is missing", async () => {
    const key = privateKey

    for (const jwt of [undefined, { enabled: false, algorithm: "RS256", key } as const]) {
      const app = await createTestApp({ jwt })
      await expect(app.auth.getJWKS()).rejects.toThrow("needs the jwt option, turned on")
    }

    const app = await createTestApp({ jwt: { key: secret } })
    await expect(app.auth.getJWKS()).rejects.toThrow("to be RS256")
  })

  test.each([undefined, { key: secret }])("don't exist without a public key", async (jwt) => {
    const app = await createTestApp({ jwt })
    expect((await get(app, "/jwks.json")).status).toBe(404)
    expect((await get(app, "/.well-known/openid-configuration")).status).toBe(404)
  })

  test("log a key that can't be used, without the key", async () => {
    const key = createPrivateKey(generateKeyPairSync("ec", { namedCurve: "P-384" }).privateKey)
    const app = await createTestApp({ jwt: { algorithm: "RS256", key } })
    expect((await get(app, "/jwks.json")).status).toBe(500)
    expect(app.logs).toEqual([expect.objectContaining({ type: "request_error" })])
    expect(app.logs[0]!.message).toContain("isn't a private key for RS256")
    expect(JSON.stringify(app.logs)).not.toContain(key)
  })
})

describe("options", () => {
  test.each<[string, unknown, string]>([
    ["another algorithm", { algorithm: "none", key: secret }, "algorithm must be"],
    ["ES256", { algorithm: "ES256", key: privateKey }, "must be HS256 or RS256"],
    ["EdDSA", { algorithm: "EdDSA", key: privateKey }, "must be HS256 or RS256"],
    ["an inherited name", { algorithm: "toString", key: secret }, "algorithm must be"],
    ["a short secret", { key: "short" }, "at least 32 characters"],
    ["an empty secret", { key: "" }, "at least 32 characters"],
    ["a short secret in a list", { key: [secret, "short"] }, "at least 32 characters"],
    ["an empty list", { key: [] }, "must not be empty"],
    ["a number", { key: 1 }, "jwt.key must be a string"],
    [
      "a private key without an algorithm",
      { key: `-----BEGIN PRIVATE KEY-----\n${secret}` },
      "algorithm must be set"
    ],
    ...otherKeyFormats.map(([name, key]): [string, unknown, string] => [
      `${name} without an algorithm`,
      { key },
      "algorithm must be set"
    ]),
    ["a secret instead of a private key", { algorithm: "RS256", key: secret }, "PKCS #8"],
    ["an empty private key", { algorithm: "RS256", key: "" }, "PKCS #8"],
    ["a JWT that has ended", { key: secret, expirationTime: "0s" }, "such as 5m or 1h"],
    ["one that ended before", { key: secret, expirationTime: "5m ago" }, "such as 5m or 1h"],
    ["one that lasts too long", { key: secret, expirationTime: "8d" }, "7d at most"],
    ["a number", { key: secret, expirationTime: 300 }, "such as 5m or 1h"],
    ["a date", { key: secret, expirationTime: new Date() }, "such as 5m or 1h"],
    ["another text", { key: secret, expirationTime: "soon" }, "such as 5m or 1h"],
    ["an issuer that isn't a URL", { key: secret, issuer: "example.com" }, "must be a URL"],
    ["an empty issuer", { key: secret, issuer: "" }, "must be a URL"],
    ["an empty audience", { key: secret, audience: "" }, "audience must be a string"],
    ["a list of audiences", { key: secret, audience: ["a"] }, "audience must be a string"]
  ])("refuses %s", async (_, jwt, message) => {
    await expect(createTestApp({ jwt: jwt as SessionJWTOptions })).rejects.toThrow(message)
  })

  test("takes a private key in a PEM file", async () => {
    const pair = generateKeyPairSync("rsa", { modulusLength: 3072 })
    const key = pair.privateKey.export({ format: "pem", type: "pkcs8" }).toString()
    const { check } = await setup({ algorithm: "RS256", key })
    await check()
    expect(await check()).toBe(0)
  })

  // The last two also have a modulus of 256 bytes.
  test.each([1024, 2041, 2047])("refuses an RSA key with %i bits", async (modulusLength) => {
    const key = createRSAKey(modulusLength)
    const app = await createTestApp({ jwt: { algorithm: "RS256", key } })
    expect((await get(app, "/jwks.json")).status).toBe(500)
    expect(app.logs[0]!.message).toContain("at least 2048 bits")
  })

  test("a key that isn't there yet only fails when it is used", async () => {
    const app = await createTestApp({
      setCookie: vi.fn(),
      jwt: { key: undefined! }
    })

    const browser = app.openBrowser()
    await signUp(app, browser)

    await expect(app.auth.validateRequestSessionJWT(browser.openPage())).rejects.toThrow(
      "unexpected error"
    )

    expect(app.logs[0]!.message).toContain("jwt.key is not set")
  })

  test("says what a call is missing", async () => {
    const off = await createTestApp({ setCookie: vi.fn() })
    const request = off.openBrowser().openPage()

    await expect(off.auth.validateRequestSessionJWT(request)).rejects.toThrow(
      "needs the jwt option"
    )

    const withoutCookies = await createTestApp({ jwt: { key: secret } })

    await expect(withoutCookies.auth.validateRequestSessionJWT(request)).rejects.toThrow(
      "needs the setCookie option"
    )
  })

  test.each<[SessionJWTInput, string]>([
    [{ audience: "" }, "audience must be"],
    [{ issuer: "" }, "issuer must be"],
    [{ subject: "" }, "subject must be"],
    [{ expirationTime: "8d" }, "expirationTime must be"],
    [{ key: "short" }, "key must be a private key for RS256"],
    [{ algorithm: "none" as "HS256" }, "algorithm must be"],
    ...["iss", "sub", "aud", "exp", "nbf", "iat", "jti", "session"].map(
      (name): [SessionJWTInput, string] => [
        { audience, claims: { [name]: "a" } },
        `can't include '${name}'`
      ]
    )
  ])("refuses %j", async (input, message) => {
    const { app, browser } = await setup({ algorithm: "RS256", key: privateKey })

    await expect(createJWTFor(app, browser, input)).rejects.toThrow(message)
  })
})

describe("validateSessionJWT", () => {
  test.each(algorithms)("checks a JWT with $algorithm without the database", async (jwtOptions) => {
    const { app, browser, userId } = await setup(jwtOptions, { origin })
    const { session } = await app.auth.validateRequestSessionToken(browser.openPage())

    const jwt = await createJWTFor(app, browser, {
      audience,
      claims: { role: "authenticated" }
    })

    const before = queryCount
    const result = await app.auth.validateSessionJWT(jwt, { audience })

    const expected = getValidatedSession(session)
    expect(result).toEqual(expected)
    expect(result.userId).toBe(userId)
    expect(parse(jwt).claims.role).toBe("authenticated")
    await expectInvalid(app, jwt, { audience: "https://other.example.com" })
    const [header, claims, signature] = jwt.split(".")

    for (const value of [
      `${header}.${encode({ ...decode(claims!), sub: "someone_else" })}.${signature}`,
      `${encode({ alg: "none", typ: "JWT" })}.${claims}.`,
      `${header}.${claims}`,
      `Bearer ${jwt}`,
      "",
      null!
    ]) {
      await expectInvalid(app, value)
    }

    advanceTime(5 * minute - 1)
    await app.auth.validateSessionJWT(jwt, { audience })
    advanceTime(1)
    await expectInvalid(app, jwt)
    expect(queryCount).toBe(before)
    expect(app.logs).toEqual([])
  })

  test("refuses the JWT from the cookie, whatever is in it", async () => {
    const { app, browser, check } = await setup({ key: secret }, { origin })
    await check()
    const { header, claims } = parse(browser.cookies.get(jwtCookie)!)
    const withService = { ...claims, iss: origin, aud: audience }
    await expectInvalid(app, browser.cookies.get(jwtCookie)!)
    await expectInvalid(app, createJWT(header, withService, createSecretSignature(secret)))

    // Only the type was wrong.
    await app.auth.validateSessionJWT(
      createJWT({ ...header, typ: "JWT" }, withService, createSecretSignature(secret)),
      { audience }
    )
  })

  test("the issuer option replaces the origin, and the keys are found through it", async () => {
    const issuer = `${origin}/api/auth`
    const jwtOptions = { algorithm: "RS256", key: privateKey, issuer } as const

    for (const options of [{}, { origin: undefined }]) {
      const { app, browser } = await setup(jwtOptions, options)
      const jwt = await createJWTFor(app, browser, { audience })
      expect(parse(jwt).claims.iss).toBe(issuer)
      await app.auth.validateSessionJWT(jwt, { audience })
      await expectInvalid(app, jwt, { audience, issuer: origin })

      // What Supabase does with the issuer URL.
      const configuration = (await (
        await app.auth.handleRequest({
          request: new Request(`${issuer}/.well-known/openid-configuration`)
        })
      ).json()) as { issuer: string; jwks_uri: string }

      expect(configuration.issuer).toBe(issuer)

      const keys = await app.auth.handleRequest({ request: new Request(configuration.jwks_uri) })
      expect(await keys.json()).toEqual(await app.auth.getJWKS())
    }
  })

  test("the audience is the origin, the option or the one in the call", async () => {
    const { app, browser } = await setup()
    const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
    const jwt = await app.auth.createSessionJWT(session)
    expect(parse(jwt).claims.aud).toBe(origin)
    await app.auth.validateSessionJWT(jwt)
    await expectInvalid(app, jwt)

    const configured = await setup({ key: secret, audience: "authenticated" })
    const byDefault = await createJWTFor(configured.app, configured.browser, { claims: { a: 1 } })
    expect(parse(byDefault).claims).toMatchObject({ aud: "authenticated", a: 1 })
    await configured.app.auth.validateSessionJWT(byDefault)

    const other = await createJWTFor(configured.app, configured.browser, { audience })
    expect(parse(other).claims.aud).toBe(audience)
    await configured.app.auth.validateSessionJWT(other, { audience })
    await expectInvalid(configured.app, other, {})
  })

  test("every option can be replaced when a JWT is created and checked", async () => {
    const { app, browser, userId } = await setup({
      key: secret,
      issuer: "https://default.example.com",
      audience: "default"
    })

    for (const options of algorithms) {
      const other = { ...options, issuer: "partner", audience } as const

      const key = options.algorithm === "RS256" ? privateKey : otherSecret

      const jwt = await createJWTFor(app, browser, {
        ...other,
        key,
        subject: "user@example.com",
        expirationTime: "1h",
        claims: { type: "admin" }
      })

      expect(parse(jwt).claims.exp).toBe(Date.now() / 1000 + 60 * 60)
      expect(parse(jwt).header.alg).toBe(options.algorithm)

      expect((await app.auth.validateSessionJWT(jwt, { ...other, key })).userId).toBe(userId)

      expect(parse(jwt).claims).toMatchObject({
        iss: "partner",
        sub: "user@example.com",
        aud: audience,
        type: "admin"
      })

      // Each one matters.
      await expectInvalid(app, jwt, {})
      await expectInvalid(app, jwt, { algorithm: other.algorithm, key, audience: other.audience })
      await expectInvalid(app, jwt, { algorithm: other.algorithm, key, issuer: other.issuer })
      const { key: _, ...withoutKey } = other

      await (options.algorithm === "HS256"
        ? expectInvalid(app, jwt, withoutKey)
        : expect(app.auth.validateSessionJWT(jwt, withoutKey)).rejects.toThrow("key must be a"))
    }

    // The defaults are still the same.
    const jwt = await createJWTFor(app, browser, {})
    expect((await app.auth.validateSessionJWT(jwt)).userId).toBe(userId)
    expect(parse(jwt).claims).toMatchObject({ iss: "https://default.example.com", aud: "default" })
  })

  test("a JWT signed with another key is never accepted as the cookie", async () => {
    const { browser, check } = await setup()
    await check()
    const { header, claims } = parse(browser.cookies.get(jwtCookie)!)
    browser.cookies.set(jwtCookie, createJWT(header, claims, createSecretSignature(otherSecret)))
    expect(await check()).toBe(1)
  })

  test.each<[string, TestAppOptions]>([
    ["with another origin", { origin: "https://other.example.com" }],
    ["on the same origin", { cookies: { prefix: "other" } }],
    [
      "that only has another issuer",
      {
        origin: undefined,
        jwt: { key: [otherSecret, secret], issuer: "https://other.example.com" }
      }
    ]
  ])("an app %s and the same key doesn't accept the cookies", async (_, options) => {
    const { app, browser, check } = await setup()
    await check()

    const other = await createTestApp({
      origin,
      setCookie: vi.fn(),
      jwt: { key: [otherSecret, secret] },
      ...options
    })

    // Anyone can copy the cookies of their own browser.
    const visitor = other.openBrowser()

    for (const [name, value] of browser.cookies) {
      visitor.cookies.set(
        name.replace("__Host-", options.cookies ? "__Host-other." : "__Host-"),
        value
      )
    }

    await expectSignedOut(other, visitor)
    expect(await check()).toBe(0)
    await app.auth.validateRequestSessionJWT(browser.openPage())
  })

  test("a request can't pass its address off as another app's origin", async () => {
    const { browser, check } = await setup()
    await check()
    const other = await createTestApp({ setCookie: vi.fn(), jwt: { key: secret } })
    // The address in a request can be faked.
    const visitor = other.openBrowser({ baseURL: origin })
    browser.cookies.forEach((value, name) => visitor.cookies.set(name, value))
    await expectSignedOut(other, visitor)
  })

  describe("subdomains that share their cookies", () => {
    const cookies = { domain: "example.com" }

    const setupSubdomains = async (options: TestAppOptions = {}) => {
      const jwt = { key: secret }
      const context = await setup(jwt, { origin: undefined, cookies })
      const { app, browser, check } = context

      const other = await createTestApp({
        setCookie: vi.fn(),
        createDatabase: async () => ({ ...app.database, close: async () => {} }),
        cookies,
        jwt,
        ...options
      })

      const visitor = other.openBrowser({ baseURL: "https://other.example.com" })
      await check()
      browser.cookies.forEach((value, name) => visitor.cookies.set(name, value))
      const before = queryCount
      const { userId } = await other.auth.validateRequestSessionJWT(visitor.openPage())
      expect(userId).toBe(context.userId)
      return { ...context, other, visitor, queries: queryCount - before }
    }

    test.each<[string, TestAppOptions]>([
      ["without an origin", {}],
      ["with an origin of their own", { origin: "https://other.example.com" }],
      ["with the domain written differently", { cookies: { domain: ".Example.com" } }]
    ])("share the JWT %s", async (_, options) => {
      const { browser, check, other, queries, visitor } = await setupSubdomains(options)
      expect(queries).toBe(0)
      expect(await check()).toBe(0)
      await expectOk(visitor.run("sign_out"))
      // Late responses from the first subdomain.
      browser.cookies.forEach((value, name) => visitor.cookies.set(name, value))
      await expectSignedOut(other, visitor)
    })

    test.each<[string, TestAppOptions]>([
      ["another issuer", { jwt: { key: secret, issuer: "https://other.example.com" } }],
      ["another key", { jwt: { key: otherSecret } }],
      ["another domain", { cookies: { domain: "other.example.com" } }],
      ["another path", { basePath: "/other" }]
    ])("don't with %s", async (_, options) => {
      expect((await setupSubdomains(options)).queries).toBe(1)
    })
  })

  test.each([origin, undefined])(
    "an app on another host with the same issuer doesn't accept the cookies, with %s",
    async (configuredOrigin) => {
      const jwt = { key: secret, issuer: origin }
      const { browser, check } = await setup(jwt, { origin: configuredOrigin })
      await check()
      expect(await check()).toBe(0)
      const other = await createTestApp({ setCookie: vi.fn(), jwt })
      const visitor = other.openBrowser({ baseURL: "https://other.example.com" })
      browser.cookies.forEach((value, name) => visitor.cookies.set(name, value))
      await expectSignedOut(other, visitor)
    }
  )

  test("the address of the keys never comes from the request", async () => {
    const jwt = { algorithm: "RS256", key: privateKey } as const
    const path = "/.well-known/openid-configuration"
    const url = "https://attacker.example.com"

    const withIssuer = await createTestApp({
      jwt: { ...jwt, issuer: `${origin}/api/auth` }
    })

    for (const app of [await createTestApp({ origin, jwt }), withIssuer]) {
      expect(await (await get(app, path, url)).json()).toMatchObject({
        jwks_uri: `${origin}/api/auth/jwks.json`
      })
    }

    for (const issuer of [undefined, "urn:example:auth", "ftp://example.com"]) {
      const app = await createTestApp({ jwt: { ...jwt, issuer } })
      expect((await get(app, path, url)).status).toBe(404)
    }
  })

  test("works without jwt when a key is passed", async () => {
    const app = await createTestApp({ origin })
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    const jwt = await createJWTFor(app, browser, { key: secret })
    expect(parse(jwt).claims.exp).toBe(Date.now() / 1000 + 5 * 60)

    expect(await app.auth.validateSessionJWT(jwt, { key: secret })).toMatchObject({
      userId
    })

    await expectInvalid(app, jwt, { key: otherSecret })
    expect((await get(app, "/jwks.json")).status).toBe(404)
  })

  test("a key in a call can be a list, and isn't published", async () => {
    const { app, browser } = await setup({ algorithm: "RS256", key: privateKey })
    const jwt = await createJWTFor(app, browser, { algorithm: "HS256", key: otherSecret })
    await app.auth.validateSessionJWT(jwt, { algorithm: "HS256", key: [secret, otherSecret] })
    const own = await createJWTFor(app, browser, { key: createRSAKey() })
    expect(await verifyWithPublicKey(app, own)).toBe(false)
    expect((await app.auth.getJWKS()).keys).toHaveLength(1)
  })

  test("a private key in a call is only read once, and the oldest of 100 is forgotten", async () => {
    const { app, browser } = await setup()
    const key = createRSAKey()
    // The same key in another format is read again, and making 100 RSA keys takes long.
    const pem = (width: number) => privateKey.replace(new RegExp(`.{${width}}`, "g"), "$&\n")
    const otherKeys = Array.from({ length: 100 }, (_, index) => pem(index + 1))
    const call = { algorithm: "RS256", key, audience } as const
    const jwt = await createJWTFor(app, browser, call)
    const importKey = vi.spyOn(crypto.subtle, "importKey")

    try {
      await app.auth.validateSessionJWT(jwt, call)
      await expectInvalid(app, "", call)
      expect(importKey).not.toHaveBeenCalled()

      for (const other of otherKeys) {
        await expectInvalid(app, jwt, { ...call, key: other })
      }

      importKey.mockClear()
      await app.auth.validateSessionJWT(jwt, call)
      expect(importKey).toHaveBeenCalled()
    } finally {
      importKey.mockRestore()
    }
  })

  test("a signed JWT without a session, or with a broken one, isn't accepted", async () => {
    const { app, browser } = await setup()
    const { header, claims } = parse(await createJWTFor(app, browser, { audience }))
    const accepted = createJWT(header, claims, createSecretSignature(secret))
    await app.auth.validateSessionJWT(accepted, { audience })

    for (const session of [
      undefined,
      null,
      "a",
      ...Object.keys(claims.session).map((name) => ({ ...claims.session, [name]: undefined })),
      { ...claims.session, expires_at: "1" },
      { ...claims.session, created_at: 1e20 },
      { ...claims.session, created_at: 1.5 }
    ]) {
      const jwt = createJWT(header, { ...claims, session }, createSecretSignature(secret))
      await expectInvalid(app, jwt)
    }
  })

  test("a call refuses a public key as the secret", async () => {
    const app = await createTestApp({ origin })

    for (const [name, key] of otherKeyFormats) {
      await expect(app.auth.validateSessionJWT("a", { key }), name).rejects.toThrow(
        "algorithm must be set"
      )
    }
  })

  test.each(["audience", "issuer"] as const)(
    "a call refuses a missing %s instead of using the default",
    async (option) => {
      const { app, browser } = await setup()
      const jwt = await createJWTFor(app, browser, {})
      await app.auth.validateSessionJWT(jwt)
      const message = `${option} is not set`

      await expect(createJWTFor(app, browser, { [option]: undefined })).rejects.toThrow(message)

      await expect(app.auth.validateSessionJWT(jwt, { [option]: undefined })).rejects.toThrow(
        message
      )
    }
  )

  test("a call refuses a missing key instead of using the default", async () => {
    const { app, browser } = await setup()
    await expect(createJWTFor(app, browser, { key: undefined })).rejects.toThrow("key is not set")

    await expect(app.auth.validateSessionJWT("a", { key: undefined })).rejects.toThrow(
      "key is not set"
    )
  })

  test("another app with the same secret names the issuer", async () => {
    const { app, browser, userId } = await setup()
    const jwt = await createJWTFor(app, browser, { audience })

    const other = await createTestApp({
      origin: "https://other.example.com",
      jwt: { key: [otherSecret, secret] }
    })

    await expectInvalid(other, jwt)
    const result = await other.auth.validateSessionJWT(jwt, { audience, issuer: origin })
    expect(result.userId).toBe(userId)
    const stranger = await createTestApp({ origin, jwt: { key: otherSecret } })
    await expectInvalid(stranger, jwt)
  })

  test("says what is missing", async () => {
    const off = await createTestApp({ origin })
    const browser = off.openBrowser()
    await signUp(off, browser)
    const { session } = await off.auth.validateRequestSessionToken(browser.openPage())

    await expect(off.auth.createSessionJWT(session, { audience })).rejects.toThrow(
      "needs the jwt option"
    )

    await expect(off.auth.validateSessionJWT("a", { audience })).rejects.toThrow(
      "needs the jwt option"
    )

    const app = await createTestApp({ jwt: { key: secret } })

    await expect(app.auth.validateSessionJWT("a", { audience })).rejects.toThrow(
      "needs the origin or jwt.issuer option"
    )

    await expect(app.auth.createSessionJWT(session, { audience })).rejects.toThrow(
      "needs the origin or jwt.issuer option"
    )

    await expect(app.auth.validateSessionJWT("a", { issuer: "a" })).rejects.toThrow(
      "needs the origin or jwt.audience option, or an audience"
    )

    await expect(app.auth.validateSessionJWT("a", { audience: "" })).rejects.toThrow(
      "audience must be"
    )
  })
})

describe("enabled: false", () => {
  test("reads the database every time, and ignores the cookie", async () => {
    const { app, browser, check } = await setup()
    await check()
    const jwt = browser.cookies.get(jwtCookie)!

    const off = await setup({ key: secret, enabled: false })
    expect(await off.check()).toBe(1)
    expect(await off.check()).toBe(1)
    expect(off.setCookie).not.toHaveBeenCalled()
    off.browser.cookies.set(jwtCookie, jwt)
    await off.app.auth.deleteUserSessions(off.userId)
    await expectSignedOut(off.app, off.browser)
    expect(app.logs).toEqual([])
  })

  test("creates, accepts and publishes nothing", async () => {
    const { app, browser } = await setup(
      { algorithm: "RS256", key: privateKey, enabled: false },
      { origin }
    )

    await expect(createJWTFor(app, browser, { audience })).rejects.toThrow("turned on")

    await expect(app.auth.validateSessionJWT("a", { audience })).rejects.toThrow("turned on")
    expect((await get(app, "/jwks.json")).status).toBe(404)
    expect((await get(app, "/.well-known/openid-configuration")).status).toBe(404)
  })

  test("works without a key or setCookie", async () => {
    const app = await createTestApp({ jwt: { enabled: false } })
    const browser = app.openBrowser()
    await signUp(app, browser)
    const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
    const expected = getValidatedSession(session)
    expect(await app.auth.validateRequestSessionJWT(browser.openPage())).toEqual(expected)
  })

  test("true is the same as leaving it out", async () => {
    const { check } = await setup({ key: secret, enabled: true })
    expect(await check()).toBe(1)
    expect(await check()).toBe(0)
  })
})
