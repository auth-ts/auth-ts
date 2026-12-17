import { describe, expect, it, vi } from "vitest"
import type { AuthCondition } from "../../src/core/auth-database"
import { createTestServer } from "../helpers/create-test-server"
import {
  readRefreshCookie,
  refreshCookieFor,
  request
} from "../helpers/request"
import { required } from "../helpers/required"
import { insertFlow, insertUser } from "../helpers/rows"

/** Lets any work a request scheduled after its response settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

/** Whether a delete is the sweep — the only delete keyed on an age bound. */
const isSweep = ({ where }: { where: object }) =>
  Object.values(where as Record<string, AuthCondition<Date>>).some(
    (condition) => "lt" in condition
  )

describe("sweeping", () => {
  type TestContext = Awaited<ReturnType<typeof createTestServer>>

  const sendCode = (emailAddress = "ada@example.com") =>
    request("POST", "/api/auth/sign-in/send-code", { body: { emailAddress } })

  const signIn = async (
    context: TestContext,
    emailAddress = "ada@example.com"
  ) => {
    await context.auth.handler(sendCode(emailAddress))
    return context.auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: { code: required(context.sentCodes.at(-1), "code").code }
      })
    )
  }

  const seedExpiredSession = (context: TestContext) =>
    context.db.insert({
      table: "sessions",
      values: {
        userId: "someone-long-gone",
        secretHash: "stale-hash",
        userAgent: null,
        ipAddress: null,
        createdAt: new Date(0),
        updatedAt: new Date(0)
      }
    })

  it("a sign-in sweeps expired sessions, including someone else's", async () => {
    const context = await createTestServer()
    await seedExpiredSession(context)

    await signIn(context)

    const remaining = context.db.sessions()
    expect(remaining).toHaveLength(1)
    expect(required(remaining[0], "session").secretHash).not.toBe("stale-hash")
  })

  it("sending a code sweeps expired verification rows", async () => {
    const context = await createTestServer()
    await insertFlow(context.db, {
      emailAddress: "grace@example.com",
      createdAt: new Date(0)
    })

    await context.auth.handler(sendCode())

    const remaining = context.db.rows("verifications")
    expect(remaining).toHaveLength(1)
    expect(required(remaining[0], "flow").emailAddress).toBe("ada@example.com")
  })

  it("hands the sweep to waitUntil instead of making the request wait", async () => {
    const deferred: Promise<unknown>[] = []
    const context = await createTestServer({
      waitUntil: (promise) => deferred.push(promise)
    })
    await seedExpiredSession(context)

    await signIn(context)

    expect(deferred.length).toBeGreaterThan(0)
    await Promise.all(deferred)
    expect(context.db.sessions()).toHaveLength(1)
  })

  it("routes a failed sweep to the logger and never into the response", async () => {
    const context = await createTestServer()
    const realDelete = context.db.delete.bind(context.db)
    vi.spyOn(context.db, "delete").mockImplementation((input) =>
      isSweep(input)
        ? Promise.reject(new Error("connection lost"))
        : realDelete(input)
    )

    const response = await signIn(context)

    expect(response.status).toBe(200)
    expect(
      context.logCalls.some(
        (call) => call.level === "error" && call.message.includes("sweep")
      )
    ).toBe(true)
  })
})

type Server = Awaited<ReturnType<typeof createTestServer>>

const sendTo = (emailAddress: string, headers: Record<string, string> = {}) =>
  request("POST", "/api/auth/sign-in/send-code", {
    body: { emailAddress },
    headers
  })

const signInTo = async (server: Server, emailAddress: string) => {
  await server.auth.handler(sendTo(emailAddress))
  return server.auth.handler(
    request("POST", "/api/auth/sign-in/code", {
      body: { code: required(server.sentCodes.at(-1), "code").code }
    })
  )
}

const seedExpired = async (server: Server) => {
  const user = await insertUser(server.db, {
    emailAddress: "gone@example.com"
  })
  await server.db.insert({
    table: "sessions",
    values: {
      userId: user.id,
      secretHash: "stale-hash",
      userAgent: null,
      ipAddress: null,
      createdAt: new Date(0),
      updatedAt: new Date(0)
    }
  })
  await insertFlow(server.db, {
    emailAddress: "grace@example.com",
    createdAt: new Date(0)
  })
  await server.db.insert({
    table: "rateLimits",
    values: {
      key: "send:gone@example.com",
      tokenCount: 0,
      lastRefilledAt: new Date(0),
      createdAt: new Date(0),
      updatedAt: new Date(0)
    }
  })
}

const keys = (server: Server) =>
  server.db.rows("rateLimits").map((row) => row.key)

describe("the daily clear of the memory limits", () => {
  const limits = {
    sends: { capacity: 1, refill: "48h" },
    guesses: { capacity: 1, refill: "48h" },
    requests: { capacity: 1, refill: "48h" }
  } as const
  const probes = (server: Server) => {
    const send = () => server.auth.handler(sendTo("ada@example.com"))
    const guess = () =>
      server.auth.handler(
        request("POST", "/api/auth/sign-in/code", {
          body: { code: "WRONG234" }
        })
      )
    const visit = () =>
      server.auth.handler(
        request("GET", "/api/auth/openapi.json", {
          headers: { "cf-connecting-ip": "203.0.113.7" }
        })
      )

    return async () => [
      (await send()).status,
      (await guess()).status,
      (await visit()).status
    ]
  }
  const at = (time: string) => vi.setSystemTime(new Date(time))

  it("clears every limit but requests on the first use after the UTC date changes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      at("2026-03-04T23:55:00.000Z")
      const server = await createTestServer({
        openapi: true,
        rateLimit: limits
      })
      const statuses = probes(server)

      expect(await statuses()).toEqual([200, 401, 200])
      expect(await statuses()).toEqual([429, 429, 429])

      at("2026-03-04T23:59:59.999Z")
      expect(await statuses()).toEqual([429, 429, 429])

      at("2026-03-05T00:00:00.000Z")
      expect(await statuses()).toEqual([200, 401, 429])
      expect(await statuses()).toEqual([429, 429, 429])

      at("2026-03-05T00:04:00.000Z")
      expect(await statuses()).toEqual([429, 429, 429])
    } finally {
      vi.useRealTimers()
    }
  })

  it("leaves the limits alone across midnight with cleanup manual", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      at("2026-03-04T23:59:50.000Z")
      const server = await createTestServer({
        cleanup: "manual",
        openapi: true,
        rateLimit: limits
      })
      const statuses = probes(server)
      expect(await statuses()).toEqual([200, 401, 200])

      at("2026-03-05T00:00:10.000Z")
      expect(await statuses()).toEqual([429, 429, 429])

      await server.auth.cleanup()
      expect(await statuses()).toEqual([200, 401, 429])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe("the two code guess limits", () => {
  it("does not spend a new address's guesses on a user whose id reads the same", async () => {
    const server = await createTestServer({
      generateId: (table) =>
        table === "users" ? "grace@example.com" : crypto.randomUUID(),
      rateLimit: { guesses: { capacity: 1, refill: "1h" } }
    })
    await signInTo(server, "ada@example.com")
    expect(server.db.users()[0]?.id).toBe("grace@example.com")
    const guess = async (emailAddress: string) => {
      await server.auth.handler(sendTo(emailAddress))
      return server.auth.handler(
        request("POST", "/api/auth/sign-in/code", {
          body: { code: "WRONG234" }
        })
      )
    }

    expect((await guess("ada@example.com")).status).toBe(401)
    expect((await guess("ada@example.com")).status).toBe(429)
    const fresh = await guess("grace@example.com")
    expect(fresh.status).toBe(401)
    expect(((await fresh.json()) as { code: string }).code).toBe(
      "incorrectCode"
    )
    expect((await guess("grace@example.com")).status).toBe(429)
  })
})

describe("manual cleanup", () => {
  it("deletes nothing expired during requests", async () => {
    const server = await createTestServer({
      cleanup: "manual",
      rateLimit: { storage: "database" }
    })
    await seedExpired(server)
    const deletes = vi.spyOn(server.db, "delete")

    expect((await signInTo(server, "ada@example.com")).status).toBe(200)
    await server.auth.handler(sendTo("ada@example.com"))

    expect(deletes.mock.calls.filter(([input]) => isSweep(input))).toEqual([])
    expect(server.db.sessions()).toHaveLength(2)
    expect(server.db.rows("verifications")).toHaveLength(2)
    expect(keys(server)).toContain("send:gone@example.com")
  })

  it("refuses a cleanup that is neither auto nor manual", async () => {
    await expect(
      createTestServer({ cleanup: "never" as "manual" })
    ).rejects.toThrow('cleanup must be "auto" or "manual".')
  })
})

describe.each(["auto", "manual"] as const)(
  "auth.cleanup(), cleanup %s",
  (cleanup) => {
    it("deletes expired sessions and flows, keeps live ones and every user", async () => {
      const server = await createTestServer({ cleanup })
      await signInTo(server, "ada@example.com")
      await server.auth.handler(sendTo("ada@example.com"))
      await seedExpired(server)

      expect(await server.auth.cleanup()).toBeUndefined()

      expect(server.db.sessions().map((session) => session.secretHash)).toEqual(
        [expect.not.stringMatching("stale-hash")]
      )
      expect(
        server.db.rows("verifications").map((flow) => flow.emailAddress)
      ).toEqual([null])
      expect(
        server.db
          .users()
          .map((user) => user.emailAddress)
          .sort()
      ).toEqual(["ada@example.com", "gone@example.com"])
    })

    it("deletes full rateLimits rows with database storage, keeping buckets in use", async () => {
      const server = await createTestServer({
        cleanup,
        rateLimit: { storage: "database" }
      })
      await server.auth.handler(sendTo("ada@example.com"))
      await seedExpired(server)

      await server.auth.cleanup()

      expect(keys(server)).toEqual(["send:ada@example.com"])
    })

    it.each([
      ["memory storage", {}],
      [
        "a custom store",
        {
          storage: "database",
          customStorage: {
            consume: async () => ({ allowed: true, retryAfter: null })
          }
        }
      ]
    ] as const)(
      "leaves the rateLimits table alone with %s",
      async (_, rateLimit) => {
        const server = await createTestServer({ cleanup, rateLimit })
        await seedExpired(server)
        const deletes = vi.spyOn(server.db, "delete")

        await signInTo(server, "ada@example.com")
        await server.auth.cleanup()

        expect(
          deletes.mock.calls.filter(([input]) => input.table === "rateLimits")
        ).toEqual([])
        expect(keys(server)).toEqual(["send:gone@example.com"])
      }
    )

    it("clears the memory limits, except the per-request one", async () => {
      const server = await createTestServer({
        cleanup,
        openapi: true,
        rateLimit: {
          sends: { capacity: 1, refill: "1h" },
          guesses: { capacity: 1, refill: "1h" },
          requests: { capacity: 1, refill: "1h" }
        }
      })
      const send = () => server.auth.handler(sendTo("ada@example.com"))
      const guess = () =>
        server.auth.handler(
          request("POST", "/api/auth/sign-in/code", {
            body: { code: "WRONG234" }
          })
        )
      const visit = () =>
        server.auth.handler(
          request("GET", "/api/auth/openapi.json", {
            headers: { "cf-connecting-ip": "203.0.113.7" }
          })
        )
      const statuses = async () => [
        (await send()).status,
        (await guess()).status,
        (await visit()).status
      ]

      expect(await statuses()).toEqual([200, 401, 200])
      expect(await statuses()).toEqual([429, 429, 429])

      await server.auth.cleanup()

      expect(await statuses()).toEqual([200, 401, 429])
    })

    it("rejects when a delete fails, with the memory limits still cleared", async () => {
      const server = await createTestServer({
        cleanup,
        rateLimit: { sends: { capacity: 1, refill: "1h" } }
      })
      const send = async () =>
        (await server.auth.handler(sendTo("ada@example.com"))).status
      expect([await send(), await send()]).toEqual([200, 429])
      const deletes = vi
        .spyOn(server.db, "delete")
        .mockRejectedValueOnce(new Error("connection lost"))

      await expect(server.auth.cleanup()).rejects.toThrow("connection lost")
      deletes.mockRestore()

      expect(await send()).toBe(200)
    })
  }
)

describe("an unhandled throw", () => {
  const failing = {
    email: {
      sendCode: () => {
        throw new Error("smtp says relay access denied for ada@example.com")
      }
    }
  }

  it("answers the standard envelope, localized like every other code", async () => {
    const { auth } = await createTestServer({
      ...failing,
      localization: {
        defaultLocale: "en",
        messages: { de: { internalError: "Etwas ist schiefgelaufen." } }
      }
    })

    const response = await auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" },
        headers: { "accept-language": "de" }
      })
    )

    expect(response.status).toBe(500)
    expect(response.headers.get("content-type")).toBe(
      "application/json; charset=utf-8"
    )
    expect(await response.json()).toEqual({
      name: "AuthError",
      code: "internalError",
      message: "Etwas ist schiefgelaufen.",
      requestId: expect.any(String)
    })
  })

  it("answers and logs one request id, the platform's when configured", async () => {
    for (const [options, headers, expected] of [
      [{}, {}, undefined],
      [
        { requestIdHeader: "x-request-id" },
        { "x-request-id": "req-42" },
        "req-42"
      ]
    ] as const) {
      const context = await createTestServer({ ...failing, ...options })
      const response = await context.auth.handler(
        request("POST", "/api/auth/sign-in/send-code", {
          body: { emailAddress: "ada@example.com" },
          headers
        })
      )
      const { requestId } = (await response.json()) as { requestId: string }
      const logged = context.logCalls.find(
        (call) => call.message === "requestError"
      )?.data?.requestId

      expect(requestId).toBe(expected ?? logged)
      expect(logged).toBe(requestId)
    }
  })

  it("says nothing about what failed, whatever the thrown message held", async () => {
    const context = await createTestServer(failing)

    const response = await context.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )
    const body = await response.text()

    expect(body).not.toContain("smtp")
    expect(body).not.toContain("ada@example.com")
    // The detail goes to the log instead, which is where it is useful.
    expect(
      context.logCalls.some(
        (call) =>
          call.level === "error" &&
          String(call.data?.error).includes("relay access denied")
      )
    ).toBe(true)
    // Named by route pattern, so no ids or query strings reach the log.
    expect(
      context.logCalls.find((call) => call.message === "requestError")?.data
    ).toMatchObject({ action: "POST /sign-in/send-code" })
  })
})

describe("security events", () => {
  const find = (
    logCalls: Awaited<ReturnType<typeof createTestServer>>["logCalls"],
    message: string
  ) => logCalls.find((call) => call.message === message)

  it("logs a wrong code, a sign-in, and each refused request", async () => {
    const context = await createTestServer()
    await context.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )
    const code = required(context.sentCodes.at(-1), "code").code
    const wrong = code === "AAAAAAAA" ? "BBBBBBBB" : "AAAAAAAA"
    await context.auth.handler(
      request("POST", "/api/auth/sign-in/code", { body: { code: wrong } })
    )
    await context.auth.handler(
      request("POST", "/api/auth/sign-in/code", { body: { code } })
    )

    expect(
      find(context.logCalls, "signupEmailAddressVerificationFailed")
    ).toMatchObject({
      level: "info",
      data: { emailAddress: "ada@example.com" }
    })
    expect(
      find(context.logCalls, "signupCompletedWithoutPasskeyRegistration")
    ).toMatchObject({
      level: "info",
      data: { authSessionId: context.db.sessions()[0]?.id }
    })
    expect(find(context.logCalls, "actionErrorResult")).toMatchObject({
      level: "debug",
      data: { action: "POST /sign-in/code", errorCode: "incorrectCode" }
    })
  })
})

describe("logging redaction", () => {
  it("never lets a token, code, code hash, or cookie value reach the sink at any level", async () => {
    const context = await createTestServer({ guest: true, logLevel: "debug" })

    await context.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )
    const sent = required(context.sentCodes.at(-1), "sent code")

    const verifyResponse = await context.auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: { code: sent.code }
      })
    )
    const refreshToken = required(
      readRefreshCookie(verifyResponse),
      "refresh"
    ).value
    const { token } = (await verifyResponse.json()) as {
      token: string
    }
    const cookies = refreshCookieFor(refreshToken)

    await context.auth.handler(
      request("POST", "/api/auth/user", {
        cookies,
        token,
        body: { name: "Ada" }
      })
    )
    await context.auth.handler(request("POST", "/api/auth/sign-in/guest"))
    await context.auth.handler(
      request("POST", "/api/auth/sign-out", { cookies })
    )
    await settle()

    const logged = JSON.stringify(context.logCalls)
    const codeHash = required(context.db.sessions()[0], "session")?.secretHash

    expect(context.logCalls.length).toBeGreaterThan(0)
    expect(logged).not.toContain(refreshToken)
    expect(logged).not.toContain(sent.code)
    expect(logged).not.toContain(token)
    if (codeHash) expect(logged).not.toContain(codeHash)
  })

  it("keeps identifiers out of error and warn", async () => {
    const context = await createTestServer({ logLevel: "info" })

    await context.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )
    await context.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )
    await settle()

    const aboveInfo = context.logCalls.filter(
      (call) => call.level === "error" || call.level === "warn"
    )
    expect(JSON.stringify(aboveInfo)).not.toContain("ada@example.com")
  })

  it("emits nothing at all when silenced", async () => {
    const context = await createTestServer({ logLevel: "silent" })

    await context.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )
    await context.auth.handler(
      request("POST", "/api/auth/user", { body: { name: "Ada" } })
    )
    await settle()

    expect(context.logCalls).toHaveLength(0)
  })

  it("sends output to a custom sink rather than the console", async () => {
    const context = await createTestServer({ logLevel: "debug" })
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => {})

    await context.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )
    await context.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )

    expect(context.logCalls.length).toBeGreaterThan(0)
    expect(consoleWarn).not.toHaveBeenCalled()
  })
})
