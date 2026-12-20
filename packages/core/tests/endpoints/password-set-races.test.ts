import { afterEach, describe, expect, it, vi } from "vitest"
import type { MemoryDatabase } from "../../src/lib/memory-database"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import { action, errorCodeOf, valuesOf } from "../helpers/request"
import { required } from "../helpers/required"
import { holdMicroseconds, insertUser } from "../helpers/rows"

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const EMAIL = "ada@example.com"
const PASSWORD = "correct horse battery"
const FIRST = "staple battery horse"
const SECOND = "battery staple correct"
const BEARER = { "x-auth-transport": "bearer" }

type Submit = (newPassword: string) => Promise<Response>

const passwords = () =>
  createTestServer({
    password: { verifyPasswordStrength: () => true },
    rateLimit: { passwords: { capacity: 100, refill: "1m" } }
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

const signIn = (server: TestServer, password: string) =>
  post(server, "sign_in", { email: EMAIL, password })

async function signUp(server: TestServer) {
  await post(server, "start_email_code_signin", { email: EMAIL })
  await post(server, "verify_email_code_signin_email_code", {
    code: lastCode(server)
  })
  const response = await post(server, "set_signup_password", {
    password: PASSWORD
  })
  expect(response.status).toBe(200)

  return (await valuesOf<{ token: string }>(response)).token
}

async function verifiedReset(server: TestServer): Promise<Submit> {
  const started = await post(
    server,
    "start_password_reset",
    { email: EMAIL },
    { headers: BEARER }
  )
  const { passwordResetSessionToken } = await valuesOf<{
    passwordResetSessionToken: string
  }>(started)
  const verified = await post(
    server,
    "verify_password_reset_email_code",
    { code: lastCode(server), passwordResetSessionToken },
    { headers: BEARER }
  )
  expect(verified.status).toBe(200)

  return (newPassword) =>
    post(
      server,
      "set_password_reset_new_password",
      { newPassword, passwordResetSessionToken },
      { headers: BEARER }
    )
}

async function verifiedChange(
  server: TestServer,
  token: string
): Promise<Submit> {
  const options = { token, headers: BEARER }
  const started = await post(server, "start_password_update", {}, options)
  const { passwordUpdateSessionToken, identityVerificationSessionToken } =
    await valuesOf<Record<string, string>>(started)
  const verified = await post(
    server,
    "verify_identity_verification_user_password",
    { password: PASSWORD, identityVerificationSessionToken },
    options
  )
  expect(verified.status).toBe(200)

  return (newPassword) =>
    post(
      server,
      "set_password_update_new_password",
      { newPassword, passwordUpdateSessionToken },
      options
    )
}

function gate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })

  return { open, opened }
}

async function claimBothThenFinishInTurn(
  db: MemoryDatabase,
  first: Submit,
  second: Submit
) {
  const firstClaimed = gate()
  const secondClaimed = gate()
  const firstAnswered = gate()
  let claims = 0
  for (const method of ["delete", "update"] as const) {
    const write = db[method].bind(db) as MemoryDatabase["delete"]
    vi.spyOn(db, method).mockImplementation((async (
      query: Parameters<MemoryDatabase["delete"]>[0]
    ) => {
      const rows = await write(query)
      if (
        query.table === "verifications" &&
        "identityVerified" in query.where
      ) {
        claims += 1
        if (claims === 1) {
          firstClaimed.open()
          await secondClaimed.opened
        } else if (claims === 2) {
          secondClaimed.open()
          await firstAnswered.opened
        }
      }

      return rows
    }) as never)
  }

  const winning = first(FIRST)
  await firstClaimed.opened
  const losing = second(SECOND)
  const won = await winning
  firstAnswered.open()

  return [won, await losing] as const
}

async function expectOnePassword(server: TestServer) {
  expect(server.db.rows("verifications")).toHaveLength(0)
  await vi.waitFor(() => expect(server.sentPasswordUpdates).toHaveLength(1))
  expect((await signIn(server, FIRST)).status).toBe(200)
  expect((await signIn(server, SECOND)).status).toBe(401)
  expect((await signIn(server, PASSWORD)).status).toBe(401)
}

describe("two password writes for one account at once", () => {
  it("lets one of two verified resets set the password and sign in", async () => {
    const server = await passwords()
    await signUp(server)
    const first = await verifiedReset(server)
    const second = await verifiedReset(server)

    const [won, lost] = await claimBothThenFinishInTurn(
      server.db,
      first,
      second
    )

    expect(won.status).toBe(200)
    expect(await errorOf(lost)).toEqual([409, "conflict"])
    expect(server.db.sessions()).toMatchObject([{ amr: ["otp"] }])
    await expectOnePassword(server)
  })

  it("lets a reset beat a password change", async () => {
    const server = await passwords()
    const token = await signUp(server)
    const reset = await verifiedReset(server)
    const change = await verifiedChange(server, token)

    const [won, lost] = await claimBothThenFinishInTurn(
      server.db,
      reset,
      change
    )

    expect(won.status).toBe(200)
    expect(await errorOf(lost)).toEqual([409, "conflict"])
    expect(server.db.sessions()).toMatchObject([{ amr: ["otp"] }])
    await expectOnePassword(server)
  })

  it("lets a password change beat a reset, which signs nobody in", async () => {
    const server = await passwords()
    const token = await signUp(server)
    const reset = await verifiedReset(server)
    const change = await verifiedChange(server, token)

    const [won, lost] = await claimBothThenFinishInTurn(
      server.db,
      change,
      reset
    )

    expect(won.status).toBe(200)
    expect(await errorOf(lost)).toEqual([409, "conflict"])
    expect(server.db.sessions()).toHaveLength(0)
    await expectOnePassword(server)
  })

  it("lets one of two password changes from two sessions win", async () => {
    const server = await passwords()
    const first = await verifiedChange(server, await signUp(server))
    const again = await signIn(server, PASSWORD)
    const second = await verifiedChange(
      server,
      (await valuesOf<{ token: string }>(again)).token
    )

    const [won, lost] = await claimBothThenFinishInTurn(
      server.db,
      first,
      second
    )

    expect(won.status).toBe(200)
    expect(await errorOf(lost)).toEqual([409, "conflict"])
    expect(server.db.sessions()).toHaveLength(2)
    await expectOnePassword(server)
  })

  it("lets one of two resets give an account its first password", async () => {
    const server = await passwords()
    await insertUser(server.db, { email: EMAIL })
    const first = await verifiedReset(server)
    const second = await verifiedReset(server)

    const [won, lost] = await claimBothThenFinishInTurn(
      server.db,
      first,
      second
    )

    expect(won.status).toBe(200)
    expect(await errorOf(lost)).toEqual([409, "conflict"])
    expect(server.db.sessions()).toHaveLength(1)
    expect(
      server.db.rows("identities").filter((row) => row.provider === "password")
    ).toHaveLength(1)
    await expectOnePassword(server)
  })

  async function hashless(server: TestServer) {
    const user = await insertUser(server.db, { email: EMAIL })
    await server.db.insert({
      table: "identities",
      values: {
        userId: user.id,
        provider: "password",
        providerUserId: user.id,
        label: null,
        scope: null,
        accessToken: null,
        accessTokenExpiresAt: null,
        refreshToken: null,
        refreshTokenExpiresAt: null,
        passwordHash: null,
        passwordSalt: null,
        createdAt: new Date(),
        updatedAt: new Date()
      }
    })
  }

  it.each([false, true])(
    "lets one of two resets fill a password row holding no hash, clock frozen %s",
    async (frozen) => {
      if (frozen) vi.setSystemTime(new Date())
      const server = await passwords()
      await hashless(server)
      const first = await verifiedReset(server)
      const second = await verifiedReset(server)

      const [won, lost] = await claimBothThenFinishInTurn(
        server.db,
        first,
        second
      )

      expect(won.status).toBe(200)
      expect(await errorOf(lost)).toEqual([409, "conflict"])
      expect(server.db.sessions()).toHaveLength(1)
      expect(server.db.rows("identities")).toHaveLength(1)
      await expectOnePassword(server)
    }
  )

  it.each([false, true])(
    "lets a single reset fill a password row holding no hash, stamped in microseconds %s",
    async (microseconds) => {
      const server = await passwords()
      await hashless(server)
      if (microseconds) holdMicroseconds(server.db)
      const reset = await verifiedReset(server)

      expect((await reset(FIRST)).status).toBe(200)
      expect(server.db.sessions()).toHaveLength(1)
      expect(server.db.rows("identities")).toHaveLength(1)
      expect((await signIn(server, FIRST)).status).toBe(200)
    }
  )

  it("ends the account's other resets before it sets the password", async () => {
    // A transaction hides the order
    const server = await createTestServer({
      database: createMemoryDatabase({ transaction: false }),
      password: { verifyPasswordStrength: () => true },
      rateLimit: { passwords: { capacity: 100, refill: "1m" } }
    })
    await signUp(server)
    const first = await verifiedReset(server)
    const second = await verifiedReset(server)
    const update = server.db.update.bind(server.db)
    let rival: Response | undefined
    let written = false
    vi.spyOn(server.db, "update").mockImplementation(async (query) => {
      const rows = await update(query)
      if (query.table === "identities" && !written) {
        written = true
        rival = await second(SECOND)
      }

      return rows
    })

    const won = await first(FIRST)

    expect(won.status).toBe(200)
    expect(await errorOf(required(rival, "rival response"))).toEqual([
      401,
      "invalid_password_reset_session_token"
    ])
    expect(server.db.sessions()).toMatchObject([{ amr: ["otp"] }])
    await expectOnePassword(server)
  })
})
