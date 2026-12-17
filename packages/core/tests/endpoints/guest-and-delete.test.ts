import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthUser } from "../../src/core/auth-database"
import { createTestServer } from "../helpers/create-test-server"
import {
  signInAgain,
  signInWithCode,
  startVerifiedAction
} from "../helpers/flows"
import {
  readRefreshCookie,
  readSetCookies,
  refreshCookieFor,
  refreshCookies,
  request,
  sessionIdOf
} from "../helpers/request"
import { required } from "../helpers/required"
import { insertUser, selectRow, selectRows } from "../helpers/rows"

const guestOptions = { guest: true }

afterEach(() => {
  vi.restoreAllMocks()
})

async function signInGuest(
  context: Awaited<ReturnType<typeof createTestServer>>
) {
  const response = await context.auth.handler(
    request("POST", "/api/auth/sign-in/guest")
  )
  const refreshToken = required(readRefreshCookie(response), "refresh").value
  const body = (await response.json()) as {
    user: { id: string; type: string }
    token: string
  }

  return { refreshToken, user: body.user, token: body.token }
}

describe("guest sign-in", () => {
  it("404s unless guest is enabled, so a disabled endpoint looks absent", async () => {
    const { auth } = await createTestServer()
    expect(
      (await auth.handler(request("POST", "/api/auth/sign-in/guest"))).status
    ).toBe(404)
  })

  it("creates an identifier-less user and issues a session", async () => {
    const context = await createTestServer(guestOptions)
    const { user, refreshToken, token } = await signInGuest(context)

    expect(user.type).toBe("guest")
    expect(context.db.users()).toHaveLength(1)
    expect(context.db.users()[0]?.emailAddress).toBeNull()
    expect(context.db.sessions()[0]?.amr).toEqual(["anonymous"])

    const whoami = await context.auth.handler(
      request("POST", "/api/auth/user", {
        cookies: refreshCookieFor(refreshToken),
        token,
        body: { name: "Guest" }
      })
    )
    expect(((await whoami.json()) as { id: string }).id).toBe(user.id)
  })

  it("creates a separate user per guest sign-in", async () => {
    const context = await createTestServer(guestOptions)
    const first = await signInGuest(context)
    const second = await signInGuest(context)

    expect(first.user.id).not.toBe(second.user.id)
    expect(context.db.users()).toHaveLength(2)
  })

  it("is rate limited per ip", async () => {
    const context = await createTestServer({
      ...guestOptions,
      ipAddress: { trustedProxies: 1 },
      rateLimit: { guestsPerIP: { capacity: 2, refill: "10m" } }
    })
    const headers = { "x-forwarded-for": "203.0.113.7" }

    await context.auth.handler(
      request("POST", "/api/auth/sign-in/guest", { headers })
    )
    await context.auth.handler(
      request("POST", "/api/auth/sign-in/guest", { headers })
    )
    const third = await context.auth.handler(
      request("POST", "/api/auth/sign-in/guest", { headers })
    )

    expect(third.status).toBe(429)
    expect(context.db.users()).toHaveLength(2)
  })
})

describe("guests and multiUser never mix", () => {
  it("refuses a guest sign-in while the browser is signed in", async () => {
    const context = await createTestServer(guestOptions)
    const { refreshToken } = await signInGuest(context)

    const refused = await context.auth.handler(
      request("POST", "/api/auth/sign-in/guest", {
        cookies: refreshCookieFor(refreshToken)
      })
    )

    expect(refused.status).toBe(409)
    expect(((await refused.json()) as { code: string }).code).toBe(
      "guestRequiresSignOut"
    )
    expect(context.db.users()).toHaveLength(1)
  })

  it("allows a guest sign-in over a dead cookie", async () => {
    const context = await createTestServer(guestOptions)
    const { refreshToken, user } = await signInGuest(context)
    await context.db.delete({
      table: "sessions",
      where: { userId: { eq: user.id } }
    })

    const response = await context.auth.handler(
      request("POST", "/api/auth/sign-in/guest", {
        cookies: refreshCookieFor(refreshToken)
      })
    )

    expect(response.status).toBe(200)
  })

  it("refuses a guest sign-in when any presented cookie is live, not only the hinted one", async () => {
    const context = await createTestServer({ guest: true, multiUser: true })
    const signedIn: Array<{ userId: string; refreshToken: string }> = []
    for (const emailAddress of ["ada@example.com", "grace@example.com"]) {
      await context.auth.handler(
        request("POST", "/api/auth/sign-in/send-code", {
          body: { emailAddress }
        })
      )
      const response = await context.auth.handler(
        request("POST", "/api/auth/sign-in/code", {
          body: {
            code: required(context.sentCodes.at(-1), "code").code
          }
        })
      )
      const { user } = (await response.json()) as { user: { id: string } }
      signedIn.push({
        userId: user.id,
        refreshToken: required(readRefreshCookie(response), "refresh").value
      })
    }
    const ada = required(signedIn[0], "ada")
    const grace = required(signedIn[1], "grace")
    await context.db.delete({
      table: "sessions",
      where: { userId: { eq: ada.userId } }
    })

    const refused = await context.auth.handler(
      request("POST", "/api/auth/sign-in/guest", {
        cookies: {
          ...refreshCookies({
            [ada.userId]: ada.refreshToken,
            [grace.userId]: grace.refreshToken
          }),
          "auth-ts.hint": ada.userId
        }
      })
    )

    expect(refused.status).toBe(409)
    expect(((await refused.json()) as { code: string }).code).toBe(
      "guestRequiresSignOut"
    )
    expect(context.db.users()).toHaveLength(2)
  })

  it("leaves a guest nothing to switch to — a 404, not a special case", async () => {
    // No refusal code exists for this on purpose: sign-in/guest refusing a
    // signed-in browser means a guest can never hold parked accounts, so the
    // switch's own target lookup already answers.
    const context = await createTestServer({ guest: true, multiUser: true })
    const { token, refreshToken } = await signInGuest(context)

    const refused = await context.auth.handler(
      request("POST", "/api/auth/users/switch", {
        body: { userId: "anyone" },
        cookies: refreshCookieFor(refreshToken),
        token
      })
    )

    expect(refused.status).toBe(404)
  })
})

describe("guest conversion", () => {
  it.each([
    { name: "different emails", second: { emailAddress: "grace@example.com" } },
    { name: "email and phone", second: { phoneNumber: "+15551234567" } },
    {
      name: "an upgrade and a merge",
      second: { emailAddress: "grace@example.com" },
      existingSecond: true
    },
    {
      name: "two merges",
      second: { emailAddress: "grace@example.com" },
      existingFirst: true,
      existingSecond: true
    }
  ])("isolates concurrent sign-ins for $name", async (scenario) => {
    const smsCodes: string[] = []
    const context = await createTestServer({
      guest: true,
      user: { additionalFields: { plan: "string" } },
      sms: {
        sendCode: ({ code }) => {
          smsCodes.push(code)
        }
      }
    })
    const existingFirst = scenario.existingFirst
      ? await insertUser(context.db, {
          emailAddress: "ada@example.com",
          plan: "existing"
        })
      : undefined
    const existingSecond = scenario.existingSecond
      ? await insertUser(context.db, { ...scenario.second, plan: "existing" })
      : undefined
    const { refreshToken, user: guest, token } = await signInGuest(context)
    const cookies = refreshCookieFor(refreshToken)
    const attempts: Array<{ signInSessionToken: string; code: string }> = []
    for (const identifier of [
      { emailAddress: "ada@example.com" },
      scenario.second
    ]) {
      const response = await context.auth.handler(
        request("POST", "/api/auth/sign-in/send-code", {
          body: identifier,
          headers: { "x-auth-transport": "bearer" }
        })
      )
      expect(response.status).toBe(200)
      const { signInSessionToken } = (await response.json()) as {
        signInSessionToken: string
      }
      const code =
        "phoneNumber" in identifier
          ? required(smsCodes.at(-1), "sms code")
          : required(context.sentCodes.at(-1), "email code").code
      attempts.push({ signInSessionToken, code })
    }

    let release = () => {}
    const ready = new Promise<void>((resolve) => {
      release = resolve
    })
    let arrived = 0
    const update = context.db.update.bind(context.db)
    vi.spyOn(context.db, "update").mockImplementation(async (input) => {
      if (input.table === "users" && input.where.id?.eq === guest.id) {
        arrived += 1
        if (arrived === 2) release()
        await ready
      }
      return (await update(input)) as never
    })
    const responses = await Promise.all(
      attempts.map((attempt, index) =>
        context.auth.handler(
          request("POST", "/api/auth/sign-in/code", {
            cookies,
            token,
            body: { ...attempt, additionalFields: { plan: `request-${index}` } }
          })
        )
      )
    )
    expect(arrived).toBeGreaterThanOrEqual(2)
    const bodies: Array<{ user: AuthUser; token: string }> = []
    for (const response of responses) {
      expect(response.status).toBe(200)
      bodies.push((await response.json()) as { user: AuthUser; token: string })
    }
    const first = required(bodies[0], "first result")
    const second = required(bodies[1], "second result")
    expect(first.user.emailAddress).toBe("ada@example.com")
    expect(second.user).toMatchObject(scenario.second)
    expect(first.user.id).not.toBe(second.user.id)
    if (existingFirst) expect(first.user.id).toBe(existingFirst.id)
    if (existingSecond) expect(second.user.id).toBe(existingSecond.id)
    for (const [index, body] of bodies.entries()) {
      expect(
        JSON.parse(
          JSON.stringify(
            await selectRow(context.db, "users", { id: { eq: body.user.id } })
          )
        )
      ).toEqual(body.user)
      expect((await context.auth.verifyToken(body.token))?.sub).toBe(
        body.user.id
      )
      const response = required(responses[index], "sign-in response")
      const refresh = required(readRefreshCookie(response), "refresh").value
      expect(
        await selectRow(context.db, "sessions", {
          id: { eq: sessionIdOf(refresh) }
        })
      ).toMatchObject({ userId: body.user.id })
      const existing = index === 0 ? existingFirst : existingSecond
      expect(body.user.plan).toBe(existing ? "existing" : `request-${index}`)
    }
    expect(context.db.sessions()).toHaveLength(2)
    expect(
      await selectRow(context.db, "sessions", {
        id: { eq: sessionIdOf(refreshToken) }
      })
    ).toBeNull()
    expect(context.sentNotifications).toHaveLength(
      Number(Boolean(existingFirst)) + Number(Boolean(existingSecond))
    )
    const storedGuest = required(
      await selectRow(context.db, "users", {
        id: { eq: guest.id }
      }),
      "stored guest"
    )
    if (storedGuest.type === "user") {
      expect(storedGuest.primaryUserId).toBeNull()
      expect(
        bodies.some(
          ({ user }) =>
            user.id === guest.id &&
            user.emailAddress === storedGuest.emailAddress
        )
      ).toBe(true)
    } else {
      expect([existingFirst?.id, existingSecond?.id]).toContain(
        storedGuest.primaryUserId
      )
      expect(storedGuest.emailAddress).toBeNull()
    }
  })

  it("signs one of two concurrent sign-ups for the same email up, and tells the other it is taken", async () => {
    const context = await createTestServer(guestOptions)
    const { refreshToken, user: guest, token } = await signInGuest(context)
    const attempts: Array<{ signInSessionToken: string; code: string }> = []
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await context.auth.handler(
        request("POST", "/api/auth/sign-in/send-code", {
          body: { emailAddress: "ada@example.com" },
          headers: { "x-auth-transport": "bearer" }
        })
      )
      attempts.push({
        ...((await response.json()) as { signInSessionToken: string }),
        code: required(context.sentCodes.at(-1), "email code").code
      })
    }

    let release = () => {}
    const ready = new Promise<void>((resolve) => {
      release = resolve
    })
    let arrived = 0
    const update = context.db.update.bind(context.db)
    vi.spyOn(context.db, "update").mockImplementation(async (input) => {
      if (input.table === "users" && input.where.id?.eq === guest.id) {
        arrived += 1
        if (arrived === 2) release()
        await ready
      }
      return (await update(input)) as never
    })
    const responses = await Promise.all(
      attempts.map((attempt) =>
        context.auth.handler(
          request("POST", "/api/auth/sign-in/code", {
            cookies: refreshCookieFor(refreshToken),
            token,
            body: attempt
          })
        )
      )
    )

    expect(responses.map((response) => response.status).sort()).toEqual([
      200, 409
    ])
    const refused = required(
      responses.find((response) => response.status === 409),
      "refused"
    )
    expect(((await refused.json()) as { code: string }).code).toBe("emailTaken")
    expect(context.db.users()).toHaveLength(1)
    expect(context.db.users()[0]).toMatchObject({
      id: guest.id,
      type: "user",
      emailAddress: "ada@example.com"
    })
    expect(context.db.rows("verifications")).toEqual([])
  })

  it("upgrades the guest in place when the identifier is new, keeping every row they own", async () => {
    const context = await createTestServer(guestOptions)
    const { refreshToken, user: guest } = await signInGuest(context)
    const cookies = refreshCookieFor(refreshToken)

    await context.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" },
        cookies
      })
    )
    const verifyResponse = await context.auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: {
          code: required(context.sentCodes.at(-1), "code").code
        },
        cookies
      })
    )
    const body = (await verifyResponse.json()) as {
      user: { id: string; type: string; emailAddress: string }
    }

    // Same id is the whole point: rows created as a guest stay theirs, with no migration.
    expect(body.user.id).toBe(guest.id)
    expect(context.sentNotifications).toHaveLength(0)
    expect(body.user.type).toBe("user")
    expect(body.user.emailAddress).toBe("ada@example.com")
    expect(context.db.users()).toHaveLength(1)

    // The guest session is replaced, not left beside the new one. Asked of the
    // cookie, because the guest's access token names a user who still exists
    // and stays good until it expires — that is the revocation latency every
    // token buys, not a session surviving.
    expect(context.db.sessions()).toHaveLength(1)
    const refused = await context.auth.handler(
      request("POST", "/api/auth/token", { cookies })
    )

    expect(refused.status).toBe(200)
    expect(await refused.json()).toBeNull()
  })

  it("finds the guest from the token when no cookie reaches the route", async () => {
    // The guest to upgrade is whoever this tab thinks it is, and a client that
    // sends its bearer says so without the cookie having to travel.
    const context = await createTestServer(guestOptions)
    const { user: guest, token } = await signInGuest(context)

    await context.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )
    const response = await context.auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        token,
        body: {
          code: required(context.sentCodes.at(-1), "code").code
        }
      })
    )
    const body = (await response.json()) as { user: { id: string } }

    expect(body.user.id).toBe(guest.id)
    expect(context.db.users()).toHaveLength(1)
  })

  it("falls back to the cookie when the token names a session that is gone", async () => {
    const context = await createTestServer(guestOptions)
    const { refreshToken, token } = await signInGuest(context)
    const second = await signInGuest(context)

    await context.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )
    // The first guest's session is gone; the cookie says who this browser is
    // now, and the stale bearer must not send the sign-in somewhere else.
    await context.db.delete({
      table: "sessions",
      where: {
        id: {
          eq: required(
            context.db.sessions().find((row) => row.userId !== second.user.id),
            "first guest session"
          ).id
        }
      }
    })
    expect(refreshToken).not.toBe(second.refreshToken)

    const response = await context.auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        token,
        cookies: refreshCookieFor(second.refreshToken),
        body: {
          code: required(context.sentCodes.at(-1), "code").code
        }
      })
    )
    const body = (await response.json()) as { user: { id: string } }

    expect(body.user.id).toBe(second.user.id)
  })

  it("points the guest at the existing account when the identifier is taken", async () => {
    const context = await createTestServer(guestOptions)
    const existing = await insertUser(context.db, {
      emailAddress: "ada@example.com"
    })

    const { refreshToken, user: guest } = await signInGuest(context)
    const cookies = refreshCookieFor(refreshToken)

    await context.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" },
        cookies
      })
    )
    const verifyResponse = await context.auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: {
          code: required(context.sentCodes.at(-1), "code").code
        },
        cookies
      })
    )
    const body = (await verifyResponse.json()) as { user: { id: string } }

    expect(body.user.id).toBe(existing.id)
    // Somebody else's account was signed into, so its owner is told.
    expect(context.sentNotifications[0]?.emailAddress).toBe("ada@example.com")

    const guestRow = await selectRow(context.db, "users", {
      id: { eq: guest.id }
    })
    expect(guestRow?.primaryUserId).toBe(existing.id)
    expect(guestRow?.type).toBe("guest")

    // The anonymous session does not outlive the merge: its refresh token is
    // dead, so nothing can keep acting as the guest from this browser.
    expect(context.db.sessions()).toHaveLength(1)
    expect(context.db.sessions()[0]?.userId).toBe(existing.id)
    const refused = await context.auth.handler(
      request("POST", "/api/auth/token", { cookies })
    )

    expect(refused.status).toBe(200)
    expect(await refused.json()).toBeNull()
  })

  it("never converts a real user — signing in again just replaces the session", async () => {
    const context = await createTestServer()
    await context.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )
    const first = await context.auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: {
          code: required(context.sentCodes.at(-1), "code").code
        }
      })
    )
    const cookies = {
      ...refreshCookieFor(required(readRefreshCookie(first), "refresh").value)
    }

    await context.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "grace@example.com" },
        cookies
      })
    )
    const second = await context.auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: {
          code: required(context.sentCodes.at(-1), "code").code
        },
        cookies
      })
    )
    const body = (await second.json()) as { user: { emailAddress: string } }

    expect(body.user.emailAddress).toBe("grace@example.com")
    expect(context.db.users()).toHaveLength(2)
    expect(
      context.db.users().every((user) => user.primaryUserId === null)
    ).toBe(true)
  })
})

describe("revoking a device, deleting the account", () => {
  type Context = Awaited<ReturnType<typeof createTestServer>>

  const deleteAccount = (context: Context, token: string) =>
    context.auth.handler(request("DELETE", "/api/auth/user", { token }))

  const revoke = (context: Context, token: string, id: string) =>
    context.auth.handler(
      request("DELETE", `/api/auth/sessions/${id}`, { token })
    )

  it("deletes the account and clears the cookies once its deletion is verified", async () => {
    const context = await createTestServer()
    const { token } = await signInWithCode(context)

    await startVerifiedAction(context, token, "/user/delete/start")
    const response = await deleteAccount(context, token)

    expect(response.status).toBe(204)
    expect(context.db.users()).toHaveLength(0)
    expect(context.db.sessions()).toHaveLength(0)
    expect(context.db.rows("verifications")).toEqual([])
    expect(
      required(readRefreshCookie(response), "cleared").attributes
    ).toContain("Max-Age=0")
    expect(
      readSetCookies(response).get("__Host-auth-ts.account-deletion")
        ?.attributes
    ).toContain("Max-Age=0")
  })

  it("refuses outright without a verified deletion, never a 2xx and never a side effect", async () => {
    const context = await createTestServer()
    const { token } = await signInWithCode(context)
    const before = context.sentCodes.length

    const bare = await deleteAccount(context, token)
    expect(bare.status).toBe(401)
    expect(((await bare.json()) as { code: string }).code).toBe("invalidCode")

    await context.auth.handler(
      request("POST", "/api/auth/user/delete/start", { token })
    )
    const unverified = await deleteAccount(context, token)
    expect(unverified.status).toBe(403)
    expect(((await unverified.json()) as { code: string }).code).toBe(
      "verificationRequired"
    )
    expect(context.db.users()).toHaveLength(1)
    expect(context.sentCodes.length).toBe(before)
  })

  it("takes every session's flows under a global sign-out", async () => {
    const context = await createTestServer()
    const first = await signInWithCode(context)
    const second = await signInAgain(context, "ada@example.com")
    const grace = await signInAgain(context, "grace@example.com")
    for (const { token } of [first, second, grace]) {
      await startVerifiedAction(context, token, "/user/update-email/start")
    }

    const response = await context.auth.handler(
      request("POST", "/api/auth/sign-out", {
        cookies: refreshCookieFor(second.refreshToken),
        token: second.token,
        body: { scope: "global" }
      })
    )

    expect(response.status).toBe(204)
    expect(context.db.rows("verifications").map((flow) => flow.userId)).toEqual(
      [grace.user.id]
    )
  })

  it("takes every session of theirs, on every device, and nobody else's", async () => {
    const context = await createTestServer()
    const { token, user: ada } = await signInWithCode(context)
    const insertSession = (userId: string, secretHash: string) =>
      context.db.insert({
        table: "sessions",
        values: {
          userId,
          secretHash,
          createdAt: new Date(),
          userAgent: null,
          ipAddress: null,
          updatedAt: new Date()
        }
      })
    await insertSession(ada.id, "ada-other-device")
    const grace = await insertUser(context.db, {
      emailAddress: "grace@example.com"
    })
    await insertSession(grace.id, "grace-laptop")

    await startVerifiedAction(context, token, "/user/delete/start")
    expect((await deleteAccount(context, token)).status).toBe(204)

    expect(
      await selectRows(context.db, "sessions", { userId: { eq: ada.id } })
    ).toEqual([])
    expect(
      await selectRows(context.db, "sessions", { userId: { eq: grace.id } })
    ).toHaveLength(1)
  })

  it("refuses a token whose session has expired but is unswept", async () => {
    // Sessions are swept on insert only.
    vi.useFakeTimers()
    try {
      const context = await createTestServer({
        session: { ttl: "1s", sliding: false }
      })
      const { token } = await signInWithCode(context)

      vi.advanceTimersByTime(2000)
      const response = await context.auth.handler(
        request("POST", "/api/auth/user/delete/start", { token })
      )

      expect(response.status).toBe(401)
      expect(context.db.users()).toHaveLength(1)
      expect(context.db.rows("verifications")).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it("starts and sends nothing for a token whose session is already revoked", async () => {
    const context = await createTestServer()
    const { refreshToken, token } = await signInWithCode(context)
    await context.auth.handler(
      request("POST", "/api/auth/user/delete/start", { token })
    )
    await context.auth.handler(
      request("POST", "/api/auth/sign-out", {
        cookies: refreshCookieFor(refreshToken),
        token
      })
    )
    const before = context.sentCodes.length

    for (const path of ["/user/delete/start", "/user/verify/send-code"]) {
      const response = await context.auth.handler(
        request("POST", `/api/auth${path}`, { token })
      )
      expect(response.status).toBe(401)
    }
    expect(context.sentCodes.length).toBe(before)
    expect(context.db.rows("verifications")).toEqual([])
  })

  it("revokes another of the user's sessions once its revocation is verified", async () => {
    const context = await createTestServer()
    const owner = await signInWithCode(context)
    const other = await signInAgain(context, "ada@example.com")
    const id = sessionIdOf(other.refreshToken)

    expect((await revoke(context, owner.token, id)).status).toBe(401)
    await context.auth.handler(
      request("POST", "/api/auth/sessions/revoke/start", {
        token: owner.token
      })
    )
    expect((await revoke(context, owner.token, id)).status).toBe(403)
    expect(context.db.sessions()).toHaveLength(2)

    await startVerifiedAction(context, owner.token, "/sessions/revoke/start")
    const revoked = await revoke(context, owner.token, id)
    expect(revoked.status).toBe(204)
    expect(
      readSetCookies(revoked).get("__Host-auth-ts.session-revocation")
        ?.attributes
    ).toContain("Max-Age=0")
    expect(context.db.sessions()).toHaveLength(1)
    const refreshed = await context.auth.handler(
      request("POST", "/api/auth/token", {
        cookies: refreshCookieFor(other.refreshToken)
      })
    )
    expect(refreshed.status).toBe(200)
    expect(await refreshed.json()).toBeNull()
  })

  it("404s on a session that is not the caller's, and keeps the revocation", async () => {
    const context = await createTestServer()
    const ada = await signInWithCode(context)
    const other = await signInAgain(context, "ada@example.com")
    const grace = await insertUser(context.db, {
      emailAddress: "grace@example.com"
    })
    const hers = required(
      await context.db.insert({
        table: "sessions",
        values: {
          userId: grace.id,
          secretHash: "grace-laptop",
          createdAt: new Date(),
          updatedAt: new Date()
        }
      }),
      "session"
    )
    await startVerifiedAction(context, ada.token, "/sessions/revoke/start")

    expect((await revoke(context, ada.token, hers.id)).status).toBe(404)
    expect(context.db.sessions()).toHaveLength(3)
    expect(context.db.rows("verifications")).toHaveLength(1)
    expect(
      (await revoke(context, ada.token, sessionIdOf(other.refreshToken))).status
    ).toBe(204)
  })

  it("refuses a guest, who has no way to verify", async () => {
    const context = await createTestServer({ guest: true })
    const { token } = await signInGuest(context)

    const started = await context.auth.handler(
      request("POST", "/api/auth/user/delete/start", { token })
    )
    expect(started.status).toBe(409)
    expect(((await started.json()) as { code: string }).code).toBe(
      "guestCannotReceiveCode"
    )
    expect((await deleteAccount(context, token)).status).toBe(401)
    expect(context.db.users()).toHaveLength(1)
  })
})
