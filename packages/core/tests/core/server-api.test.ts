import { describe, expect, it, vi } from "vitest"
import { AuthConfigError } from "../../src/http/auth-config-error"
import { createTestServer } from "../helpers/create-test-server"
import {
  readRefreshCookie,
  readSetCookies,
  refreshCookie,
  refreshCookieFor,
  refreshEntryOf,
  request
} from "../helpers/request"
import { required } from "../helpers/required"

type TestContext = Awaited<ReturnType<typeof createTestServer>>

async function signIn(context: TestContext) {
  await context.auth.handler(
    request("POST", "/api/auth/sign-in/send-code", {
      body: { emailAddress: "ada@example.com" }
    })
  )
  const response = await context.auth.handler(
    request("POST", "/api/auth/sign-in/code", {
      body: {
        code: required(context.sentCodes.at(-1), "code").code
      }
    })
  )
  const { token } = (await response.json()) as { token: string }

  return {
    refreshToken: required(readRefreshCookie(response), "refresh").value,
    token
  }
}

const cookieHeaders = (refreshToken: string, userId = "signed-in") =>
  new Headers({ cookie: `${refreshCookie(userId)}=${refreshToken}` })

describe("getToken as a function", () => {
  it("returns the token and the user, and slides the session it read", async () => {
    const context = await createTestServer({ session: { ttl: "30d" } })
    const { refreshToken } = await signIn(context)
    // Last used over an hour ago, so the slide is due.
    const stale = new Date(Date.now() - 2 * 60 * 60_000)
    await context.db.update({
      table: "sessions",
      where: {},
      values: { updatedAt: stale }
    })

    const result = required(
      await context.auth.getToken({
        headers: cookieHeaders(refreshToken)
      }),
      "token"
    )
    const after = required(
      context.db.sessions()[0],
      "session"
    ).updatedAt.getTime()

    expect(result.user.emailAddress).toBe("ada@example.com")
    expect(await context.auth.verifyToken(result.token)).toBeTruthy()
    expect(after).toBeGreaterThan(stale.getTime())
  })

  it("counts the lifetime from creation when sliding is off", async () => {
    vi.useFakeTimers()
    try {
      const context = await createTestServer({
        session: { ttl: "2h", sliding: false }
      })
      const { refreshToken } = await signIn(context)
      const headers = () => cookieHeaders(refreshToken)

      vi.advanceTimersByTime(61 * 60_000)
      expect(await context.auth.getToken({ headers: headers() })).toBeTruthy()

      // Used an hour ago, but two hours old: a fixed interval does not care.
      vi.advanceTimersByTime(61 * 60_000)
      expect(await context.auth.getToken({ headers: headers() })).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("accepts a Request directly, since it satisfies the headers shape", async () => {
    const context = await createTestServer()
    const { refreshToken } = await signIn(context)

    const result = await context.auth.getToken(
      request("GET", "/dashboard", {
        cookies: refreshCookieFor(refreshToken)
      })
    )

    expect(result?.user.emailAddress).toBe("ada@example.com")
  })

  it("answers null for a revoked session, matching the endpoint", async () => {
    // A loader asking who is here gets an answer, not an exception: "nobody" is
    // the ordinary case on a public page.
    const context = await createTestServer()
    const { refreshToken } = await signIn(context)
    await context.db.delete({
      table: "sessions",
      where: { userId: { eq: required(context.db.users()[0], "user").id } }
    })

    await expect(
      context.auth.getToken({ headers: cookieHeaders(refreshToken) })
    ).resolves.toBeNull()
  })

  it("answers null when no cookie was sent at all", async () => {
    const context = await createTestServer()

    await expect(
      context.auth.getToken({ headers: new Headers() })
    ).resolves.toBeNull()
  })

  it("explains a narrowed cookie.path instead of silently returning null", async () => {
    // Only reachable by opting into mount scoping: the default path is "/",
    // which is exactly why a server-side read works without configuration.
    const context = await createTestServer({ cookie: { path: "/api/auth" } })

    await expect(
      context.auth.getToken({ headers: new Headers() })
    ).rejects.toThrow(AuthConfigError)
    await expect(
      context.auth.getToken({ headers: new Headers() })
    ).rejects.toThrow(/cookie.path/)
  })

  it("answers notFound from a callable whose configuration is off", async () => {
    const context = await createTestServer()

    await expect(context.auth.signInAsGuest({})).rejects.toMatchObject({
      code: "notFound",
      status: 404
    })
  })

  it("explains a narrowed cookie.path even when other cookies arrive", async () => {
    const context = await createTestServer({ cookie: { path: "/api/auth" } })

    await expect(
      context.auth.getToken({
        headers: new Headers({ cookie: "theme=dark; auth-ts.hint=user-1" })
      })
    ).rejects.toThrow(/cookie.path/)
  })

  it("throws real Errors: instanceof, name, and a human message", async () => {
    // Compile-time: the wire body is a structural `Error`, so a raw fetch
    // caller can throw the parsed JSON into anything typed `Error`.
    const wireBodyIsAnError: Error = {} as import("../../src").AuthErrorBody
    void wireBodyIsAnError

    // What an error boundary renders is `.message`, and it cannot switch on
    // `code` first — so the default message is the built-in text, never the
    // bare code.
    const context = await createTestServer()

    const thrown = await context.auth
      .updateUser({ headers: new Headers(), name: "Ada" })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(thrown).toBeInstanceOf(Error)
    expect(thrown).toMatchObject({
      name: "AuthApiError",
      code: "unauthenticated",
      status: 401,
      message: "You are not signed in."
    })
  })

  it("is the only callable that reads the cookie", async () => {
    const context = await createTestServer()
    const { refreshToken } = await signIn(context)
    const headers = cookieHeaders(refreshToken)

    for (const call of [
      () => context.auth.updateUser({ headers, name: "Ada" }),
      () => context.auth.startUserDeletion({ headers }),
      () => context.auth.cancelUserDeletion({ headers }),
      () => context.auth.deleteUser({ headers }),
      () => context.auth.sendIdentityCode({ headers }),
      () => context.auth.revokeIdentityCode({ headers }),
      () => context.auth.verifyIdentity({ headers, code: "ABCD2345" }),
      () => context.auth.cancelIdentityVerification({ headers }),
      () => context.auth.startEmailUpdate({ headers }),
      () => context.auth.cancelEmailUpdate({ headers }),
      () =>
        context.auth.setNewEmailAddress({
          headers,
          newEmailAddress: "b@example.com"
        }),
      () => context.auth.sendEmailUpdateCode({ headers }),
      () => context.auth.verifyEmailUpdate({ headers, code: "ABCD2345" }),
      () => context.auth.startPhoneUpdate({ headers }),
      () => context.auth.cancelPhoneUpdate({ headers }),
      () =>
        context.auth.setNewPhoneNumber({
          headers,
          newPhoneNumber: "+15550100"
        }),
      () => context.auth.sendPhoneUpdateCode({ headers }),
      () => context.auth.verifyPhoneUpdate({ headers, code: "ABCD2345" }),
      () => context.auth.startSessionRevocation({ headers }),
      () => context.auth.cancelSessionRevocation({ headers }),
      () => context.auth.revokeSession({ headers, id: "any" })
    ]) {
      await expect(call()).rejects.toMatchObject({
        code: "unauthenticated",
        status: 401
      })
    }
  })

  it("serves a whole render from one exchange, touching one session", async () => {
    // The shape server-side rendering is meant to have: buy a token once, then
    // spend it. Anything else would slide the session on every call.
    const context = await createTestServer()
    const { refreshToken } = await signIn(context)
    const { token } = required(
      await context.auth.getToken({
        headers: cookieHeaders(refreshToken)
      }),
      "token"
    )

    const update = vi.spyOn(context.db, "update")
    const updated = await context.auth.updateUser({ token, name: "Ada" })

    expect(updated.emailAddress).toBe("ada@example.com")
    // The user row is written, the session is not: spending a token never
    // slides it, however many calls the render makes.
    expect(
      update.mock.calls.every(([input]) => input.table !== "sessions")
    ).toBe(true)
  })

  it("re-sends the cookies over HTTP, so their Max-Age slides with the session", async () => {
    const context = await createTestServer()
    const { refreshToken } = await signIn(context)

    const response = await context.auth.handler(
      request("POST", "/api/auth/token", {
        cookies: refreshCookieFor(refreshToken)
      })
    )
    const cookies = readSetCookies(response)

    expect(required(refreshEntryOf(cookies), "refresh").value).toBe(
      refreshToken
    )
    expect(refreshEntryOf(cookies)?.attributes).toMatch(/Max-Age/)
    // The hint names whoever is active, which is what tells the next request
    // which of several refresh cookies to spend.
    expect(required(cookies.get("auth-ts.hint"), "hint").value).toBe(
      required(context.db.users()[0], "user").id
    )
  })

  it("sets no cookies on success when sliding is off", async () => {
    const context = await createTestServer({
      session: { ttl: "30d", sliding: false }
    })
    const { refreshToken } = await signIn(context)

    const response = await context.auth.handler(
      request("POST", "/api/auth/token", {
        cookies: refreshCookieFor(refreshToken)
      })
    )

    expect(response.headers.getSetCookie()).toHaveLength(0)
  })
})

describe("a token whose session is gone", () => {
  it("is refused, even though the signature still verifies", async () => {
    const context = await createTestServer()
    const { token } = await signIn(context)
    const session = required(context.db.sessions()[0], "session")

    await context.db.delete({
      table: "sessions",
      where: { id: { eq: session.id } }
    })

    // The token still verifies — it is the row its `sid` names that is gone.
    await expect(context.auth.deleteUser({ token })).rejects.toMatchObject({
      code: "unauthenticated",
      status: 401
    })
  })

  it("throws the configuration error when no cookie can reach the route", async () => {
    const context = await createTestServer({ cookie: { path: "/api/auth" } })

    await expect(
      context.auth.getToken({ headers: new Headers() })
    ).rejects.toThrow(AuthConfigError)
  })
})

describe("verifySession", () => {
  it("answers the session and its user while the session is live", async () => {
    const context = await createTestServer()
    const { token } = await signIn(context)

    const resolved = await context.auth.verifySession({ token })

    expect(resolved?.user.emailAddress).toBe("ada@example.com")
    expect(resolved?.session.id).toBe(
      required(context.db.sessions()[0], "session").id
    )
  })

  it("reads the bearer off headers, as every other call does", async () => {
    const context = await createTestServer()
    const { token } = await signIn(context)

    const resolved = await context.auth.verifySession({
      headers: new Headers({ authorization: `Bearer ${token}` })
    })

    expect(resolved?.user.emailAddress).toBe("ada@example.com")
  })

  it("answers null once the session is revoked, where verifyToken does not", async () => {
    const context = await createTestServer()
    const { token } = await signIn(context)

    await context.auth.signOut({ token, scope: "global" })

    expect(await context.auth.verifySession({ token })).toBeNull()
    // The distinction the two calls exist to draw.
    expect(await context.auth.verifyToken(token)).not.toBeNull()
  })

  it("never answers from the cookie, so it cannot resolve another session", async () => {
    const context = await createTestServer()
    const stale = await signIn(context)
    // A second sign-in presenting no cookie leaves the first session alone.
    const live = await signIn(context)
    await context.auth.signOut({ token: stale.token })

    const headers = cookieHeaders(live.refreshToken)
    headers.set("authorization", `Bearer ${stale.token}`)

    expect(context.db.sessions()).toHaveLength(1)
    expect(await context.auth.verifySession({ headers })).toBeNull()
  })

  it("answers null for a token that does not verify at all", async () => {
    const { auth } = await createTestServer()

    expect(await auth.verifySession({ token: "not-a-token" })).toBeNull()
  })

  it("reads without writing, so checking per action never slides a session", async () => {
    const context = await createTestServer()
    const { token } = await signIn(context)
    const writes: string[] = []
    for (const method of ["insert", "update", "delete"] as const) {
      const original = context.db[method].bind(context.db)
      // biome-ignore lint/suspicious/noExplicitAny: test spy over a heterogeneous method set
      ;(context.db as any)[method] = (...args: unknown[]) => {
        writes.push(method)
        // biome-ignore lint/suspicious/noExplicitAny: forwarding the spied call
        return (original as any)(...args)
      }
    }

    await context.auth.verifySession({ token })

    expect(writes).toEqual([])
  })
})

describe("signToken and decodeToken", () => {
  it("mints an arbitrary payload that verifies", async () => {
    const { auth } = await createTestServer()

    const token = await auth.signToken({
      userId: "user-1",
      type: "admin",
      tenant: "acme"
    })
    const claims = await auth.verifyToken(token)

    expect(claims?.sub).toBe("user-1")
    expect(claims?.type).toBe("admin")
    expect(claims?.tenant).toBe("acme")
  })

  it("mints a service token with no subject", async () => {
    const { auth } = await createTestServer()

    const claims = await auth.verifyToken(
      await auth.signToken({ role: "service" })
    )

    expect(claims?.role).toBe("service")
    expect(claims?.sub).toBeUndefined()
  })

  it("performs no database work", async () => {
    const context = await createTestServer()
    const calls: string[] = []
    // The whole contract, not a sample of it: signing reaches for no table at all.
    for (const method of ["select", "insert", "update", "delete"] as const) {
      const original = context.db[method].bind(context.db)
      // biome-ignore lint/suspicious/noExplicitAny: test spy over a heterogeneous method set
      ;(context.db as any)[method] = (...args: unknown[]) => {
        calls.push(method)
        return (original as (...inner: unknown[]) => unknown)(...args)
      }
    }

    await context.auth.signToken({ userId: "user-1" })

    expect(calls).toEqual([])
  })

  it("decodes an unverified token for triage and reports expiry", async () => {
    const { auth } = await createTestServer()
    const token = await auth.signToken({ userId: "user-1" })

    expect(auth.decodeToken(token)?.claims.sub).toBe("user-1")
    expect(auth.decodeToken(token)?.expired).toBe(false)
    expect(auth.decodeToken("garbage")).toBeNull()
  })
})

describe("callables and handlers agree", () => {
  it("produces the same result whether called in-process or over HTTP", async () => {
    const jwks = { keys: [{ kty: "RSA", kid: "k1", n: "AQ", e: "AQAB" }] }
    const context = await createTestServer({ jwks: { json: jwks } })

    await context.auth.sendSignInCode({ emailAddress: "ada@example.com" })
    expect(required(context.sentCodes.at(-1), "code").destination).toBe(
      "ada@example.com"
    )

    const overHttp = await context.auth.handler(
      request("GET", "/api/auth/jwks")
    )
    const inProcess = await context.auth.getJwks(undefined as never)

    expect(await overHttp.json()).toEqual(JSON.parse(JSON.stringify(inProcess)))
  })

  it("throws a typed AuthApiError from a callable rather than returning an envelope", async () => {
    const context = await createTestServer()

    await expect(
      context.auth.updateUser({ headers: new Headers(), name: "Ada" })
    ).rejects.toMatchObject({
      code: "unauthenticated",
      status: 401
    })
  })
})

const identityOf = (tokens: { identityVerificationSessionToken?: string }) => ({
  identityVerificationSessionToken: tokens.identityVerificationSessionToken
})

describe("calling with a token instead of a request", () => {
  it("authenticates from a token alone, with no headers at all", async () => {
    const context = await createTestServer()
    const { refreshToken } = await signIn(context)
    // How a caller holding only the cookie gets a token to pass along.
    const minted = await context.auth.handler(
      request("POST", "/api/auth/token", {
        cookies: refreshCookieFor(refreshToken)
      })
    )
    const { token } = (await minted.json()) as { token: string }

    // No cookie, no request — the shape a custom API has after reading its own
    // Authorization header, or a service handed a token some other way.
    const updated = await context.auth.updateUser({ token, name: "Ada" })

    expect(updated.name).toBe("Ada")
  })

  it("refuses an unreadable token when there is no cookie to fall back to", async () => {
    const { auth } = await createTestServer()

    await expect(
      auth.updateUser({ token: "forged.not.real", name: "Ada" })
    ).rejects.toThrow()
  })

  it("serves every authenticated callable from the token alone", async () => {
    const context = await createTestServer()
    const { token } = await signIn(context)
    const { auth } = context

    const updated = await auth.updateUser({ token, name: "Ada" })
    expect(updated.name).toBe("Ada")
    expect(updated.emailAddress).toBe("ada@example.com")

    // Bearer transport hands the flow tokens back.
    const headers = new Headers({ "x-auth-transport": "bearer" })
    const lastCode = () => required(context.sentCodes.at(-1), "code").code
    const update = await auth.startEmailUpdate({ token, headers })
    const { identityVerificationSessionToken } = update
    await auth.sendIdentityCode({ token, identityVerificationSessionToken })
    expect(
      await auth.verifyIdentity({
        token,
        code: lastCode(),
        identityVerificationSessionToken
      })
    ).toEqual({ verifyingAction: "email_address_update" })

    const { emailAddressUpdateSessionToken } = update
    await auth.setNewEmailAddress({
      token,
      emailAddressUpdateSessionToken,
      newEmailAddress: "ada@lovelace.example"
    })
    const changed = await auth.verifyEmailUpdate({
      token,
      code: lastCode(),
      emailAddressUpdateSessionToken
    })
    expect(changed.emailAddress).toBe("ada@lovelace.example")

    // Deletion needs its own identity check.
    await expect(auth.deleteUser({ token })).rejects.toMatchObject({
      code: "invalidCode"
    })
    const deletion = await auth.startUserDeletion({ token, headers })
    await auth.sendIdentityCode({ token, ...identityOf(deletion) })
    await auth.verifyIdentity({
      token,
      code: lastCode(),
      ...identityOf(deletion)
    })
    await auth.deleteUser({
      token,
      accountDeletionSessionToken: deletion.accountDeletionSessionToken
    })
    expect(context.db.sessions()).toHaveLength(0)
    expect(context.db.rows("verifications")).toEqual([])
  })

  it("hands in-process callers no flow token without bearer transport", async () => {
    const context = await createTestServer()
    const { token } = await signIn(context)

    expect(await context.auth.startUserDeletion({ token })).toEqual({
      passkeyVerificationChallenge: expect.any(String)
    })
    expect(
      await context.auth.sendSignInCode({ emailAddress: "ada@example.com" })
    ).toEqual({})
  })

  it("names the session in the token, so bearer-only sign-out ends that session", async () => {
    const context = await createTestServer()
    const { token } = await signIn(context)
    const [row] = context.db.sessions()

    expect(context.auth.decodeToken(token)?.claims.sid).toBe(
      required(row, "row").id
    )

    await context.auth.signOut({ token })

    expect(context.db.sessions()).toHaveLength(0)
  })

  it("does not demand a cookie of a token caller when cookie.path is narrowed", async () => {
    const context = await createTestServer({ cookie: { path: "/api/auth" } })
    const { token } = await signIn(context)

    const updated = await context.auth.updateUser({ token, name: "Ada" })

    expect(updated.emailAddress).toBe("ada@example.com")
  })
})
