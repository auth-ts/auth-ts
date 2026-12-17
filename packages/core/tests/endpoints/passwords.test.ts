import { createHash } from "node:crypto"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthUser } from "../../src/core/auth-database"
import type { AuthOptions } from "../../src/core/auth-options"
import { hashCode } from "../../src/lib/hash"
import type { MemoryDatabase } from "../../src/lib/memory-database"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import { generateTestKeys } from "../helpers/generate-test-keys"
import { readRefreshCookie, request } from "../helpers/request"
import { required } from "../helpers/required"
import { insertUser } from "../helpers/rows"

vi.mock("../../src/lib/hash", { spy: true })

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const EMAIL = "ada@example.com"
const PASSWORD = "correct horse battery"
const NEW_PASSWORD = "staple battery horse"
const BEARER = { "x-auth-transport": "bearer" }

const passwords = (overrides: Partial<AuthOptions> = {}) =>
  createTestServer({
    password: { verifyPasswordStrength: () => true },
    ...overrides
  })

const post = (
  server: TestServer,
  path: string,
  body: unknown = {},
  options: Parameters<typeof request>[2] = {}
) =>
  server.auth.handler(request("POST", `/api/auth${path}`, { ...options, body }))

const lastCode = (server: TestServer) =>
  required(server.sentCodes.at(-1), "sent code").code

const errorOf = async (response: Response) =>
  [
    response.status,
    ((await response.json()) as { code?: string }).code
  ] as const

const logged = (server: TestServer, message: string) =>
  server.logCalls.find((call) => call.message === message)?.data

const stored = (server: TestServer, emailAddress = EMAIL) =>
  required(
    server.db.rows("users").find((user) => user.emailAddress === emailAddress),
    "stored user"
  )

async function verifySignup(server: TestServer, emailAddress = EMAIL) {
  await post(server, "/sign-in/send-code", { emailAddress })
  return post(server, "/sign-in/code", { code: lastCode(server) })
}

async function signUp(
  server: TestServer,
  emailAddress = EMAIL,
  password = PASSWORD
) {
  await verifySignup(server, emailAddress)
  const response = await post(server, "/sign-in/set-password", { password })
  expect(response.status, "set the sign-up password").toBe(200)
  const body = (await response.json()) as { user: AuthUser; token: string }

  return {
    ...body,
    refreshToken: required(readRefreshCookie(response), "refresh cookie").value
  }
}

const signIn = (
  server: TestServer,
  password = PASSWORD,
  emailAddress = EMAIL
) => post(server, "/sign-in/password", { emailAddress, password })

async function verifyReset(server: TestServer, emailAddress = EMAIL) {
  await post(server, "/reset-password/start", { emailAddress })
  return post(server, "/reset-password/verify", { code: lastCode(server) })
}

async function verifyWithPassword(
  server: TestServer,
  token: string,
  startPath: string,
  password = PASSWORD
) {
  await post(server, startPath, {}, { token })
  return post(server, "/user/verify/password", { password }, { token })
}

/** A store whose writes can fail. */
function failing(table: "users") {
  const db = createMemoryDatabase()
  const state = { down: false }
  const fail = () => Promise.reject(new Error("the database is down"))
  const database: MemoryDatabase = {
    ...db,
    insert: (input) =>
      state.down && input.table === table ? fail() : db.insert(input),
    update: (input) =>
      state.down && input.table === table ? fail() : db.update(input)
  }

  return { database, state }
}

describe("password sign-up", () => {
  it("verifies the address, then creates the account with its password", async () => {
    const server = await passwords()

    const verified = await verifySignup(server)
    expect(verified.status).toBe(200)
    expect(await verified.json()).toEqual({ passwordRequired: true })
    expect(readRefreshCookie(verified)).toBeUndefined()
    expect(server.db.users()).toHaveLength(0)
    expect(server.db.sessions()).toHaveLength(0)
    expect(server.db.rows("verifications")).toMatchObject([
      { verifyingAction: "signup", emailAddressVerified: true }
    ])

    const response = await post(server, "/sign-in/set-password", {
      password: PASSWORD
    })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { user: AuthUser; token: string }
    expect(body.user).toMatchObject({ emailAddress: EMAIL, type: "user" })
    expect(body.token).toBeTruthy()
    expect(readRefreshCookie(response)?.value).toBeTruthy()

    const user = stored(server)
    expect(user.passwordHash).toMatch(/^12\$[0-9a-f]{64}$/)
    expect(user.passwordSalt).toMatch(/^[0-9a-f]{64}$/)
    expect(server.db.rows("verifications")).toHaveLength(0)
    expect(server.db.sessions()).toMatchObject([
      { userId: user.id, amr: ["otp"] }
    ])
    expect(logged(server, "signupEmailAddressVerified")).toBeDefined()
    expect(logged(server, "signupCompleted")).toMatchObject({
      emailAddress: EMAIL,
      userId: user.id,
      authSessionId: server.db.sessions()[0]?.id
    })
  })

  it("carries the flow token in the body under bearer transport", async () => {
    const server = await passwords()

    const sent = await post(
      server,
      "/sign-in/send-code",
      { emailAddress: EMAIL },
      { headers: BEARER }
    )
    const { signInSessionToken } = (await sent.json()) as {
      signInSessionToken: string
    }
    const verified = await post(
      server,
      "/sign-in/code",
      { code: lastCode(server), signInSessionToken },
      { headers: BEARER, cookies: { none: "1" } }
    )
    expect(await verified.json()).toEqual({ passwordRequired: true })

    const response = await post(
      server,
      "/sign-in/set-password",
      { password: PASSWORD, signInSessionToken },
      { headers: BEARER }
    )
    expect(response.status).toBe(200)
    expect(
      ((await response.json()) as { sessionToken?: string }).sessionToken
    ).toBeTruthy()
  })

  it("refuses a second code check and a password before the first", async () => {
    const server = await passwords()

    await post(server, "/sign-in/send-code", { emailAddress: EMAIL })
    expect(
      await errorOf(
        await post(server, "/sign-in/set-password", { password: PASSWORD })
      )
    ).toEqual([403, "emailAddressNotVerified"])

    const code = lastCode(server)
    await post(server, "/sign-in/code", { code })
    expect(
      await errorOf(await post(server, "/sign-in/code", { code }))
    ).toEqual([409, "emailAddressAlreadyVerified"])
    expect(server.db.users()).toHaveLength(0)
  })

  it("keeps the sign-up open after a refused password, and spends it once", async () => {
    const server = await passwords()
    await verifySignup(server)

    expect(
      await errorOf(
        await post(server, "/sign-in/set-password", { password: "short" })
      )
    ).toEqual([400, "invalidPassword"])
    expect(
      (await post(server, "/sign-in/set-password", { password: PASSWORD }))
        .status
    ).toBe(200)
    expect(
      await errorOf(
        await post(server, "/sign-in/set-password", { password: PASSWORD })
      )
    ).toEqual([401, "invalidCode"])
    expect(server.db.users()).toHaveLength(1)
  })

  it("answers emailTaken when the address was taken meanwhile", async () => {
    const server = await passwords()
    await verifySignup(server)
    await insertUser(server.db, { emailAddress: EMAIL })

    expect(
      await errorOf(
        await post(server, "/sign-in/set-password", { password: PASSWORD })
      )
    ).toEqual([409, "emailTaken"])
    expect(stored(server).passwordHash).toBeUndefined()
  })

  it("upgrades a guest in place", async () => {
    const server = await passwords({ guest: true })
    const guest = await post(server, "/sign-in/guest")
    const { user: guestUser } = (await guest.json()) as { user: AuthUser }
    const cookie = required(readRefreshCookie(guest), "guest cookie").value
    const cookies = { [`__Host-auth-ts.refresh.${guestUser.id}`]: cookie }

    await post(server, "/sign-in/send-code", { emailAddress: EMAIL })
    await post(server, "/sign-in/code", { code: lastCode(server) }, { cookies })
    const response = await post(
      server,
      "/sign-in/set-password",
      { password: PASSWORD },
      { cookies }
    )

    expect(response.status).toBe(200)
    expect(stored(server)).toMatchObject({ id: guestUser.id, type: "user" })
    expect((await signIn(server)).status).toBe(200)
  })

  it("signs a known address in by code as before", async () => {
    const server = await passwords()
    const { user } = await signUp(server)
    await insertUser(server.db, { emailAddress: "grace@example.com" })

    for (const emailAddress of [EMAIL, "grace@example.com"]) {
      const response = await verifySignup(server, emailAddress)
      const body = (await response.json()) as { user?: AuthUser }
      expect(body.user?.emailAddress).toBe(emailAddress)
    }
    expect(stored(server).id).toBe(user.id)
  })

  it("answers send-code the same for a known and an unknown address", async () => {
    const server = await passwords()
    await signUp(server)

    const answers = []
    for (const emailAddress of [EMAIL, "nobody@example.com"]) {
      const response = await post(
        server,
        "/sign-in/send-code",
        { emailAddress },
        { headers: BEARER }
      )
      answers.push([
        response.status,
        Object.keys((await response.json()) as object)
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
    const body = (await response.json()) as { user: AuthUser; token: string }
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
    expect(await errorOf(response)).toEqual([401, "incorrectPassword"])
    expect(
      vi.mocked(hashCode).mock.calls.map(([, salt, N]) => [salt.byteLength, N])
    ).toEqual([[32, 4096]])
    expect(logged(server, "signinPasswordVerificationFailed")).toEqual(
      expect.objectContaining({ userId: user.id })
    )
    expect(server.db.sessions()).toHaveLength(1)
  })

  it("says no account has the address, without hashing or limiting", async () => {
    const server = await passwords()
    await signUp(server)
    const limits = server.db.rows("rateLimits").length

    vi.mocked(hashCode).mockClear()
    for (let attempt = 0; attempt < 6; attempt++) {
      expect(
        await errorOf(await signIn(server, PASSWORD, "nobody@example.com"))
      ).toEqual([404, "userNotFound"])
    }

    expect(hashCode).not.toHaveBeenCalled()
    expect(server.db.rows("rateLimits")).toHaveLength(limits)
    expect(logged(server, "signinPasswordVerificationFailed")).toBeUndefined()
    expect(server.db.sessions()).toHaveLength(1)
  })

  it("says the password is wrong for an account with none, under the same limit", async () => {
    const server = await passwords()
    const grace = await insertUser(server.db, {
      emailAddress: "grace@example.com"
    })

    vi.mocked(hashCode).mockClear()
    for (let attempt = 0; attempt < 5; attempt++) {
      expect(
        await errorOf(await signIn(server, PASSWORD, "grace@example.com"))
      ).toEqual([401, "incorrectPassword"])
    }
    expect(
      await errorOf(await signIn(server, PASSWORD, "grace@example.com"))
    ).toEqual([429, "rateLimited"])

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
        "incorrectPassword"
      ])
    }
  })

  it("requires both fields", async () => {
    const server = await passwords()

    expect(
      await errorOf(
        await post(server, "/sign-in/password", { emailAddress: EMAIL })
      )
    ).toEqual([400, "invalidField"])
    expect(
      await errorOf(
        await post(server, "/sign-in/password", { password: PASSWORD })
      )
    ).toEqual([400, "invalidField"])
    expect(
      await errorOf(
        await post(server, "/sign-in/password", {
          emailAddress: "not an address",
          password: PASSWORD
        })
      )
    ).toEqual([400, "invalidEmailAddress"])
  })

  it("allows five attempts a minute for one account, right or wrong", async () => {
    const server = await passwords()
    await signUp(server)
    vi.useFakeTimers({ toFake: ["Date"] })

    for (let attempt = 0; attempt < 5; attempt++) {
      expect((await signIn(server, NEW_PASSWORD)).status).toBe(401)
    }
    vi.mocked(hashCode).mockClear()
    expect(await errorOf(await signIn(server))).toEqual([429, "rateLimited"])
    expect(hashCode).not.toHaveBeenCalled()

    vi.setSystemTime(Date.now() + 61_000)
    expect((await signIn(server)).status).toBe(200)
  })

  it("hashes at the configured cost", async () => {
    const server = await passwords({
      password: { cost: 13, verifyPasswordStrength: () => true }
    })
    await signUp(server)

    vi.mocked(hashCode).mockClear()
    expect((await signIn(server)).status).toBe(200)
    expect(vi.mocked(hashCode).mock.calls.map(([, , N]) => N)).toEqual([8192])
    expect(stored(server).passwordHash).toMatch(/^13\$[0-9a-f]{64}$/)
  })
})

describe("the password cost", () => {
  const at = (cost: number, database: MemoryDatabase) =>
    passwords({
      database,
      password: { cost, verifyPasswordStrength: () => true }
    })
  const costs = () => vi.mocked(hashCode).mock.calls.map(([, , N]) => N)

  it("rehashes at the next sign-in once raised, and not again", async () => {
    const database = createMemoryDatabase()
    await signUp(await passwords({ database }))
    const server = await at(13, database)
    const before = { ...stored(server) }
    expect(before.passwordHash).toMatch(/^12\$[0-9a-f]{64}$/)

    vi.mocked(hashCode).mockClear()
    expect((await signIn(server)).status).toBe(200)
    expect(costs()).toEqual([4096, 8192])
    const after = { ...stored(server) }
    expect(after.passwordHash).toMatch(/^13\$[0-9a-f]{64}$/)
    expect(after.passwordSalt).toMatch(/^[0-9a-f]{64}$/)
    expect(after.passwordSalt).not.toBe(before.passwordSalt)
    expect(after.updatedAt).toEqual(before.updatedAt)

    vi.mocked(hashCode).mockClear()
    expect((await signIn(server)).status).toBe(200)
    expect(costs()).toEqual([8192])
    expect(stored(server)).toEqual(after)
    expect(await errorOf(await signIn(server, NEW_PASSWORD))).toEqual([
      401,
      "incorrectPassword"
    ])
  })

  it("rehashes when the password verifies identity", async () => {
    const database = createMemoryDatabase()
    const { refreshToken, user } = await signUp(await passwords({ database }))
    const server = await at(13, database)
    const refreshed = await post(
      server,
      "/token",
      {},
      { cookies: { [`__Host-auth-ts.refresh.${user.id}`]: refreshToken } }
    )
    const { token } = (await refreshed.json()) as { token: string }

    expect(
      (await verifyWithPassword(server, token, "/user/delete/start")).status
    ).toBe(200)
    expect(stored(server).passwordHash).toMatch(/^13\$/)
  })

  it("keeps a wrong password from rehashing", async () => {
    const database = createMemoryDatabase()
    await signUp(await passwords({ database }))
    const server = await at(13, database)
    const before = { ...stored(server) }

    vi.mocked(hashCode).mockClear()
    expect((await signIn(server, NEW_PASSWORD)).status).toBe(401)
    expect(costs()).toEqual([4096])
    expect(stored(server)).toEqual(before)
  })

  it("checks a hash stored at a higher cost with that cost, and leaves it", async () => {
    const database = createMemoryDatabase()
    await signUp(await at(14, database))
    const server = await at(13, database)
    const before = { ...stored(server) }
    expect(before.passwordHash).toMatch(/^14\$/)

    vi.mocked(hashCode).mockClear()
    expect((await signIn(server)).status).toBe(200)
    expect(costs()).toEqual([16384])
    expect(stored(server)).toEqual(before)
  })

  it("lets a password change made during the rehash win", async () => {
    const db = createMemoryDatabase()
    const changed = { passwordHash: "13$changed", passwordSalt: "changed" }
    const database: MemoryDatabase = {
      ...db,
      update: async (input) => {
        if (input.table === "users" && "passwordHash" in input.where) {
          await db.update({
            table: "users",
            where: { emailAddress: { eq: EMAIL } },
            values: changed
          })
        }
        return db.update(input)
      }
    }
    await signUp(await passwords({ database }))
    const server = await at(13, database)

    expect((await signIn(server)).status).toBe(200)
    expect(stored(server)).toMatchObject(changed)
  })

  it.each([
    ["no cost", "ab".repeat(32), "cd".repeat(32)],
    ["a cost below 12", `11$${"ab".repeat(32)}`, "cd".repeat(32)],
    ["a cost above 20", `21$${"ab".repeat(32)}`, "cd".repeat(32)],
    ["a short hash", `12$${"ab".repeat(31)}`, "cd".repeat(32)],
    ["a long hash", `12$${"ab".repeat(33)}`, "cd".repeat(32)],
    ["a hash that is not hex", `12$${"zz".repeat(32)}`, "cd".repeat(32)],
    ["an empty hash", "", "cd".repeat(32)],
    ["no salt", `12$${"ab".repeat(32)}`, null],
    ["an empty salt", `12$${"ab".repeat(32)}`, ""]
  ])(
    "never matches a stored value with %s",
    async (_, passwordHash, passwordSalt) => {
      const server = await passwords()
      await insertUser(server.db, {
        emailAddress: EMAIL,
        passwordHash,
        passwordSalt
      })

      vi.mocked(hashCode).mockClear()
      expect(await errorOf(await signIn(server))).toEqual([
        401,
        "incorrectPassword"
      ])
      expect(hashCode).not.toHaveBeenCalled()
    }
  )

  it("survives a salt that is not hex", async () => {
    const server = await passwords()
    await insertUser(server.db, {
      emailAddress: EMAIL,
      passwordHash: `12$${"ab".repeat(32)}`,
      passwordSalt: "not hex"
    })

    expect(await errorOf(await signIn(server))).toEqual([
      401,
      "incorrectPassword"
    ])
  })
})

describe("password rules", () => {
  it.each([
    ["nine characters", "a1b2c3d4e", "invalidPassword"],
    ["a hundred and one", "a".repeat(101), "invalidPassword"],
    ["a leading space", ` ${PASSWORD}`, "invalidPassword"],
    ["a trailing space", `${PASSWORD} `, "invalidPassword"],
    ["a control character", "correct\u0000horse", "invalidPassword"],
    ["a tab", "correct\thorse battery", "invalidPassword"],
    ["delete", "correct\u007fhorse", "invalidPassword"],
    ["an accented letter", "caf\u00e9 au lait 12", "invalidPassword"],
    ["an emoji", "\u{1F511}".repeat(10), "invalidPassword"],
    ["a number", 1234567890, "invalidField"]
  ])("refuses %s", async (_, password, code) => {
    const server = await passwords()
    await verifySignup(server)

    expect(
      await errorOf(await post(server, "/sign-in/set-password", { password }))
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
    const server = await passwords()
    const { token } = await signUp(server)

    await verifyReset(server)
    await verifyWithPassword(server, token, "/user/update-password/start")
    for (const newPassword of [
      "a1b2c3d4e",
      "caf\u00e9 au lait 12",
      ` ${PASSWORD}`
    ]) {
      expect(
        await errorOf(
          await post(server, "/reset-password/set-new-password", {
            newPassword
          })
        )
      ).toEqual([400, "invalidPassword"])
      expect(
        await errorOf(
          await post(
            server,
            "/user/update-password/set-new-password",
            { newPassword },
            { token }
          )
        )
      ).toEqual([400, "invalidPassword"])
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
        await post(server, "/sign-in/set-password", {
          password: "password1234"
        })
      )
    ).toEqual([400, "weakPassword"])
    expect(server.db.users()).toHaveLength(0)
    const created = await post(server, "/sign-in/set-password", {
      password: PASSWORD
    })
    const { token } = (await created.json()) as { token: string }

    await verifyReset(server)
    expect(
      await errorOf(
        await post(server, "/reset-password/set-new-password", {
          newPassword: "password1234"
        })
      )
    ).toEqual([400, "weakPassword"])

    await verifyWithPassword(server, token, "/user/update-password/start")
    expect(
      await errorOf(
        await post(
          server,
          "/user/update-password/set-new-password",
          { newPassword: "password1234" },
          { token }
        )
      )
    ).toEqual([400, "weakPassword"])
    expect((await signIn(server)).status).toBe(200)
  })

  it("checks the breach list by hash prefix, and fails closed", async () => {
    const breached = createHash("sha1")
      .update("password12")
      .digest("hex")
      .toUpperCase()
    const fetched: string[] = []
    let status = 200
    vi.stubGlobal("fetch", async (url: string) => {
      fetched.push(url)
      return new Response(
        `0018A45C4D1DEF81644B54AB7F969B88D65:3\r\n${breached.slice(5)}:9\r\n`,
        { status }
      )
    })
    const server = await createTestServer({ password: true })

    await verifySignup(server)
    expect(
      await errorOf(
        await post(server, "/sign-in/set-password", { password: "password1" })
      )
    ).toEqual([400, "invalidPassword"])
    expect(fetched).toEqual([])

    expect(
      await errorOf(
        await post(server, "/sign-in/set-password", { password: "password12" })
      )
    ).toEqual([400, "weakPassword"])
    expect(fetched).toEqual([
      `https://api.pwnedpasswords.com/range/${breached.slice(0, 5).toLowerCase()}`
    ])

    status = 503
    expect(
      (await post(server, "/sign-in/set-password", { password: PASSWORD }))
        .status
    ).toBe(500)
    expect(server.db.users()).toHaveLength(0)

    status = 200
    expect(
      (await post(server, "/sign-in/set-password", { password: PASSWORD }))
        .status
    ).toBe(200)
    expect(JSON.stringify(fetched)).not.toContain(PASSWORD)
  })
})

describe("password reset", () => {
  it("emails a code, verifies it, sets the password and signs in", async () => {
    const server = await passwords()
    const { user } = await signUp(server)
    const before = { ...stored(server) }

    const started = await post(server, "/reset-password/start", {
      emailAddress: EMAIL
    })
    expect(started.status).toBe(200)
    expect(server.sentCodes.at(-1)).toMatchObject({
      destination: EMAIL,
      purpose: "passwordReset"
    })
    expect(logged(server, "passwordResetStarted")).toMatchObject({
      userId: user.id,
      emailAddress: EMAIL
    })

    expect(
      await errorOf(
        await post(server, "/reset-password/set-new-password", {
          newPassword: NEW_PASSWORD
        })
      )
    ).toEqual([403, "verificationRequired"])

    const verified = await post(server, "/reset-password/verify", {
      code: lastCode(server)
    })
    expect(verified.status).toBe(204)
    expect(logged(server, "passwordResetCodeVerified")).toMatchObject({
      userId: user.id
    })
    expect(
      await errorOf(
        await post(server, "/reset-password/verify", { code: lastCode(server) })
      )
    ).toEqual([409, "userIdentityAlreadyVerified"])

    const response = await post(server, "/reset-password/set-new-password", {
      newPassword: NEW_PASSWORD
    })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { user: AuthUser; token: string }
    expect(body.user.id).toBe(user.id)
    expect(readRefreshCookie(response)?.value).toBeTruthy()

    const after = stored(server)
    expect(after.passwordHash).not.toBe(before.passwordHash)
    expect(after.passwordSalt).not.toBe(before.passwordSalt)
    expect(server.db.rows("verifications")).toHaveLength(0)
    expect(server.db.sessions().at(-1)).toMatchObject({ amr: ["otp"] })
    expect(logged(server, "passwordResetCompleted")).toMatchObject({
      userId: user.id,
      emailAddress: EMAIL,
      authSessionId: server.db.sessions().at(-1)?.id
    })
    await vi.waitFor(() =>
      expect(server.sentPasswordUpdates).toMatchObject([
        { emailAddress: EMAIL }
      ])
    )

    expect((await signIn(server)).status).toBe(401)
    expect((await signIn(server, NEW_PASSWORD)).status).toBe(200)
    expect(
      await errorOf(
        await post(server, "/reset-password/set-new-password", {
          newPassword: PASSWORD
        })
      )
    ).toEqual([401, "invalidCode"])
  })

  it("works under bearer transport", async () => {
    const server = await passwords()
    await signUp(server)

    const started = await post(
      server,
      "/reset-password/start",
      { emailAddress: EMAIL },
      { headers: BEARER }
    )
    const { passwordResetSessionToken } = (await started.json()) as {
      passwordResetSessionToken: string
    }
    expect(started.headers.getSetCookie()).toEqual([])
    const verified = await post(
      server,
      "/reset-password/verify",
      { code: lastCode(server), passwordResetSessionToken },
      { headers: BEARER }
    )
    expect(verified.status).toBe(204)
    const response = await post(
      server,
      "/reset-password/set-new-password",
      { newPassword: NEW_PASSWORD, passwordResetSessionToken },
      { headers: BEARER }
    )
    expect(response.status).toBe(200)
  })

  it("says no account has the address, and creates nothing", async () => {
    const server = await passwords()
    await signUp(server)
    const sent = server.sentCodes.length
    const limits = server.db.rows("rateLimits").length

    const response = await post(server, "/reset-password/start", {
      emailAddress: "nobody@example.com"
    })

    expect(response.headers.getSetCookie()).toEqual([])
    expect(await errorOf(response)).toEqual([404, "userNotFound"])
    expect(server.sentCodes).toHaveLength(sent)
    expect(server.db.rows("verifications")).toHaveLength(0)
    expect(server.db.rows("rateLimits")).toHaveLength(limits)
    expect(logged(server, "passwordResetStarted")).toBeUndefined()
  })

  it("gives an account with no password its first one", async () => {
    const server = await passwords()
    await insertUser(server.db, { emailAddress: EMAIL })
    expect(await errorOf(await signIn(server))).toEqual([
      401,
      "incorrectPassword"
    ])

    const started = await post(server, "/reset-password/start", {
      emailAddress: EMAIL
    })
    expect(started.status).toBe(200)
    await post(server, "/reset-password/verify", { code: lastCode(server) })
    const response = await post(server, "/reset-password/set-new-password", {
      newPassword: PASSWORD
    })

    expect(response.status).toBe(200)
    expect((await signIn(server)).status).toBe(200)
  })

  it("allows five wrong codes a minute", async () => {
    const server = await passwords()
    await signUp(server)
    await post(server, "/reset-password/start", { emailAddress: EMAIL })

    for (let attempt = 0; attempt < 5; attempt++) {
      expect(
        await errorOf(
          await post(server, "/reset-password/verify", { code: "ABCD2345" })
        )
      ).toEqual([401, "incorrectCode"])
    }
    expect(
      await errorOf(
        await post(server, "/reset-password/verify", { code: lastCode(server) })
      )
    ).toEqual([429, "rateLimited"])
    expect(logged(server, "passwordResetCodeVerificationFailed")).toBeDefined()
  })

  it("stops working once cancelled", async () => {
    const server = await passwords()
    await signUp(server)
    await post(server, "/reset-password/start", { emailAddress: EMAIL })
    const code = lastCode(server)

    expect((await post(server, "/reset-password/cancel")).status).toBe(204)
    expect(
      await errorOf(await post(server, "/reset-password/verify", { code }))
    ).toEqual([401, "invalidCode"])
  })

  it("keeps other sessions and other flows", async () => {
    const server = await passwords()
    const { refreshToken, user } = await signUp(server)
    await post(server, "/sign-in/send-code", { emailAddress: EMAIL })

    await verifyReset(server)
    await post(server, "/reset-password/set-new-password", {
      newPassword: NEW_PASSWORD
    })

    expect(server.db.sessions()).toHaveLength(2)
    expect(server.db.rows("verifications")).toMatchObject([
      { verifyingAction: "email_code_signin" }
    ])
    const refreshed = await post(
      server,
      "/token",
      {},
      { cookies: { [`__Host-auth-ts.refresh.${user.id}`]: refreshToken } }
    )
    expect(refreshed.status).toBe(200)
  })

  it("is dropped, while unverified, when the email address changes", async () => {
    const server = await passwords()
    const { token } = await signUp(server)
    await post(server, "/reset-password/start", { emailAddress: EMAIL })
    const resetCode = lastCode(server)

    await verifyWithPassword(server, token, "/user/update-email/start")
    await post(
      server,
      "/user/update-email/set-new-email-address",
      { newEmailAddress: "ada@new.example.com" },
      { token }
    )
    const changed = await post(
      server,
      "/user/update-email/verify",
      { code: lastCode(server) },
      { token }
    )
    expect(changed.status).toBe(200)

    expect(
      await errorOf(
        await post(server, "/reset-password/verify", { code: resetCode })
      )
    ).toEqual([401, "invalidCode"])
  })
})

describe("password update", () => {
  it("sets a new password once the current one verified identity", async () => {
    const server = await passwords()
    const { token, user } = await signUp(server)

    const started = await post(
      server,
      "/user/update-password/start",
      {},
      { token }
    )
    expect(started.status).toBe(200)
    expect(
      await errorOf(
        await post(
          server,
          "/user/update-password/set-new-password",
          { newPassword: NEW_PASSWORD },
          { token }
        )
      )
    ).toEqual([403, "verificationRequired"])

    const verified = await post(
      server,
      "/user/verify/password",
      { password: PASSWORD },
      { token }
    )
    expect(verified.status).toBe(200)
    expect(await verified.json()).toEqual({
      verifyingAction: "password_update"
    })
    expect(logged(server, "passwordUpdateUserPasswordVerified")).toMatchObject({
      userId: user.id
    })

    const response = await post(
      server,
      "/user/update-password/set-new-password",
      { newPassword: NEW_PASSWORD },
      { token }
    )
    expect(response.status).toBe(204)
    expect(server.db.rows("verifications")).toHaveLength(0)
    expect(server.db.sessions()).toHaveLength(1)
    expect(logged(server, "passwordUpdateCompleted")).toMatchObject({
      userId: user.id,
      authSessionId: server.db.sessions()[0]?.id
    })
    await vi.waitFor(() =>
      expect(server.sentPasswordUpdates).toMatchObject([
        { emailAddress: EMAIL }
      ])
    )

    expect((await signIn(server)).status).toBe(401)
    expect((await signIn(server, NEW_PASSWORD)).status).toBe(200)
    expect(
      await errorOf(
        await post(
          server,
          "/user/update-password/set-new-password",
          { newPassword: PASSWORD },
          { token }
        )
      )
    ).toEqual([401, "invalidCode"])
  })

  it("accepts an emailed code as the identity check", async () => {
    const server = await passwords()
    const { token } = await signUp(server)

    await post(server, "/user/update-password/start", {}, { token })
    await post(server, "/user/verify/send-code", {}, { token })
    await post(server, "/user/verify", { code: lastCode(server) }, { token })
    const response = await post(
      server,
      "/user/update-password/set-new-password",
      { newPassword: NEW_PASSWORD },
      { token }
    )

    expect(response.status).toBe(204)
    expect((await signIn(server, NEW_PASSWORD)).status).toBe(200)
  })

  it("can be cancelled once verified", async () => {
    const server = await passwords()
    const { token } = await signUp(server)
    await verifyWithPassword(server, token, "/user/update-password/start")

    expect(
      (await post(server, "/user/update-password/cancel", {}, { token })).status
    ).toBe(204)
    expect(
      await errorOf(
        await post(
          server,
          "/user/update-password/set-new-password",
          { newPassword: NEW_PASSWORD },
          { token }
        )
      )
    ).toEqual([401, "invalidCode"])
    expect((await signIn(server)).status).toBe(200)
  })

  it("needs a signed-in caller", async () => {
    const server = await passwords()

    for (const path of ["start", "cancel", "set-new-password"]) {
      const response = await post(server, `/user/update-password/${path}`)
      expect(response.status, path).toBe(401)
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
      "/user/delete/start",
      NEW_PASSWORD
    )
    expect(await errorOf(wrong)).toEqual([401, "incorrectPassword"])
    expect(
      logged(server, "accountDeletionUserPasswordVerificationFailed")
    ).toMatchObject({ userId: user.id })
    expect(
      (
        await post(
          server,
          "/user/verify/password",
          { password: PASSWORD },
          { token }
        )
      ).status
    ).toBe(200)

    await insertUser(server.db, { emailAddress: "grace@example.com" })
    const signedIn = await verifySignup(server, "grace@example.com")
    const grace = (await signedIn.json()) as { token: string }
    expect(
      await errorOf(
        await verifyWithPassword(server, grace.token, "/user/delete/start")
      )
    ).toEqual([401, "incorrectPassword"])
  })

  it("is single use", async () => {
    const server = await passwords()
    const { token } = await signUp(server)

    expect(
      (await verifyWithPassword(server, token, "/user/delete/start")).status
    ).toBe(200)
    expect(
      await errorOf(
        await post(
          server,
          "/user/verify/password",
          { password: PASSWORD },
          { token }
        )
      )
    ).toEqual([401, "invalidCode"])
  })

  it("verifies only the action it was started for", async () => {
    const server = await passwords()
    const { token } = await signUp(server)

    const verified = await verifyWithPassword(
      server,
      token,
      "/user/update-email/start"
    )
    expect(await verified.json()).toEqual({
      verifyingAction: "email_address_update"
    })

    expect(
      await errorOf(
        await post(
          server,
          "/user/update-password/set-new-password",
          { newPassword: NEW_PASSWORD },
          { token }
        )
      )
    ).toEqual([401, "invalidCode"])
    const deleted = await server.auth.handler(
      request("DELETE", "/api/auth/user", { token, body: {} })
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
        await verifyWithPassword(server, token, "/user/delete/start")
      )
    ).toEqual([429, "rateLimited"])
  })
})

describe("the password columns", () => {
  it("never leave the server in a response, a token, a notification or a log", async () => {
    const claimed: unknown[] = []
    const { privateKeyPem } = await generateTestKeys("ES256")
    const server = await passwords({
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

    const { token } = await signUp(server)
    const secrets = [PASSWORD, NEW_PASSWORD]
    const remember = () => {
      const user = stored(server)
      secrets.push(
        required(user.passwordHash, "hash"),
        required(user.passwordSalt, "salt")
      )
    }
    remember()

    await signIn(server)
    await signIn(server, "not the password")
    await verifyWithPassword(server, token, "/user/update-password/start")
    await post(
      server,
      "/user/update-password/set-new-password",
      { newPassword: NEW_PASSWORD },
      { token }
    )
    remember()
    await verifyReset(server)
    await post(server, "/reset-password/set-new-password", {
      newPassword: PASSWORD
    })
    remember()
    for (const path of ["/user", "/users", "/sessions"]) {
      await server.auth.handler(request("GET", `/api/auth${path}`, { token }))
    }
    await server.auth.handler(
      request("PATCH", "/api/auth/user", { token, body: { name: "Ada" } })
    )
    await vi.waitFor(() => expect(server.sentPasswordUpdates).toHaveLength(2))

    const tokens = seen.flatMap((text) =>
      [...text.matchAll(/eyJ[\w-]+\.([\w-]+)\.[\w-]+/g)].map(([, payload]) =>
        Buffer.from(payload ?? "", "base64url").toString()
      )
    )
    expect(tokens.length).toBeGreaterThan(0)
    const output = JSON.stringify([
      seen,
      tokens,
      claimed,
      server.sentNotifications,
      server.sentPasswordUpdates,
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
    expect(secrets).toHaveLength(8)
    expect(claimed.length).toBeGreaterThan(0)
  })
})

describe("with passwords off", () => {
  it("has no password endpoint", async () => {
    const server = await createTestServer({ openapi: true })

    for (const path of [
      "/sign-in/password",
      "/sign-in/set-password",
      "/reset-password/start",
      "/reset-password/cancel",
      "/reset-password/verify",
      "/reset-password/set-new-password",
      "/user/update-password/start",
      "/user/update-password/cancel",
      "/user/update-password/set-new-password",
      "/user/verify/password"
    ]) {
      const response = await post(server, path, {
        emailAddress: EMAIL,
        password: PASSWORD
      })
      expect(response.status, path).toBe(404)
    }

    const document = await server.auth.handler(
      request("GET", "/api/auth/openapi.json")
    )
    const { paths } = (await document.json()) as {
      paths: Record<string, unknown>
    }
    expect(Object.keys(paths).join()).not.toMatch(/password/)
    expect(
      server.db.rows("rateLimits").map((row) => row.key)
    ).not.toContainEqual(expect.stringContaining("password"))
  })

  it("documents every password endpoint when on", async () => {
    const server = await passwords({ openapi: true })

    const document = await server.auth.handler(
      request("GET", "/api/auth/openapi.json")
    )
    const { paths } = (await document.json()) as {
      paths: Record<string, unknown>
    }

    expect(Object.keys(paths)).toEqual(
      expect.arrayContaining([
        "/sign-in/password",
        "/sign-in/set-password",
        "/reset-password/start",
        "/reset-password/cancel",
        "/reset-password/verify",
        "/reset-password/set-new-password",
        "/user/update-password/start",
        "/user/update-password/cancel",
        "/user/update-password/set-new-password",
        "/user/verify/password"
      ])
    )
  })

  it("creates a new account from the code alone, with no password columns", async () => {
    const server = await createTestServer()

    const response = await verifySignup(server)

    expect(response.status).toBe(200)
    const body = (await response.json()) as { user: AuthUser }
    expect(body.user.emailAddress).toBe(EMAIL)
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
      (await post(server, "/sign-in/set-password", { password: PASSWORD }))
        .status
    ).toBe(500)
    state.down = false

    expect(server.db.users()).toHaveLength(0)
    expect(server.db.sessions()).toHaveLength(0)
    expect(
      await errorOf(
        await post(server, "/sign-in/set-password", { password: PASSWORD })
      )
    ).toEqual([401, "invalidCode"])
    expect((await signIn(server)).status).toBe(404)
  })

  it("leaves a reset with the old password and a spent flow", async () => {
    const { database, state } = failing("users")
    const server = await passwords({ database })
    await signUp(server)
    await verifyReset(server)

    state.down = true
    const failed = await post(server, "/reset-password/set-new-password", {
      newPassword: NEW_PASSWORD
    })
    state.down = false

    expect(failed.status).toBe(500)
    expect(readRefreshCookie(failed)).toBeUndefined()
    expect(server.db.sessions()).toHaveLength(1)
    expect(
      await errorOf(
        await post(server, "/reset-password/set-new-password", {
          newPassword: NEW_PASSWORD
        })
      )
    ).toEqual([401, "invalidCode"])
    expect((await signIn(server, NEW_PASSWORD)).status).toBe(401)
    expect((await signIn(server)).status).toBe(200)
  })

  it("leaves an update with the old password and a spent flow", async () => {
    const { database, state } = failing("users")
    const server = await passwords({ database })
    const { token } = await signUp(server)
    await verifyWithPassword(server, token, "/user/update-password/start")

    state.down = true
    const failed = await post(
      server,
      "/user/update-password/set-new-password",
      { newPassword: NEW_PASSWORD },
      { token }
    )
    state.down = false

    expect(failed.status).toBe(500)
    expect(
      await errorOf(
        await post(
          server,
          "/user/update-password/set-new-password",
          { newPassword: NEW_PASSWORD },
          { token }
        )
      )
    ).toEqual([401, "invalidCode"])
    expect((await signIn(server, NEW_PASSWORD)).status).toBe(401)
    expect((await signIn(server)).status).toBe(200)
  })
})
