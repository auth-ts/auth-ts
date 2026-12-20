import { describe, expect, it, vi } from "vitest"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import {
  signInAgain,
  signInWithCode,
  startVerifiedAction
} from "../helpers/flows"
import {
  action,
  errorCodeOf,
  readSetCookies,
  valuesOf
} from "../helpers/request"
import { required } from "../helpers/required"
import { insertFlow, loseClaim } from "../helpers/rows"

const BEARER = { "x-auth-transport": "bearer" }
const HOUR = 60 * 60 * 1000

const ACTIONS = [
  {
    verifyingAction: "email_address_update",
    start: "start_email_address_update",
    cancel: "cancel_email_address_update",
    field: "emailUpdateSessionToken",
    cookie: "__Host-auth-ts.email-update"
  },
  {
    verifyingAction: "phone_number_update",
    start: "start_phone_number_update",
    cancel: "cancel_phone_number_update",
    field: "phoneNumberUpdateSessionToken",
    cookie: "__Host-auth-ts.phone-number-update"
  },
  {
    verifyingAction: "account_deletion",
    start: "start_account_deletion",
    cancel: "cancel_account_deletion",
    field: "accountDeletionSessionToken",
    cookie: "__Host-auth-ts.account-deletion"
  },
  {
    verifyingAction: "session_revocation",
    start: "start_session_revocation",
    cancel: "cancel_session_revocation",
    field: "sessionRevocationSessionToken",
    cookie: "__Host-auth-ts.session-revocation"
  },
  {
    verifyingAction: "identity_deletion",
    start: "start_identity_deletion",
    cancel: "cancel_identity_deletion",
    field: "identityDeletionSessionToken",
    cookie: "__Host-auth-ts.identity-deletion"
  },
  {
    verifyingAction: "passkey_registration",
    start: "start_passkey_registration",
    cancel: "cancel_passkey_registration",
    field: "passkeyRegistrationSessionToken",
    cookie: "__Host-auth-ts.passkey-registration"
  }
] as const

const IDENTITY_COOKIE = "__Host-auth-ts.identity-verification"

type Tokens = Record<string, string>

function call(
  server: TestServer,
  name: string,
  token: string,
  body: Record<string, unknown> = {}
) {
  const identityStep = name.includes("identity_verification")
  const sent = Object.fromEntries(
    Object.entries(body).filter(
      ([field]) =>
        field !== "passkeyVerificationChallenge" &&
        (!field.endsWith("SessionToken") ||
          (field === "identityVerificationSessionToken") === identityStep)
    )
  )

  return server.auth.handler(action(name, sent, { token, headers: BEARER }))
}

const codeOf = errorCodeOf

const lastCode = (server: TestServer) =>
  required(server.sentCodes.at(-1), "sent code").code

async function start(server: TestServer, token: string, name: string) {
  const response = await call(server, name, token)
  expect(response.status).toBe(200)

  return await valuesOf<Tokens>(response)
}

async function passIdentityCheck(
  server: TestServer,
  token: string,
  { identityVerificationSessionToken }: Tokens
) {
  await call(server, "issue_identity_verification_email_code", token, {
    identityVerificationSessionToken
  })
  return call(server, "verify_identity_verification_email_code", token, {
    identityVerificationSessionToken,
    code: lastCode(server)
  })
}

const flows = (server: TestServer) => server.db.rows("verifications")

describe("starting an action that needs an identity check", () => {
  it.each(ACTIONS)(
    "$verifyingAction: stores the action and its identity check",
    async (spec) => {
      const server = await createTestServer()
      const { user, token } = await signInWithCode(server)
      const [session] = server.db.sessions()

      const response = await server.auth.handler(
        action(spec.start, {}, { token })
      )

      expect(response.status).toBe(200)
      const body = await valuesOf(response)
      const cookies = readSetCookies(response)
      for (const name of [spec.cookie, IDENTITY_COOKIE]) {
        expect(cookies.get(name)?.attributes).toContain("HttpOnly")
        expect(cookies.get(name)?.attributes).toContain("Max-Age=3600")
        expect(cookies.get(name)?.attributes).toMatch(/Path=\/;/)
      }

      const [actionRow, identityRow] = flows(server)
      expect(flows(server)).toHaveLength(2)
      expect(actionRow).toMatchObject({
        verifyingAction: spec.verifyingAction,
        userId: user.id,
        sessionId: session?.id,
        identityVerified: false,
        verifyingActionId: null,
        email: null,
        phoneNumber: null,
        codeHash: null
      })
      expect(identityRow).toMatchObject({
        verifyingAction: spec.verifyingAction,
        verifyingActionId: actionRow?.id,
        userId: user.id,
        sessionId: session?.id,
        identityVerified: false,
        codeHash: null
      })
      expect(identityRow?.passkeyVerificationChallenge).toMatch(
        /^[A-Za-z0-9_-]{43}$/
      )
      expect(body).toEqual({
        passkeyVerificationChallenge: identityRow?.passkeyVerificationChallenge
      })
      expect(actionRow?.passkeyVerificationChallenge).toBeNull()
      expect(
        cookies.get(spec.cookie)?.value.startsWith(`${actionRow?.id}.`)
      ).toBe(true)
      expect(
        cookies.get(IDENTITY_COOKIE)?.value.startsWith(`${identityRow?.id}.`)
      ).toBe(true)
      expect(server.sentCodes).toHaveLength(1)
    }
  )

  it("hands both tokens back in the body under bearer transport", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)

    const response = await call(server, "start_account_deletion", token)

    expect(response.headers.getSetCookie()).toEqual([])
    expect(Object.keys(await valuesOf<Tokens>(response)).sort()).toEqual([
      "accountDeletionSessionToken",
      "identityVerificationSessionToken",
      "passkeyVerificationChallenge"
    ])
  })

  it.each(ACTIONS)(
    "$verifyingAction: refuses a caller who is not signed in",
    async (spec) => {
      const server = await createTestServer()

      const response = await server.auth.handler(action(spec.start))

      expect(response.status).toBe(401)
      expect(flows(server)).toEqual([])
    }
  )

  it("refuses a guest, who has no address to confirm from", async () => {
    const server = await createTestServer({ guest: true })
    const guest = await server.auth.handler(action("sign_in_as_guest"))
    const { token } = await valuesOf<{ token: string }>(guest)

    for (const spec of ACTIONS) {
      const response = await call(server, spec.start, token)
      expect(response.status).toBe(409)
      expect(await codeOf(response)).toBe("guest_cannot_receive_code")
    }
    expect(flows(server)).toEqual([])
  })
})

describe("the identity code", () => {
  it("goes to the address on the account, hashed onto the identity check", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "start_account_deletion")

    const sent = await call(
      server,
      "issue_identity_verification_email_code",
      token,
      tokens
    )

    expect(sent.status).toBe(200)
    const delivered = required(server.sentCodes.at(-1), "identity code")
    expect(delivered.destination).toBe("ada@example.com")
    expect(delivered.purpose).toBe("identity")
    const [actionRow, identityRow] = flows(server)
    expect(actionRow?.codeHash).toBeNull()
    expect(identityRow?.email).toBe("ada@example.com")
    expect(identityRow?.codeHash).toMatch(/^[0-9a-f]{64}$/)
    expect(identityRow?.codeSalt).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(identityRow)).not.toContain(delivered.code)
  })

  it("goes by text to an account that only has a phone number", async () => {
    const texts: { phoneNumber: string; code: string }[] = []
    const server = await createTestServer({
      sms: { sendCode: (context) => void texts.push(context) }
    })
    await server.auth.handler(
      action("start_email_code_signin", { phoneNumber: "+15555550123" })
    )
    const signedIn = await server.auth.handler(
      action("verify_email_code_signin_email_code", {
        code: required(texts[0], "text").code
      })
    )
    const { token } = await valuesOf<{ token: string }>(signedIn)
    const tokens = await start(server, token, "start_account_deletion")

    for (const early of [
      await call(
        server,
        "revoke_identity_verification_email_code",
        token,
        tokens
      ),
      await call(server, "verify_identity_verification_email_code", token, {
        ...tokens,
        code: "AAAAAAAA"
      })
    ]) {
      expect(early.status).toBe(409)
      expect(await codeOf(early)).toBe("phone_code_not_issued")
    }
    await call(server, "issue_identity_verification_email_code", token, tokens)

    expect(texts[1]?.phoneNumber).toBe("+15555550123")
    expect(flows(server)[1]).toMatchObject({
      phoneNumber: "+15555550123",
      email: null
    })
    expect(flows(server)[1]?.codeHash).toMatch(/^[0-9a-f]{64}$/)
    const verified = await call(
      server,
      "verify_identity_verification_email_code",
      token,
      {
        ...tokens,
        code: required(texts[1], "text").code
      }
    )
    expect(verified.status).toBe(200)
  })

  it("keeps one live code: a new send replaces the last", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const { identityVerificationSessionToken } = await start(
      server,
      token,
      "start_account_deletion"
    )
    const body = { identityVerificationSessionToken }

    await call(server, "issue_identity_verification_email_code", token, body)
    const first = lastCode(server)
    await call(server, "issue_identity_verification_email_code", token, body)
    const second = lastCode(server)
    expect(flows(server)).toHaveLength(2)

    const stale = await call(
      server,
      "verify_identity_verification_email_code",
      token,
      {
        ...body,
        code: first
      }
    )
    expect(stale.status).toBe(401)
    expect(await codeOf(stale)).toBe("incorrect_email_code")
    const fresh = await call(
      server,
      "verify_identity_verification_email_code",
      token,
      {
        ...body,
        code: second
      }
    )
    expect(fresh.status).toBe(200)
  })

  it("is revoked by deleting it, leaving the check open for another", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const { identityVerificationSessionToken } = await start(
      server,
      token,
      "start_account_deletion"
    )
    const body = { identityVerificationSessionToken }

    const early = await call(
      server,
      "revoke_identity_verification_email_code",
      token,
      body
    )
    expect(early.status).toBe(409)
    expect(await codeOf(early)).toBe("email_code_not_issued")

    await call(server, "issue_identity_verification_email_code", token, body)
    const code = lastCode(server)
    const revoked = await call(
      server,
      "revoke_identity_verification_email_code",
      token,
      body
    )
    expect(revoked.status).toBe(200)
    expect(flows(server)[1]).toMatchObject({
      codeHash: null,
      codeSalt: null
    })

    const spent = await call(
      server,
      "verify_identity_verification_email_code",
      token,
      { ...body, code }
    )
    expect(spent.status).toBe(409)
    expect(await codeOf(spent)).toBe("email_code_not_issued")

    await call(server, "issue_identity_verification_email_code", token, body)
    const verified = await call(
      server,
      "verify_identity_verification_email_code",
      token,
      {
        ...body,
        code: lastCode(server)
      }
    )
    expect(verified.status).toBe(200)
  })

  it("is limited per user, apart from the address's sign-in sends", async () => {
    const server = await createTestServer({
      rateLimit: { storage: "database" }
    })
    const { user, token } = await signInWithCode(server)
    const tokens = await start(server, token, "start_account_deletion")

    const statuses = []
    for (let send = 0; send < 6; send++) {
      statuses.push(
        (
          await call(
            server,
            "issue_identity_verification_email_code",
            token,
            tokens
          )
        ).status
      )
    }

    expect(statuses).toEqual([200, 200, 200, 200, 200, 429])
    expect(server.db.rows("rateLimits").map((row) => row.key)).toContain(
      `identity:${user.id}`
    )
    const signIn = await server.auth.handler(
      action("start_email_code_signin", { email: "ada@example.com" })
    )
    expect(signIn.status).toBe(200)
  })

  it("limits guesses per user, five then 429", async () => {
    const server = await createTestServer({
      rateLimit: { storage: "database" }
    })
    const { user, token } = await signInWithCode(server)
    const tokens = await start(server, token, "start_account_deletion")
    await call(server, "issue_identity_verification_email_code", token, tokens)
    const code = lastCode(server)
    const wrong = code === "AAAAAAAA" ? "BBBBBBBB" : "AAAAAAAA"

    for (let guess = 0; guess < 5; guess++) {
      const response = await call(
        server,
        "verify_identity_verification_email_code",
        token,
        {
          ...tokens,
          code: wrong
        }
      )
      expect(response.status).toBe(401)
      expect(await codeOf(response)).toBe("incorrect_email_code")
    }
    const limited = await call(
      server,
      "verify_identity_verification_email_code",
      token,
      {
        ...tokens,
        code
      }
    )

    expect(limited.status).toBe(429)
    expect(flows(server)[0]?.identityVerified).toBe(false)
    expect(server.db.rows("rateLimits").map((row) => row.key)).toContain(
      `guess:${user.id}`
    )
  })
})

describe("verifying identity", () => {
  it.each(ACTIONS)(
    "$verifyingAction: marks the one action verified and ends the check",
    async (spec) => {
      const server = await createTestServer()
      const { token } = await signInWithCode(server)
      await server.auth.handler(action(spec.start, {}, { token }))
      await server.auth.handler(
        action("issue_identity_verification_email_code", {}, { token })
      )

      const response = await server.auth.handler(
        action(
          "verify_identity_verification_email_code",
          { code: lastCode(server) },
          { token }
        )
      )

      expect(response.status).toBe(200)
      expect(await valuesOf(response)).toEqual({
        verifyingAction: spec.verifyingAction
      })
      expect(readSetCookies(response).has(IDENTITY_COOKIE)).toBe(false)
      expect(readSetCookies(response).has(spec.cookie)).toBe(false)
      expect(flows(server)).toHaveLength(1)
      expect(flows(server)[0]).toMatchObject({
        verifyingAction: spec.verifyingAction,
        verifyingActionId: null,
        identityVerified: true
      })
    }
  )

  it("needs the identity token: the code alone verifies nothing", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "start_account_deletion")
    await call(server, "issue_identity_verification_email_code", token, tokens)
    const code = lastCode(server)

    for (const identityVerificationSessionToken of [
      undefined,
      "made-up",
      tokens.accountDeletionSessionToken
    ]) {
      const response = await call(
        server,
        "verify_identity_verification_email_code",
        token,
        {
          code,
          identityVerificationSessionToken
        }
      )
      expect(response.status).toBe(401)
      expect(await codeOf(response)).toBe(
        "invalid_identity_verification_session_token"
      )
    }
    expect(flows(server)[0]?.identityVerified).toBe(false)
  })

  it("refuses a sign-in token and a sign-in code", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "start_account_deletion")
    await call(server, "issue_identity_verification_email_code", token, tokens)
    const signIn = await server.auth.handler(
      action(
        "start_email_code_signin",
        { email: "ada@example.com" },
        { headers: BEARER }
      )
    )
    const { signInSessionToken } = await valuesOf<Tokens>(signIn)
    const signInCode = lastCode(server)

    const wrongToken = await call(
      server,
      "verify_identity_verification_email_code",
      token,
      {
        code: signInCode,
        identityVerificationSessionToken: signInSessionToken
      }
    )
    expect(wrongToken.status).toBe(401)
    expect(await codeOf(wrongToken)).toBe(
      "invalid_identity_verification_session_token"
    )

    const wrongCode = await call(
      server,
      "verify_identity_verification_email_code",
      token,
      {
        ...tokens,
        code: signInCode
      }
    )
    expect(wrongCode.status).toBe(401)
    expect(await codeOf(wrongCode)).toBe("incorrect_email_code")
  })

  it("binds the check to the session that started it", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const other = await signInAgain(server, "ada@example.com")
    const tokens = await start(server, token, "start_account_deletion")
    await call(server, "issue_identity_verification_email_code", token, tokens)
    const code = lastCode(server)

    const sent = await call(
      server,
      "issue_identity_verification_email_code",
      other.token,
      tokens
    )
    expect(sent.status).toBe(403)
    expect(await codeOf(sent)).toBe("session_mismatch")
    const verified = await call(
      server,
      "verify_identity_verification_email_code",
      other.token,
      {
        ...tokens,
        code
      }
    )
    expect(verified.status).toBe(403)
    expect(await codeOf(verified)).toBe("session_mismatch")
    for (const name of [
      "revoke_identity_verification_email_code",
      "cancel_identity_verification"
    ]) {
      const refused = await call(server, name, other.token, tokens)
      expect(refused.status).toBe(403)
      expect(await codeOf(refused)).toBe("session_mismatch")
    }
    const confirmed = await call(
      server,
      "confirm_account_deletion",
      other.token,
      tokens
    )
    expect(confirmed.status).toBe(403)
    expect(await codeOf(confirmed)).toBe("session_mismatch")
    expect(flows(server)).toHaveLength(2)

    const owner = await call(
      server,
      "verify_identity_verification_email_code",
      token,
      { ...tokens, code }
    )
    expect(owner.status).toBe(200)
  })

  it("refuses a wrong code and verifies nothing", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "start_account_deletion")
    await call(server, "issue_identity_verification_email_code", token, tokens)
    const code = lastCode(server)

    const wrong = await call(
      server,
      "verify_identity_verification_email_code",
      token,
      {
        ...tokens,
        code: code === "AAAAAAAA" ? "BBBBBBBB" : "AAAAAAAA"
      }
    )

    expect(wrong.status).toBe(401)
    expect(await codeOf(wrong)).toBe("incorrect_email_code")
    expect(flows(server)).toHaveLength(2)
    expect(flows(server)[0]?.identityVerified).toBe(false)
    const refused = await call(
      server,
      "confirm_account_deletion",
      token,
      tokens
    )
    expect(refused.status).toBe(403)
  })

  it("refuses to verify before a code was sent", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "start_account_deletion")

    const response = await call(
      server,
      "verify_identity_verification_email_code",
      token,
      {
        ...tokens,
        code: "AAAAAAAA"
      }
    )

    expect(response.status).toBe(409)
    expect(await codeOf(response)).toBe("email_code_not_issued")
    expect(flows(server)).toHaveLength(2)
  })

  it("verifies once: a second verify and a second send find nothing", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "start_account_deletion")
    await call(server, "issue_identity_verification_email_code", token, tokens)
    const code = lastCode(server)

    expect(
      (
        await call(server, "verify_identity_verification_email_code", token, {
          ...tokens,
          code
        })
      ).status
    ).toBe(200)

    const again = await call(
      server,
      "verify_identity_verification_email_code",
      token,
      { ...tokens, code }
    )
    expect(again.status).toBe(401)
    expect(await codeOf(again)).toBe(
      "invalid_identity_verification_session_token"
    )
    const resend = await call(
      server,
      "issue_identity_verification_email_code",
      token,
      tokens
    )
    expect(resend.status).toBe(401)
  })

  it.each([
    ["revoked", "revoke_identity_verification_email_code"],
    ["replaced by a resend", "issue_identity_verification_email_code"]
  ])("refuses a code %s between the check and the claim", async (_, name) => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "start_account_deletion")
    await call(server, "issue_identity_verification_email_code", token, tokens)
    const code = lastCode(server)

    const remove = server.db.delete.bind(server.db)
    let raced: number | undefined
    vi.spyOn(server.db, "delete").mockImplementation(async (query) => {
      if (raced === undefined && query.table === "verifications") {
        raced = 0
        raced = (await call(server, name, token, tokens)).status
      }
      return remove(query)
    })
    const stale = await call(
      server,
      "verify_identity_verification_email_code",
      token,
      { ...tokens, code }
    )

    expect(raced).toBe(200)
    expect(stale.status).toBe(409)
    expect(await codeOf(stale)).toBe("conflict")
    expect(flows(server)).toHaveLength(2)
    expect(flows(server)[0]?.identityVerified).toBe(false)

    await call(server, "issue_identity_verification_email_code", token, tokens)
    const fresh = await call(
      server,
      "verify_identity_verification_email_code",
      token,
      {
        ...tokens,
        code: lastCode(server)
      }
    )
    expect(fresh.status).toBe(200)
  })

  it("verifies nothing when the database fails after the claim", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "start_account_deletion")
    await call(server, "issue_identity_verification_email_code", token, tokens)
    const code = lastCode(server)

    const update = server.db.update.bind(server.db)
    const failing = vi
      .spyOn(server.db, "update")
      .mockImplementation(async (query) => {
        if (
          query.table === "verifications" &&
          "identityVerified" in query.values
        ) {
          throw new Error("database unavailable")
        }
        return update(query)
      })
    const failed = await call(
      server,
      "verify_identity_verification_email_code",
      token,
      {
        ...tokens,
        code
      }
    )
    failing.mockRestore()

    expect(failed.status).toBe(500)
    expect(flows(server)).toHaveLength(1)
    expect(flows(server)[0]).toMatchObject({
      verifyingActionId: null,
      identityVerified: false
    })
    const again = await call(
      server,
      "verify_identity_verification_email_code",
      token,
      { ...tokens, code }
    )
    expect(again.status).toBe(401)
    expect(await codeOf(again)).toBe(
      "invalid_identity_verification_session_token"
    )
    const resend = await call(
      server,
      "issue_identity_verification_email_code",
      token,
      tokens
    )
    expect(resend.status).toBe(401)
    const deletion = await call(
      server,
      "confirm_account_deletion",
      token,
      tokens
    )
    expect(deletion.status).toBe(403)
    expect(await codeOf(deletion)).toBe("identity_not_verified")
    expect(server.db.users()).toHaveLength(1)
  })

  it("lets exactly one of several concurrent verifies succeed", async () => {
    const server = await createTestServer({
      rateLimit: { guesses: { capacity: 100, refill: "1m" } }
    })
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "start_account_deletion")
    await call(server, "issue_identity_verification_email_code", token, tokens)
    const code = lastCode(server)

    const responses = await Promise.all(
      Array.from({ length: 6 }, () =>
        call(server, "verify_identity_verification_email_code", token, {
          ...tokens,
          code
        })
      )
    )

    const statuses = responses.map((response) => response.status).sort()
    expect(statuses.shift()).toBe(200)
    expect([401, 409]).toEqual(expect.arrayContaining(statuses))
    expect(flows(server)).toHaveLength(1)
    expect(flows(server)[0]?.identityVerified).toBe(true)
  })

  it("expires an hour after the action was started, whenever the code was sent", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "start_account_deletion")
    const [actionRow, identityRow] = flows(server)
    const age = (id: string | undefined, milliseconds: number) =>
      server.db.update({
        table: "verifications",
        where: { id: { eq: required(id, "flow id") } },
        values: { createdAt: new Date(Date.now() - milliseconds) }
      })

    await age(identityRow?.id, HOUR)
    const late = await call(
      server,
      "issue_identity_verification_email_code",
      token,
      tokens
    )
    expect(late.status).toBe(401)
    expect(await codeOf(late)).toBe(
      "invalid_identity_verification_session_token"
    )

    await age(identityRow?.id, HOUR - 60_000)
    expect((await passIdentityCheck(server, token, tokens)).status).toBe(200)

    await age(actionRow?.id, HOUR)
    const expired = await call(
      server,
      "confirm_account_deletion",
      token,
      tokens
    )
    expect(expired.status).toBe(401)
    expect(await codeOf(expired)).toBe("invalid_account_deletion_session_token")
    expect(server.db.users()).toHaveLength(1)
  })

  it("refuses a session revoked since its token was minted", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "start_account_deletion")
    await call(server, "issue_identity_verification_email_code", token, tokens)
    const code = lastCode(server)
    await server.db.delete({ table: "sessions", where: {} })

    const response = await call(
      server,
      "verify_identity_verification_email_code",
      token,
      {
        ...tokens,
        code
      }
    )

    expect(response.status).toBe(401)
  })
})

describe("a verified identity is spent by exactly one action", () => {
  it.each(ACTIONS)(
    "$verifyingAction: every later step refuses until identity is verified",
    async (spec) => {
      const server = await createTestServer({
        sms: { sendCode: () => {} }
      })
      const { token } = await signInWithCode(server)
      const tokens = await start(server, token, spec.start)
      const sessionId = required(server.db.sessions()[0], "session").id
      const table: Record<
        (typeof ACTIONS)[number]["verifyingAction"],
        Array<[string, Record<string, unknown>?]>
      > = {
        email_address_update: [
          [
            "set_email_address_update_new_email_address",
            { newEmail: "new@example.com" }
          ],
          ["send_email_address_update_new_email_address_verification_code"],
          [
            "verify_email_address_update_new_email_address_verification_code",
            { code: "AAAAAAAA" }
          ],
          ["cancel_email_address_update"]
        ],
        phone_number_update: [
          [
            "set_phone_number_update_new_phone_number",
            { newPhoneNumber: "+15555550123" }
          ],
          ["send_phone_number_update_new_phone_number_verification_code"],
          [
            "verify_phone_number_update_new_phone_number_verification_code",
            { code: "AAAAAAAA" }
          ],
          ["cancel_phone_number_update"]
        ],
        account_deletion: [
          ["confirm_account_deletion"],
          ["cancel_account_deletion"]
        ],
        session_revocation: [
          ["confirm_session_revocation", { id: sessionId }],
          ["cancel_session_revocation"]
        ],
        identity_deletion: [
          ["confirm_identity_deletion", { id: "unknown" }],
          ["cancel_identity_deletion"]
        ],
        passkey_registration: [
          [
            "set_passkey_registration_passkey_webauthn_credential",
            { webauthnAuthenticatorData: "AA" }
          ],
          ["set_passkey_registration_passkey_name", { passkeyName: "Laptop" }],
          ["cancel_passkey_registration"]
        ]
      }

      for (const [name, values] of table[spec.verifyingAction]) {
        const response = await call(server, name, token, {
          ...values,
          [spec.field]: tokens[spec.field]
        })
        expect(response.status, name).toBe(403)
        expect(await codeOf(response)).toBe("identity_not_verified")
      }
      expect(server.db.users()).toHaveLength(1)
      expect(server.db.sessions()).toHaveLength(1)
      expect(flows(server)).toHaveLength(2)
    }
  )

  it("authorises one session revocation, not two", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    await signInAgain(server, "ada@example.com")
    await signInAgain(server, "ada@example.com")
    const [, second, third] = server.db.sessions()
    const tokens = await start(server, token, "start_session_revocation")
    await passIdentityCheck(server, token, tokens)

    const revoked = await call(server, "confirm_session_revocation", token, {
      ...tokens,
      id: second?.id
    })
    expect(revoked.status).toBe(200)
    expect(flows(server)).toEqual([])

    const again = await call(server, "confirm_session_revocation", token, {
      ...tokens,
      id: third?.id
    })
    expect(again.status).toBe(401)
    expect(await codeOf(again)).toBe("invalid_session_revocation_session_token")
    expect(server.db.sessions().map((session) => session.id)).toContain(
      third?.id
    )
  })

  it("lets exactly one of two concurrent revocations through", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    await signInAgain(server, "ada@example.com")
    await signInAgain(server, "ada@example.com")
    const [, second, third] = server.db.sessions()
    const tokens = await start(server, token, "start_session_revocation")
    await passIdentityCheck(server, token, tokens)

    const responses = await Promise.all(
      [second, third].map((session) =>
        call(server, "confirm_session_revocation", token, {
          ...tokens,
          id: session?.id
        })
      )
    )

    const statuses = responses.map((response) => response.status).sort()
    expect(statuses.shift()).toBe(200)
    expect([401, 409]).toEqual(expect.arrayContaining(statuses))
    expect(server.db.sessions()).toHaveLength(2)
  })

  it("lets exactly one of several concurrent deletions through", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "start_account_deletion")
    await passIdentityCheck(server, token, tokens)

    const responses = await Promise.all(
      Array.from({ length: 4 }, () =>
        call(server, "confirm_account_deletion", token, tokens)
      )
    )

    expect(
      responses.filter((response) => response.status === 200)
    ).toHaveLength(1)
    expect(server.db.users()).toEqual([])
  })

  it("cannot authorise a different action", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    await signInAgain(server, "ada@example.com")
    const other = required(server.db.sessions()[1], "other session")
    const update = await start(server, token, "start_email_address_update")
    expect(
      await valuesOf(await passIdentityCheck(server, token, update))
    ).toEqual({ verifyingAction: "email_address_update" })
    const verified = update.emailUpdateSessionToken

    const deletion = await call(server, "confirm_account_deletion", token, {
      accountDeletionSessionToken: verified
    })
    expect(deletion.status).toBe(401)
    expect(await codeOf(deletion)).toBe(
      "invalid_account_deletion_session_token"
    )

    const revocation = await call(server, "confirm_session_revocation", token, {
      sessionRevocationSessionToken: verified,
      id: other.id
    })
    expect(revocation.status).toBe(401)

    const phone = await call(
      server,
      "set_phone_number_update_new_phone_number",
      token,
      {
        newPhoneNumber: "+15555550123",
        phoneNumberUpdateSessionToken: verified
      }
    )
    expect(phone.status).toBe(401)

    const bare = await call(server, "confirm_account_deletion", token)
    expect(bare.status).toBe(401)
    expect(server.db.users()).toHaveLength(1)
    expect(server.db.sessions()).toHaveLength(2)
  })

  it("verifies only the action its check was started for", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const deletion = await start(server, token, "start_account_deletion")
    const update = await start(server, token, "start_email_address_update")

    await passIdentityCheck(server, token, update)

    const refused = await call(
      server,
      "confirm_account_deletion",
      token,
      deletion
    )
    expect(refused.status).toBe(403)
    expect(await codeOf(refused)).toBe("identity_not_verified")
    expect(
      flows(server).map((flow) => [flow.verifyingAction, flow.identityVerified])
    ).toEqual([
      ["account_deletion", false],
      ["account_deletion", false],
      ["email_address_update", true]
    ])
  })

  it("does not carry over to a second action of the same kind", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const first = await start(server, token, "start_account_deletion")
    await passIdentityCheck(server, token, first)
    const second = await start(server, token, "start_account_deletion")

    const refused = await call(
      server,
      "confirm_account_deletion",
      token,
      second
    )

    expect(refused.status).toBe(403)
    expect(server.db.users()).toHaveLength(1)
  })

  it("does not mark an action another check already verified", async () => {
    const server = await createTestServer()
    const { user, token } = await signInWithCode(server)
    const tokens = await start(server, token, "start_account_deletion")
    const [actionRow] = flows(server)
    await server.db.update({
      table: "verifications",
      where: { id: { eq: required(actionRow, "action").id } },
      values: { identityVerified: true }
    })
    await call(server, "issue_identity_verification_email_code", token, tokens)

    const response = await call(
      server,
      "verify_identity_verification_email_code",
      token,
      {
        ...tokens,
        code: lastCode(server)
      }
    )

    expect(response.status).toBe(409)
    expect(await codeOf(response)).toBe("conflict")
    expect(flows(server).map((flow) => flow.userId)).toEqual([user.id])
  })

  it("answers conflict when the action is claimed between the read and the claim", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "start_account_deletion")
    await passIdentityCheck(server, token, tokens)
    loseClaim(server.db)

    const response = await call(
      server,
      "confirm_account_deletion",
      token,
      tokens
    )

    expect(response.status).toBe(409)
    expect(await codeOf(response)).toBe("conflict")
    expect(server.db.users()).toHaveLength(1)
    const late = await call(server, "confirm_account_deletion", token, tokens)
    expect(late.status).toBe(401)
    expect(await codeOf(late)).toBe("invalid_account_deletion_session_token")
  })

  it("answers conflict when the check is gone between the read and the revoke", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "start_account_deletion")
    await call(server, "issue_identity_verification_email_code", token, tokens)

    const update = server.db.update.bind(server.db)
    vi.spyOn(server.db, "update").mockImplementation(async (query) => {
      if (query.table === "verifications") {
        await server.db.delete({ table: "verifications", where: query.where })
      }
      return update(query)
    })
    const response = await call(
      server,
      "revoke_identity_verification_email_code",
      token,
      tokens
    )

    expect(response.status).toBe(409)
    expect(await codeOf(response)).toBe("conflict")
  })
})

describe("cancelling", () => {
  it.each(ACTIONS)(
    "$verifyingAction: an unverified action is cancelled through its identity check",
    async (spec) => {
      const server = await createTestServer()
      const { token } = await signInWithCode(server)
      await server.auth.handler(action(spec.start, {}, { token }))

      const early = await server.auth.handler(
        action(spec.cancel, {}, { token })
      )
      expect(early.status).toBe(403)
      expect(flows(server)).toHaveLength(2)

      const cancelled = await server.auth.handler(
        action("cancel_identity_verification", {}, { token })
      )

      expect(cancelled.status).toBe(200)
      expect(await valuesOf(cancelled)).toEqual({
        verifyingAction: spec.verifyingAction
      })
      const cookies = readSetCookies(cancelled)
      expect(cookies.has(IDENTITY_COOKIE)).toBe(false)
      expect(cookies.has(spec.cookie)).toBe(false)
      expect(flows(server)).toEqual([])
    }
  )

  it.each(ACTIONS)(
    "$verifyingAction: a verified action is cancelled by deleting its row",
    async (spec) => {
      const server = await createTestServer()
      const { token } = await signInWithCode(server)
      await startVerifiedAction(server, token, spec.start)
      expect(flows(server)).toHaveLength(1)

      const cancelled = await server.auth.handler(
        action(spec.cancel, {}, { token })
      )

      expect(cancelled.status).toBe(200)
      expect(readSetCookies(cancelled).has(spec.cookie)).toBe(false)
      expect(flows(server)).toEqual([])
    }
  )

  it.each([
    ["an unverified", "cancel_identity_verification"],
    ["a verified", "cancel_account_deletion"]
  ])(
    "answers conflict when %s action is gone between the read and the cancel",
    async (_, name) => {
      const server = await createTestServer()
      const { token } = await signInWithCode(server)
      const tokens = await start(server, token, "start_account_deletion")
      if (name === "cancel_account_deletion") {
        await passIdentityCheck(server, token, tokens)
      }
      loseClaim(server.db)

      const response = await call(server, name, token, tokens)

      expect(response.status).toBe(409)
      expect(await codeOf(response)).toBe("conflict")
    }
  )

  it("leaves nothing a cancelled token can do", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "start_account_deletion")
    await call(server, "issue_identity_verification_email_code", token, tokens)
    const code = lastCode(server)
    await call(server, "cancel_identity_verification", token, tokens)

    for (const [name, body, errorCode] of [
      [
        "verify_identity_verification_email_code",
        { ...tokens, code },
        "invalid_identity_verification_session_token"
      ],
      [
        "issue_identity_verification_email_code",
        tokens,
        "invalid_identity_verification_session_token"
      ],
      [
        "cancel_identity_verification",
        tokens,
        "invalid_identity_verification_session_token"
      ],
      [
        "cancel_account_deletion",
        tokens,
        "invalid_account_deletion_session_token"
      ],
      [
        "confirm_account_deletion",
        tokens,
        "invalid_account_deletion_session_token"
      ]
    ] as const) {
      const response = await call(server, name, token, body)
      expect(response.status, name).toBe(401)
      expect(await codeOf(response), name).toBe(errorCode)
    }
    expect(server.db.users()).toHaveLength(1)
  })

  it("cancels one action and leaves the user's others", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const deletion = await start(server, token, "start_account_deletion")
    const update = await start(server, token, "start_email_address_update")

    await call(server, "cancel_identity_verification", token, deletion)

    expect(flows(server).map((flow) => flow.verifyingAction)).toEqual([
      "email_address_update",
      "email_address_update"
    ])
    expect((await passIdentityCheck(server, token, update)).status).toBe(200)
  })
})

describe("clean-up without cascade", () => {
  async function twoDevices() {
    const server = await createTestServer()
    const first = await signInWithCode(server)
    const second = await signInAgain(server, "ada@example.com")
    const grace = await signInAgain(server, "grace@example.com")
    for (const device of [first, second, grace]) {
      await start(server, device.token, "start_email_address_update")
      const verified = await start(
        server,
        device.token,
        "start_account_deletion"
      )
      await passIdentityCheck(server, device.token, verified)
    }
    const [firstSession, secondSession, graceSession] = server.db.sessions()

    return {
      server,
      first: { ...first, sessionId: required(firstSession, "session").id },
      second: { ...second, sessionId: required(secondSession, "session").id },
      grace: { ...grace, sessionId: required(graceSession, "session").id }
    }
  }

  it("takes a signed-out session's flows with it, and no one else's", async () => {
    const { server, first, second, grace } = await twoDevices()
    expect(flows(server)).toHaveLength(9)

    const response = await call(server, "sign_out", first.token)

    expect(response.status).toBe(200)
    expect(
      flows(server).filter((flow) => flow.sessionId === first.sessionId)
    ).toEqual([])
    expect(new Set(flows(server).map((flow) => flow.sessionId))).toEqual(
      new Set([second.sessionId, grace.sessionId])
    )
    expect(flows(server)).toHaveLength(6)
  })

  it("takes a revoked session's flows with it", async () => {
    const { server, first, second, grace } = await twoDevices()
    const tokens = await start(server, first.token, "start_session_revocation")
    await passIdentityCheck(server, first.token, tokens)

    const response = await call(
      server,
      "confirm_session_revocation",
      first.token,
      { ...tokens, id: second.sessionId }
    )

    expect(response.status).toBe(200)
    expect(new Set(flows(server).map((flow) => flow.sessionId))).toEqual(
      new Set([first.sessionId, grace.sessionId])
    )
  })

  it("takes every flow of a deleted user, on every device and signed out", async () => {
    const { server, first, grace } = await twoDevices()
    await server.auth.handler(
      action("start_email_code_signin", { email: "ada@example.com" })
    )
    await server.auth.handler(
      action("start_email_code_signin", { email: "grace@example.com" })
    )
    const tokens = await start(server, first.token, "start_account_deletion")
    await passIdentityCheck(server, first.token, tokens)

    const response = await call(
      server,
      "confirm_account_deletion",
      first.token,
      tokens
    )

    expect(response.status).toBe(200)
    expect(server.db.users().map((user) => user.id)).toEqual([grace.user.id])
    expect(new Set(flows(server).map((flow) => flow.userId))).toEqual(
      new Set([grace.user.id])
    )
    expect(flows(server)).toHaveLength(4)
    expect(server.db.sessions().map((session) => session.id)).toEqual([
      grace.sessionId
    ])
  })

  it("sweeps flows an hour old when a new one starts", async () => {
    const server = await createTestServer()
    const old = await insertFlow(server.db, {
      createdAt: new Date(Date.now() - HOUR - 1000)
    })
    const young = await insertFlow(server.db, {
      createdAt: new Date(Date.now() - HOUR / 2)
    })

    await server.auth.handler(
      action("start_email_code_signin", { email: "ada@example.com" })
    )

    const ids = flows(server).map((flow) => flow.id)
    expect(ids).not.toContain(old.id)
    expect(ids).toContain(young.id)
  })
})
