import { describe, expect, it, vi } from "vitest"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import {
  signInAgain,
  signInWithCode,
  startVerifiedAction
} from "../helpers/flows"
import { readSetCookies, request } from "../helpers/request"
import { required } from "../helpers/required"
import { insertFlow, loseClaim } from "../helpers/rows"

const BEARER = { "x-auth-transport": "bearer" }
const HOUR = 60 * 60 * 1000

const ACTIONS = [
  {
    verifyingAction: "email_address_update",
    start: "/user/update-email/start",
    cancel: "/user/update-email/cancel",
    field: "emailAddressUpdateSessionToken",
    cookie: "__Host-auth-ts.email-address-update"
  },
  {
    verifyingAction: "phone_number_update",
    start: "/user/update-phone/start",
    cancel: "/user/update-phone/cancel",
    field: "phoneNumberUpdateSessionToken",
    cookie: "__Host-auth-ts.phone-number-update"
  },
  {
    verifyingAction: "account_deletion",
    start: "/user/delete/start",
    cancel: "/user/delete/cancel",
    field: "accountDeletionSessionToken",
    cookie: "__Host-auth-ts.account-deletion"
  },
  {
    verifyingAction: "session_revocation",
    start: "/sessions/revoke/start",
    cancel: "/sessions/revoke/cancel",
    field: "sessionRevocationSessionToken",
    cookie: "__Host-auth-ts.session-revocation"
  },
  {
    verifyingAction: "identity_deletion",
    start: "/identities/delete/start",
    cancel: "/identities/delete/cancel",
    field: "identityDeletionSessionToken",
    cookie: "__Host-auth-ts.identity-deletion"
  },
  {
    verifyingAction: "passkey_registration",
    start: "/user/passkeys/register/start",
    cancel: "/user/passkeys/register/cancel",
    field: "passkeyRegistrationSessionToken",
    cookie: "__Host-auth-ts.passkey-registration"
  }
] as const

const IDENTITY_COOKIE = "__Host-auth-ts.identity-verification"

type Tokens = Record<string, string>

function call(
  server: TestServer,
  path: string,
  token: string,
  body: Record<string, unknown> = {},
  method = "POST"
) {
  const identityStep = path.startsWith("/user/verify")
  const sent = Object.fromEntries(
    Object.entries(body).filter(
      ([field]) =>
        field !== "passkeyVerificationChallenge" &&
        (!field.endsWith("SessionToken") ||
          (field === "identityVerificationSessionToken") === identityStep)
    )
  )

  return server.auth.handler(
    request(method, `/api/auth${path}`, {
      token,
      body: sent,
      headers: BEARER
    })
  )
}

const codeOf = async (response: Response) =>
  ((await response.json()) as { code: string }).code

const lastCode = (server: TestServer) =>
  required(server.sentCodes.at(-1), "sent code").code

async function start(server: TestServer, token: string, path: string) {
  const response = await call(server, path, token)
  expect(response.status).toBe(200)

  return (await response.json()) as Tokens
}

async function passIdentityCheck(
  server: TestServer,
  token: string,
  { identityVerificationSessionToken }: Tokens
) {
  await call(server, "/user/verify/send-code", token, {
    identityVerificationSessionToken
  })
  return call(server, "/user/verify", token, {
    identityVerificationSessionToken,
    code: lastCode(server)
  })
}

const flows = (server: TestServer) => server.db.rows("verifications")

describe("starting an action that needs an identity check", () => {
  it.each(ACTIONS)(
    "$verifyingAction: stores the action and its identity check",
    async (action) => {
      const server = await createTestServer()
      const { user, token } = await signInWithCode(server)
      const [session] = server.db.sessions()

      const response = await server.auth.handler(
        request("POST", `/api/auth${action.start}`, { token })
      )

      expect(response.status).toBe(200)
      const body = await response.json()
      const cookies = readSetCookies(response)
      for (const name of [action.cookie, IDENTITY_COOKIE]) {
        expect(cookies.get(name)?.attributes).toContain("HttpOnly")
        expect(cookies.get(name)?.attributes).toContain("Max-Age=3600")
        expect(cookies.get(name)?.attributes).toMatch(/Path=\/;/)
      }

      const [actionRow, identityRow] = flows(server)
      expect(flows(server)).toHaveLength(2)
      expect(actionRow).toMatchObject({
        verifyingAction: action.verifyingAction,
        userId: user.id,
        sessionId: session?.id,
        identityVerified: false,
        verifyingActionId: null,
        emailAddress: null,
        phoneNumber: null,
        codeHash: null
      })
      expect(identityRow).toMatchObject({
        verifyingAction: action.verifyingAction,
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
        cookies.get(action.cookie)?.value.startsWith(`${actionRow?.id}.`)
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

    const response = await call(server, "/user/delete/start", token)

    expect(response.headers.getSetCookie()).toEqual([])
    expect(Object.keys((await response.json()) as Tokens).sort()).toEqual([
      "accountDeletionSessionToken",
      "identityVerificationSessionToken",
      "passkeyVerificationChallenge"
    ])
  })

  it.each(ACTIONS)(
    "$verifyingAction: refuses a caller who is not signed in",
    async (action) => {
      const server = await createTestServer()

      const response = await server.auth.handler(
        request("POST", `/api/auth${action.start}`)
      )

      expect(response.status).toBe(401)
      expect(flows(server)).toEqual([])
    }
  )

  it("refuses a guest, who has no address to confirm from", async () => {
    const server = await createTestServer({ guest: true })
    const guest = await server.auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )
    const { token } = (await guest.json()) as { token: string }

    for (const action of ACTIONS) {
      const response = await call(server, action.start, token)
      expect(response.status).toBe(409)
      expect(await codeOf(response)).toBe("guestCannotReceiveCode")
    }
    expect(flows(server)).toEqual([])
  })
})

describe("the identity code", () => {
  it("goes to the address on the account, hashed onto the identity check", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "/user/delete/start")

    const sent = await call(server, "/user/verify/send-code", token, tokens)

    expect(sent.status).toBe(204)
    const delivered = required(server.sentCodes.at(-1), "identity code")
    expect(delivered.destination).toBe("ada@example.com")
    expect(delivered.purpose).toBe("identity")
    const [actionRow, identityRow] = flows(server)
    expect(actionRow?.codeHash).toBeNull()
    expect(identityRow?.emailAddress).toBe("ada@example.com")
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
      request("POST", "/api/auth/sign-in/send-code", {
        body: { phoneNumber: "+15555550123" }
      })
    )
    const signedIn = await server.auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: { code: required(texts[0], "text").code }
      })
    )
    const { token } = (await signedIn.json()) as { token: string }
    const tokens = await start(server, token, "/user/delete/start")

    for (const early of [
      await call(server, "/user/verify/revoke-code", token, tokens),
      await call(server, "/user/verify", token, { ...tokens, code: "AAAAAAAA" })
    ]) {
      expect(early.status).toBe(409)
      expect(await codeOf(early)).toBe("phoneCodeNotIssued")
    }
    await call(server, "/user/verify/send-code", token, tokens)

    expect(texts[1]?.phoneNumber).toBe("+15555550123")
    expect(flows(server)[1]).toMatchObject({
      phoneNumber: "+15555550123",
      emailAddress: null
    })
    expect(flows(server)[1]?.codeHash).toMatch(/^[0-9a-f]{64}$/)
    const verified = await call(server, "/user/verify", token, {
      ...tokens,
      code: required(texts[1], "text").code
    })
    expect(verified.status).toBe(200)
  })

  it("keeps one live code: a new send replaces the last", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const { identityVerificationSessionToken } = await start(
      server,
      token,
      "/user/delete/start"
    )
    const body = { identityVerificationSessionToken }

    await call(server, "/user/verify/send-code", token, body)
    const first = lastCode(server)
    await call(server, "/user/verify/send-code", token, body)
    const second = lastCode(server)
    expect(flows(server)).toHaveLength(2)

    const stale = await call(server, "/user/verify", token, {
      ...body,
      code: first
    })
    expect(stale.status).toBe(401)
    expect(await codeOf(stale)).toBe("incorrectCode")
    const fresh = await call(server, "/user/verify", token, {
      ...body,
      code: second
    })
    expect(fresh.status).toBe(200)
  })

  it("is revoked by deleting it, leaving the check open for another", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const { identityVerificationSessionToken } = await start(
      server,
      token,
      "/user/delete/start"
    )
    const body = { identityVerificationSessionToken }

    const early = await call(server, "/user/verify/revoke-code", token, body)
    expect(early.status).toBe(409)
    expect(await codeOf(early)).toBe("emailCodeNotIssued")

    await call(server, "/user/verify/send-code", token, body)
    const code = lastCode(server)
    const revoked = await call(server, "/user/verify/revoke-code", token, body)
    expect(revoked.status).toBe(204)
    expect(flows(server)[1]).toMatchObject({
      codeHash: null,
      codeSalt: null
    })

    const spent = await call(server, "/user/verify", token, { ...body, code })
    expect(spent.status).toBe(409)
    expect(await codeOf(spent)).toBe("emailCodeNotIssued")

    await call(server, "/user/verify/send-code", token, body)
    const verified = await call(server, "/user/verify", token, {
      ...body,
      code: lastCode(server)
    })
    expect(verified.status).toBe(200)
  })

  it("is limited per user, apart from the address's sign-in sends", async () => {
    const server = await createTestServer({
      rateLimit: { storage: "database" }
    })
    const { user, token } = await signInWithCode(server)
    const tokens = await start(server, token, "/user/delete/start")

    const statuses = []
    for (let send = 0; send < 6; send++) {
      statuses.push(
        (await call(server, "/user/verify/send-code", token, tokens)).status
      )
    }

    expect(statuses).toEqual([204, 204, 204, 204, 204, 429])
    expect(server.db.rows("rateLimits").map((row) => row.key)).toContain(
      `identity:${user.id}`
    )
    const signIn = await server.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )
    expect(signIn.status).toBe(200)
  })

  it("limits guesses per user, five then 429", async () => {
    const server = await createTestServer({
      rateLimit: { storage: "database" }
    })
    const { user, token } = await signInWithCode(server)
    const tokens = await start(server, token, "/user/delete/start")
    await call(server, "/user/verify/send-code", token, tokens)
    const code = lastCode(server)
    const wrong = code === "AAAAAAAA" ? "BBBBBBBB" : "AAAAAAAA"

    for (let guess = 0; guess < 5; guess++) {
      const response = await call(server, "/user/verify", token, {
        ...tokens,
        code: wrong
      })
      expect(response.status).toBe(401)
      expect(await codeOf(response)).toBe("incorrectCode")
    }
    const limited = await call(server, "/user/verify", token, {
      ...tokens,
      code
    })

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
    async (action) => {
      const server = await createTestServer()
      const { token } = await signInWithCode(server)
      await server.auth.handler(
        request("POST", `/api/auth${action.start}`, { token })
      )
      await server.auth.handler(
        request("POST", "/api/auth/user/verify/send-code", { token })
      )

      const response = await server.auth.handler(
        request("POST", "/api/auth/user/verify", {
          token,
          body: { code: lastCode(server) }
        })
      )

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({
        verifyingAction: action.verifyingAction
      })
      expect(readSetCookies(response).has(IDENTITY_COOKIE)).toBe(false)
      expect(readSetCookies(response).has(action.cookie)).toBe(false)
      expect(flows(server)).toHaveLength(1)
      expect(flows(server)[0]).toMatchObject({
        verifyingAction: action.verifyingAction,
        verifyingActionId: null,
        identityVerified: true
      })
    }
  )

  it("needs the identity token: the code alone verifies nothing", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "/user/delete/start")
    await call(server, "/user/verify/send-code", token, tokens)
    const code = lastCode(server)

    for (const identityVerificationSessionToken of [
      undefined,
      "made-up",
      tokens.accountDeletionSessionToken
    ]) {
      const response = await call(server, "/user/verify", token, {
        code,
        identityVerificationSessionToken
      })
      expect(response.status).toBe(401)
      expect(await codeOf(response)).toBe("invalidCode")
    }
    expect(flows(server)[0]?.identityVerified).toBe(false)
  })

  it("refuses a sign-in token and a sign-in code", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "/user/delete/start")
    await call(server, "/user/verify/send-code", token, tokens)
    const signIn = await server.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" },
        headers: BEARER
      })
    )
    const { signInSessionToken } = (await signIn.json()) as Tokens
    const signInCode = lastCode(server)

    const wrongToken = await call(server, "/user/verify", token, {
      code: signInCode,
      identityVerificationSessionToken: signInSessionToken
    })
    expect(wrongToken.status).toBe(401)
    expect(await codeOf(wrongToken)).toBe("invalidCode")

    const wrongCode = await call(server, "/user/verify", token, {
      ...tokens,
      code: signInCode
    })
    expect(wrongCode.status).toBe(401)
    expect(await codeOf(wrongCode)).toBe("incorrectCode")
  })

  it("binds the check to the session that started it", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const other = await signInAgain(server, "ada@example.com")
    const tokens = await start(server, token, "/user/delete/start")
    await call(server, "/user/verify/send-code", token, tokens)
    const code = lastCode(server)

    const sent = await call(
      server,
      "/user/verify/send-code",
      other.token,
      tokens
    )
    expect(sent.status).toBe(403)
    expect(await codeOf(sent)).toBe("sessionMismatch")
    const verified = await call(server, "/user/verify", other.token, {
      ...tokens,
      code
    })
    expect(verified.status).toBe(403)
    expect(await codeOf(verified)).toBe("sessionMismatch")
    for (const path of ["/user/verify/revoke-code", "/user/verify/cancel"]) {
      const refused = await call(server, path, other.token, tokens)
      expect(refused.status).toBe(403)
      expect(await codeOf(refused)).toBe("sessionMismatch")
    }
    const confirmed = await call(server, "/user", other.token, tokens, "DELETE")
    expect(confirmed.status).toBe(403)
    expect(await codeOf(confirmed)).toBe("sessionMismatch")
    expect(flows(server)).toHaveLength(2)

    const owner = await call(server, "/user/verify", token, { ...tokens, code })
    expect(owner.status).toBe(200)
  })

  it("refuses a wrong code and verifies nothing", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "/user/delete/start")
    await call(server, "/user/verify/send-code", token, tokens)
    const code = lastCode(server)

    const wrong = await call(server, "/user/verify", token, {
      ...tokens,
      code: code === "AAAAAAAA" ? "BBBBBBBB" : "AAAAAAAA"
    })

    expect(wrong.status).toBe(401)
    expect(await codeOf(wrong)).toBe("incorrectCode")
    expect(flows(server)).toHaveLength(2)
    expect(flows(server)[0]?.identityVerified).toBe(false)
    const refused = await call(server, "/user", token, tokens, "DELETE")
    expect(refused.status).toBe(403)
  })

  it("refuses to verify before a code was sent", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "/user/delete/start")

    const response = await call(server, "/user/verify", token, {
      ...tokens,
      code: "AAAAAAAA"
    })

    expect(response.status).toBe(409)
    expect(await codeOf(response)).toBe("emailCodeNotIssued")
    expect(flows(server)).toHaveLength(2)
  })

  it("verifies once: a second verify and a second send find nothing", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "/user/delete/start")
    await call(server, "/user/verify/send-code", token, tokens)
    const code = lastCode(server)

    expect(
      (await call(server, "/user/verify", token, { ...tokens, code })).status
    ).toBe(200)

    const again = await call(server, "/user/verify", token, { ...tokens, code })
    expect(again.status).toBe(401)
    expect(await codeOf(again)).toBe("invalidCode")
    const resend = await call(server, "/user/verify/send-code", token, tokens)
    expect(resend.status).toBe(401)
  })

  it.each([
    ["revoked", "/user/verify/revoke-code"],
    ["replaced by a resend", "/user/verify/send-code"]
  ])("refuses a code %s between the check and the claim", async (_, path) => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "/user/delete/start")
    await call(server, "/user/verify/send-code", token, tokens)
    const code = lastCode(server)

    const remove = server.db.delete.bind(server.db)
    let raced: number | undefined
    vi.spyOn(server.db, "delete").mockImplementation(async (query) => {
      if (raced === undefined && query.table === "verifications") {
        raced = 0
        raced = (await call(server, path, token, tokens)).status
      }
      return remove(query)
    })
    const stale = await call(server, "/user/verify", token, { ...tokens, code })

    expect(raced).toBe(204)
    expect(stale.status).toBe(409)
    expect(await codeOf(stale)).toBe("conflict")
    expect(flows(server)).toHaveLength(2)
    expect(flows(server)[0]?.identityVerified).toBe(false)

    await call(server, "/user/verify/send-code", token, tokens)
    const fresh = await call(server, "/user/verify", token, {
      ...tokens,
      code: lastCode(server)
    })
    expect(fresh.status).toBe(200)
  })

  it("verifies nothing when the database fails after the claim", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "/user/delete/start")
    await call(server, "/user/verify/send-code", token, tokens)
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
    const failed = await call(server, "/user/verify", token, {
      ...tokens,
      code
    })
    failing.mockRestore()

    expect(failed.status).toBe(500)
    expect(flows(server)).toHaveLength(1)
    expect(flows(server)[0]).toMatchObject({
      verifyingActionId: null,
      identityVerified: false
    })
    const again = await call(server, "/user/verify", token, { ...tokens, code })
    expect(again.status).toBe(401)
    expect(await codeOf(again)).toBe("invalidCode")
    const resend = await call(server, "/user/verify/send-code", token, tokens)
    expect(resend.status).toBe(401)
    const deletion = await call(server, "/user", token, tokens, "DELETE")
    expect(deletion.status).toBe(403)
    expect(await codeOf(deletion)).toBe("verificationRequired")
    expect(server.db.users()).toHaveLength(1)
  })

  it("lets exactly one of several concurrent verifies succeed", async () => {
    const server = await createTestServer({
      rateLimit: { guesses: { capacity: 100, refill: "1m" } }
    })
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "/user/delete/start")
    await call(server, "/user/verify/send-code", token, tokens)
    const code = lastCode(server)

    const responses = await Promise.all(
      Array.from({ length: 6 }, () =>
        call(server, "/user/verify", token, { ...tokens, code })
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
    const tokens = await start(server, token, "/user/delete/start")
    const [actionRow, identityRow] = flows(server)
    const age = (id: string | undefined, milliseconds: number) =>
      server.db.update({
        table: "verifications",
        where: { id: { eq: required(id, "flow id") } },
        values: { createdAt: new Date(Date.now() - milliseconds) }
      })

    await age(identityRow?.id, HOUR)
    const late = await call(server, "/user/verify/send-code", token, tokens)
    expect(late.status).toBe(401)
    expect(await codeOf(late)).toBe("invalidCode")

    await age(identityRow?.id, HOUR - 60_000)
    expect((await passIdentityCheck(server, token, tokens)).status).toBe(200)

    await age(actionRow?.id, HOUR)
    const expired = await call(server, "/user", token, tokens, "DELETE")
    expect(expired.status).toBe(401)
    expect(await codeOf(expired)).toBe("invalidCode")
    expect(server.db.users()).toHaveLength(1)
  })

  it("refuses a session revoked since its token was minted", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "/user/delete/start")
    await call(server, "/user/verify/send-code", token, tokens)
    const code = lastCode(server)
    await server.db.delete({ table: "sessions", where: {} })

    const response = await call(server, "/user/verify", token, {
      ...tokens,
      code
    })

    expect(response.status).toBe(401)
  })
})

describe("a verified identity is spent by exactly one action", () => {
  it.each(ACTIONS)(
    "$verifyingAction: every later step refuses until identity is verified",
    async (action) => {
      const server = await createTestServer({
        sms: { sendCode: () => {} }
      })
      const { token } = await signInWithCode(server)
      const tokens = await start(server, token, action.start)
      const sessionId = required(server.db.sessions()[0], "session").id
      const steps: [string, string, Record<string, unknown>?][] = {
        email_address_update: [
          [
            "POST",
            "/user/update-email/set-new-email-address",
            { newEmailAddress: "new@example.com" }
          ],
          ["POST", "/user/update-email/send-code"],
          ["POST", "/user/update-email/verify", { code: "AAAAAAAA" }],
          ["POST", "/user/update-email/cancel"]
        ],
        phone_number_update: [
          [
            "POST",
            "/user/update-phone/set-new-phone-number",
            { newPhoneNumber: "+15555550123" }
          ],
          ["POST", "/user/update-phone/send-code"],
          ["POST", "/user/update-phone/verify", { code: "AAAAAAAA" }],
          ["POST", "/user/update-phone/cancel"]
        ],
        account_deletion: [
          ["DELETE", "/user"],
          ["POST", "/user/delete/cancel"]
        ],
        session_revocation: [
          ["DELETE", `/sessions/${sessionId}`],
          ["POST", "/sessions/revoke/cancel"]
        ],
        identity_deletion: [
          ["DELETE", "/identities/unknown"],
          ["POST", "/identities/delete/cancel"]
        ],
        passkey_registration: [
          [
            "POST",
            "/user/passkeys/register/set-passkey-webauthn-credential",
            { webauthnAuthenticatorData: "AA" }
          ],
          [
            "POST",
            "/user/passkeys/register/set-passkey-name",
            { passkeyName: "Laptop" }
          ],
          ["POST", "/user/passkeys/register/cancel"]
        ]
      }[action.verifyingAction] as [string, string, Record<string, unknown>?][]

      for (const [method, path, body] of steps) {
        const response = await call(
          server,
          path,
          token,
          { ...body, [action.field]: tokens[action.field] },
          method
        )
        expect(response.status, path).toBe(403)
        expect(await codeOf(response)).toBe("verificationRequired")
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
    const tokens = await start(server, token, "/sessions/revoke/start")
    await passIdentityCheck(server, token, tokens)

    const revoked = await call(
      server,
      `/sessions/${second?.id}`,
      token,
      tokens,
      "DELETE"
    )
    expect(revoked.status).toBe(204)
    expect(flows(server)).toEqual([])

    const again = await call(
      server,
      `/sessions/${third?.id}`,
      token,
      tokens,
      "DELETE"
    )
    expect(again.status).toBe(401)
    expect(await codeOf(again)).toBe("invalidCode")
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
    const tokens = await start(server, token, "/sessions/revoke/start")
    await passIdentityCheck(server, token, tokens)

    const responses = await Promise.all(
      [second, third].map((session) =>
        call(server, `/sessions/${session?.id}`, token, tokens, "DELETE")
      )
    )

    const statuses = responses.map((response) => response.status).sort()
    expect(statuses.shift()).toBe(204)
    expect([401, 409]).toEqual(expect.arrayContaining(statuses))
    expect(server.db.sessions()).toHaveLength(2)
  })

  it("lets exactly one of several concurrent deletions through", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "/user/delete/start")
    await passIdentityCheck(server, token, tokens)

    const responses = await Promise.all(
      Array.from({ length: 4 }, () =>
        call(server, "/user", token, tokens, "DELETE")
      )
    )

    expect(
      responses.filter((response) => response.status === 204)
    ).toHaveLength(1)
    expect(server.db.users()).toEqual([])
  })

  it("cannot authorise a different action", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    await signInAgain(server, "ada@example.com")
    const other = required(server.db.sessions()[1], "other session")
    const update = await start(server, token, "/user/update-email/start")
    expect(
      await (await passIdentityCheck(server, token, update)).json()
    ).toEqual({ verifyingAction: "email_address_update" })
    const verified = update.emailAddressUpdateSessionToken

    const deletion = await call(
      server,
      "/user",
      token,
      { accountDeletionSessionToken: verified },
      "DELETE"
    )
    expect(deletion.status).toBe(401)
    expect(await codeOf(deletion)).toBe("invalidCode")

    const revocation = await call(
      server,
      `/sessions/${other.id}`,
      token,
      { sessionRevocationSessionToken: verified },
      "DELETE"
    )
    expect(revocation.status).toBe(401)

    const phone = await call(
      server,
      "/user/update-phone/set-new-phone-number",
      token,
      {
        newPhoneNumber: "+15555550123",
        phoneNumberUpdateSessionToken: verified
      }
    )
    expect(phone.status).toBe(401)

    const bare = await call(server, "/user", token, undefined, "DELETE")
    expect(bare.status).toBe(401)
    expect(server.db.users()).toHaveLength(1)
    expect(server.db.sessions()).toHaveLength(2)
  })

  it("verifies only the action its check was started for", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const deletion = await start(server, token, "/user/delete/start")
    const update = await start(server, token, "/user/update-email/start")

    await passIdentityCheck(server, token, update)

    const refused = await call(server, "/user", token, deletion, "DELETE")
    expect(refused.status).toBe(403)
    expect(await codeOf(refused)).toBe("verificationRequired")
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
    const first = await start(server, token, "/user/delete/start")
    await passIdentityCheck(server, token, first)
    const second = await start(server, token, "/user/delete/start")

    const refused = await call(server, "/user", token, second, "DELETE")

    expect(refused.status).toBe(403)
    expect(server.db.users()).toHaveLength(1)
  })

  it("does not mark an action another check already verified", async () => {
    const server = await createTestServer()
    const { user, token } = await signInWithCode(server)
    const tokens = await start(server, token, "/user/delete/start")
    const [actionRow] = flows(server)
    await server.db.update({
      table: "verifications",
      where: { id: { eq: required(actionRow, "action").id } },
      values: { identityVerified: true }
    })
    await call(server, "/user/verify/send-code", token, tokens)

    const response = await call(server, "/user/verify", token, {
      ...tokens,
      code: lastCode(server)
    })

    expect(response.status).toBe(409)
    expect(await codeOf(response)).toBe("conflict")
    expect(flows(server).map((flow) => flow.userId)).toEqual([user.id])
  })

  it("answers conflict when the action is claimed between the read and the claim", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "/user/delete/start")
    await passIdentityCheck(server, token, tokens)
    loseClaim(server.db)

    const response = await call(server, "/user", token, tokens, "DELETE")

    expect(response.status).toBe(409)
    expect(await codeOf(response)).toBe("conflict")
    expect(server.db.users()).toHaveLength(1)
    const late = await call(server, "/user", token, tokens, "DELETE")
    expect(late.status).toBe(401)
    expect(await codeOf(late)).toBe("invalidCode")
  })

  it("answers conflict when the check is gone between the read and the revoke", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "/user/delete/start")
    await call(server, "/user/verify/send-code", token, tokens)

    const update = server.db.update.bind(server.db)
    vi.spyOn(server.db, "update").mockImplementation(async (query) => {
      if (query.table === "verifications") {
        await server.db.delete({ table: "verifications", where: query.where })
      }
      return update(query)
    })
    const response = await call(
      server,
      "/user/verify/revoke-code",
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
    async (action) => {
      const server = await createTestServer()
      const { token } = await signInWithCode(server)
      await server.auth.handler(
        request("POST", `/api/auth${action.start}`, { token })
      )

      const early = await server.auth.handler(
        request("POST", `/api/auth${action.cancel}`, { token })
      )
      expect(early.status).toBe(403)
      expect(flows(server)).toHaveLength(2)

      const cancelled = await server.auth.handler(
        request("POST", "/api/auth/user/verify/cancel", { token })
      )

      expect(cancelled.status).toBe(200)
      expect(await cancelled.json()).toEqual({
        verifyingAction: action.verifyingAction
      })
      const cookies = readSetCookies(cancelled)
      expect(cookies.has(IDENTITY_COOKIE)).toBe(false)
      expect(cookies.has(action.cookie)).toBe(false)
      expect(flows(server)).toEqual([])
    }
  )

  it.each(ACTIONS)(
    "$verifyingAction: a verified action is cancelled by deleting its row",
    async (action) => {
      const server = await createTestServer()
      const { token } = await signInWithCode(server)
      await startVerifiedAction(server, token, action.start)
      expect(flows(server)).toHaveLength(1)

      const cancelled = await server.auth.handler(
        request("POST", `/api/auth${action.cancel}`, { token })
      )

      expect(cancelled.status).toBe(204)
      expect(readSetCookies(cancelled).has(action.cookie)).toBe(false)
      expect(flows(server)).toEqual([])
    }
  )

  it.each([
    ["an unverified", "/user/verify/cancel"],
    ["a verified", "/user/delete/cancel"]
  ])(
    "answers conflict when %s action is gone between the read and the cancel",
    async (_, path) => {
      const server = await createTestServer()
      const { token } = await signInWithCode(server)
      const tokens = await start(server, token, "/user/delete/start")
      if (path === "/user/delete/cancel") {
        await passIdentityCheck(server, token, tokens)
      }
      loseClaim(server.db)

      const response = await call(server, path, token, tokens)

      expect(response.status).toBe(409)
      expect(await codeOf(response)).toBe("conflict")
    }
  )

  it("leaves nothing a cancelled token can do", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const tokens = await start(server, token, "/user/delete/start")
    await call(server, "/user/verify/send-code", token, tokens)
    const code = lastCode(server)
    await call(server, "/user/verify/cancel", token, tokens)

    for (const [method, path, body] of [
      ["POST", "/user/verify", { ...tokens, code }],
      ["POST", "/user/verify/send-code", tokens],
      ["POST", "/user/verify/cancel", tokens],
      ["POST", "/user/delete/cancel", tokens],
      ["DELETE", "/user", tokens]
    ] as const) {
      const response = await call(server, path, token, body, method)
      expect(response.status, path).toBe(401)
      expect(await codeOf(response)).toBe("invalidCode")
    }
    expect(server.db.users()).toHaveLength(1)
  })

  it("cancels one action and leaves the user's others", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const deletion = await start(server, token, "/user/delete/start")
    const update = await start(server, token, "/user/update-email/start")

    await call(server, "/user/verify/cancel", token, deletion)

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
      await start(server, device.token, "/user/update-email/start")
      const verified = await start(server, device.token, "/user/delete/start")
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

    const response = await call(server, "/sign-out", first.token)

    expect(response.status).toBe(204)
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
    const tokens = await start(server, first.token, "/sessions/revoke/start")
    await passIdentityCheck(server, first.token, tokens)

    const response = await call(
      server,
      `/sessions/${second.sessionId}`,
      first.token,
      tokens,
      "DELETE"
    )

    expect(response.status).toBe(204)
    expect(new Set(flows(server).map((flow) => flow.sessionId))).toEqual(
      new Set([first.sessionId, grace.sessionId])
    )
  })

  it("takes every flow of a deleted user, on every device and signed out", async () => {
    const { server, first, grace } = await twoDevices()
    await server.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )
    await server.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "grace@example.com" }
      })
    )
    const tokens = await start(server, first.token, "/user/delete/start")
    await passIdentityCheck(server, first.token, tokens)

    const response = await call(server, "/user", first.token, tokens, "DELETE")

    expect(response.status).toBe(204)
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
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )

    const ids = flows(server).map((flow) => flow.id)
    expect(ids).not.toContain(old.id)
    expect(ids).toContain(young.id)
  })
})
