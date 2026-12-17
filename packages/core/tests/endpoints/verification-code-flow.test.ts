import { describe, expect, it, vi } from "vitest"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode } from "../helpers/flows"
import {
  readRefreshCookie,
  readSetCookies,
  refreshCookieFor,
  refreshEntryOf,
  request,
  sessionIdOf
} from "../helpers/request"
import { required } from "../helpers/required"
import { loseClaim } from "../helpers/rows"

const SIGN_IN_COOKIE = "__Host-auth-ts.sign-in"
const BEARER = { "x-auth-transport": "bearer" }

const send = (
  auth: TestServer["auth"],
  body: Record<string, string>,
  headers: Record<string, string> = {}
) =>
  auth.handler(
    request("POST", "/api/auth/sign-in/send-code", { body, headers })
  )

const verify = (
  auth: TestServer["auth"],
  body: Record<string, unknown>,
  options: Parameters<typeof request>[2] = {}
) =>
  auth.handler(request("POST", "/api/auth/sign-in/code", { ...options, body }))

/** Starts an attempt without cookies. */
async function startAttempt(server: TestServer, emailAddress: string) {
  const response = await send(server.auth, { emailAddress }, BEARER)
  const { signInSessionToken } = (await response.json()) as {
    signInSessionToken: string
  }

  return {
    signInSessionToken,
    code: required(server.sentCodes.at(-1), "sent code").code
  }
}

describe("verification code sign-in over HTTP", () => {
  it("signs a new user up end to end", async () => {
    const { auth, sentCodes, db } = await createTestServer()

    const sendResponse = await send(auth, { emailAddress: "ada@example.com" })
    expect(sendResponse.status).toBe(200)

    const sent = required(sentCodes[0], "sent code")
    expect(sent.destination).toBe("ada@example.com")
    expect(sent.purpose).toBe("signIn")
    expect(db.users()).toHaveLength(0)

    const verifyResponse = await verify(auth, { code: sent.code })
    expect(verifyResponse.status).toBe(200)

    const body = (await verifyResponse.json()) as {
      user: { emailAddress: string; type: string }
      token: string
    }
    expect(body.user.emailAddress).toBe("ada@example.com")
    expect(body.user.type).toBe("user")
    expect(await auth.verifyToken(body.token)).toBeTruthy()

    expect(db.rows("verifications")).toEqual([])
    expect(
      readSetCookies(verifyResponse).get(SIGN_IN_COOKIE)?.attributes
    ).toContain("Max-Age=0")

    // The access token crosses in the body; the refresh token never does.
    const cookie = readRefreshCookie(verifyResponse)
    expect(cookie?.attributes).toContain("HttpOnly")
    expect(JSON.stringify(body)).not.toContain(cookie?.value ?? "impossible")
  })

  it("stores a sign-up as an address with a hashed code, and no user", async () => {
    const { auth, sentCodes, db } = await createTestServer()

    await send(auth, { emailAddress: "ada@example.com" })

    const [flow] = db.rows("verifications")
    const { code } = required(sentCodes[0], "sent code")
    expect(flow).toMatchObject({
      verifyingAction: "signup",
      emailAddress: "ada@example.com",
      userId: null,
      sessionId: null,
      verifyingActionId: null,
      identityVerified: false,
      phoneNumber: null,
      phoneCodeHash: null,
      phoneCodeSalt: null
    })
    expect(flow?.secretHash).toMatch(/^[0-9a-f]{64}$/)
    expect(flow?.emailCodeHash).toMatch(/^[0-9a-f]{64}$/)
    expect(flow?.emailCodeSalt).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(flow)).not.toContain(code)
    expect(Object.keys(required(flow, "flow")).sort()).toEqual(
      [
        "id",
        "secretHash",
        "createdAt",
        "userId",
        "sessionId",
        "emailCodeHash",
        "emailCodeSalt",
        "identityVerified",
        "verifyingAction",
        "verifyingActionId",
        "emailAddress",
        "emailAddressVerified",
        "challenge",
        "passkeyVerificationChallenge",
        "passkeyWebauthnCredentialId",
        "passkeyCosePublicKey",
        "passkeyWebauthnAuthenticatorId",
        "passkeyId",
        "phoneNumber",
        "phoneCodeHash",
        "phoneCodeSalt"
      ].sort()
    )
  })

  it("stores a sign-in as the user with a hashed code, and no address", async () => {
    const server = await createTestServer()
    const { user } = await signInWithCode(server)

    await send(server.auth, { emailAddress: "ada@example.com" })

    const [flow] = server.db.rows("verifications")
    expect(flow).toMatchObject({
      verifyingAction: "email_code_signin",
      userId: user.id,
      emailAddress: null,
      sessionId: null
    })
    expect(flow?.emailCodeHash).toMatch(/^[0-9a-f]{64}$/)
  })

  it("stores a texted code in the phone columns", async () => {
    const codes: string[] = []
    const { auth, db } = await createTestServer({
      sms: { sendCode: ({ code }) => void codes.push(code) }
    })

    await send(auth, { phoneNumber: "+15555550123" })
    expect(db.rows("verifications")[0]).toMatchObject({
      verifyingAction: "signup",
      phoneNumber: "+15555550123",
      emailAddress: null,
      emailCodeHash: null,
      emailCodeSalt: null
    })
    expect(db.rows("verifications")[0]?.phoneCodeHash).toMatch(/^[0-9a-f]{64}$/)

    const signedUp = await verify(auth, { code: required(codes[0], "code") })
    const { user } = (await signedUp.json()) as { user: { id: string } }

    await send(auth, { phoneNumber: "+15555550123" })
    expect(db.rows("verifications")[0]).toMatchObject({
      verifyingAction: "phone_code_signin",
      userId: user.id,
      phoneNumber: null
    })
    expect(
      (await verify(auth, { code: required(codes[1], "code") })).status
    ).toBe(200)
  })

  it("sends 8 characters from the unambiguous alphabet, and a grouped form", async () => {
    const sent: { code: string; formattedCode: string }[] = []
    const { auth } = await createTestServer({
      email: { sendCode: (context) => void sent.push(context) }
    })

    await send(auth, { emailAddress: "ada@example.com" })

    const { code, formattedCode } = required(sent[0], "sent code")
    expect(code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/)
    expect(formattedCode).toBe(`${code.slice(0, 4)}-${code.slice(4)}`)
  })

  it("accepts the code as it is read: grouped, spaced, or lowercase", async () => {
    for (const typed of [
      (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`,
      (code: string) => ` ${code.slice(0, 4)} ${code.slice(4)} `,
      (code: string) => code.toLowerCase()
    ]) {
      const { auth, sentCodes } = await createTestServer()
      await send(auth, { emailAddress: "ada@example.com" })

      const response = await verify(auth, {
        code: typed(required(sentCodes[0], "sent code").code)
      })
      expect(response.status).toBe(200)
    }
  })

  it("answers a known and an unknown address identically", async () => {
    const server = await createTestServer({
      rateLimit: { sends: { capacity: 100, refill: "1m" } }
    })
    await signInWithCode(server, "ada@example.com")

    const shape = async (response: Response) => ({
      status: response.status,
      body: await response.json(),
      contentType: response.headers.get("content-type"),
      cookies: [...readSetCookies(response)].map(([name, cookie]) => [
        name,
        cookie.attributes,
        cookie.value.length
      ])
    })
    const known = await shape(
      await send(server.auth, { emailAddress: "ada@example.com" })
    )
    const unknown = await shape(
      await send(server.auth, { emailAddress: "stranger@example.com" })
    )

    expect(known).toEqual(unknown)
    expect(known.status).toBe(200)
    expect(known.body).toEqual({})
    expect(server.db.users()).toHaveLength(1)

    const bearerShape = async (emailAddress: string) => {
      const response = await send(server.auth, { emailAddress }, BEARER)
      const body = (await response.json()) as Record<string, string>
      return {
        status: response.status,
        cookies: response.headers.getSetCookie(),
        fields: Object.keys(body),
        length: body.signInSessionToken?.length
      }
    }
    expect(await bearerShape("ada@example.com")).toEqual(
      await bearerShape("stranger@example.com")
    )

    const attemptShape = async (emailAddress: string, age: number) => {
      const answers = []
      for (const path of ["/sign-in/code", "/sign-in/cancel"]) {
        const { signInSessionToken, code } = await startAttempt(
          server,
          emailAddress
        )
        await server.db.update({
          table: "verifications",
          where: { id: { eq: sessionIdOf(signInSessionToken) } },
          values: { createdAt: new Date(Date.now() - age) }
        })
        const wrong = code === "AAAAAAAA" ? "BBBBBBBB" : "AAAAAAAA"
        const response = await server.auth.handler(
          request("POST", `/api/auth${path}`, {
            body: {
              signInSessionToken,
              ...(path === "/sign-in/code" ? { code: wrong } : {})
            }
          })
        )
        answers.push({
          status: response.status,
          body:
            response.status === 204
              ? null
              : { ...(await response.json()), requestId: "" },
          cookies: response.headers.getSetCookie()
        })
      }
      return answers
    }
    for (const age of [0, 60 * 60 * 1000, 2 * 60 * 60 * 1000]) {
      const knownAttempt = await attemptShape("ada@example.com", age)
      expect(knownAttempt).toEqual(
        await attemptShape("stranger@example.com", age)
      )
      expect(knownAttempt.map((answer) => answer.status)).toEqual(
        age === 0 ? [401, 204] : [401, 401]
      )
    }
  })

  it("tells the account about a sign-in, but not about the one that created it", async () => {
    const { auth, sentCodes, sentNotifications, db } = await createTestServer()
    const signIn = async (userAgent: string) => {
      await send(auth, { emailAddress: "ada@example.com" })
      return verify(
        auth,
        { code: required(sentCodes.at(-1), "code").code },
        { headers: { "user-agent": userAgent } }
      )
    }

    await signIn("first device")
    expect(sentNotifications).toHaveLength(0)

    await signIn("second device")

    const [notice] = sentNotifications
    expect(notice?.emailAddress).toBe("ada@example.com")
    expect(notice?.session.id).toBe(db.sessions().at(-1)?.id)
    expect(notice?.session.userAgent).toBe("second device")
    expect(notice?.locale).toBe("en")
  })

  it("rejects a wrong code as incorrect, in the standard envelope", async () => {
    const { auth, sentCodes, db } = await createTestServer()
    await send(auth, { emailAddress: "ada@example.com" })
    const sent = required(sentCodes[0], "sent code")
    const wrongCode = sent.code === "AAAAAAAA" ? "BBBBBBBB" : "AAAAAAAA"

    const response = await verify(auth, { code: wrongCode })

    expect(response.status).toBe(401)
    const body = (await response.json()) as {
      name: string
      code: string
      message: string
    }
    // `name` + `message` make the body a complete structural `Error`, so a raw
    // fetch caller can throw it into anything typed `Error` without wrapping.
    expect(body.name).toBe("AuthError")
    expect(body.code).toBe("incorrectCode")
    expect(body.message.length).toBeGreaterThan(0)
    expect(body.message).not.toContain("ada@example.com")
    expect(db.rows("verifications")).toHaveLength(1)
    expect((await verify(auth, { code: sent.code })).status).toBe(200)
  })

  it("carries the flow token in an HttpOnly cookie for a browser, and never in the body", async () => {
    const { auth } = await createTestServer()

    const response = await send(auth, { emailAddress: "ada@example.com" })

    const cookie = readSetCookies(response).get(SIGN_IN_COOKIE)
    expect(cookie?.value).toMatch(/^[^.]+\.[^.]+$/)
    expect(cookie?.attributes).toContain("HttpOnly")
    expect(cookie?.attributes).toContain("SameSite=Lax")
    expect(cookie?.attributes).toMatch(/Path=\/;/)
    expect(cookie?.attributes).toContain("Max-Age=3600")
    expect(await response.json()).toEqual({})
  })

  it.each([
    ["/", "https://app.example.com", "__Host-auth-ts.sign-in"],
    ["/", "http://localhost:3000", "auth-ts.sign-in"],
    ["/api/auth", "https://app.example.com", "__Host-auth-ts.sign-in"],
    ["/api/auth", "http://localhost:3000", "auth-ts.sign-in"]
  ])(
    "reads the flow cookie it wrote: basePath %s on %s",
    async (basePath, origin, name) => {
      const { auth, sentCodes } = await createTestServer({ basePath })
      const mount = basePath === "/" ? "" : basePath
      const post = (path: string, options: Parameters<typeof request>[2]) =>
        auth.handler(request("POST", `${mount}${path}`, { ...options, origin }))

      const sent = await post("/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
      const cookies = readSetCookies(sent)
      expect([...cookies.keys()]).toEqual([name])
      const cookie = required(cookies.get(name), "flow cookie")
      expect(cookie.attributes).toMatch(/Path=\/;/)
      expect(cookie.attributes.includes("Secure")).toBe(
        origin.startsWith("https")
      )

      const verified = await post("/sign-in/code", {
        body: { code: required(sentCodes[0], "sent code").code },
        cookies: { [name]: cookie.value }
      })
      expect(verified.status).toBe(200)
      expect(readSetCookies(verified).get(name)?.attributes).toContain(
        "Max-Age=0"
      )
    }
  )

  it("reads a plain-named flow cookie only where it writes one", async () => {
    const server = await createTestServer()
    const verifyFrom = async (origin: string, name: string) => {
      const attempt = await startAttempt(server, "ada@example.com")
      const response = await server.auth.handler(
        request("POST", "/api/auth/sign-in/code", {
          origin,
          body: { code: attempt.code },
          cookies: { [name]: attempt.signInSessionToken }
        })
      )
      return response.status
    }

    expect(await verifyFrom("https://app.example.com", "auth-ts.sign-in")).toBe(
      401
    )
    expect(
      await verifyFrom("https://app.example.com", "__Host-auth-ts.sign-in")
    ).toBe(200)
    expect(await verifyFrom("http://localhost:3000", "auth-ts.sign-in")).toBe(
      200
    )
  })

  it("carries the flow token in the body under bearer transport, and sets no cookie", async () => {
    const server = await createTestServer()

    const response = await send(
      server.auth,
      { emailAddress: "ada@example.com" },
      BEARER
    )

    expect(response.headers.getSetCookie()).toEqual([])
    const { signInSessionToken } = (await response.json()) as {
      signInSessionToken: string
    }
    const [flow] = server.db.rows("verifications")
    expect(signInSessionToken.startsWith(`${flow?.id}.`)).toBe(true)
    expect(signInSessionToken).not.toContain(flow?.secretHash)

    const verified = await verify(
      server.auth,
      {
        code: required(server.sentCodes[0], "sent code").code,
        signInSessionToken
      },
      { headers: BEARER, cookies: { [SIGN_IN_COOKIE]: "not-this-one" } }
    )
    expect(verified.status).toBe(200)
  })

  it("cannot verify a code without its flow token", async () => {
    const server = await createTestServer()
    const { code } = await startAttempt(server, "ada@example.com")

    for (const body of [
      { code },
      { code, signInSessionToken: "made-up" },
      { code, signInSessionToken: "made.up" }
    ]) {
      const response = await verify(server.auth, body)
      expect(response.status).toBe(401)
      expect(((await response.json()) as { code: string }).code).toBe(
        "invalidCode"
      )
    }
    expect(server.db.users()).toHaveLength(0)
  })

  it("answers a flow token that is not a string like a missing one", async () => {
    const server = await createTestServer()
    const { code, signInSessionToken } = await startAttempt(
      server,
      "ada@example.com"
    )
    const { token } = await signInWithCode(server, "grace@example.com")
    await server.auth.handler(
      request("POST", "/api/auth/user/delete/start", { token })
    )

    for (const flowToken of [{}, 5, true, [signInSessionToken], null]) {
      for (const [path, body] of [
        ["/sign-in/code", { code, signInSessionToken: flowToken }],
        ["/sign-in/cancel", { signInSessionToken: flowToken }],
        ["/user/verify", { code, identityVerificationSessionToken: flowToken }],
        ["/user/delete/cancel", { accountDeletionSessionToken: flowToken }]
      ] as const) {
        const response = await server.auth.handler(
          request("POST", `/api/auth${path}`, {
            body,
            token,
            headers: BEARER
          })
        )
        expect(response.status, path).toBe(401)
        expect(((await response.json()) as { code: string }).code, path).toBe(
          "invalidCode"
        )
      }
    }
    expect(server.db.rows("verifications")).toHaveLength(3)
    expect(
      (await verify(server.auth, { code, signInSessionToken })).status
    ).toBe(200)
  })

  it("refuses the right id with the wrong secret", async () => {
    const server = await createTestServer()
    const { code, signInSessionToken } = await startAttempt(
      server,
      "ada@example.com"
    )
    const [id] = signInSessionToken.split(".")

    const forged = await verify(server.auth, {
      code,
      signInSessionToken: `${id}.${"A".repeat(32)}`
    })

    expect(forged.status).toBe(401)
    expect(server.db.users()).toHaveLength(0)
  })

  it("gives every attempt its own code, and keeps earlier attempts alive", async () => {
    const server = await createTestServer()
    const first = await startAttempt(server, "ada@example.com")
    const second = await startAttempt(server, "ada@example.com")
    expect(server.db.rows("verifications")).toHaveLength(2)
    expect(first.code).not.toBe(second.code)

    const crossed = await verify(server.auth, {
      code: second.code,
      signInSessionToken: first.signInSessionToken
    })
    expect(crossed.status).toBe(401)
    expect(((await crossed.json()) as { code: string }).code).toBe(
      "incorrectCode"
    )

    const own = await verify(server.auth, first)
    expect(own.status).toBe(200)
  })

  it("finds the address from the flow, so one attempt cannot verify another address's code", async () => {
    const server = await createTestServer()
    const ada = await startAttempt(server, "ada@example.com")
    const grace = await startAttempt(server, "grace@example.com")

    const crossed = await verify(server.auth, {
      code: grace.code,
      signInSessionToken: ada.signInSessionToken
    })
    expect(crossed.status).toBe(401)
    expect(server.db.users()).toHaveLength(0)

    const own = await verify(server.auth, ada)
    expect(
      ((await own.json()) as { user: { emailAddress: string } }).user
        .emailAddress
    ).toBe("ada@example.com")
  })

  it("refuses another flow's token as a sign-in token", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const started = await server.auth.handler(
      request("POST", "/api/auth/user/delete/start", { token, headers: BEARER })
    )
    const tokens = (await started.json()) as Record<string, string>
    await server.auth.handler(
      request("POST", "/api/auth/user/verify/send-code", {
        token,
        headers: BEARER,
        body: tokens
      })
    )
    const code = required(server.sentCodes.at(-1), "identity code").code

    for (const signInSessionToken of Object.values(tokens)) {
      const response = await verify(server.auth, { code, signInSessionToken })
      expect(response.status).toBe(401)
      expect(((await response.json()) as { code: string }).code).toBe(
        "invalidCode"
      )
    }
  })

  it("spends a code once", async () => {
    const server = await createTestServer()
    const attempt = await startAttempt(server, "ada@example.com")

    expect((await verify(server.auth, attempt)).status).toBe(200)
    const again = await verify(server.auth, attempt)

    expect(again.status).toBe(401)
    expect(((await again.json()) as { code: string }).code).toBe("invalidCode")
    expect(server.db.sessions()).toHaveLength(1)
  })

  it("lets exactly one of several concurrent verifies succeed", async () => {
    for (const existing of [false, true]) {
      const server = await createTestServer({
        rateLimit: { guesses: { capacity: 100, refill: "1m" } }
      })
      if (existing) await signInWithCode(server)
      const sessions = server.db.sessions().length
      const attempt = await startAttempt(server, "ada@example.com")

      const responses = await Promise.all(
        Array.from({ length: 6 }, () => verify(server.auth, attempt))
      )

      const statuses = responses.map((response) => response.status).sort()
      expect(statuses.shift()).toBe(200)
      expect([401, 409]).toEqual(expect.arrayContaining(statuses))
      expect(server.db.users()).toHaveLength(1)
      expect(server.db.sessions()).toHaveLength(sessions + 1)
      expect(server.db.rows("verifications")).toEqual([])
    }
  })

  it.each([
    ["sign-in", "sessions"],
    ["sign-up", "users"]
  ] as const)(
    "leaves a %s code spent when the database fails after the claim",
    async (kind, table) => {
      const server = await createTestServer()
      if (kind === "sign-in") await signInWithCode(server)
      const before = {
        users: server.db.users().length,
        sessions: server.db.sessions().length
      }
      const attempt = await startAttempt(server, "ada@example.com")

      const insert = server.db.insert.bind(server.db)
      const failing = vi
        .spyOn(server.db, "insert")
        .mockImplementation(async (query) => {
          if (query.table === table) throw new Error("database unavailable")
          return insert(query)
        })
      const failed = await verify(server.auth, attempt)
      failing.mockRestore()

      expect(failed.status).toBe(500)
      expect(readRefreshCookie(failed)).toBeUndefined()
      expect(server.db.rows("verifications")).toEqual([])
      expect(server.db.users()).toHaveLength(before.users)
      expect(server.db.sessions()).toHaveLength(before.sessions)
      const again = await verify(server.auth, attempt)
      expect(again.status).toBe(401)
      expect(((await again.json()) as { code: string }).code).toBe(
        "invalidCode"
      )
    }
  )

  it("expires a sign-in and a sign-up alike, an hour after creation", async () => {
    for (const existing of [true, false]) {
      const server = await createTestServer()
      if (existing) await signInWithCode(server)
      const attempt = await startAttempt(server, "ada@example.com")
      const [flow] = server.db.rows("verifications")
      expect(flow?.verifyingAction).toBe(
        existing ? "email_code_signin" : "signup"
      )
      const age = (milliseconds: number) =>
        server.db.update({
          table: "verifications",
          where: { id: { eq: required(flow, "flow").id } },
          values: { createdAt: new Date(Date.now() - milliseconds) }
        })

      await age(60 * 60 * 1000)
      const expired = await verify(server.auth, attempt)
      expect(expired.status).toBe(401)
      expect(((await expired.json()) as { code: string }).code).toBe(
        "invalidCode"
      )
      expect(server.db.users()).toHaveLength(existing ? 1 : 0)

      await age(59 * 60 * 1000)
      expect((await verify(server.auth, attempt)).status).toBe(200)
    }
  })

  it("does not count expiry from the last send, only from creation", async () => {
    const server = await createTestServer()
    const first = await startAttempt(server, "ada@example.com")
    const [flow] = server.db.rows("verifications")
    await server.db.update({
      table: "verifications",
      where: { id: { eq: required(flow, "flow").id } },
      values: { createdAt: new Date(Date.now() - 60 * 60 * 1000) }
    })

    const second = await startAttempt(server, "ada@example.com")

    expect((await verify(server.auth, first)).status).toBe(401)
    expect((await verify(server.auth, second)).status).toBe(200)
  })

  it.each([
    ["sign-in", 409, "conflict"],
    ["sign-up", 401, "invalidCode"]
  ] as const)(
    "answers a %s whose attempt is claimed between the read and the claim with %i",
    async (kind, status, code) => {
      const server = await createTestServer()
      if (kind === "sign-in") await signInWithCode(server)
      const sessions = server.db.sessions().length
      const attempt = await startAttempt(server, "ada@example.com")
      loseClaim(server.db)

      const response = await verify(server.auth, attempt)

      expect(response.status).toBe(status)
      expect(((await response.json()) as { code: string }).code).toBe(code)
      expect(server.db.sessions()).toHaveLength(sessions)
    }
  )

  it("answers conflict when the account is deleted as the sign-in completes", async () => {
    const server = await createTestServer()
    const { user } = await signInWithCode(server)
    const attempt = await startAttempt(server, "ada@example.com")

    const remove = server.db.delete.bind(server.db)
    vi.spyOn(server.db, "delete").mockImplementation(async (query) => {
      if (query.table === "verifications") {
        await remove({ table: "users", where: { id: { eq: user.id } } })
      }
      return remove(query)
    })
    const response = await verify(server.auth, attempt)

    expect(response.status).toBe(409)
    expect(((await response.json()) as { code: string }).code).toBe("conflict")
    expect(server.db.rows("verifications")).toEqual([])
  })

  it("answers conflict when the attempt is gone between the read and the cancel", async () => {
    const server = await createTestServer()
    const attempt = await startAttempt(server, "ada@example.com")
    loseClaim(server.db)

    const response = await server.auth.handler(
      request("POST", "/api/auth/sign-in/cancel", {
        body: { signInSessionToken: attempt.signInSessionToken }
      })
    )

    expect(response.status).toBe(409)
    expect(((await response.json()) as { code: string }).code).toBe("conflict")
  })

  it("cancels an attempt by deleting its row", async () => {
    const server = await createTestServer()
    const attempt = await startAttempt(server, "ada@example.com")
    const other = await startAttempt(server, "ada@example.com")

    const cancelled = await server.auth.handler(
      request("POST", "/api/auth/sign-in/cancel", {
        body: { signInSessionToken: attempt.signInSessionToken }
      })
    )

    expect(cancelled.status).toBe(204)
    expect(readSetCookies(cancelled).get(SIGN_IN_COOKIE)?.attributes).toContain(
      "Max-Age=0"
    )
    expect(server.db.rows("verifications")).toHaveLength(1)
    expect((await verify(server.auth, attempt)).status).toBe(401)

    const again = await server.auth.handler(
      request("POST", "/api/auth/sign-in/cancel", {
        body: { signInSessionToken: attempt.signInSessionToken }
      })
    )
    expect(again.status).toBe(401)
    expect((await verify(server.auth, other)).status).toBe(200)
  })

  it("cancels the browser's attempt from its cookie", async () => {
    const { auth, sentCodes, db } = await createTestServer()
    await send(auth, { emailAddress: "ada@example.com" })

    const cancelled = await auth.handler(
      request("POST", "/api/auth/sign-in/cancel")
    )

    expect(cancelled.status).toBe(204)
    expect(db.rows("verifications")).toEqual([])
    const spent = await verify(auth, {
      code: required(sentCodes[0], "sent code").code
    })
    expect(spent.status).toBe(401)
  })

  it("refuses a sign-up whose address was taken while it waited", async () => {
    const server = await createTestServer()
    const first = await startAttempt(server, "ada@example.com")
    const second = await startAttempt(server, "ada@example.com")
    expect((await verify(server.auth, first)).status).toBe(200)

    const late = await verify(server.auth, second)

    expect(late.status).toBe(409)
    expect(((await late.json()) as { code: string }).code).toBe("emailTaken")
    expect(server.db.users()).toHaveLength(1)
    expect(server.db.sessions()).toHaveLength(1)
    expect(server.db.rows("verifications")).toEqual([])
  })

  it("does not spend the code on a body it rejects", async () => {
    const server = await createTestServer({
      user: { additionalFields: { plan: "string" } as const }
    })
    const attempt = await startAttempt(server, "ada@example.com")

    const rejected = await verify(server.auth, {
      ...attempt,
      additionalFields: { plan: 7 }
    })
    expect(rejected.status).toBe(400)
    expect(server.db.rows("verifications")).toHaveLength(1)

    const accepted = await verify(server.auth, {
      ...attempt,
      additionalFields: { plan: "pro" }
    })
    expect(accepted.status).toBe(200)
  })

  it("limits sends per address, whether or not it has an account", async () => {
    const server = await createTestServer({
      rateLimit: { storage: "database" }
    })
    await signInWithCode(server, "known@example.com")

    for (const emailAddress of ["known@example.com", "stranger@example.com"]) {
      const sent = server.sentCodes.length
      const statuses = []
      for (let call = 0; call < 6; call++) {
        statuses.push((await send(server.auth, { emailAddress })).status)
      }
      expect(statuses.filter((status) => status === 200)).toHaveLength(
        emailAddress === "known@example.com" ? 4 : 5
      )
      expect(statuses.at(-1)).toBe(429)
      expect(server.sentCodes.length - sent).toBe(
        emailAddress === "known@example.com" ? 4 : 5
      )
    }
    expect(server.db.rows("rateLimits").map((row) => row.key)).toEqual(
      expect.arrayContaining([
        "send:known@example.com",
        "send:stranger@example.com"
      ])
    )
  })

  it("limits guesses per user across attempts, with Retry-After", async () => {
    const server = await createTestServer({
      rateLimit: { storage: "database" }
    })
    const { user } = await signInWithCode(server)
    const attempt = await startAttempt(server, "ada@example.com")
    const wrong = attempt.code === "AAAAAAAA" ? "BBBBBBBB" : "AAAAAAAA"

    for (let guess = 0; guess < 5; guess++) {
      const response = await verify(server.auth, { ...attempt, code: wrong })
      expect(response.status).toBe(401)
    }
    const fresh = await startAttempt(server, "ada@example.com")
    const response = await verify(server.auth, fresh)

    expect(response.status).toBe(429)
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0)
    const body = (await response.json()) as {
      code: string
      retryAfter: number
      message: string
    }
    expect(body.code).toBe("rateLimited")
    expect(body.message).toContain(String(body.retryAfter))
    expect(server.db.rows("rateLimits").map((row) => row.key)).toContain(
      `guess:${user.id}`
    )
  })

  it("limits sign-up guesses per address", async () => {
    const server = await createTestServer({
      rateLimit: { storage: "database" }
    })
    const attempt = await startAttempt(server, "ada@example.com")
    const wrong = attempt.code === "AAAAAAAA" ? "BBBBBBBB" : "AAAAAAAA"

    for (let guess = 0; guess < 5; guess++) {
      await verify(server.auth, { ...attempt, code: wrong })
    }

    expect((await verify(server.auth, attempt)).status).toBe(429)
    expect(server.db.rows("rateLimits").map((row) => row.key)).toContain(
      "guess:ada@example.com"
    )
  })

  it("charges no guesses to a caller without the flow token", async () => {
    const { auth, sentCodes } = await createTestServer()
    await send(auth, { emailAddress: "ada@example.com" })
    const code = required(sentCodes[0], "sent code").code

    for (let attempt = 0; attempt < 6; attempt++) {
      const stranger = await verify(auth, {
        code,
        signInSessionToken: "made-up"
      })
      expect(stranger.status).toBe(401)
    }

    expect((await verify(auth, { code })).status).toBe(200)
  })

  it("localizes the message while keeping the code stable", async () => {
    const { auth, sentCodes } = await createTestServer({
      localization: {
        defaultLocale: "en",
        messages: { de: { rateLimited: "Bitte warte {retryAfter} Sekunden." } }
      }
    })
    await send(auth, { emailAddress: "ada@example.com" })
    const code = required(sentCodes[0], "sent code").code
    const wrong = code === "AAAAAAAA" ? "BBBBBBBB" : "AAAAAAAA"
    for (let attempt = 0; attempt < 5; attempt++) {
      await verify(auth, { code: wrong })
    }

    const response = await verify(
      auth,
      { code: wrong },
      { headers: { "accept-language": "de-AT,de;q=0.9" } }
    )

    const body = (await response.json()) as {
      code: string
      retryAfter: number
      message: string
    }
    expect(body.code).toBe("rateLimited")
    expect(body.message).toBe(`Bitte warte ${body.retryAfter} Sekunden.`)
  })

  it("passes the resolved locale through to the sender", async () => {
    const { auth, sentCodes } = await createTestServer({
      localization: { defaultLocale: "en", messages: { de: {} } }
    })

    await send(
      auth,
      { emailAddress: "ada@example.com" },
      {
        "accept-language": "de"
      }
    )

    expect(required(sentCodes[0], "sent code").locale).toBe("de")
  })
})

describe("what a session records about proving identity", () => {
  it("names an emailed code otp, which is the registered value for one", async () => {
    const { auth, sentCodes, db } = await createTestServer()

    await auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )
    const verified = await auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: {
          code: required(sentCodes.at(-1), "sent code").code
        }
      })
    )

    expect(db.sessions()[0]?.amr).toEqual(["otp"])

    // And it reaches the token, which is the thing a policy reads.
    const { token } = (await verified.json()) as { token: string }
    expect((await auth.verifyToken(token))?.amr).toEqual(["otp"])
  })

  it("names a texted code sms, which the registry distinguishes", async () => {
    const codes: string[] = []
    const { auth, db } = await createTestServer({
      sms: { sendCode: ({ code }) => void codes.push(code) }
    })

    await auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { phoneNumber: "+15555550123" }
      })
    )
    await auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: {
          code: required(codes.at(-1), "sent code")
        }
      })
    )

    expect(db.sessions()[0]?.amr).toEqual(["sms"])
  })
})

describe("token and user endpoints", () => {
  const signIn = async () => {
    const context = await createTestServer()
    await context.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )
    const sent = required(context.sentCodes[0], "sent code")
    const verifyResponse = await context.auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: { code: sent.code }
      })
    )
    const refreshToken = required(
      readRefreshCookie(verifyResponse),
      "refresh cookie"
    ).value
    const { token } = (await verifyResponse.json()) as { token: string }

    return { ...context, refreshToken, token }
  }

  it("exchanges the cookie for a token, and returns the user with it", async () => {
    const { auth, refreshToken } = await signIn()

    const response = await auth.handler(
      request("POST", "/api/auth/token", {
        cookies: refreshCookieFor(refreshToken)
      })
    )
    const body = (await response.json()) as {
      token: string
      user: { emailAddress: string }
    }

    expect(response.status).toBe(200)
    expect(body.user.emailAddress).toBe("ada@example.com")
    expect((await auth.verifyToken(body.token))?.role).toBe("authenticated")
  })

  it("refuses every other endpoint the cookie alone", async () => {
    const { auth, refreshToken } = await signIn()
    const cookies = refreshCookieFor(refreshToken)

    for (const [method, path] of [
      ["POST", "/api/auth/user"],
      ["DELETE", "/api/auth/user"],
      ["POST", "/api/auth/user/verify/send-code"],
      ["POST", "/api/auth/user/verify"],
      ["DELETE", "/api/auth/sessions/any"]
    ] as const) {
      const response = await auth.handler(request(method, path, { cookies }))

      expect(response.status).toBe(401)
    }
  })

  it("401s the user endpoint without a cookie", async () => {
    const { auth } = await createTestServer()
    const response = await auth.handler(
      request("POST", "/api/auth/user", { body: { name: "Ada" } })
    )

    expect(response.status).toBe(401)
    expect(((await response.json()) as { code: string }).code).toBe(
      "unauthenticated"
    )
  })

  it("updates name, leaves omitted fields alone, and rejects identity fields", async () => {
    const { auth, token } = await signIn()

    await auth.handler(
      request("POST", "/api/auth/user", {
        token,
        body: { name: "Ada", image: "https://img.example/a.png" }
      })
    )
    await auth.handler(
      request("POST", "/api/auth/user", { token, body: { name: "Ada L" } })
    )
    const read = await auth.handler(
      request("POST", "/api/auth/user", { token, body: { name: "Ada L" } })
    )
    const body = (await read.json()) as { name: string; image: string }

    expect(body.name).toBe("Ada L")
    expect(body.image).toBe("https://img.example/a.png")

    for (const rejected of [
      { emailAddress: "new@example.com" },
      { type: "admin" },
      { unknownField: 1 }
    ]) {
      const response = await auth.handler(
        request("POST", "/api/auth/user", { token, body: rejected })
      )
      expect(response.status).toBe(400)
      expect(((await response.json()) as { code: string }).code).toBe(
        "invalidField"
      )
    }
  })

  it("signs out locally and clears the cookie", async () => {
    const { auth, refreshToken, token } = await signIn()

    const response = await auth.handler(
      request("POST", "/api/auth/sign-out", {
        cookies: refreshCookieFor(refreshToken),
        token
      })
    )

    expect(response.status).toBe(204)
    const cleared = readSetCookies(response)
    expect(
      required(refreshEntryOf(cleared), "cleared cookie").attributes
    ).toContain("Max-Age=0")
    // The hint goes with it, or the next page load asks a question it already
    // knows the answer to.
    expect(
      required(cleared.get("auth-ts.hint"), "cleared hint").attributes
    ).toContain("Max-Age=0")

    const afterSignOut = await auth.handler(
      request("POST", "/api/auth/token", {
        cookies: refreshCookieFor(refreshToken)
      })
    )
    expect(afterSignOut.status).toBe(200)
    expect(await afterSignOut.json()).toBeNull()
  })
})

describe("jwks and discovery", () => {
  const jwks = {
    keys: [
      { kty: "RSA", kid: "k1", n: "AQ", e: "AQAB", alg: "RS256", use: "sig" }
    ]
  }

  it("has no jwks endpoint unless a document is configured", async () => {
    const { auth } = await createTestServer()

    expect((await auth.handler(request("GET", "/api/auth/jwks"))).status).toBe(
      404
    )
    expect(
      (await auth.handler(request("GET", "/api/auth/jwks.json"))).status
    ).toBe(404)
  })

  it("serves a configured jwks.json as given", async () => {
    const { auth } = await createTestServer({ jwks: { json: jwks } })
    const response = await auth.handler(request("GET", "/api/auth/jwks"))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(jwks)
  })

  it("advertises the public-folder jwks.json unless told otherwise", async () => {
    const discoveryOf = async (
      overrides: Parameters<typeof createTestServer>[0]
    ) => {
      const { auth } = await createTestServer({
        baseURL: "https://app.example.com",
        ...overrides
      })
      const response = await auth.handler(
        request("GET", "/api/auth/.well-known/openid-configuration")
      )
      return (await response.json()) as { jwks_uri: string }
    }

    expect((await discoveryOf({})).jwks_uri).toBe(
      "https://app.example.com/jwks.json"
    )
    expect((await discoveryOf({ jwks: { json: jwks } })).jwks_uri).toBe(
      "https://app.example.com/api/auth/jwks"
    )
    expect(
      (
        await discoveryOf({
          jwks: { json: jwks, url: "https://cdn.example.com/keys.json" }
        })
      ).jwks_uri
    ).toBe("https://cdn.example.com/keys.json")
  })

  it("advertises an issuer that matches the token's iss claim", async () => {
    const { auth, sentCodes } = await createTestServer({
      baseURL: "https://app.example.com"
    })
    const response = await auth.handler(
      request("GET", "/api/auth/.well-known/openid-configuration")
    )
    const body = (await response.json()) as { issuer: string; jwks_uri: string }

    expect(body.issuer).toBe("https://app.example.com/api/auth")

    await auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )
    const verifyResponse = await auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: {
          code: required(sentCodes[0], "sent").code
        }
      })
    )
    const { token } = (await verifyResponse.json()) as { token: string }

    expect(auth.decodeToken(token)?.claims.iss).toBe(body.issuer)
  })

  it("404s discovery when no baseURL is configured", async () => {
    const { auth } = await createTestServer()
    const response = await auth.handler(
      request("GET", "/api/auth/.well-known/openid-configuration")
    )

    expect(response.status).toBe(404)
  })
})

describe("POST /token", () => {
  it("answers null and retires the credential a stranger presented", async () => {
    const { auth } = await createTestServer({ multiUser: true })

    const response = await auth.handler(
      request("POST", "/api/auth/token", {
        cookies: refreshCookieFor("a token no session was ever issued for")
      })
    )
    const cookies = readSetCookies(response)

    // 200, not 401: nobody signed in is the answer to this question, and only
    // an answer may carry the cookies that stop it being asked again.
    expect(response.status).toBe(200)
    expect(await response.json()).toBeNull()
    expect(required(refreshEntryOf(cookies), "refresh").attributes).toContain(
      "Max-Age=0"
    )
    expect(required(cookies.get("auth-ts.hint"), "hint").attributes).toContain(
      "Max-Age=0"
    )
    // The accounts cookie is not this endpoint's to retire: the sessions it
    // lists are live, and none of them is what was just refused.
    expect(cookies.get("__Host-auth-ts.refresh.accounts")).toBeUndefined()
  })

  it("says out rather than nothing when the app is on another origin", async () => {
    // Cross-origin, a hint that never arrived is indistinguishable from one
    // that says no — so the refusal has to be stated, not implied by absence.
    const { auth } = await createTestServer({
      trustedOrigins: ["https://app.example.com"],
      // Named rather than derived: the hint has to be readable where it was
      // asked from, and only the deployment knows where that is.
      cookie: { hintDomain: "example.com" }
    })

    const response = await auth.handler(
      request("POST", "/api/auth/token", {
        origin: "https://api.example.com",
        headers: { origin: "https://app.example.com" }
      })
    )
    const hint = required(readSetCookies(response).get("auth-ts.hint"), "hint")

    expect(hint.value).toBe("out")
    expect(hint.attributes).toContain("Domain=example.com")
    expect(hint.attributes).not.toContain("Max-Age=0")
  })

  it("slides the session it read through", async () => {
    const { auth, sentCodes, db } = await createTestServer()

    await auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )
    const signIn = await auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: {
          code: required(sentCodes[0], "sent code").code
        }
      })
    )
    const cookies = {
      ...refreshCookieFor(
        required(readRefreshCookie(signIn), "refresh cookie").value
      )
    }
    const before = required(db.sessions()[0], "session")

    // Last used over an hour ago, so the slide is due. The columns carry whole
    // milliseconds, so a read in the same tick would prove nothing either.
    await db.update({
      table: "sessions",
      where: {},
      values: { updatedAt: new Date(Date.now() - 2 * 3_600_000) }
    })
    await new Promise((resolve) => setTimeout(resolve, 5))
    const read = await auth.handler(
      request("POST", "/api/auth/token", { cookies })
    )
    expect(read.status).toBe(200)

    const after = required(db.sessions()[0], "session")
    expect(after.updatedAt.getTime()).toBeGreaterThan(
      before.updatedAt.getTime()
    )
    expect(after.createdAt.getTime()).toBe(before.createdAt.getTime())
  })

  it("retires a cookie whose session outlived its user, and the session with it", async () => {
    const { auth, sentCodes, db } = await createTestServer()

    await auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )
    const signIn = await auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: {
          code: required(sentCodes[0], "sent code").code
        }
      })
    )
    const { user } = (await signIn.json()) as { user: { id: string } }
    const cookies = refreshCookieFor(
      required(readRefreshCookie(signIn), "refresh cookie").value,
      user.id
    )
    await db.delete({ table: "users", where: { id: { eq: user.id } } })
    expect(db.sessions()).toHaveLength(1)

    const response = await auth.handler(
      request("POST", "/api/auth/token", { cookies })
    )

    expect(response.status).toBe(200)
    expect(await response.json()).toBeNull()
    expect(
      required(refreshEntryOf(readSetCookies(response)), "refresh").attributes
    ).toContain("Max-Age=0")
    expect(db.sessions()).toHaveLength(0)
  })
})

describe("where a token comes from", () => {
  const signedIn = async () => {
    const context = await createTestServer()
    await context.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )
    const verified = await context.auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: {
          code: required(context.sentCodes[0], "sent code").code
        }
      })
    )
    const { token } = (await verified.json()) as { token: string }

    return {
      context,
      token,
      cookies: {
        ...refreshCookieFor(
          required(readRefreshCookie(verified), "refresh cookie").value
        )
      }
    }
  }

  it("hands one back with the sign-in, so the first render costs no refresh", async () => {
    const { context, token } = await signedIn()

    expect(await context.auth.verifyToken(token)).toBeTruthy()
  })

  it("mints one at /token, and nowhere else", async () => {
    const { context, cookies } = await signedIn()

    const refreshed = await context.auth.handler(
      request("POST", "/api/auth/token", { cookies })
    )
    expect(((await refreshed.json()) as { token: string }).token).toEqual(
      expect.any(String)
    )

    // No endpoint hands a token back on the side any more, so there is no
    // second answer to "where did this token come from".
    const read = await context.auth.handler(
      request("POST", "/api/auth/user", { cookies, body: { name: "Ada" } })
    )
    expect(read.status).toBe(401)
  })

  it("refuses a token that does not verify rather than repairing it", async () => {
    const { context, cookies } = await signedIn()

    const response = await context.auth.handler(
      request("POST", "/api/auth/user", {
        cookies,
        body: { name: "Ada" },
        headers: { authorization: "Bearer not.a.token" }
      })
    )

    // A cookie on the request buys nothing: self-healing here would mean every
    // endpoint could slide a session and sign a token.
    expect(response.status).toBe(401)
  })

  it("ignores an Authorization header on /token, since a spent token is why callers are there", async () => {
    const { context, cookies } = await signedIn()

    const response = await context.auth.handler(
      request("POST", "/api/auth/token", {
        cookies,
        headers: { authorization: "Bearer not.a.token" }
      })
    )

    expect(response.status).toBe(200)
  })

  it("reads the caller from the token, touching no session at all", async () => {
    const { context, token, cookies } = await signedIn()
    const update = vi.spyOn(context.db, "update")

    const response = await context.auth.handler(
      request("POST", "/api/auth/user", {
        cookies,
        token,
        body: { name: "Ada" }
      })
    )

    expect(response.status).toBe(200)
    expect(
      update.mock.calls.filter(([input]) => input.table === "sessions")
    ).toHaveLength(0)
  })

  it("touches the session on /token and on nothing else", async () => {
    const { context, cookies, token } = await signedIn()
    // Last used over an hour ago, so the slide on /token is due.
    await context.db.update({
      table: "sessions",
      where: {},
      values: { updatedAt: new Date(Date.now() - 2 * 3_600_000) }
    })
    const update = vi.spyOn(context.db, "update")

    await context.auth.handler(
      request("POST", "/api/auth/user", { token, body: { name: "Ada" } })
    )
    expect(
      update.mock.calls.filter(([input]) => input.table === "sessions")
    ).toHaveLength(0)

    await context.auth.handler(request("POST", "/api/auth/token", { cookies }))
    expect(
      update.mock.calls.filter(([input]) => input.table === "sessions")
    ).toHaveLength(1)
  })
})
