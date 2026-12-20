import nodeCrypto, { createHash } from "node:crypto"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthUser } from "../../src/core/auth-database"
import type { AuthOptions, HashOptions } from "../../src/core/auth-options"
import { hasBuiltinArgon2id, hashCode, toHex } from "../../src/lib/hash"
import type { MemoryDatabase } from "../../src/lib/memory-database"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { beforeWrite } from "../helpers/before-write"
import { createTestInternals } from "../helpers/create-test-internals"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import {
  signInWithCode,
  startConnection,
  startVerifiedAction
} from "../helpers/flows"
import { generateTestKeys } from "../helpers/generate-test-keys"
import {
  action,
  errorCodeOf,
  readRefreshCookie,
  readSetCookies,
  refreshCookieFor,
  request,
  sessionIdOf,
  valuesOf
} from "../helpers/request"
import { required } from "../helpers/required"
import { insertUser, loseClaim } from "../helpers/rows"
import type { Argon2idInput } from "../helpers/stand-in-argon2id"
import { standInArgon2id } from "../helpers/stand-in-argon2id"

vi.mock("../../src/lib/hash", { spy: true })

const builtin = hasBuiltinArgon2id()

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const EMAIL = "ada@example.com"
const PASSWORD = "correct horse battery"
const NEW_PASSWORD = "staple battery horse"
const BEARER = { "x-auth-transport": "bearer" }

const ROOMY = { passwords: { capacity: 100, refill: "1m" } } as const

const passwords = (overrides: Partial<AuthOptions> = {}) =>
  createTestServer({
    password: { verifyPasswordStrength: () => true },
    ...overrides
  })

const post = (
  server: TestServer,
  name: string,
  values: object = {},
  options: Parameters<typeof action>[2] = {}
) => server.auth.handler(action(name, values, options))

const lastCode = (server: TestServer) =>
  required(server.sentCodes.at(-1), "sent code").code

const errorOf = async (response: Response) =>
  [response.status, await errorCodeOf(response)] as const

const logged = (server: TestServer, message: string) =>
  server.logCalls.find((call) => call.message === message)?.data

const stored = (server: TestServer, email = EMAIL) =>
  required(
    server.db.rows("users").find((user) => user.email === email),
    "stored user"
  )

const storedPassword = (server: TestServer, email = EMAIL) =>
  required(
    server.db
      .rows("identities")
      .find(
        (identity) =>
          identity.provider === "password" &&
          identity.userId === stored(server, email).id
      ),
    "stored password"
  )

const settings = () =>
  vi
    .mocked(hashCode)
    .mock.calls.map(([hash, , , parameters = hash]) =>
      parameters.algorithm === "scrypt"
        ? `scrypt ${parameters.cost}`
        : `argon2id ${parameters.memory}`
    )

const passwordRows = (server: TestServer) =>
  server.db.rows("identities").filter(({ provider }) => provider === "password")

async function insertUserWithPassword(
  server: TestServer,
  passwordHash: string,
  passwordSalt: string | null
) {
  const user = await insertUser(server.db, { email: EMAIL })
  await server.db.insert({
    table: "identities",
    values: {
      userId: user.id,
      provider: "password",
      providerUserId: user.id,
      passwordHash,
      passwordSalt,
      createdAt: new Date(),
      updatedAt: new Date()
    }
  })
}

async function verifySignup(server: TestServer, email = EMAIL) {
  await post(server, "start_email_code_signin", { email })
  return post(server, "verify_email_code_signin_email_code", {
    code: lastCode(server)
  })
}

async function signUp(server: TestServer, email = EMAIL, password = PASSWORD) {
  await verifySignup(server, email)
  const response = await post(server, "set_signup_password", { password })
  expect(response.status, "set the sign-up password").toBe(200)
  const body = await valuesOf<{ user: AuthUser; token: string }>(response)

  return {
    ...body,
    refreshToken: required(readRefreshCookie(response), "refresh cookie").value
  }
}

const signIn = (server: TestServer, password = PASSWORD, email = EMAIL) =>
  post(server, "sign_in", { email, password })

async function verifyReset(server: TestServer, email = EMAIL) {
  await post(server, "start_password_reset", { email })
  return post(server, "verify_password_reset_email_code", {
    code: lastCode(server)
  })
}

async function verifyWithPassword(
  server: TestServer,
  token: string,
  startPath: string,
  password = PASSWORD
) {
  await post(server, startPath, {}, { token })
  return post(
    server,
    "verify_identity_verification_user_password",
    { password },
    { token }
  )
}

function failing(table: "users" | "identities", transaction = true) {
  const db = createMemoryDatabase({ transaction })
  const state = { down: false, secrets: [] as string[] }
  const fail = (input: { values: object; where?: object }) => {
    const parameters = JSON.stringify([input.values, input.where])
    state.secrets.push(
      ...(parameters.match(/([a-z0-9]+\$[^$"]+\$)?[0-9a-f]{64}/g) ?? [])
    )

    return Promise.reject(
      new Error(`the database is down: ${parameters}`, {
        cause: new Error(`the driver said: ${parameters}`)
      })
    )
  }
  beforeWrite(db, (write) => {
    const [kind, input] = Object.entries(write)[0] as [
      string,
      { table: string; values: object; where?: object }
    ]
    if (state.down && kind !== "delete" && input.table === table) {
      return fail(input)
    }
  })

  return { database: db, state }
}

async function startBearerSignup(server: TestServer, email = EMAIL) {
  const sent = await post(
    server,
    "start_email_code_signin",
    { email },
    { headers: BEARER }
  )
  const { signInSessionToken } = await valuesOf<{
    signInSessionToken: string
  }>(sent)
  await post(
    server,
    "verify_email_code_signin_email_code",
    { code: lastCode(server), signInSessionToken },
    { headers: BEARER }
  )

  return signInSessionToken
}

describe("password sign-up", () => {
  it("verifies the address, then creates the account with its password", async () => {
    const server = await passwords()

    const verified = await verifySignup(server)
    expect(verified.status).toBe(200)
    expect(await valuesOf(verified)).toEqual({ passwordRequired: true })
    expect(readRefreshCookie(verified)).toBeUndefined()
    expect(server.db.users()).toHaveLength(0)
    expect(server.db.sessions()).toHaveLength(0)
    expect(server.db.rows("verifications")).toMatchObject([
      { verifyingAction: "signup", identityVerified: true }
    ])

    const response = await post(server, "set_signup_password", {
      password: PASSWORD
    })
    expect(response.status).toBe(200)
    const body = await valuesOf<{ user: AuthUser; token: string }>(response)
    expect(body.user).toMatchObject({ email: EMAIL, type: "user" })
    expect(body.token).toBeTruthy()
    expect(readRefreshCookie(response)?.value).toBeTruthy()

    const user = stored(server)
    expect(Object.keys(user)).not.toContain("passwordHash")
    expect(Object.keys(user)).not.toContain("passwordSalt")
    expect(server.db.rows("identities")).toEqual([
      {
        id: expect.any(String),
        userId: user.id,
        provider: "password",
        providerUserId: user.id,
        label: null,
        scope: null,
        accessToken: null,
        accessTokenExpiresAt: null,
        refreshToken: null,
        refreshTokenExpiresAt: null,
        passwordHash: expect.stringMatching(/^scrypt\$12\$[0-9a-f]{64}$/),
        passwordSalt: expect.stringMatching(/^[0-9a-f]{64}$/),
        createdAt: expect.any(Date),
        updatedAt: expect.any(Date)
      }
    ])
    expect(server.db.rows("verifications")).toHaveLength(0)
    expect(server.db.sessions()).toMatchObject([
      { userId: user.id, amr: ["otp"] }
    ])
    expect(logged(server, "signupEmailVerified")).toBeDefined()
    expect(logged(server, "signupCompleted")).toMatchObject({
      email: EMAIL,
      userId: user.id,
      authSessionId: server.db.sessions()[0]?.id
    })
  })

  it("carries the flow token in the body under bearer transport", async () => {
    const server = await passwords()

    const sent = await post(
      server,
      "start_email_code_signin",
      { email: EMAIL },
      { headers: BEARER }
    )
    const { signInSessionToken } = await valuesOf<{
      signInSessionToken: string
    }>(sent)
    const verified = await post(
      server,
      "verify_email_code_signin_email_code",
      { code: lastCode(server), signInSessionToken },
      { headers: BEARER, cookies: { none: "1" } }
    )
    expect(await valuesOf(verified)).toEqual({ passwordRequired: true })

    const response = await post(
      server,
      "set_signup_password",
      { password: PASSWORD, signInSessionToken },
      { headers: BEARER }
    )
    expect(response.status).toBe(200)
    expect(
      (await valuesOf<{ sessionToken?: string }>(response)).sessionToken
    ).toBeTruthy()
  })

  it("refuses a second code check and a password before the first", async () => {
    const server = await passwords()

    await post(server, "start_email_code_signin", { email: EMAIL })
    expect(
      await errorOf(
        await post(server, "set_signup_password", { password: PASSWORD })
      )
    ).toEqual([403, "email_address_not_verified"])

    const code = lastCode(server)
    await post(server, "verify_email_code_signin_email_code", { code })
    expect(
      await errorOf(
        await post(server, "verify_email_code_signin_email_code", { code })
      )
    ).toEqual([409, "email_address_already_verified"])
    expect(server.db.users()).toHaveLength(0)
  })

  it("keeps the sign-up open after a refused password, and spends it once", async () => {
    const server = await passwords()
    await verifySignup(server)

    expect(
      await errorOf(
        await post(server, "set_signup_password", { password: "short" })
      )
    ).toEqual([400, "invalid_password"])
    expect(
      (await post(server, "set_signup_password", { password: PASSWORD })).status
    ).toBe(200)
    expect(
      await errorOf(
        await post(server, "set_signup_password", { password: PASSWORD })
      )
    ).toEqual([401, "invalid_signup_session_token"])
    expect(server.db.users()).toHaveLength(1)
  })

  it("answers emailTaken when the address was taken meanwhile", async () => {
    const server = await passwords()
    await verifySignup(server)
    await insertUser(server.db, { email: EMAIL })

    expect(
      await errorOf(
        await post(server, "set_signup_password", { password: PASSWORD })
      )
    ).toEqual([409, "email_address_already_used"])
    expect(passwordRows(server)).toHaveLength(0)
  })

  it("answers conflict when the address is taken while the password hashes", async () => {
    const server = await passwords()
    await verifySignup(server)
    vi.mocked(hashCode).mockImplementationOnce(async () => {
      await insertUser(server.db, { email: EMAIL })
      return new Uint8Array(32)
    })

    expect(
      await errorOf(
        await post(server, "set_signup_password", { password: PASSWORD })
      )
    ).toEqual([409, "conflict"])
    expect(passwordRows(server)).toHaveLength(0)
    expect(server.db.users()).toHaveLength(1)
    expect(server.db.sessions()).toHaveLength(0)
  })

  it("answers conflict when a guest takes the address while the password hashes", async () => {
    const server = await passwords({ guest: true })
    const guest = await post(server, "sign_in_as_guest")
    const { user: guestUser } = await valuesOf<{ user: AuthUser }>(guest)
    const cookies = refreshCookieFor(
      required(readRefreshCookie(guest), "guest cookie").value,
      guestUser.id
    )
    await post(server, "start_email_code_signin", { email: EMAIL })
    await post(
      server,
      "verify_email_code_signin_email_code",
      { code: lastCode(server) },
      { cookies }
    )
    vi.mocked(hashCode).mockImplementationOnce(async () => {
      await server.db.update({
        table: "users",
        where: { id: { eq: guestUser.id } },
        values: { type: "user", email: EMAIL }
      })
      return new Uint8Array(32)
    })

    expect(
      await errorOf(
        await post(
          server,
          "set_signup_password",
          { password: PASSWORD },
          { cookies }
        )
      )
    ).toEqual([409, "conflict"])
    expect(passwordRows(server)).toHaveLength(0)
  })

  it("keeps a verified sign-up whose address was taken, without hashing", async () => {
    const verifyPasswordStrength = vi.fn(() => true)
    const server = await passwords({ password: { verifyPasswordStrength } })
    const first = await startBearerSignup(server)
    const second = await startBearerSignup(server)
    const setPassword = (signInSessionToken: string, password: string) =>
      post(
        server,
        "set_signup_password",
        { password, signInSessionToken },
        { headers: BEARER }
      )
    expect((await setPassword(first, PASSWORD)).status).toBe(200)
    expect(server.db.rows("verifications")).toHaveLength(1)

    vi.mocked(hashCode).mockClear()
    verifyPasswordStrength.mockClear()
    expect(await errorOf(await setPassword(second, NEW_PASSWORD))).toEqual([
      409,
      "email_address_already_used"
    ])
    expect(verifyPasswordStrength).toHaveBeenCalledTimes(1)
    expect(server.db.rows("verifications")).toHaveLength(1)
    expect(await errorOf(await setPassword(second, NEW_PASSWORD))).toEqual([
      409,
      "email_address_already_used"
    ])
    expect(await errorOf(await setPassword(second, "short"))).toEqual([
      400,
      "invalid_password"
    ])
    expect(server.db.rows("verifications")).toHaveLength(1)
    expect(hashCode).not.toHaveBeenCalled()
    expect(server.db.users()).toHaveLength(1)
    expect(passwordRows(server)).toHaveLength(1)
    expect((await signIn(server)).status).toBe(200)
    expect((await signIn(server, NEW_PASSWORD)).status).toBe(401)
  })

  it("upgrades a guest in place", async () => {
    const server = await passwords({ guest: true })
    const guest = await post(server, "sign_in_as_guest")
    const { user: guestUser } = await valuesOf<{ user: AuthUser }>(guest)
    const cookie = required(readRefreshCookie(guest), "guest cookie").value
    const cookies = refreshCookieFor(cookie, guestUser.id)

    await post(server, "start_email_code_signin", { email: EMAIL })
    await post(
      server,
      "verify_email_code_signin_email_code",
      { code: lastCode(server) },
      { cookies }
    )
    const response = await post(
      server,
      "set_signup_password",
      { password: PASSWORD },
      { cookies }
    )

    expect(response.status).toBe(200)
    expect(stored(server)).toMatchObject({ id: guestUser.id, type: "user" })
    expect(passwordRows(server)).toMatchObject([
      { userId: guestUser.id, providerUserId: guestUser.id }
    ])
    expect((await signIn(server)).status).toBe(200)
  })

  it("leaves the password with its account when a guest signs in to it", async () => {
    const server = await passwords({ guest: true })
    const { user } = await signUp(server)
    const guest = await post(server, "sign_in_as_guest")
    const { user: guestUser } = await valuesOf<{ user: AuthUser }>(guest)
    const cookie = required(readRefreshCookie(guest), "guest cookie").value

    const response = await post(
      server,
      "sign_in",
      { email: EMAIL, password: PASSWORD },
      { cookies: refreshCookieFor(cookie, guestUser.id) }
    )

    expect(response.status).toBe(200)
    expect(
      server.db.users().find(({ id }) => id === guestUser.id)
    ).toMatchObject({ primaryUserId: user.id })
    expect(server.db.rows("identities")).toMatchObject([
      { userId: user.id, provider: "password", providerUserId: user.id }
    ])
  })

  it("signs a known address in by code as before", async () => {
    const server = await passwords()
    const { user } = await signUp(server)
    await insertUser(server.db, { email: "grace@example.com" })

    for (const email of [EMAIL, "grace@example.com"]) {
      const response = await verifySignup(server, email)
      const body = await valuesOf<{ user?: AuthUser }>(response)
      expect(body.user?.email).toBe(email)
    }
    expect(stored(server).id).toBe(user.id)
  })

  it("answers send-code the same for a known and an unknown address", async () => {
    const server = await passwords()
    await signUp(server)

    const answers = []
    for (const email of [EMAIL, "nobody@example.com"]) {
      const response = await post(
        server,
        "start_email_code_signin",
        { email },
        { headers: BEARER }
      )
      answers.push([
        response.status,
        Object.keys(await valuesOf<object>(response))
      ])
    }

    expect(answers[0]).toEqual(answers[1])
  })
})

describe("password sign-in", () => {
  it("signs in with the address and password", async () => {
    const server = await passwords()
    const { user } = await signUp(server)

    const response = await signIn(server)

    expect(response.status).toBe(200)
    const body = await valuesOf<{ user: AuthUser; token: string }>(response)
    expect(body.user.id).toBe(user.id)
    expect(readRefreshCookie(response)?.value).toBeTruthy()
    expect(server.db.sessions().at(-1)).toMatchObject({ amr: ["pwd"] })
    expect(logged(server, "signedIn")).toMatchObject({
      userId: user.id,
      authSessionId: server.db.sessions().at(-1)?.id
    })
    await vi.waitFor(() =>
      expect(server.sentNotifications.at(-1)?.user.id).toBe(user.id)
    )
  })

  it("says the password is wrong, after hashing it once", async () => {
    const server = await passwords()
    const { user } = await signUp(server)

    vi.mocked(hashCode).mockClear()
    const response = await signIn(server, NEW_PASSWORD)

    expect(response.headers.getSetCookie()).toEqual([])
    expect(await errorOf(response)).toEqual([401, "incorrect_password"])
    expect(
      vi
        .mocked(hashCode)
        .mock.calls.map(([, , salt, parameters]) => [
          salt.byteLength,
          parameters
        ])
    ).toEqual([[32, { algorithm: "scrypt", cost: 12 }]])
    expect(logged(server, "signinPasswordVerificationFailed")).toEqual(
      expect.objectContaining({ userId: user.id })
    )
    expect(server.db.sessions()).toHaveLength(1)
  })

  it("says no account has the address, without hashing or limiting", async () => {
    const server = await passwords({ rateLimit: { storage: "database" } })
    await signUp(server)
    const limits = server.db.rows("rateLimits").length

    vi.mocked(hashCode).mockClear()
    for (let attempt = 0; attempt < 6; attempt++) {
      expect(
        await errorOf(await signIn(server, PASSWORD, "nobody@example.com"))
      ).toEqual([404, "user_not_found"])
    }

    expect(hashCode).not.toHaveBeenCalled()
    expect(server.db.rows("rateLimits")).toHaveLength(limits)
    expect(logged(server, "signinPasswordVerificationFailed")).toBeUndefined()
    expect(server.db.sessions()).toHaveLength(1)
  })

  it("says the password is wrong for an account with none, under the same limit", async () => {
    const server = await passwords({ rateLimit: { storage: "database" } })
    const grace = await insertUser(server.db, {
      email: "grace@example.com"
    })

    vi.mocked(hashCode).mockClear()
    for (let attempt = 0; attempt < 5; attempt++) {
      expect(
        await errorOf(await signIn(server, PASSWORD, "grace@example.com"))
      ).toEqual([401, "incorrect_password"])
    }
    expect(
      await errorOf(await signIn(server, PASSWORD, "grace@example.com"))
    ).toEqual([429, "rate_limited"])

    expect(hashCode).not.toHaveBeenCalled()
    expect(server.db.rows("rateLimits").map((row) => row.key)).toContain(
      `password:${grace.id}`
    )
    expect(logged(server, "signinPasswordVerificationFailed")).toEqual(
      expect.objectContaining({ userId: grace.id })
    )
  })

  it("treats a password outside the rules as a wrong one", async () => {
    const server = await passwords()
    await signUp(server)

    for (const password of [
      "",
      "short",
      ` ${PASSWORD}`,
      "caf\u00e9 au lait 12"
    ]) {
      expect(await errorOf(await signIn(server, password)), password).toEqual([
        401,
        "incorrect_password"
      ])
    }
  })

  it("requires both fields", async () => {
    const server = await passwords()

    expect(
      await errorOf(await post(server, "sign_in", { email: EMAIL }))
    ).toEqual([400, "invalid_field"])
    expect(
      await errorOf(await post(server, "sign_in", { password: PASSWORD }))
    ).toEqual([400, "invalid_field"])
    expect(
      await errorOf(
        await post(server, "sign_in", {
          email: "not an address",
          password: PASSWORD
        })
      )
    ).toEqual([400, "invalid_email_address"])
  })

  it("allows five attempts a minute for one account, right or wrong", async () => {
    const server = await passwords()
    await signUp(server)
    vi.useFakeTimers({ toFake: ["Date"] })

    for (let attempt = 0; attempt < 5; attempt++) {
      expect((await signIn(server, NEW_PASSWORD)).status).toBe(401)
    }
    vi.mocked(hashCode).mockClear()
    expect(await errorOf(await signIn(server))).toEqual([429, "rate_limited"])
    expect(hashCode).not.toHaveBeenCalled()

    vi.setSystemTime(Date.now() + 61_000)
    expect((await signIn(server)).status).toBe(200)
  })

  it("hashes at the configured cost", async () => {
    const server = await passwords({ hash: { cost: 13 } })
    await signUp(server)

    vi.mocked(hashCode).mockClear()
    expect((await signIn(server)).status).toBe(200)
    expect(settings()).toEqual(["scrypt 13"])
    expect(storedPassword(server).passwordHash).toMatch(
      /^scrypt\$13\$[0-9a-f]{64}$/
    )
  })
})

describe("the scrypt cost", () => {
  const at = (cost: number, database: MemoryDatabase) =>
    passwords({ database, hash: { cost } })

  it("rehashes at the next sign-in once raised, and not again", async () => {
    const database = createMemoryDatabase()
    await signUp(await passwords({ database }))
    const server = await at(13, database)
    const before = { ...storedPassword(server) }
    expect(before.passwordHash).toMatch(/^scrypt\$12\$[0-9a-f]{64}$/)

    vi.mocked(hashCode).mockClear()
    expect((await signIn(server)).status).toBe(200)
    expect(settings()).toEqual(["scrypt 12", "scrypt 13"])
    const after = { ...storedPassword(server) }
    expect(after.passwordHash).toMatch(/^scrypt\$13\$[0-9a-f]{64}$/)
    expect(after.passwordSalt).toMatch(/^[0-9a-f]{64}$/)
    expect(after.passwordSalt).not.toBe(before.passwordSalt)
    expect(after.updatedAt).toEqual(before.updatedAt)

    vi.mocked(hashCode).mockClear()
    expect((await signIn(server)).status).toBe(200)
    expect(settings()).toEqual(["scrypt 13"])
    expect(storedPassword(server)).toEqual(after)
    expect(await errorOf(await signIn(server, NEW_PASSWORD))).toEqual([
      401,
      "incorrect_password"
    ])
  })

  it("rehashes when the password verifies identity", async () => {
    const database = createMemoryDatabase()
    const { refreshToken, user } = await signUp(await passwords({ database }))
    const server = await at(13, database)
    const refreshed = await post(
      server,
      "get_access_token",
      {},
      { cookies: refreshCookieFor(refreshToken, user.id) }
    )
    const { token } = await valuesOf<{ token: string }>(refreshed)

    expect(
      (await verifyWithPassword(server, token, "start_account_deletion")).status
    ).toBe(200)
    expect(storedPassword(server).passwordHash).toMatch(/^scrypt\$13\$/)
  })

  it("keeps a wrong password from rehashing", async () => {
    const database = createMemoryDatabase()
    await signUp(await passwords({ database }))
    const server = await at(13, database)
    const before = { ...storedPassword(server) }

    vi.mocked(hashCode).mockClear()
    expect((await signIn(server, NEW_PASSWORD)).status).toBe(401)
    expect(settings()).toEqual(["scrypt 12"])
    expect(storedPassword(server)).toEqual(before)
  })

  it("checks a hash stored at a higher cost with that cost, and leaves it", async () => {
    const database = createMemoryDatabase()
    await signUp(await at(14, database))
    const server = await at(13, database)
    const before = { ...storedPassword(server) }
    expect(before.passwordHash).toMatch(/^scrypt\$14\$/)

    vi.mocked(hashCode).mockClear()
    expect((await signIn(server)).status).toBe(200)
    expect(settings()).toEqual(["scrypt 14"])
    expect(storedPassword(server)).toEqual(before)
  })

  it("lets a password change made during the rehash win", async () => {
    const { changed, database } = changingDuringRehash()
    await signUp(await passwords({ database }))
    const server = await at(13, database)

    expect(await errorOf(await signIn(server))).toEqual([
      401,
      "incorrect_password"
    ])
    expect(storedPassword(server)).toMatchObject(changed)
  })
  it("signs in when another sign-in rehashed it first", async () => {
    const db = createMemoryDatabase()
    const database: MemoryDatabase = {
      ...db,
      update: async (input) => {
        const { passwordHash, passwordSalt } = input.values as {
          passwordHash?: string
          passwordSalt?: string
        }
        if (input.table === "identities" && passwordHash && passwordSalt) {
          await db.update({
            table: "identities",
            where: { provider: { eq: "password" } },
            values: { passwordHash, passwordSalt }
          })
        }
        return db.update(input)
      }
    }
    await signUp(await passwords({ database }))
    const server = await at(13, database)

    expect((await signIn(server)).status).toBe(200)
  })
})

function changingDuringRehash() {
  const db = createMemoryDatabase()
  const changed = { passwordHash: "scrypt$13$changed", passwordSalt: "changed" }
  const database: MemoryDatabase = {
    ...db,
    update: async (input) => {
      if (input.table === "identities" && "passwordHash" in input.where) {
        await db.update({
          table: "identities",
          where: { provider: { eq: "password" } },
          values: changed
        })
      }
      return db.update(input)
    }
  }

  return { changed, database }
}

const argon2idInput = (
  password: string,
  passwordSalt: string,
  memory = 16384
): Argon2idInput => ({
  message: new TextEncoder().encode(password),
  nonce: Uint8Array.from(Buffer.from(passwordSalt, "hex")),
  memory,
  passes: 3,
  parallelism: 1,
  tagLength: 32
})

const standInHash = (memory: number, password = PASSWORD) =>
  `argon2id$m=${memory},t=3,p=1$${toHex(
    standInArgon2id(argon2idInput(password, "09".repeat(32), memory))
  )}`

describe("argon2id with a supplied function", () => {
  const argon2id = standInArgon2id
  const at = (hash: HashOptions, database: MemoryDatabase) =>
    passwords({ database, hash: { argon2id, ...hash } })

  it("stores the algorithm and every parameter, and checks the password", async () => {
    const supplied = vi.fn(standInArgon2id)
    const server = await passwords({
      hash: { algorithm: "argon2id", argon2id: supplied }
    })
    await signUp(server)
    const { passwordHash, passwordSalt } = storedPassword(server)

    expect(passwordSalt).toMatch(/^[0-9a-f]{64}$/)
    expect(passwordHash).toBe(
      `argon2id$m=16384,t=3,p=1$${toHex(
        standInArgon2id(argon2idInput(PASSWORD, required(passwordSalt, "salt")))
      )}`
    )
    expect(supplied.mock.calls.at(-1)).toEqual([
      argon2idInput(PASSWORD, required(passwordSalt, "salt"))
    ])

    vi.mocked(hashCode).mockClear()
    expect((await signIn(server)).status).toBe(200)
    expect(await errorOf(await signIn(server, NEW_PASSWORD))).toEqual([
      401,
      "incorrect_password"
    ])
    expect(settings()).toEqual(["argon2id 16384", "argon2id 16384"])
    expect(storedPassword(server).passwordHash).toBe(passwordHash)
  })

  it("stores the configured memory, always at 3 passes", async () => {
    const server = await at(
      { algorithm: "argon2id", memory: 32768 },
      createMemoryDatabase()
    )
    await signUp(server)

    expect(storedPassword(server).passwordHash).toMatch(
      /^argon2id\$m=32768,t=3,p=1\$[0-9a-f]{64}$/
    )
    expect((await signIn(server)).status).toBe(200)
  })

  it("rehashes a scrypt password at the next sign-in, and not again", async () => {
    const database = createMemoryDatabase()
    await signUp(await passwords({ database }))
    const server = await at({ algorithm: "argon2id" }, database)
    const before = { ...storedPassword(server) }

    vi.mocked(hashCode).mockClear()
    expect((await signIn(server)).status).toBe(200)
    expect(settings()).toEqual(["scrypt 12", "argon2id 16384"])
    const after = { ...storedPassword(server) }
    expect(after.passwordHash).toMatch(
      /^argon2id\$m=16384,t=3,p=1\$[0-9a-f]{64}$/
    )
    expect(after.passwordSalt).not.toBe(before.passwordSalt)
    expect(after.updatedAt).toEqual(before.updatedAt)

    vi.mocked(hashCode).mockClear()
    expect((await signIn(server)).status).toBe(200)
    expect(settings()).toEqual(["argon2id 16384"])
    expect(storedPassword(server)).toEqual(after)
    expect((await signIn(server, NEW_PASSWORD)).status).toBe(401)
  })

  it("keeps a wrong password from changing the algorithm", async () => {
    const database = createMemoryDatabase()
    await signUp(await passwords({ database }))
    const server = await at({ algorithm: "argon2id" }, database)
    const before = { ...storedPassword(server) }

    vi.mocked(hashCode).mockClear()
    expect((await signIn(server, NEW_PASSWORD)).status).toBe(401)
    expect(settings()).toEqual(["scrypt 12"])
    expect(storedPassword(server)).toEqual(before)
  })

  it("rehashes an argon2id password as scrypt while the function stays", async () => {
    const database = createMemoryDatabase()
    await signUp(await at({ algorithm: "argon2id" }, database))
    const server = await at({ cost: 13 }, database)

    vi.mocked(hashCode).mockClear()
    expect((await signIn(server)).status).toBe(200)
    expect(settings()).toEqual(["argon2id 16384", "scrypt 13"])
    expect(storedPassword(server).passwordHash).toMatch(
      /^scrypt\$13\$[0-9a-f]{64}$/
    )

    vi.mocked(hashCode).mockClear()
    expect((await signIn(server)).status).toBe(200)
    expect(settings()).toEqual(["scrypt 13"])
  })

  it("rehashes once the setting has more memory", async () => {
    const server = await at(
      { algorithm: "argon2id", memory: 32768 },
      createMemoryDatabase()
    )
    await insertUserWithPassword(server, standInHash(16384), "09".repeat(32))

    vi.mocked(hashCode).mockClear()
    expect((await signIn(server)).status).toBe(200)
    expect(settings()).toEqual(["argon2id 16384", "argon2id 32768"])
    expect(storedPassword(server).passwordHash).toMatch(
      /^argon2id\$m=32768,t=3,p=1\$[0-9a-f]{64}$/
    )
    expect((await signIn(server)).status).toBe(200)
  })

  it.each([
    ["the same", 16384],
    ["more memory", 32768],
    ["the most a row may ask for", 1048576]
  ] as const)("leaves a password stored with %s", async (_, storedMemory) => {
    const server = await at({ algorithm: "argon2id" }, createMemoryDatabase())
    const passwordHash = standInHash(storedMemory)
    await insertUserWithPassword(server, passwordHash, "09".repeat(32))

    vi.mocked(hashCode).mockClear()
    expect((await signIn(server)).status).toBe(200)
    expect(settings()).toEqual([`argon2id ${storedMemory}`])
    expect(storedPassword(server).passwordHash).toBe(passwordHash)
    expect((await signIn(server, NEW_PASSWORD)).status).toBe(401)
  })

  it("lets a password change made during the rehash win", async () => {
    const { changed, database } = changingDuringRehash()
    await signUp(await passwords({ database }))
    const server = await at({ algorithm: "argon2id" }, database)

    expect(await errorOf(await signIn(server))).toEqual([
      401,
      "incorrect_password"
    ])
    expect(storedPassword(server)).toMatchObject(changed)
  })

  it("signs in when only the rehash fails", async () => {
    const { database, state } = failing("identities")
    const { user } = await signUp(await passwords({ database }))
    const server = await at({ algorithm: "argon2id" }, database)
    const before = { ...storedPassword(server) }

    state.down = true
    const response = await signIn(server)
    state.down = false

    expect(response.status).toBe(200)
    expect(storedPassword(server)).toEqual(before)
    expect(logged(server, "password rehash failed")).toMatchObject({
      userId: user.id
    })
  })

  it("refuses a function that computes something else, storing nothing", async () => {
    const server = await passwords({
      hash: { algorithm: "argon2id", argon2id: () => new Uint8Array(32) }
    })

    expect(
      (await post(server, "start_email_code_signin", { email: EMAIL })).status
    ).toBe(500)
    expect(logged(server, "requestError")).toMatchObject({
      errorName: "AuthConfigError",
      error: expect.stringContaining(
        "hash.argon2id returned the wrong hash for a known input"
      )
    })
    expect(server.sentCodes).toHaveLength(0)
    expect(server.db.rows("verifications")).toHaveLength(0)
  })
})

describe("an argon2id password nothing here can compute", () => {
  it("answers incorrectPassword, logs the algorithm alone, and a reset recovers it", async () => {
    const database = createMemoryDatabase()
    const { user } = await signUp(
      await passwords({
        database,
        hash: { algorithm: "argon2id", argon2id: standInArgon2id }
      })
    )
    const server = await passwords({ database })
    const before = { ...storedPassword(server) }
    vi.spyOn(process, "getBuiltinModule").mockReturnValue({})

    vi.mocked(hashCode).mockClear()
    expect(await errorOf(await signIn(server))).toEqual([
      401,
      "incorrect_password"
    ])
    expect(hashCode).not.toHaveBeenCalled()
    expect(storedPassword(server)).toEqual(before)
    expect(
      server.logCalls.filter(
        ({ message }) => message === "password hash unusable"
      )
    ).toEqual([
      {
        level: "error",
        message: "password hash unusable",
        data: expect.objectContaining({
          userId: user.id,
          algorithm: "argon2id"
        })
      }
    ])
    const lines = JSON.stringify(server.logCalls)
    expect(lines).not.toContain(before.passwordHash?.slice(-64))
    expect(lines).not.toContain(before.passwordSalt)

    expect((await verifyReset(server)).status).toBe(200)
    expect(
      (
        await post(server, "set_password_reset_new_password", {
          newPassword: NEW_PASSWORD
        })
      ).status
    ).toBe(200)
    expect(storedPassword(server).passwordHash).toMatch(/^scrypt\$12\$/)
    expect((await signIn(server, NEW_PASSWORD)).status).toBe(200)
  })

  it("does the same where the built-in is there and throws", async () => {
    const server = await passwords()
    await insertUserWithPassword(server, standInHash(16384), "09".repeat(32))
    vi.spyOn(process, "getBuiltinModule").mockReturnValue({
      argon2Sync: () => {
        throw new Error("ERR_CRYPTO_ARGON2_NOT_SUPPORTED")
      }
    })

    vi.mocked(hashCode).mockClear()
    expect(await errorOf(await signIn(server))).toEqual([
      401,
      "incorrect_password"
    ])
    expect(hashCode).not.toHaveBeenCalled()
    expect(logged(server, "password hash unusable")).toMatchObject({
      algorithm: "argon2id"
    })
  })
})

describe.runIf(builtin)("argon2id built into the runtime", () => {
  const derive = (password: string, passwordSalt: string) =>
    toHex(
      nodeCrypto.argon2Sync("argon2id", argon2idInput(password, passwordSalt))
    )

  it("hashes at 16 MiB, 3 passes and 1 thread with no function given", async () => {
    const server = await passwords({ hash: { algorithm: "argon2id" } })
    await signUp(server)
    const { passwordHash, passwordSalt } = storedPassword(server)

    expect(passwordHash).toBe(
      `argon2id$m=16384,t=3,p=1$${derive(PASSWORD, required(passwordSalt, "salt"))}`
    )
    expect((await signIn(server)).status).toBe(200)
    expect(await errorOf(await signIn(server, NEW_PASSWORD))).toEqual([
      401,
      "incorrect_password"
    ])
  })

  it("checks an argon2id password while scrypt is configured, and rehashes it", async () => {
    const database = createMemoryDatabase()
    await signUp(await passwords({ database, hash: { algorithm: "argon2id" } }))
    const server = await passwords({ database })

    vi.mocked(hashCode).mockClear()
    expect((await signIn(server)).status).toBe(200)
    expect(settings()).toEqual(["argon2id 16384", "scrypt 12"])
    expect(storedPassword(server).passwordHash).toMatch(
      /^scrypt\$12\$[0-9a-f]{64}$/
    )
    expect((await signIn(server)).status).toBe(200)
  })

  it("rehashes a scrypt password with the built-in", async () => {
    const database = createMemoryDatabase()
    await signUp(await passwords({ database }))
    const server = await passwords({
      database,
      hash: { algorithm: "argon2id" }
    })

    expect((await signIn(server)).status).toBe(200)
    const { passwordHash, passwordSalt } = storedPassword(server)
    expect(passwordHash).toBe(
      `argon2id$m=16384,t=3,p=1$${derive(PASSWORD, required(passwordSalt, "salt"))}`
    )
    expect((await signIn(server)).status).toBe(200)
  })
})

describe("a stored password hash", () => {
  const HEX = "ab".repeat(32)
  const SALT = "cd".repeat(32)

  it.each([
    ["no algorithm", HEX, SALT, "unknown"],
    ["a cost and no algorithm", `12$${HEX}`, SALT, "unknown"],
    ["an algorithm it does not have", `bcrypt$12$${HEX}`, SALT, "unknown"],
    ["argon2i", `argon2i$m=16384,t=3,p=1$${HEX}`, SALT, "unknown"],
    ["a capitalised algorithm", `Scrypt$12$${HEX}`, SALT, "unknown"],
    ["an empty hash", "", SALT, "unknown"],
    ["a scrypt cost below 12", `scrypt$11$${HEX}`, SALT, "scrypt"],
    ["a scrypt cost above 20", `scrypt$21$${HEX}`, SALT, "scrypt"],
    ["a scrypt cost that is not a number", `scrypt$1e$${HEX}`, SALT, "scrypt"],
    ["no scrypt cost", `scrypt$${HEX}`, SALT, "scrypt"],
    [
      "scrypt given argon2id parameters",
      `scrypt$m=16384,t=3,p=1$${HEX}`,
      SALT,
      "scrypt"
    ],
    ["a short hash", `scrypt$12$${"ab".repeat(31)}`, SALT, "scrypt"],
    ["a long hash", `scrypt$12$${"ab".repeat(33)}`, SALT, "scrypt"],
    ["a hash that is not hex", `scrypt$12$${"zz".repeat(32)}`, SALT, "scrypt"],
    ["a hash in capitals", `scrypt$12$${"AB".repeat(32)}`, SALT, "scrypt"],
    ["a trailing line break", `scrypt$12$${HEX}\n`, SALT, "scrypt"],
    ["no salt", `scrypt$12$${HEX}`, null, "scrypt"],
    ["an empty salt", `scrypt$12$${HEX}`, "", "scrypt"],
    [
      "argon2id memory below 16 MiB",
      `argon2id$m=16383,t=3,p=1$${HEX}`,
      SALT,
      "argon2id"
    ],
    [
      "argon2id memory above 1 GiB",
      `argon2id$m=1048577,t=3,p=1$${HEX}`,
      SALT,
      "argon2id"
    ],
    [
      "argon2id memory of eight digits",
      `argon2id$m=16777216,t=3,p=1$${HEX}`,
      SALT,
      "argon2id"
    ],
    [
      "argon2id memory with a leading zero",
      `argon2id$m=016384,t=3,p=1$${HEX}`,
      SALT,
      "argon2id"
    ],
    [
      "argon2id memory that is not a number",
      `argon2id$m=1e5,t=3,p=1$${HEX}`,
      SALT,
      "argon2id"
    ],
    [
      "argon2id passes below 3",
      `argon2id$m=16384,t=2,p=1$${HEX}`,
      SALT,
      "argon2id"
    ],
    [
      "argon2id passes above 10",
      `argon2id$m=16384,t=11,p=1$${HEX}`,
      SALT,
      "argon2id"
    ],
    [
      "argon2id at 4 passes",
      `argon2id$m=16384,t=4,p=1$${HEX}`,
      SALT,
      "argon2id"
    ],
    [
      "argon2id at 10 passes",
      `argon2id$m=16384,t=10,p=1$${HEX}`,
      SALT,
      "argon2id"
    ],
    [
      "argon2id passes with a leading zero",
      `argon2id$m=16384,t=03,p=1$${HEX}`,
      SALT,
      "argon2id"
    ],
    [
      "argon2id on two threads",
      `argon2id$m=16384,t=3,p=2$${HEX}`,
      SALT,
      "argon2id"
    ],
    [
      "argon2id parameters out of order",
      `argon2id$t=3,m=16384,p=1$${HEX}`,
      SALT,
      "argon2id"
    ],
    [
      "an argon2id parameter missing",
      `argon2id$m=16384,t=3$${HEX}`,
      SALT,
      "argon2id"
    ],
    [
      "an argon2id parameter too many",
      `argon2id$m=16384,t=3,p=1,v=19$${HEX}`,
      SALT,
      "argon2id"
    ],
    ["argon2id given a scrypt cost", `argon2id$12$${HEX}`, SALT, "argon2id"],
    [
      "argon2id with no salt",
      `argon2id$m=16384,t=3,p=1$${HEX}`,
      null,
      "argon2id"
    ]
  ])(
    "never matches %s, and logs the algorithm alone",
    async (_, passwordHash, passwordSalt, algorithm) => {
      const server = await passwords({ hash: { argon2id: standInArgon2id } })
      await insertUserWithPassword(server, passwordHash, passwordSalt)

      vi.mocked(hashCode).mockClear()
      expect(await errorOf(await signIn(server))).toEqual([
        401,
        "incorrect_password"
      ])
      expect(hashCode).not.toHaveBeenCalled()
      expect(
        server.logCalls.filter(
          ({ message }) => message === "password hash unusable"
        )
      ).toEqual([
        {
          level: "error",
          message: "password hash unusable",
          data: expect.objectContaining({
            userId: stored(server).id,
            algorithm
          })
        }
      ])
      const lines = JSON.stringify(server.logCalls)
      expect(lines).not.toContain(HEX.slice(0, 16))
      expect(lines).not.toContain(SALT.slice(0, 16))
      expect(lines).not.toContain("zzzz")
    }
  )

  it("survives a salt that is not hex", async () => {
    const server = await passwords()
    await insertUserWithPassword(server, `scrypt$12$${HEX}`, "not hex")

    expect(await errorOf(await signIn(server))).toEqual([
      401,
      "incorrect_password"
    ])
    expect(logged(server, "password hash unusable")).toBeUndefined()
  })

  it("logs nothing for an account with no password", async () => {
    const server = await passwords()
    await insertUser(server.db, { email: EMAIL })

    expect(await errorOf(await signIn(server))).toEqual([
      401,
      "incorrect_password"
    ])
    expect(logged(server, "password hash unusable")).toBeUndefined()
  })
})

describe("password rules", () => {
  it.each([
    ["nine characters", "a1b2c3d4e", "invalid_password"],
    ["a hundred and one", "a".repeat(101), "invalid_password"],
    ["a leading space", ` ${PASSWORD}`, "invalid_password"],
    ["a trailing space", `${PASSWORD} `, "invalid_password"],
    ["a control character", "correct\u0000horse", "invalid_password"],
    ["a tab", "correct\thorse battery", "invalid_password"],
    ["delete", "correct\u007fhorse", "invalid_password"],
    ["an accented letter", "caf\u00e9 au lait 12", "invalid_password"],
    ["an emoji", "\u{1F511}".repeat(10), "invalid_password"],
    ["a number", 1234567890, "invalid_field"]
  ])("refuses %s", async (_, password, code) => {
    const server = await passwords()
    await verifySignup(server)

    expect(
      await errorOf(await post(server, "set_signup_password", { password }))
    ).toEqual([400, code])
    expect(server.db.users()).toHaveLength(0)
  })

  it.each([
    ["ten characters", "a1b2c3d4e5"],
    ["a hundred", "ab".repeat(50)],
    ["every printable ASCII symbol", "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~"],
    ["inner spaces", "a  b  c  d"]
  ])("accepts %s", async (_, password) => {
    const server = await passwords()
    await signUp(server, EMAIL, password)

    expect((await signIn(server, password)).status).toBe(200)
  })

  it("applies the rules to a reset and an update", async () => {
    const server = await passwords({ rateLimit: ROOMY })
    const { token } = await signUp(server)

    await verifyReset(server)
    await verifyWithPassword(server, token, "start_password_update")
    for (const newPassword of [
      "a1b2c3d4e",
      "caf\u00e9 au lait 12",
      ` ${PASSWORD}`
    ]) {
      expect(
        await errorOf(
          await post(server, "set_password_reset_new_password", {
            newPassword
          })
        )
      ).toEqual([400, "invalid_password"])
      expect(
        await errorOf(
          await post(
            server,
            "set_password_update_new_password",
            { newPassword },
            { token }
          )
        )
      ).toEqual([400, "invalid_password"])
    }
    expect((await signIn(server)).status).toBe(200)
  })

  it("refuses a compromised password at every step that sets one", async () => {
    const server = await passwords({
      password: {
        verifyPasswordStrength: (password) => password !== "password1234"
      }
    })

    await verifySignup(server)
    expect(
      await errorOf(
        await post(server, "set_signup_password", {
          password: "password1234"
        })
      )
    ).toEqual([400, "weak_password"])
    expect(server.db.users()).toHaveLength(0)
    const created = await post(server, "set_signup_password", {
      password: PASSWORD
    })
    const { token } = await valuesOf<{ token: string }>(created)

    await verifyReset(server)
    expect(
      await errorOf(
        await post(server, "set_password_reset_new_password", {
          newPassword: "password1234"
        })
      )
    ).toEqual([400, "weak_password"])

    await verifyWithPassword(server, token, "start_password_update")
    expect(
      await errorOf(
        await post(
          server,
          "set_password_update_new_password",
          { newPassword: "password1234" },
          { token }
        )
      )
    ).toEqual([400, "weak_password"])
    expect((await signIn(server)).status).toBe(200)
  })

  it.each([
    [
      "stalls",
      () => {
        vi.spyOn(AbortSignal, "timeout").mockReturnValue(
          AbortSignal.abort(new DOMException("timed out", "TimeoutError"))
        )
        vi.stubGlobal(
          "fetch",
          (_url: string, init?: RequestInit) =>
            new Promise((_resolve, reject) => {
              const signal = init?.signal
              if (signal?.aborted) reject(signal.reason)
              signal?.addEventListener("abort", () => reject(signal.reason))
            })
        )
      },
      { errorName: "TimeoutError" }
    ],
    [
      "answers 503",
      () => {
        vi.stubGlobal("fetch", async () => new Response("", { status: 503 }))
      },
      { status: 503 }
    ]
  ])(
    "accepts every new password when the breach list %s, and warns",
    async (_case, stub, data) => {
      stub()
      const server = await createTestServer({
        password: true,
        rateLimit: ROOMY
      })
      const warnings = () =>
        server.logCalls.filter(
          (call) => call.message === "password breach check unavailable"
        )

      const { token } = await signUp(server)
      expect(warnings()).toMatchObject([{ level: "warn", data }])

      await verifyWithPassword(server, token, "start_password_update")
      const updated = await post(
        server,
        "set_password_update_new_password",
        { newPassword: NEW_PASSWORD },
        { token }
      )
      expect(updated.ok).toBe(true)
      expect(warnings()).toHaveLength(2)

      await verifyReset(server)
      const reset = await post(server, "set_password_reset_new_password", {
        newPassword: PASSWORD
      })
      expect(reset.ok).toBe(true)
      expect(warnings()).toHaveLength(3)
      expect((await signIn(server)).status).toBe(200)
    }
  )

  it("checks the breach list by hash prefix", async () => {
    const breached = createHash("sha1")
      .update("password12")
      .digest("hex")
      .toUpperCase()
    const fetched: string[] = []
    vi.stubGlobal("fetch", async (url: string) => {
      fetched.push(url)
      return new Response(
        `0018A45C4D1DEF81644B54AB7F969B88D65:3\r\n${breached.slice(5)}:9\r\n`
      )
    })
    const server = await createTestServer({ password: true })

    await verifySignup(server)
    expect(
      await errorOf(
        await post(server, "set_signup_password", { password: "password1" })
      )
    ).toEqual([400, "invalid_password"])
    expect(fetched).toEqual([])

    expect(
      await errorOf(
        await post(server, "set_signup_password", { password: "password12" })
      )
    ).toEqual([400, "weak_password"])
    expect(fetched).toEqual([
      `https://api.pwnedpasswords.com/range/${breached.slice(0, 5).toLowerCase()}`
    ])

    expect(
      (await post(server, "set_signup_password", { password: PASSWORD })).status
    ).toBe(200)
    expect(JSON.stringify(fetched)).not.toContain(PASSWORD)
  })
})

describe("password reset", () => {
  it("emails a code, verifies it, sets the password and signs in", async () => {
    const server = await passwords()
    const { user } = await signUp(server)
    const before = { ...stored(server) }

    const started = await post(server, "start_password_reset", {
      email: EMAIL
    })
    expect(started.status).toBe(200)
    expect(server.sentCodes.at(-1)).toMatchObject({
      destination: EMAIL,
      purpose: "passwordReset"
    })
    expect(logged(server, "passwordResetStarted")).toMatchObject({
      userId: user.id,
      email: EMAIL
    })

    expect(
      await errorOf(
        await post(server, "set_password_reset_new_password", {
          newPassword: NEW_PASSWORD
        })
      )
    ).toEqual([403, "identity_not_verified"])

    const verified = await post(server, "verify_password_reset_email_code", {
      code: lastCode(server)
    })
    expect(verified.status).toBe(200)
    expect(logged(server, "passwordResetCodeVerified")).toMatchObject({
      userId: user.id
    })
    expect(
      await errorOf(
        await post(server, "verify_password_reset_email_code", {
          code: lastCode(server)
        })
      )
    ).toEqual([409, "identity_verification_already_completed"])

    const response = await post(server, "set_password_reset_new_password", {
      newPassword: NEW_PASSWORD
    })
    expect(response.status).toBe(200)
    const body = await valuesOf<{ user: AuthUser; token: string }>(response)
    expect(body.user.id).toBe(user.id)
    expect(readRefreshCookie(response)?.value).toBeTruthy()

    const after = storedPassword(server)
    expect(after.passwordHash).not.toBe(before.passwordHash)
    expect(after.passwordSalt).not.toBe(before.passwordSalt)
    expect(server.db.rows("verifications")).toHaveLength(0)
    expect(server.db.sessions().at(-1)).toMatchObject({ amr: ["otp"] })
    expect(logged(server, "passwordResetCompleted")).toMatchObject({
      userId: user.id,
      email: EMAIL,
      authSessionId: server.db.sessions().at(-1)?.id
    })
    await vi.waitFor(() =>
      expect(server.sentPasswordUpdates).toMatchObject([{ email: EMAIL }])
    )

    expect((await signIn(server)).status).toBe(401)
    expect((await signIn(server, NEW_PASSWORD)).status).toBe(200)
    expect(
      await errorOf(
        await post(server, "set_password_reset_new_password", {
          newPassword: PASSWORD
        })
      )
    ).toEqual([401, "invalid_password_reset_session_token"])
  })

  it("works under bearer transport", async () => {
    const server = await passwords()
    await signUp(server)

    const started = await post(
      server,
      "start_password_reset",
      { email: EMAIL },
      { headers: BEARER }
    )
    const { passwordResetSessionToken } = await valuesOf<{
      passwordResetSessionToken: string
    }>(started)
    expect(started.headers.getSetCookie()).toEqual([])
    const verified = await post(
      server,
      "verify_password_reset_email_code",
      { code: lastCode(server), passwordResetSessionToken },
      { headers: BEARER }
    )
    expect(verified.status).toBe(200)
    const response = await post(
      server,
      "set_password_reset_new_password",
      { newPassword: NEW_PASSWORD, passwordResetSessionToken },
      { headers: BEARER }
    )
    expect(response.status).toBe(200)
  })

  it("says no account has the address, and creates nothing", async () => {
    const server = await passwords({ rateLimit: { storage: "database" } })
    await signUp(server)
    const sent = server.sentCodes.length
    const limits = server.db.rows("rateLimits").length

    const response = await post(server, "start_password_reset", {
      email: "nobody@example.com"
    })

    expect(response.headers.getSetCookie()).toEqual([])
    expect(await errorOf(response)).toEqual([404, "user_not_found"])
    expect(server.sentCodes).toHaveLength(sent)
    expect(server.db.rows("verifications")).toHaveLength(0)
    expect(server.db.rows("rateLimits")).toHaveLength(limits)
    expect(logged(server, "passwordResetStarted")).toBeUndefined()
  })

  it("gives an account with no password its first one", async () => {
    const server = await passwords()
    await insertUser(server.db, { email: EMAIL })
    expect(await errorOf(await signIn(server))).toEqual([
      401,
      "incorrect_password"
    ])

    const started = await post(server, "start_password_reset", {
      email: EMAIL
    })
    expect(started.status).toBe(200)
    await post(server, "verify_password_reset_email_code", {
      code: lastCode(server)
    })
    const response = await post(server, "set_password_reset_new_password", {
      newPassword: PASSWORD
    })

    expect(response.status).toBe(200)
    expect(passwordRows(server)).toHaveLength(1)
    expect((await signIn(server)).status).toBe(200)

    await verifyReset(server)
    await post(server, "set_password_reset_new_password", {
      newPassword: NEW_PASSWORD
    })
    expect(passwordRows(server)).toHaveLength(1)
    expect((await signIn(server, NEW_PASSWORD)).status).toBe(200)
  })

  it.each([false, true])(
    "answers conflict when another request creates the row first, transaction %s",
    async (transaction) => {
      const database = createMemoryDatabase({ transaction })
      const { insert } = database
      let raced = false
      beforeWrite(database, async (write) => {
        if (
          "insert" in write &&
          write.insert.table === "identities" &&
          !raced
        ) {
          raced = true
          const { userId } = write.insert.values as { userId: string }
          await insert({
            table: "identities",
            values: {
              userId,
              provider: "password",
              providerUserId: userId,
              passwordHash: "12$other",
              passwordSalt: "other",
              createdAt: new Date(),
              updatedAt: new Date()
            }
          })
        }
      })
      const server = await passwords({ database })
      await insertUser(server.db, { email: EMAIL })
      await verifyReset(server)

      const response = await post(server, "set_password_reset_new_password", {
        newPassword: PASSWORD
      })

      expect(await errorOf(response)).toEqual([409, "conflict"])
      expect(raced).toBe(true)
      expect(passwordRows(server)).toHaveLength(1)
      expect(storedPassword(server).passwordHash).toBe("12$other")
      expect(server.db.sessions()).toHaveLength(0)
      expect((await signIn(server)).status).toBe(401)
    }
  )

  it("allows five wrong codes a minute", async () => {
    const server = await passwords()
    await signUp(server)
    await post(server, "start_password_reset", { email: EMAIL })

    for (let attempt = 0; attempt < 5; attempt++) {
      expect(
        await errorOf(
          await post(server, "verify_password_reset_email_code", {
            code: "ABCD2345"
          })
        )
      ).toEqual([401, "incorrect_email_code"])
    }
    expect(
      await errorOf(
        await post(server, "verify_password_reset_email_code", {
          code: lastCode(server)
        })
      )
    ).toEqual([429, "rate_limited"])
    expect(logged(server, "passwordResetCodeVerificationFailed")).toBeDefined()
  })

  it("counts wrong reset codes apart from the account's other codes", async () => {
    const server = await passwords({ rateLimit: { storage: "database" } })
    const { token, user } = await signUp(server)
    await post(server, "start_password_reset", { email: EMAIL })
    const resetCode = lastCode(server)

    for (let attempt = 0; attempt < 5; attempt++) {
      await post(server, "verify_password_reset_email_code", {
        code: "ABCD2345"
      })
    }
    expect(
      await errorOf(
        await post(server, "verify_password_reset_email_code", {
          code: resetCode
        })
      )
    ).toEqual([429, "rate_limited"])

    expect((await verifySignup(server)).status).toBe(200)
    await post(server, "start_account_deletion", {}, { token })
    await post(server, "issue_identity_verification_email_code", {}, { token })
    expect(
      (
        await post(
          server,
          "verify_identity_verification_email_code",
          { code: lastCode(server) },
          { token }
        )
      ).status
    ).toBe(200)
    expect(server.db.rows("rateLimits")).toContainEqual(
      expect.objectContaining({ key: `reset:${user.id}`, tokenCount: 0 })
    )
  })

  it("keeps wrong sign-in and identity codes from blocking a reset", async () => {
    const server = await passwords()
    const { token } = await signUp(server)
    await post(server, "start_password_reset", { email: EMAIL })
    const resetCode = lastCode(server)
    await post(server, "start_email_code_signin", { email: EMAIL })
    await post(server, "start_account_deletion", {}, { token })
    await post(server, "issue_identity_verification_email_code", {}, { token })

    for (let attempt = 0; attempt < 3; attempt++) {
      await post(server, "verify_email_code_signin_email_code", {
        code: "ABCD2345"
      })
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      await post(
        server,
        "verify_identity_verification_email_code",
        { code: "ABCD2345" },
        { token }
      )
    }
    expect(
      await errorOf(
        await post(server, "verify_email_code_signin_email_code", {
          code: "ABCD2345"
        })
      )
    ).toEqual([429, "rate_limited"])
    expect(
      await errorOf(
        await post(
          server,
          "verify_identity_verification_email_code",
          { code: "ABCD2345" },
          { token }
        )
      )
    ).toEqual([429, "rate_limited"])

    expect(
      (
        await post(server, "verify_password_reset_email_code", {
          code: resetCode
        })
      ).status
    ).toBe(200)
  })

  it("has its own configurable limit on wrong codes", async () => {
    const server = await passwords({
      rateLimit: { resetGuesses: { capacity: 1, refill: "1m" } }
    })
    await signUp(server)
    await post(server, "start_password_reset", { email: EMAIL })

    expect(
      await errorOf(
        await post(server, "verify_password_reset_email_code", {
          code: "ABCD2345"
        })
      )
    ).toEqual([401, "incorrect_email_code"])
    expect(
      await errorOf(
        await post(server, "verify_password_reset_email_code", {
          code: lastCode(server)
        })
      )
    ).toEqual([429, "rate_limited"])
  })

  it.each([[{}], [5], [true], [["a.b"]]])(
    "answers a flow token of %j like a missing one",
    async (flowToken) => {
      const server = await passwords()
      const { token } = await signUp(server)
      await verifySignup(server, "grace@example.com")
      await verifyReset(server)
      await verifyWithPassword(server, token, "start_password_update")

      for (const [path, body] of [
        ["verify_password_reset_email_code", { code: "ABCD2345" }],
        ["cancel_password_reset", {}],
        ["set_password_reset_new_password", { newPassword: NEW_PASSWORD }],
        ["set_signup_password", { password: NEW_PASSWORD }],
        ["set_password_update_new_password", { newPassword: NEW_PASSWORD }],
        ["cancel_password_update", {}]
      ] as const) {
        const field = path.includes("password_reset")
          ? "passwordResetSessionToken"
          : path.includes("signup")
            ? "signInSessionToken"
            : "passwordUpdateSessionToken"
        const flow = path.includes("password_reset")
          ? "password_reset"
          : path.includes("signup")
            ? "signup"
            : "password_update"
        expect(
          await errorOf(
            await post(server, path, { ...body, [field]: flowToken }, { token })
          ),
          path
        ).toEqual([401, `invalid_${flow}_session_token`])
      }
      expect(server.db.rows("verifications")).toHaveLength(3)
      expect(server.db.users()).toHaveLength(1)
      expect((await signIn(server)).status).toBe(200)
    }
  )

  it("stops working once cancelled", async () => {
    const server = await passwords()
    await signUp(server)
    await post(server, "start_password_reset", { email: EMAIL })
    const code = lastCode(server)

    expect((await post(server, "cancel_password_reset")).status).toBe(200)
    expect(
      await errorOf(
        await post(server, "verify_password_reset_email_code", { code })
      )
    ).toEqual([401, "invalid_password_reset_session_token"])
  })

  it("signs out every other session, clears their cookies and keeps other flows", async () => {
    const server = await passwords()
    const { refreshToken, user } = await signUp(server)
    const other = required(
      readRefreshCookie(await signIn(server)),
      "other cookie"
    ).value
    const native = await post(
      server,
      "sign_in",
      { email: EMAIL, password: PASSWORD },
      { headers: BEARER }
    )
    const { sessionToken } = await valuesOf<{ sessionToken: string }>(native)
    await post(server, "start_email_code_signin", { email: EMAIL })
    expect(server.db.sessions()).toHaveLength(3)

    await verifyReset(server)
    const response = await post(
      server,
      "set_password_reset_new_password",
      { newPassword: NEW_PASSWORD },
      { cookies: refreshCookieFor(refreshToken, user.id) }
    )
    expect(response.status).toBe(200)

    const issued = required(readRefreshCookie(response, user.id), "new cookie")
    expect(server.db.sessions()).toMatchObject([
      { id: sessionIdOf(issued.value), amr: ["otp"] }
    ])
    expect(
      readSetCookies(response).get(
        Object.keys(refreshCookieFor(refreshToken, user.id))[0] ?? ""
      )?.value
    ).toBe("")
    expect(server.db.rows("verifications")).toMatchObject([
      { verifyingAction: "email_code_signin" }
    ])
    for (const token of [refreshToken, other]) {
      const refreshed = await post(
        server,
        "get_access_token",
        {},
        { cookies: refreshCookieFor(token, user.id) }
      )
      expect(await valuesOf(refreshed)).toBeNull()
    }
    expect(
      await errorOf(
        await post(
          server,
          "get_access_token",
          {},
          { headers: { ...BEARER, authorization: `Bearer ${sessionToken}` } }
        )
      )
    ).toEqual([401, "invalid_auth_session_token"])
    expect(
      (
        await post(
          server,
          "get_access_token",
          {},
          { cookies: refreshCookieFor(issued.value, user.id) }
        )
      ).status
    ).toBe(200)
  })

  it("is dropped, before its code is verified, when the email address changes", async () => {
    const server = await passwords()
    const { token } = await signUp(server)
    await post(server, "start_password_reset", { email: EMAIL })
    const resetCode = lastCode(server)

    await verifyWithPassword(server, token, "start_email_address_update")
    await post(
      server,
      "set_email_address_update_new_email_address",
      { newEmail: "ada@new.example.com" },
      { token }
    )
    const changed = await post(
      server,
      "verify_email_address_update_new_email_address_verification_code",
      { code: lastCode(server) },
      { token }
    )
    expect(changed.status).toBe(200)

    expect(
      await errorOf(
        await post(server, "verify_password_reset_email_code", {
          code: resetCode
        })
      )
    ).toEqual([401, "invalid_password_reset_session_token"])
  })
})

describe("password update", () => {
  it("sets a new password once the current one verified identity", async () => {
    const server = await passwords()
    const { token, user } = await signUp(server)

    const started = await post(server, "start_password_update", {}, { token })
    expect(started.status).toBe(200)
    expect(
      await errorOf(
        await post(
          server,
          "set_password_update_new_password",
          { newPassword: NEW_PASSWORD },
          { token }
        )
      )
    ).toEqual([403, "identity_not_verified"])

    const verified = await post(
      server,
      "verify_identity_verification_user_password",
      { password: PASSWORD },
      { token }
    )
    expect(verified.status).toBe(200)
    expect(await valuesOf(verified)).toEqual({
      verifyingAction: "password_update"
    })
    expect(logged(server, "passwordUpdateUserPasswordVerified")).toMatchObject({
      userId: user.id
    })

    const response = await post(
      server,
      "set_password_update_new_password",
      { newPassword: NEW_PASSWORD },
      { token }
    )
    expect(response.status).toBe(200)
    expect(server.db.rows("verifications")).toHaveLength(0)
    expect(server.db.sessions()).toHaveLength(1)
    expect(logged(server, "passwordUpdateCompleted")).toMatchObject({
      userId: user.id,
      authSessionId: server.db.sessions()[0]?.id
    })
    await vi.waitFor(() =>
      expect(server.sentPasswordUpdates).toMatchObject([{ email: EMAIL }])
    )

    expect((await signIn(server)).status).toBe(401)
    expect((await signIn(server, NEW_PASSWORD)).status).toBe(200)
    expect(
      await errorOf(
        await post(
          server,
          "set_password_update_new_password",
          { newPassword: PASSWORD },
          { token }
        )
      )
    ).toEqual([401, "invalid_password_update_session_token"])
  })

  it("keeps the account's other sessions", async () => {
    const server = await passwords({ rateLimit: ROOMY })
    const { token } = await signUp(server)
    const other = required(
      readRefreshCookie(await signIn(server)),
      "other cookie"
    ).value
    await verifyWithPassword(server, token, "start_password_update")

    const response = await post(
      server,
      "set_password_update_new_password",
      { newPassword: NEW_PASSWORD },
      { token }
    )
    expect(response.status).toBe(200)
    expect(server.db.sessions()).toHaveLength(2)
    const refreshed = await post(
      server,
      "get_access_token",
      {},
      { cookies: refreshCookieFor(other) }
    )
    expect(await valuesOf(refreshed)).toMatchObject({
      token: expect.any(String)
    })
  })

  it("accepts an emailed code as the identity check", async () => {
    const server = await passwords()
    const { token } = await signUp(server)

    await post(server, "start_password_update", {}, { token })
    await post(server, "issue_identity_verification_email_code", {}, { token })
    await post(
      server,
      "verify_identity_verification_email_code",
      { code: lastCode(server) },
      { token }
    )
    const response = await post(
      server,
      "set_password_update_new_password",
      { newPassword: NEW_PASSWORD },
      { token }
    )

    expect(response.status).toBe(200)
    expect((await signIn(server, NEW_PASSWORD)).status).toBe(200)
  })

  it("can be cancelled once verified", async () => {
    const server = await passwords()
    const { token } = await signUp(server)
    await verifyWithPassword(server, token, "start_password_update")

    expect(
      (await post(server, "cancel_password_update", {}, { token })).status
    ).toBe(200)
    expect(
      await errorOf(
        await post(
          server,
          "set_password_update_new_password",
          { newPassword: NEW_PASSWORD },
          { token }
        )
      )
    ).toEqual([401, "invalid_password_update_session_token"])
    expect((await signIn(server)).status).toBe(200)
  })

  it("needs a signed-in caller", async () => {
    const server = await passwords()

    for (const name of [
      "start_password_update",
      "cancel_password_update",
      "set_password_update_new_password"
    ]) {
      const response = await post(server, name)
      expect(response.status, name).toBe(401)
    }
  })
})

describe("identity verification by password", () => {
  it("is refused for a wrong password, and for an account with none", async () => {
    const server = await passwords()
    const { token, user } = await signUp(server)

    const wrong = await verifyWithPassword(
      server,
      token,
      "start_account_deletion",
      NEW_PASSWORD
    )
    expect(await errorOf(wrong)).toEqual([401, "incorrect_password"])
    expect(
      logged(server, "accountDeletionUserPasswordVerificationFailed")
    ).toMatchObject({ userId: user.id })
    expect(
      (
        await post(
          server,
          "verify_identity_verification_user_password",
          { password: PASSWORD },
          { token }
        )
      ).status
    ).toBe(200)

    await insertUser(server.db, { email: "grace@example.com" })
    const signedIn = await verifySignup(server, "grace@example.com")
    const grace = await valuesOf<{ token: string }>(signedIn)
    expect(
      await errorOf(
        await verifyWithPassword(server, grace.token, "start_account_deletion")
      )
    ).toEqual([401, "incorrect_password"])
  })

  it("is single use", async () => {
    const server = await passwords()
    const { token } = await signUp(server)

    expect(
      (await verifyWithPassword(server, token, "start_account_deletion")).status
    ).toBe(200)
    expect(
      await errorOf(
        await post(
          server,
          "verify_identity_verification_user_password",
          { password: PASSWORD },
          { token }
        )
      )
    ).toEqual([401, "invalid_identity_verification_session_token"])
  })

  it("verifies only the action it was started for", async () => {
    const server = await passwords()
    const { token } = await signUp(server)

    const verified = await verifyWithPassword(
      server,
      token,
      "start_email_address_update"
    )
    expect(await valuesOf(verified)).toEqual({
      verifyingAction: "email_address_update"
    })

    expect(
      await errorOf(
        await post(
          server,
          "set_password_update_new_password",
          { newPassword: NEW_PASSWORD },
          { token }
        )
      )
    ).toEqual([401, "invalid_password_update_session_token"])
    const deleted = await server.auth.handler(
      action("confirm_account_deletion", {}, { token })
    )
    expect(deleted.status).toBe(401)
    expect(server.db.users()).toHaveLength(1)
    expect((await signIn(server)).status).toBe(200)
  })

  it("shares the sign-in attempts of the account", async () => {
    const server = await passwords()
    const { token } = await signUp(server)

    for (let attempt = 0; attempt < 5; attempt++) {
      expect((await signIn(server, NEW_PASSWORD)).status).toBe(401)
    }

    expect(
      await errorOf(
        await verifyWithPassword(server, token, "start_account_deletion")
      )
    ).toEqual([429, "rate_limited"])
  })
})

describe.each(["memory", "database"] as const)(
  "the limit on setting a password, %s storage",
  (storage) => {
    const limited = async () => {
      const verifyPasswordStrength = vi.fn(() => false)
      const server = await passwords({
        password: { verifyPasswordStrength },
        rateLimit: { storage }
      })

      return { server, verifyPasswordStrength }
    }
    const accept = (strength: ReturnType<typeof vi.fn>) => {
      strength.mockReturnValue(true)
      vi.setSystemTime(Date.now() + 61_000)
    }
    const keys = (server: TestServer) =>
      server.db.rows("rateLimits").map((row) => row.key)

    async function refusesTheSixth(
      strength: ReturnType<typeof vi.fn>,
      set: () => Promise<Response>
    ) {
      vi.useFakeTimers({ toFake: ["Date"] })
      for (let attempt = 0; attempt < 5; attempt++) {
        expect(await errorOf(await set())).toEqual([400, "weak_password"])
      }
      vi.mocked(hashCode).mockClear()
      strength.mockClear()

      const refused = await set()

      expect(refused.status).toBe(429)
      expect(refused.headers.get("retry-after")).toBe("60")
      expect(await refused.json()).toMatchObject({
        errorCode: "rate_limited",
        retryAfter: 60
      })
      expect(hashCode).not.toHaveBeenCalled()
      expect(strength).not.toHaveBeenCalled()
    }

    it("refuses the sixth sign-up password in a minute, per address", async () => {
      const { server, verifyPasswordStrength } = await limited()
      await verifySignup(server)
      const set = () =>
        post(server, "set_signup_password", { password: PASSWORD })

      await refusesTheSixth(verifyPasswordStrength, set)

      expect(server.db.users()).toHaveLength(0)
      expect(server.db.rows("verifications")).toHaveLength(1)
      if (storage === "database")
        expect(keys(server)).toContain(`password:${EMAIL}`)
      accept(verifyPasswordStrength)
      expect((await set()).status).toBe(200)
    })

    it("refuses the sixth reset password in a minute, per user", async () => {
      const { server, verifyPasswordStrength } = await limited()
      const user = await insertUser(server.db, { email: EMAIL })
      await verifyReset(server)
      const set = () =>
        post(server, "set_password_reset_new_password", {
          newPassword: NEW_PASSWORD
        })

      await refusesTheSixth(verifyPasswordStrength, set)

      expect(passwordRows(server)).toHaveLength(0)
      expect(server.db.rows("verifications")).toHaveLength(1)
      if (storage === "database")
        expect(keys(server)).toContain(`password:${user.id}`)
      accept(verifyPasswordStrength)
      expect((await set()).status).toBe(200)
    })

    it("refuses the sixth updated password in a minute, per user", async () => {
      const { server, verifyPasswordStrength } = await limited()
      await insertUser(server.db, { email: EMAIL })
      const { token, user } = await signInWithCode(server, EMAIL)
      await startVerifiedAction(server, token, "start_password_update")
      const set = () =>
        post(
          server,
          "set_password_update_new_password",
          { newPassword: NEW_PASSWORD },
          { token }
        )

      await refusesTheSixth(verifyPasswordStrength, set)

      expect(passwordRows(server)).toHaveLength(0)
      expect(server.db.rows("verifications")).toHaveLength(1)
      if (storage === "database")
        expect(keys(server)).toContain(`password:${user.id}`)
      accept(verifyPasswordStrength)
      expect((await set()).status).toBe(200)
    })

    it("spends one budget on a user's sign-ins and sets", async () => {
      const server = await passwords({ rateLimit: { storage } })
      await signUp(server)
      await verifyReset(server)
      const set = () =>
        post(server, "set_password_reset_new_password", { newPassword: "x" })

      for (let attempt = 0; attempt < 3; attempt++) {
        expect((await signIn(server, NEW_PASSWORD)).status).toBe(401)
      }
      for (let attempt = 0; attempt < 2; attempt++) {
        expect(await errorOf(await set())).toEqual([400, "invalid_password"])
      }

      expect(await errorOf(await signIn(server))).toEqual([429, "rate_limited"])
      expect(await errorOf(await set())).toEqual([429, "rate_limited"])
    })

    it("refuses a set once sign-in attempts have spent the budget", async () => {
      const server = await passwords({ rateLimit: { storage } })
      const { token } = await signUp(server)
      await startVerifiedAction(server, token, "start_password_update")
      for (let attempt = 0; attempt < 5; attempt++) {
        expect((await signIn(server, NEW_PASSWORD)).status).toBe(401)
      }

      expect(
        await errorOf(
          await post(
            server,
            "set_password_update_new_password",
            { newPassword: NEW_PASSWORD },
            { token }
          )
        )
      ).toEqual([429, "rate_limited"])
      expect((await signIn(server, NEW_PASSWORD)).status).toBe(429)
    })
  }
)

describe("the password columns", () => {
  it("never leave the server in a response, a cookie, a token, a notification or a log", async () => {
    const claimed: unknown[] = []
    const { privateKeyPem } = await generateTestKeys("ES256")
    const server = await passwords({
      multiUser: true,
      rateLimit: ROOMY,
      jwt: {
        privateKey: privateKeyPem,
        claims: (user, session) => {
          claimed.push(user, session)
          return { role: "authenticated" }
        }
      }
    })
    const seen: string[] = []
    const handler = server.auth.handler
    server.auth.handler = async (incoming) => {
      const response = await handler(incoming)
      seen.push(
        await response.clone().text(),
        response.headers.getSetCookie().join()
      )
      return response
    }
    const secrets = [PASSWORD, NEW_PASSWORD]
    const remember = () => {
      const password = storedPassword(server)
      secrets.push(
        required(password.passwordHash, "hash"),
        required(password.passwordSalt, "salt")
      )
    }

    const { token, refreshToken, user } = await signUp(server)
    remember()
    const cookies = refreshCookieFor(refreshToken, user.id)
    const ok = async (
      name: string,
      values: object = {},
      options: Parameters<typeof action>[2] = {}
    ) => {
      const response = await post(server, name, values, options)
      expect(response.ok, `${name} answered ${response.status}`).toBe(true)

      return response
    }
    const returnsUser = async (...step: Parameters<typeof ok>) => {
      const response = await ok(...step)
      expect(await response.text(), step[0]).toContain(user.id)
    }

    await returnsUser("sign_in", {
      email: EMAIL,
      password: PASSWORD
    })
    expect((await signIn(server, "not the password")).status).toBe(401)
    await returnsUser("get_access_token", {}, { cookies })
    const listed = await server.auth.handler(
      action("get_users", {}, { cookies, token })
    )
    expect(listed.status).toBe(200)
    expect(await valuesOf(listed)).toMatchObject([{ id: user.id }])
    await returnsUser("switch_user", { userId: user.id }, { cookies, token })
    await returnsUser("update_user", { name: "Ada" }, { token })
    await ok("start_email_code_signin", { email: EMAIL })
    await returnsUser("verify_email_code_signin_email_code", {
      code: lastCode(server)
    })

    await ok("start_password_update", {}, { token })
    await ok(
      "verify_identity_verification_user_password",
      { password: PASSWORD },
      { token }
    )
    await ok(
      "set_password_update_new_password",
      { newPassword: NEW_PASSWORD },
      { token }
    )
    remember()

    await ok("start_account_deletion", {}, { token })
    await ok("issue_identity_verification_email_code", {}, { token })
    await ok(
      "verify_identity_verification_email_code",
      { code: lastCode(server) },
      { token }
    )
    await ok("cancel_account_deletion", {}, { token })

    await ok("start_password_reset", { email: EMAIL })
    await ok("verify_password_reset_email_code", { code: lastCode(server) })
    const reset = await valuesOf<{ user: AuthUser; token: string }>(
      await ok("set_password_reset_new_password", { newPassword: PASSWORD })
    )
    expect(reset.user.id).toBe(user.id)
    remember()

    const signedIn = { token: reset.token }
    await ok("start_email_address_update", {}, signedIn)
    await ok(
      "verify_identity_verification_user_password",
      { password: PASSWORD },
      signedIn
    )
    await ok(
      "set_email_address_update_new_email_address",
      { newEmail: "ada@new.example.com" },
      signedIn
    )
    await returnsUser(
      "verify_email_address_update_new_email_address_verification_code",
      { code: lastCode(server) },
      signedIn
    )
    await vi.waitFor(() => expect(server.sentPasswordUpdates).toHaveLength(2))
    await vi.waitFor(() => expect(server.sentEmailChanges).toHaveLength(1))

    const tokens = seen.flatMap((text) =>
      [...text.matchAll(/eyJ[\w-]+\.([\w-]+)\.[\w-]+/g)].map(([, payload]) =>
        Buffer.from(payload ?? "", "base64url").toString()
      )
    )
    expect(tokens.length).toBeGreaterThan(5)
    expect(tokens.join()).toContain(user.id)
    expect(seen.join()).toContain("auth-ts.refresh")
    const output = JSON.stringify([
      seen,
      tokens,
      claimed,
      server.sentNotifications,
      server.sentPasswordUpdates,
      server.sentEmailChanges,
      server.sentCodes.map(({ code, ...context }) => context)
    ])
    for (const secret of [...secrets, "passwordHash", "passwordSalt"]) {
      expect(output).not.toContain(secret)
    }
    const logs = JSON.stringify(server.logCalls)
    for (const secret of [
      ...secrets,
      "passwordHash",
      "passwordSalt",
      "not the password",
      ...server.sentCodes.map(({ code }) => code)
    ]) {
      expect(logs).not.toContain(secret)
    }
    expect(new Set(secrets).size).toBe(8)
    expect(claimed.length).toBeGreaterThan(0)
    expect(server.logCalls.length).toBeGreaterThan(20)
  })
})

describe("the password row", () => {
  it("is no provider identity to any provider endpoint", async () => {
    const server = await passwords({
      baseURL: "https://app.example.com",
      providers: {
        github: { clientId: "client-id", clientSecret: "client-secret" }
      }
    })
    const { token } = await signUp(server)
    const { id } = storedPassword(server)

    const read = await server.auth.handler(
      action("get_provider_access_token", { id }, { token })
    )
    expect(await errorOf(read)).toEqual([404, "not_found"])
    expect(await server.auth.getProviderRefreshToken(id)).toBeNull()
    await startConnection(server, token)
    for (const name of [
      "start_provider_signin",
      "start_provider_connection_provider_signin"
    ]) {
      const response = await post(
        server,
        name,
        { provider: "password" },
        { token }
      )
      expect(response.status, name).toBe(404)
    }
    const callback = await server.auth.handler(
      request("GET", "/api/auth/callback/password?code=code&state=state", {
        token
      })
    )
    expect(callback.status).toBe(404)
    expect(server.db.rows("identities")).toHaveLength(1)
    expect((await signIn(server)).status).toBe(200)
  })

  it("loses its hash and salt on every read through internals.db", async () => {
    const { internals, db } = await createTestInternals()
    const values = {
      userId: "ada",
      provider: "password",
      providerUserId: "ada",
      passwordHash: `12$${"ab".repeat(32)}`,
      passwordSalt: "cd".repeat(32),
      createdAt: new Date(),
      updatedAt: new Date()
    }
    const where = { userId: { eq: "ada" } }

    const rows = [
      await internals.db.insert({ table: "identities", values }),
      ...(await internals.db.select({
        table: "identities",
        where,
        limit: 1,
        orderBy: { id: "asc" }
      })),
      ...(await internals.db.update({
        table: "identities",
        where,
        values: { passwordSalt: "ef".repeat(32) }
      })),
      ...(await internals.db.delete({ table: "identities", where }))
    ]

    expect(rows).toHaveLength(4)
    for (const row of rows) {
      expect(row).toMatchObject({ userId: "ada", provider: "password" })
      expect(Object.keys(required(row, "row"))).not.toContain("passwordHash")
      expect(Object.keys(required(row, "row"))).not.toContain("passwordSalt")
    }
    expect(db.rows("identities")).toHaveLength(0)
  })
})

describe("with passwords off", () => {
  it("has no password endpoint", async () => {
    const server = await createTestServer({
      openapi: true,
      rateLimit: { storage: "database" }
    })

    for (const name of [
      "sign_in",
      "set_signup_password",
      "start_password_reset",
      "cancel_password_reset",
      "verify_password_reset_email_code",
      "set_password_reset_new_password",
      "start_password_update",
      "cancel_password_update",
      "set_password_update_new_password",
      "verify_identity_verification_user_password"
    ]) {
      const response = await post(server, name, {
        email: EMAIL,
        password: PASSWORD
      })
      expect(response.status, name).toBe(404)
    }

    const document = await server.auth.handler(
      request("GET", "/api/auth/openapi.json")
    )
    const { components } = (await document.json()) as {
      components: { schemas: Record<string, unknown> }
    }
    expect(Object.keys(components.schemas).join()).not.toMatch(/password/)
    expect(
      server.db.rows("rateLimits").map((row) => row.key)
    ).not.toContainEqual(expect.stringContaining("password"))
  })

  it("documents every password endpoint when on", async () => {
    const server = await passwords({ openapi: true })

    const document = await server.auth.handler(
      request("GET", "/api/auth/openapi.json")
    )
    const { components } = (await document.json()) as {
      components: { schemas: Record<string, unknown> }
    }

    expect(Object.keys(components.schemas)).toEqual(
      expect.arrayContaining([
        "sign_in",
        "set_signup_password",
        "start_password_reset",
        "cancel_password_reset",
        "verify_password_reset_email_code",
        "set_password_reset_new_password",
        "start_password_update",
        "cancel_password_update",
        "set_password_update_new_password",
        "verify_identity_verification_user_password"
      ])
    )
  })

  it("creates a new account from the code alone, with no password columns", async () => {
    const server = await createTestServer()

    const response = await verifySignup(server)

    expect(response.status).toBe(200)
    const body = await valuesOf<{ user: AuthUser }>(response)
    expect(body.user.email).toBe(EMAIL)
    expect(Object.keys(stored(server))).not.toContain("passwordHash")
    expect(Object.keys(stored(server))).not.toContain("passwordSalt")
  })
})

describe("a database failure after the claim", () => {
  it("leaves a sign-up with no account and a spent flow", async () => {
    const { database, state } = failing("users")
    const server = await passwords({ database })
    await verifySignup(server)

    state.down = true
    expect(
      (await post(server, "set_signup_password", { password: PASSWORD })).status
    ).toBe(500)
    state.down = false

    expect(server.db.users()).toHaveLength(0)
    expect(server.db.sessions()).toHaveLength(0)
    expect(
      await errorOf(
        await post(server, "set_signup_password", { password: PASSWORD })
      )
    ).toEqual([401, "invalid_signup_session_token"])
    expect((await signIn(server)).status).toBe(404)
  })

  it("leaves no account when a sign-up's password write fails", async () => {
    const { database, state } = failing("identities")
    const server = await passwords({ database })
    await verifySignup(server)

    state.down = true
    const failed = await post(server, "set_signup_password", {
      password: PASSWORD
    })
    state.down = false

    expect(failed.status).toBe(500)
    expect(readRefreshCookie(failed)).toBeUndefined()
    expect(server.db.users()).toHaveLength(0)
    expect(server.db.sessions()).toHaveLength(0)
    expect(server.db.rows("identities")).toHaveLength(0)
    expect(
      await errorOf(
        await post(server, "set_signup_password", { password: PASSWORD })
      )
    ).toEqual([401, "invalid_signup_session_token"])
    expect(await errorOf(await signIn(server))).toEqual([404, "user_not_found"])
  })

  it.each([
    { when: "without transaction, signed out", transaction: false, kept: 0 },
    {
      when: "with transaction, signed in as before",
      transaction: true,
      kept: 1
    }
  ])(
    "ends the reset and keeps the old password, $when",
    async ({ transaction, kept }) => {
      const { database, state } = failing("identities", transaction)
      const server = await passwords({ database })
      await signUp(server)
      await verifyReset(server)

      state.down = true
      const failed = await post(server, "set_password_reset_new_password", {
        newPassword: NEW_PASSWORD
      })
      state.down = false

      expect(failed.status).toBe(500)
      expect(readRefreshCookie(failed)).toBeUndefined()
      expect(server.db.sessions()).toHaveLength(kept)
      expect((await signIn(server, NEW_PASSWORD)).status).toBe(401)
      expect((await signIn(server)).status).toBe(200)
      expect(
        await errorOf(
          await post(server, "set_password_reset_new_password", {
            newPassword: NEW_PASSWORD
          })
        )
      ).toEqual([401, "invalid_password_reset_session_token"])
    }
  )

  it("leaves an update with the old password and a spent flow", async () => {
    const { database, state } = failing("identities")
    const server = await passwords({ database })
    const { token } = await signUp(server)
    await verifyWithPassword(server, token, "start_password_update")

    state.down = true
    const failed = await post(
      server,
      "set_password_update_new_password",
      { newPassword: NEW_PASSWORD },
      { token }
    )
    state.down = false

    expect(failed.status).toBe(500)
    expect(
      await errorOf(
        await post(
          server,
          "set_password_update_new_password",
          { newPassword: NEW_PASSWORD },
          { token }
        )
      )
    ).toEqual([401, "invalid_password_update_session_token"])
    expect((await signIn(server, NEW_PASSWORD)).status).toBe(401)
    expect((await signIn(server)).status).toBe(200)
  })
})

describe("a database error that quotes its parameters", () => {
  const expectNoSecret = async (
    server: TestServer,
    secrets: string[],
    response: Response
  ) => {
    const output = JSON.stringify([
      await response.text(),
      response.headers.getSetCookie(),
      server.logCalls
    ])
    for (const secret of secrets) expect(output).not.toContain(secret)
    expect(output).toContain("the database is down")
    expect(output).toContain("[redacted]")
  }

  it("keeps the hash and salt of a failed insert out of the log and the answer", async () => {
    const { database, state } = failing("identities")
    const server = await passwords({ database })
    await verifySignup(server)

    state.down = true
    const failed = await post(server, "set_signup_password", {
      password: PASSWORD
    })

    expect(failed.status).toBe(500)
    expect(state.secrets).not.toEqual([])
    await expectNoSecret(server, state.secrets, failed)
  })

  it("keeps them out for a failed update, by reset, update and guest upgrade", async () => {
    const { database, state } = failing("identities")
    const server = await passwords({ database, guest: true })
    const { token } = await signUp(server)
    await signUp(server, "linus@example.com")
    await verifyReset(server, "linus@example.com")
    await verifyWithPassword(server, token, "start_password_update")
    const guest = await post(server, "sign_in_as_guest")
    const { user } = await valuesOf<{ user: AuthUser }>(guest)
    const cookies = refreshCookieFor(
      required(readRefreshCookie(guest), "guest cookie").value,
      user.id
    )
    await post(server, "start_email_code_signin", {
      email: "grace@example.com"
    })
    await post(
      server,
      "verify_email_code_signin_email_code",
      { code: lastCode(server) },
      { cookies }
    )

    state.down = true
    const failures = [
      await post(server, "set_password_reset_new_password", {
        newPassword: NEW_PASSWORD
      }),
      await post(
        server,
        "set_password_update_new_password",
        { newPassword: NEW_PASSWORD },
        { token }
      ),
      await post(
        server,
        "set_signup_password",
        { password: NEW_PASSWORD },
        { cookies }
      )
    ]

    expect(state.secrets).toHaveLength(8)
    for (const failed of failures) {
      expect(failed.status).toBe(500)
      await expectNoSecret(server, state.secrets, failed)
    }
  })

  it("signs in when only the rehash fails, and logs no value", async () => {
    const { database, state } = failing("identities")
    const { user } = await signUp(await passwords({ database }))
    const server = await passwords({ database, hash: { cost: 13 } })
    const before = { ...storedPassword(server) }

    state.down = true
    const response = await signIn(server)
    state.down = false

    expect(response.status).toBe(200)
    expect(storedPassword(server)).toEqual(before)
    expect(logged(server, "password rehash failed")).toMatchObject({
      userId: user.id
    })
    expect(logged(server, "requestError")).toBeUndefined()
    expect(state.secrets).toHaveLength(3)
    expect(state.secrets).toContain(before.passwordHash)
    await expectNoSecret(server, state.secrets, response)

    expect((await signIn(server)).status).toBe(200)
    expect(storedPassword(server).passwordHash).toMatch(/^scrypt\$13\$/)
  })

  it("scrubs the whole cause chain, and only for the password columns", async () => {
    const { database, state } = failing("identities")
    const { internals } = await createTestInternals({ database })
    const passwordHash = `12$${"ab".repeat(32)}`
    const passwordSalt = "cd".repeat(32)
    const values = {
      userId: "ada",
      provider: "password",
      providerUserId: "ada",
      createdAt: new Date(),
      updatedAt: new Date()
    }
    state.down = true

    const failures = [
      await internals.db
        .insert({
          table: "identities",
          values: { ...values, passwordHash, passwordSalt }
        })
        .catch((error: unknown) => error),
      await internals.db
        .update({
          table: "identities",
          where: { userId: { eq: "ada" } },
          values: { passwordHash: `13$${"ef".repeat(32)}`, passwordSalt }
        })
        .catch((error: unknown) => error),
      await internals.db
        .update({
          table: "identities",
          where: { passwordHash: { eq: passwordHash } },
          values: { label: "Ada" }
        })
        .catch((error: unknown) => error)
    ] as Error[]

    expect(state.secrets).toHaveLength(5)
    for (const error of failures) {
      const chain = [error, error.cause as Error]
      expect(chain.map(({ message }) => message)).toEqual([
        expect.stringMatching(/^the database is down: .*\[redacted\]/),
        expect.stringMatching(/^the driver said: .*\[redacted\]/)
      ])
      const output = JSON.stringify(
        chain.map(({ message, stack }) => [message, stack, String(error)])
      )
      for (const secret of state.secrets) expect(output).not.toContain(secret)
    }

    const parameters = JSON.stringify([
      { label: "Ada" },
      { userId: { eq: "ada" } }
    ])
    await expect(
      internals.db.update({
        table: "identities",
        where: { userId: { eq: "ada" } },
        values: { label: "Ada" }
      })
    ).rejects.toThrow(`the database is down: ${parameters}`)
  })
})

describe("password flows that race, cross or go stale", () => {
  const NEW_EMAIL = "ada@new.example.com"

  async function race(
    flow: string,
    submit: (password: string) => Promise<Response>
  ) {
    const candidates = [NEW_PASSWORD, "battery staple correct"] as const
    const responses = await Promise.all(candidates.map(submit))
    const winner = responses.findIndex(({ status }) => status < 300)

    expect(responses.filter(({ status }) => status < 300)).toHaveLength(1)
    expect([
      [401, `invalid_${flow}_session_token`],
      [409, "conflict"]
    ]).toContainEqual(
      await errorOf(required(responses[1 - winner], "losing response"))
    )

    return {
      won: required(candidates[winner], "winning password"),
      lost: required(candidates[1 - winner], "losing password")
    }
  }

  async function changeEmail(server: TestServer, token: string) {
    await verifyWithPassword(server, token, "start_email_address_update")
    await post(
      server,
      "set_email_address_update_new_email_address",
      { newEmail: NEW_EMAIL },
      { token }
    )
    const changed = await post(
      server,
      "verify_email_address_update_new_email_address_verification_code",
      { code: lastCode(server) },
      { token }
    )
    expect(changed.status).toBe(200)
  }

  async function startBearerReset(
    server: TestServer,
    verify: boolean,
    email = EMAIL
  ) {
    const started = await post(
      server,
      "start_password_reset",
      { email },
      { headers: BEARER }
    )
    const { passwordResetSessionToken } = await valuesOf<{
      passwordResetSessionToken: string
    }>(started)
    if (verify) {
      const verified = await post(
        server,
        "verify_password_reset_email_code",
        { code: lastCode(server), passwordResetSessionToken },
        { headers: BEARER }
      )
      expect(verified.status).toBe(200)
    }

    return {
      id: required(passwordResetSessionToken.split(".")[0], "reset id"),
      passwordResetSessionToken
    }
  }

  const setResetPassword = (
    server: TestServer,
    reset: { passwordResetSessionToken: string },
    newPassword = NEW_PASSWORD
  ) =>
    post(
      server,
      "set_password_reset_new_password",
      {
        newPassword,
        passwordResetSessionToken: reset.passwordResetSessionToken
      },
      { headers: BEARER }
    )

  it("creates one account from a double-submitted sign-up", async () => {
    const server = await passwords()
    await verifySignup(server)

    const { won, lost } = await race("signup", (password) =>
      post(server, "set_signup_password", { password })
    )

    expect(server.db.users()).toHaveLength(1)
    expect(server.db.sessions()).toHaveLength(1)
    expect(server.db.rows("verifications")).toHaveLength(0)
    expect((await signIn(server, won)).status).toBe(200)
    expect((await signIn(server, lost)).status).toBe(401)
  })

  it("answers conflict when a sign-up is claimed between the read and the claim", async () => {
    const server = await passwords()
    await verifySignup(server)
    loseClaim(server.db)

    expect(
      await errorOf(
        await post(server, "set_signup_password", { password: PASSWORD })
      )
    ).toEqual([409, "conflict"])
    expect(server.db.users()).toHaveLength(0)
  })

  it("answers conflict when a reset is claimed between the read and the claim", async () => {
    const server = await passwords()
    await signUp(server)
    await verifyReset(server)
    loseClaim(server.db)

    expect(
      await errorOf(
        await post(server, "set_password_reset_new_password", {
          newPassword: NEW_PASSWORD
        })
      )
    ).toEqual([409, "conflict"])
    expect((await signIn(server)).status).toBe(200)
    expect(server.sentPasswordUpdates).toHaveLength(0)
  })

  it("answers conflict when an update is claimed between the read and the claim", async () => {
    const server = await passwords({ rateLimit: ROOMY })
    const { token } = await signUp(server)
    await verifyWithPassword(server, token, "start_password_update")
    loseClaim(server.db)

    expect(
      await errorOf(
        await post(
          server,
          "set_password_update_new_password",
          { newPassword: NEW_PASSWORD },
          { token }
        )
      )
    ).toEqual([409, "conflict"])
    expect((await signIn(server)).status).toBe(200)
    expect(server.sentPasswordUpdates).toHaveLength(0)
  })

  it("sets one password from a double-submitted reset", async () => {
    const server = await passwords()
    await signUp(server)
    await verifyReset(server)

    const { won, lost } = await race("password_reset", (newPassword) =>
      post(server, "set_password_reset_new_password", { newPassword })
    )

    expect(server.db.users()).toHaveLength(1)
    expect(server.db.sessions()).toMatchObject([{ amr: ["otp"] }])
    await vi.waitFor(() => expect(server.sentPasswordUpdates).toHaveLength(1))
    expect((await signIn(server, won)).status).toBe(200)
    expect((await signIn(server, lost)).status).toBe(401)
    expect((await signIn(server)).status).toBe(401)
  })

  it("sets one password from a double-submitted update", async () => {
    const server = await passwords({ rateLimit: ROOMY })
    const { token } = await signUp(server)
    await verifyWithPassword(server, token, "start_password_update")

    const { won, lost } = await race("password_update", (newPassword) =>
      post(
        server,
        "set_password_update_new_password",
        { newPassword },
        { token }
      )
    )

    expect(server.db.users()).toHaveLength(1)
    expect(server.db.sessions()).toHaveLength(1)
    await vi.waitFor(() => expect(server.sentPasswordUpdates).toHaveLength(1))
    expect((await signIn(server, won)).status).toBe(200)
    expect((await signIn(server, lost)).status).toBe(401)
    expect((await signIn(server)).status).toBe(401)
  })

  it("refuses a token from another password flow", async () => {
    const server = await passwords()
    const { token } = await signUp(server)
    const signedIn = { token, headers: BEARER }
    const signup = await startBearerSignup(server, "grace@example.com")
    const startedReset = await post(
      server,
      "start_password_reset",
      { email: EMAIL },
      { headers: BEARER }
    )
    const { passwordResetSessionToken: reset } = await valuesOf<{
      passwordResetSessionToken: string
    }>(startedReset)
    await post(
      server,
      "verify_password_reset_email_code",
      { code: lastCode(server), passwordResetSessionToken: reset },
      { headers: BEARER }
    )
    const startedUpdate = await post(
      server,
      "start_password_update",
      {},
      signedIn
    )
    const { passwordUpdateSessionToken: update, ...identity } = await valuesOf<{
      passwordUpdateSessionToken: string
      identityVerificationSessionToken: string
    }>(startedUpdate)
    await post(
      server,
      "verify_identity_verification_user_password",
      {
        password: PASSWORD,
        identityVerificationSessionToken:
          identity.identityVerificationSessionToken
      },
      signedIn
    )
    const before = { ...stored(server) }

    const tokens = { signup, reset, update }
    const steps = {
      signup: (signInSessionToken: string) =>
        post(
          server,
          "set_signup_password",
          { password: NEW_PASSWORD, signInSessionToken },
          { headers: BEARER }
        ),
      reset: (passwordResetSessionToken: string) =>
        post(
          server,
          "set_password_reset_new_password",
          { newPassword: NEW_PASSWORD, passwordResetSessionToken },
          { headers: BEARER }
        ),
      update: (passwordUpdateSessionToken: string) =>
        post(
          server,
          "set_password_update_new_password",
          { newPassword: NEW_PASSWORD, passwordUpdateSessionToken },
          signedIn
        )
    }
    const flows = ["signup", "reset", "update"] as const
    const refusals = {
      signup: "invalid_signup_session_token",
      reset: "invalid_password_reset_session_token",
      update: "invalid_password_update_session_token"
    }
    for (const step of flows) {
      for (const flow of flows.filter((name) => name !== step)) {
        expect(
          await errorOf(await steps[step](tokens[flow])),
          `${flow} token at the ${step} step`
        ).toEqual([401, refusals[step]])
      }
    }
    expect(stored(server)).toEqual(before)
    expect(server.db.users()).toHaveLength(1)
    expect(server.db.rows("verifications")).toHaveLength(3)

    expect((await steps.update(update)).status).toBe(200)
    expect(await errorOf(await steps.reset(reset))).toEqual([
      401,
      "invalid_password_reset_session_token"
    ])
    expect((await steps.signup(signup)).status).toBe(200)
  })

  it("refuses a verified reset after the account's address changed", async () => {
    const server = await passwords()
    const { token } = await signUp(server)
    await verifyReset(server)
    await changeEmail(server, token)

    expect(
      await errorOf(
        await post(server, "set_password_reset_new_password", {
          newPassword: NEW_PASSWORD
        })
      )
    ).toEqual([401, "invalid_password_reset_session_token"])

    expect(server.db.rows("verifications")).toHaveLength(0)
    expect(server.sentPasswordUpdates).toHaveLength(0)
    expect((await signIn(server, NEW_PASSWORD, NEW_EMAIL)).status).toBe(401)
    expect((await signIn(server, PASSWORD, NEW_EMAIL)).status).toBe(200)
  })

  it("ends the account's other resets when a reset completes", async () => {
    const server = await passwords()
    await signUp(server)
    await signUp(server, "grace@example.com")
    const verified = await startBearerReset(server, true)
    const unverified = await startBearerReset(server, false)
    const completing = await startBearerReset(server, true)
    const other = await startBearerReset(server, true, "grace@example.com")

    expect((await setResetPassword(server, completing)).status).toBe(200)

    expect(server.db.rows("verifications")).toMatchObject([{ id: other.id }])
    for (const reset of [verified, unverified]) {
      expect(
        await errorOf(
          await setResetPassword(server, reset, "battery staple correct")
        )
      ).toEqual([401, "invalid_password_reset_session_token"])
    }
    expect((await signIn(server, NEW_PASSWORD)).status).toBe(200)
    expect((await setResetPassword(server, other)).status).toBe(200)
  })

  it("ends the account's resets when a password update completes", async () => {
    const server = await passwords()
    const { token } = await signUp(server)
    await signUp(server, "grace@example.com")
    const verified = await startBearerReset(server, true)
    const unverified = await startBearerReset(server, false)
    const other = await startBearerReset(server, true, "grace@example.com")
    await verifyWithPassword(server, token, "start_password_update")

    const updated = await post(
      server,
      "set_password_update_new_password",
      { newPassword: NEW_PASSWORD },
      { token }
    )
    expect(updated.status).toBe(200)

    expect(server.db.rows("verifications")).toMatchObject([{ id: other.id }])
    for (const reset of [verified, unverified]) {
      expect(
        await errorOf(
          await setResetPassword(server, reset, "battery staple correct")
        )
      ).toEqual([401, "invalid_password_reset_session_token"])
    }
    expect((await signIn(server, NEW_PASSWORD)).status).toBe(200)
  })

  it("keeps the account's resets when a password is refused or its write fails", async () => {
    const { database, state } = failing("users")
    const server = await passwords({ database })
    const { token } = await signUp(server)
    const kept = await startBearerReset(server, true)
    const failed = await startBearerReset(server, true)
    await verifyWithPassword(server, token, "start_password_update")

    expect(
      await errorOf(
        await post(
          server,
          "set_password_update_new_password",
          { newPassword: "short" },
          { token }
        )
      )
    ).toEqual([400, "invalid_password"])
    state.down = true
    expect((await setResetPassword(server, failed)).status).toBe(500)
    state.down = false

    expect((await setResetPassword(server, kept)).status).toBe(200)
  })

  it("starts no reset for an address that changes meanwhile", async () => {
    const db = createMemoryDatabase()
    const database: MemoryDatabase = {
      ...db,
      insert: async (input) => {
        if (
          "verifyingAction" in input.values &&
          input.values.verifyingAction === "password_reset"
        ) {
          await db.update({
            table: "users",
            where: { email: { eq: EMAIL } },
            values: { email: NEW_EMAIL }
          })
        }
        return db.insert(input)
      }
    }
    const server = await passwords({ database })
    await signUp(server)
    const sent = server.sentCodes.length

    const response = await post(server, "start_password_reset", {
      email: EMAIL
    })

    expect(response.headers.getSetCookie()).toEqual([])
    expect(await errorOf(response)).toEqual([404, "user_not_found"])
    expect(server.sentCodes).toHaveLength(sent)
    expect(server.db.rows("verifications")).toHaveLength(0)
    expect(storedPassword(server, NEW_EMAIL).passwordHash).toMatch(
      /^scrypt\$12\$/
    )
  })

  it("cannot finish a reset for an account deleted meanwhile", async () => {
    const server = await passwords()
    const { token } = await signUp(server)
    await verifyReset(server)
    await verifyWithPassword(server, token, "start_account_deletion")
    const deleted = await server.auth.handler(
      action("confirm_account_deletion", {}, { token })
    )
    expect(deleted.status).toBe(200)

    expect(
      await errorOf(
        await post(server, "set_password_reset_new_password", {
          newPassword: NEW_PASSWORD
        })
      )
    ).toEqual([401, "invalid_password_reset_session_token"])
    expect(server.db.users()).toHaveLength(0)
    expect(server.db.sessions()).toHaveLength(0)
    expect(server.db.rows("identities")).toHaveLength(0)
  })

  it("answers conflict for a reset whose user row is gone", async () => {
    const server = await passwords()
    const { user } = await signUp(server)
    await post(server, "start_password_reset", { email: EMAIL })
    const code = lastCode(server)
    const gone = () =>
      server.db.delete({ table: "users", where: { id: { eq: user.id } } })
    const [row] = await gone()

    expect(
      await errorOf(
        await post(server, "verify_password_reset_email_code", { code })
      )
    ).toEqual([409, "conflict"])

    await server.db.insert({ table: "users", values: required(row, "user") })
    expect(
      (await post(server, "verify_password_reset_email_code", { code })).status
    ).toBe(200)
    await gone()
    expect(
      await errorOf(
        await post(server, "set_password_reset_new_password", {
          newPassword: NEW_PASSWORD
        })
      )
    ).toEqual([409, "conflict"])
    expect(server.db.users()).toHaveLength(0)
    expect(server.db.sessions()).toHaveLength(1)
  })

  it("expires a verified flow an hour after it started", async () => {
    const server = await passwords()
    const { refreshToken, user } = await signUp(server)
    const before = { ...stored(server) }
    await verifySignup(server, "grace@example.com")
    await verifyReset(server)
    const cookies = refreshCookieFor(refreshToken, user.id)
    const signedIn = async () => {
      const refreshed = await post(server, "get_access_token", {}, { cookies })
      return { token: (await valuesOf<{ token: string }>(refreshed)).token }
    }
    await verifyWithPassword(
      server,
      (await signedIn()).token,
      "start_password_update"
    )

    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(Date.now() + 60 * 60_000)

    expect(
      await errorOf(
        await post(server, "set_signup_password", { password: NEW_PASSWORD })
      )
    ).toEqual([401, "invalid_signup_session_token"])
    expect(
      await errorOf(
        await post(server, "set_password_reset_new_password", {
          newPassword: NEW_PASSWORD
        })
      )
    ).toEqual([401, "invalid_password_reset_session_token"])
    expect(
      await errorOf(
        await post(
          server,
          "set_password_update_new_password",
          { newPassword: NEW_PASSWORD },
          await signedIn()
        )
      )
    ).toEqual([401, "invalid_password_update_session_token"])
    expect(server.db.users()).toHaveLength(1)
    expect(stored(server)).toEqual(before)
  })

  it("sets no password when the strength check throws", async () => {
    const server = await createTestServer({
      password: {
        verifyPasswordStrength: () => {
          throw new TypeError("check failed")
        }
      }
    })
    await insertUser(server.db, { email: "grace@example.com" })
    const { token } = await signInWithCode(server, "grace@example.com")
    await verifySignup(server)
    await verifyReset(server, "grace@example.com")
    await startVerifiedAction(server, token, "start_password_update")

    for (const failed of [
      await post(server, "set_signup_password", { password: PASSWORD }),
      await post(server, "set_password_reset_new_password", {
        newPassword: PASSWORD
      }),
      await post(
        server,
        "set_password_update_new_password",
        { newPassword: PASSWORD },
        { token }
      )
    ]) {
      expect(failed.status).toBe(500)
      expect(readRefreshCookie(failed)).toBeUndefined()
    }
    expect(server.db.users()).toHaveLength(1)
    expect(passwordRows(server)).toHaveLength(0)
    expect(server.db.rows("verifications")).toHaveLength(3)
    expect(server.sentPasswordUpdates).toHaveLength(0)
  })
})

describe("a transaction touching a password row", () => {
  const values = {
    userId: "ada",
    provider: "password",
    providerUserId: "ada",
    passwordHash: `12$${"ab".repeat(32)}`,
    passwordSalt: "cd".repeat(32),
    createdAt: new Date(),
    updatedAt: new Date()
  }

  it("returns no password column", async () => {
    const { internals } = await createTestInternals()

    const results = await required(
      internals.db.transaction,
      "transaction"
    )([
      { insert: { table: "identities", values } },
      {
        update: {
          table: "identities",
          where: { userId: { eq: "ada" } },
          values: { label: "Ada" }
        }
      }
    ])

    expect(JSON.stringify(results)).not.toMatch(/password(Hash|Salt)/)
    expect(results).toEqual([
      expect.objectContaining({ userId: "ada" }),
      [expect.objectContaining({ label: "Ada" })]
    ])
  })

  it("redacts the hash and salt from its error", async () => {
    const { database, state } = failing("identities")
    const { internals } = await createTestInternals({ database })
    state.down = true

    const error = (await required(
      internals.db.transaction,
      "transaction"
    )([
      { delete: { table: "sessions", where: { userId: { eq: "ada" } } } },
      { insert: { table: "identities", values } }
    ]).catch((caught: unknown) => caught)) as Error

    expect(error.message).toContain("the database is down")
    for (const secret of state.secrets) {
      expect(error.message).not.toContain(secret)
      expect((error.cause as Error).message).not.toContain(secret)
    }
    expect(state.secrets).toHaveLength(2)
  })
})
