import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createAuthClient } from "../../../src/client/core/create-auth-client"
import { AuthError, AuthNetworkError } from "../../../src/client/lib/auth-error"
import { encodeBase64url } from "../../../src/shared/base64url"
import type { FakeAuthServer } from "../helpers/fake-auth-server"
import {
  fakeAccessToken,
  fakeAuthServer,
  setSessionHint
} from "../helpers/fake-auth-server"

const user = {
  id: "user-1",
  emailAddress: "ada@example.com",
  type: "user" as const
}

let server: FakeAuthServer

beforeEach(() => {
  server = fakeAuthServer()
})

afterEach(() => {
  server.restore()
  vi.useRealTimers()
})

describe("construction", () => {
  it("performs no network request", () => {
    createAuthClient()

    expect(server.requests).toHaveLength(0)
  })

  it("works where there is no window at all, as during server rendering", () => {
    const savedLocalStorage = globalThis.localStorage
    delete (globalThis as { localStorage?: Storage }).localStorage

    try {
      expect(() => createAuthClient()).not.toThrow()
    } finally {
      Object.defineProperty(globalThis, "localStorage", {
        value: savedLocalStorage,
        configurable: true
      })
    }
  })
})

describe("decodeToken", () => {
  it("reads the claims the browser has a use for, and says when they have expired", () => {
    const client = createAuthClient()

    const live = client.decodeToken(fakeAccessToken())
    expect(live?.claims).toMatchObject({ sub: "user-1", sid: "session-1" })
    expect(live?.expired).toBe(false)

    const spent = client.decodeToken(
      fakeAccessToken({
        issuedAt: Date.now() - 3_600_000,
        lifetimeSeconds: 600
      })
    )
    expect(spent?.expired).toBe(true)

    expect(client.decodeToken("not a token")).toBeNull()
  })

  it("decodes claims as UTF-8", () => {
    const payload = encodeBase64url(JSON.stringify({ name: "Zoë 日本" }))
    const decoded = createAuthClient().decodeToken(`h.${payload}.s`)

    expect(decoded?.claims).toMatchObject({ name: "Zoë 日本" })
  })
})

describe("getToken", () => {
  it("reports the user it minted from, and only when it minted", async () => {
    server.on("POST", "/api/auth/token", {
      body: { user },
      token: fakeAccessToken()
    })
    const client = createAuthClient()

    const minted: unknown[] = []
    await client.getToken({ onRefresh: (result) => minted.push(result.user) })
    expect(minted).toHaveLength(1)
    expect(minted[0]).toMatchObject({ id: user.id })
    expect((minted[0] as { createdAt: Date }).createdAt).toBeInstanceOf(Date)

    await client.getToken({ onRefresh: (result) => minted.push(result.user) })
    expect(minted).toHaveLength(1)
  })

  it("refreshes once and caches the token", async () => {
    server.on("POST", "/api/auth/token", {
      body: { user },
      token: fakeAccessToken()
    })
    const client = createAuthClient()

    const first = await client.getToken()
    const second = await client.getToken()

    expect(first).toBe(second)
    expect(
      server.requests.filter((entry) => entry.path === "/api/auth/token")
    ).toHaveLength(1)
  })

  it("sends credentials, which is what carries the refresh cookie", async () => {
    server.on("POST", "/api/auth/token", {
      body: { user },
      token: fakeAccessToken()
    })

    await createAuthClient().getToken()

    expect(server.requests[0]?.credentials).toBe("include")
  })

  it("makes exactly one request for ten concurrent callers", async () => {
    server.on("POST", "/api/auth/token", {
      body: { user },
      token: fakeAccessToken()
    })
    const client = createAuthClient()

    const tokens = await Promise.all(
      Array.from({ length: 10 }, () => client.getToken())
    )

    expect(new Set(tokens).size).toBe(1)
    expect(server.requests).toHaveLength(1)
  })

  it("refreshes early, inside the 60 second window before expiry", async () => {
    vi.useFakeTimers()
    server.on("POST", "/api/auth/token", {
      body: { user },
      token: fakeAccessToken({ lifetimeSeconds: 600 })
    })
    const client = createAuthClient()

    await client.getToken()

    vi.advanceTimersByTime(8 * 60_000)
    await client.getToken()
    expect(server.requests).toHaveLength(1)

    vi.advanceTimersByTime(70_000)
    await client.getToken()
    expect(server.requests).toHaveLength(2)
  })

  it("clears the token and resolves null on 401, because signed out is an answer", async () => {
    server.on("POST", "/api/auth/token", {
      body: { user },
      token: fakeAccessToken()
    })
    const client = createAuthClient()
    await client.getToken()

    server.restore()
    server = fakeAuthServer()
    server.on("POST", "/api/auth/token", {
      status: 401,
      body: { code: "unauthenticated", message: "You are not signed in." }
    })
    client.clearToken()

    expect(await client.getToken()).toBeNull()
    expect(await client.getToken()).toBeNull()
  })

  it("resolves null and clears the token when the server says nobody is here", async () => {
    server.on("POST", "/api/auth/token", {
      body: { user },
      token: fakeAccessToken()
    })
    const client = createAuthClient()
    await client.getToken()

    server.restore()
    server = fakeAuthServer()
    server.on("POST", "/api/auth/token", { body: null })
    client.clearToken()

    expect(await client.getToken()).toBeNull()
    await expect(client.refresh()).resolves.toBeNull()
  })

  it("still throws from the methods that need a credential", async () => {
    server.on("POST", "/api/auth/token", {
      status: 401,
      body: { code: "unauthenticated", message: "You are not signed in." }
    })
    const client = createAuthClient()

    expect(await client.getToken()).toBeNull()
    await expect(client.listUsers()).rejects.toMatchObject({
      code: "unauthenticated"
    })
  })

  it("throws on a server failure and keeps the token, because a 500 is not a verdict", async () => {
    server.on("POST", "/api/auth/token", {
      body: { user },
      token: fakeAccessToken()
    })
    const client = createAuthClient()
    await client.getToken()

    for (const reply of [
      {
        status: 500,
        body: { code: "internalError", message: "Something broke." }
      },
      { status: 502, body: "Bad Gateway" },
      {
        status: 429,
        body: { code: "rateLimited", message: "Slow down." }
      }
    ]) {
      server.restore()
      server = fakeAuthServer()
      server.on("POST", "/api/auth/token", reply)
      client.clearToken()

      await expect(
        client.getToken(),
        String(reply.status)
      ).rejects.toBeInstanceOf(AuthError)
    }
  })

  it("surfaces retryAfter from a throttled response", async () => {
    server.on("POST", "/api/auth/token", {
      status: 429,
      body: {
        code: "rateLimited",
        message: "Too many attempts.",
        retryAfter: 42
      }
    })

    await expect(createAuthClient().getToken()).rejects.toMatchObject({
      code: "rateLimited",
      retryAfter: 42
    })
  })

  it("surfaces requestId from an unexpected failure", async () => {
    server.on("POST", "/api/auth/token", {
      status: 500,
      body: {
        code: "internalError",
        message: "Something went wrong.",
        requestId: "req-7"
      }
    })

    await expect(createAuthClient().getToken()).rejects.toMatchObject({
      code: "internalError",
      requestId: "req-7"
    })
  })
})

describe("the session hint", () => {
  it("costs a signed-out browser no request at all", async () => {
    setSessionHint(undefined)
    const client = createAuthClient()

    expect(await client.getToken()).toBeNull()
    await expect(client.refresh()).resolves.toBeNull()
    expect(server.requests).toHaveLength(0)
  })

  it("still throws from requireToken, which has nothing to do with null", async () => {
    setSessionHint(undefined)
    const client = createAuthClient()

    await expect(client.listUsers()).rejects.toMatchObject({
      code: "unauthenticated",
      status: 401
    })
    expect(server.requests).toHaveLength(0)
  })

  it("reads a user id as a live session and asks", async () => {
    server.on("POST", "/api/auth/token", {
      body: { user },
      token: fakeAccessToken()
    })
    setSessionHint(user.id)
    const client = createAuthClient()

    expect(await client.getToken()).toBeTruthy()
    expect(server.requests).toHaveLength(1)
  })

  it("believes an explicit out the same way", async () => {
    setSessionHint(null)
    const client = createAuthClient()

    expect(await client.getToken()).toBeNull()
    expect(server.requests).toHaveLength(0)
  })

  it.each([
    [
      "one stamp carries two values",
      "auth-ts.hint.5=user.user-1; auth-ts.hint.5=out",
      1
    ],
    [
      "the greatest stamp names a user",
      "auth-ts.hint.9=out; auth-ts.hint.10=user.user-1",
      1
    ],
    ["a user is literally called out", "auth-ts.hint.5=user.out", 1],
    ["a user id is empty", "auth-ts.hint.5=user.", 1],
    [
      "nobody is newer than a named user",
      "auth-ts.hint.10=out; auth-ts.hint.9=user.user-1",
      1
    ],
    ["only nobody is named", "auth-ts.hint.10=out; auth-ts.hint.9=out", 0],
    [
      "the same hint arrives twice",
      "auth-ts.hint.5=out; auth-ts.hint.5=out",
      0
    ],
    ["a stamp has a leading zero", "auth-ts.hint.07=user.user-1", 0],
    ["a stamp is not a number", "auth-ts.hint.1e3=user.user-1", 0],
    ["a stamp is negative", "auth-ts.hint.-1=user.user-1", 0],
    [
      "a stamp is missing",
      "auth-ts.hint=user.user-1; auth-ts.hint.=user.user-1",
      0
    ],
    [
      "a stamp is too long to compare",
      "auth-ts.hint.99999999999999999=user.user-1",
      0
    ],
    [
      "a stamp is past the largest safe integer",
      "auth-ts.hint.9007199254740993=user.user-1",
      0
    ],
    [
      "a value is neither a user nor nobody",
      "auth-ts.hint.5=user-1; auth-ts.hint.6=in",
      0
    ],
    ["a value is not valid percent-encoding", "auth-ts.hint.5=user.%E0%A4%A", 0]
  ])("asks the server when %s", async (_, cookie, asked) => {
    server.on("POST", "/api/auth/token", {
      body: { user },
      token: fakeAccessToken()
    })
    Object.defineProperty(globalThis.document, "cookie", {
      configurable: true,
      get: () => cookie
    })

    try {
      const client = createAuthClient()

      expect((await client.getToken()) !== null).toBe(asked === 1)
      expect(server.requests).toHaveLength(asked)
    } finally {
      Reflect.deleteProperty(globalThis.document, "cookie")
    }
  })

  it("forgets a token it is still holding when the hint has gone", async () => {
    server.on("POST", "/api/auth/token", {
      body: { user },
      token: fakeAccessToken()
    })
    const client = createAuthClient()
    await client.getToken()

    setSessionHint(null)
    client.clearToken()

    expect(await client.getToken()).toBeNull()
    expect(server.requests).toHaveLength(1)
  })

  it("deletes the hint it asked about once the server answers null", async () => {
    server.on("POST", "/api/auth/token", { body: null })
    setSessionHint(user.id)

    expect(await createAuthClient().getToken()).toBeNull()
    expect(globalThis.document.cookie).not.toContain(user.id)
    expect(await createAuthClient().getToken()).toBeNull()
    expect(server.requests).toHaveLength(1)
  })

  it("leaves a hint another sign-in wrote while the null was on its way", async () => {
    server.on("POST", "/api/auth/token", () => {
      setSessionHint("user-2", 2)
      return { body: null }
    })
    setSessionHint(user.id)

    expect(await createAuthClient().getToken()).toBeNull()
    expect(globalThis.document.cookie).toContain("auth-ts.hint.2=user.user-2")
    expect(globalThis.document.cookie).not.toContain("user.user-1")
  })

  it("leaves an out the server wrote with the null", async () => {
    server.on("POST", "/api/auth/token", () => {
      setSessionHint(null, 2)
      return { body: null }
    })
    setSessionHint(user.id)

    expect(await createAuthClient().getToken()).toBeNull()
    expect(globalThis.document.cookie).toContain("auth-ts.hint.2=out")
    expect(globalThis.document.cookie).not.toContain("user.user-1")
  })

  it("asks anyway when the auth server is on another origin", async () => {
    setSessionHint(undefined)
    const client = createAuthClient({ baseURL: "https://api.example.test" })
    server.on("POST", "/api/auth/token", { body: null })

    expect(await client.getToken()).toBeNull()
    expect(server.requests).toHaveLength(1)
  })

  it("is ignored by a client using native session storage", async () => {
    setSessionHint(undefined)
    const storage = new Map<string, string>()
    const client = createAuthClient({
      baseURL: "https://app.example.com",
      sessionStorage: {
        getItem: (key) => storage.get(key) ?? null,
        setItem: (key, value) => void storage.set(key, value),
        removeItem: (key) => void storage.delete(key)
      }
    })
    server.on("POST", "/api/auth/token", { body: null })

    expect(await client.getToken()).toBeNull()
    expect(server.requests).toHaveLength(0)
  })
})

describe("a refused token", () => {
  it("retries once with a fresh one, because refresh-ahead can still lose", async () => {
    server.on("POST", "/api/auth/sign-in/code", {
      body: { user },
      token: fakeAccessToken()
    })
    server.on("GET", "/api/auth/users", {
      status: 401,
      body: { code: "unauthenticated", message: "You are not signed in." }
    })
    server.on("GET", "/api/auth/users", { body: [] })
    server.on("POST", "/api/auth/token", {
      body: { user },
      token: fakeAccessToken()
    })
    const client = createAuthClient()
    await client.signInWithCode({ code: "123456" })

    expect(await client.listUsers()).toEqual([])
    expect(
      server.requests.filter((entry) => entry.path === "/api/auth/token")
    ).toHaveLength(1)
  })

  it("lets two refused calls share the newer refresh instead of failing one", async () => {
    const scripted = globalThis.fetch
    const gates: Array<() => void> = []
    let bothAsked = () => {}
    const asked = new Promise<void>((resolve) => {
      bothAsked = resolve
    })
    vi.stubGlobal(
      "fetch",
      async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).endsWith("/api/auth/token")) {
          await new Promise<void>((resolve) => {
            gates.push(resolve)
            if (gates.length === 2) bothAsked()
          })
        }
        return scripted(input, init)
      }
    )
    const refused = {
      status: 401,
      body: { code: "unauthenticated", message: "You are not signed in." }
    }
    server.on("POST", "/api/auth/sign-in/code", {
      body: { user },
      token: fakeAccessToken({ sessionId: "session-1" })
    })
    server.on("GET", "/api/auth/users", refused)
    server.on("GET", "/api/auth/users", refused)
    server.on("GET", "/api/auth/users", { body: [] })
    server.on("POST", "/api/auth/token", {
      body: { user },
      token: fakeAccessToken({ sessionId: "session-2" })
    })
    const client = createAuthClient()

    try {
      await client.signInWithCode({ code: "123456" })
      const both = Promise.allSettled([client.listUsers(), client.listUsers()])
      await asked
      gates[0]?.()
      for (let tick = 0; tick < 50; tick++) await Promise.resolve()
      gates[1]?.()

      expect(await both).toEqual([
        { status: "fulfilled", value: [] },
        { status: "fulfilled", value: [] }
      ])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("gives up when the refresh is refused too, rather than looping", async () => {
    const refused = {
      status: 401,
      body: { code: "unauthenticated", message: "You are not signed in." }
    }
    server.on("POST", "/api/auth/sign-in/code", {
      body: { user },
      token: fakeAccessToken()
    })
    server.on("GET", "/api/auth/users", refused)
    server.on("POST", "/api/auth/token", refused)
    const client = createAuthClient()
    await client.signInWithCode({ code: "123456" })

    await expect(client.listUsers()).rejects.toMatchObject({
      code: "unauthenticated"
    })
    expect(
      server.requests.filter((entry) => entry.path === "/api/auth/users")
    ).toHaveLength(1)
  })
})

describe("a network failure", () => {
  it("throws AuthNetworkError and keeps the token it holds", async () => {
    server.on("POST", "/api/auth/token", {
      body: { user },
      token: fakeAccessToken()
    })
    server.on("POST", "/api/auth/token", { networkError: true })
    const client = createAuthClient()
    const held = await client.getToken()

    await expect(client.refresh()).rejects.toBeInstanceOf(AuthNetworkError)
    expect(await client.getToken()).toBe(held)
    expect(server.requests).toHaveLength(2)
  })

  it("wraps a proxy's non-JSON error page in the standard envelope", async () => {
    server.restore()
    const proxy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(
        async () => new Response("<html>Bad Gateway</html>", { status: 502 })
      )

    try {
      setSessionHint("user-1")
      await expect(createAuthClient().getToken()).rejects.toMatchObject({
        code: "internalError",
        status: 502,
        message: "Request failed with status 502."
      })
    } finally {
      proxy.mockRestore()
      server = fakeAuthServer()
    }
  })
})

describe("refresh", () => {
  it("costs one request on a cold start, since the refresh carries the user", async () => {
    server.on("POST", "/api/auth/token", {
      body: { user },
      token: fakeAccessToken()
    })

    const found = await createAuthClient().refresh()

    expect(found?.user.emailAddress).toBe("ada@example.com")
    expect(found?.token).toEqual(expect.any(String))
    expect(server.requests).toHaveLength(1)
  })

  it("asks every time, so it is a reload rather than a read", async () => {
    server.on("POST", "/api/auth/token", {
      body: { user },
      token: fakeAccessToken()
    })
    const client = createAuthClient()

    await client.refresh()
    await client.refresh()
    await client.refresh()

    expect(
      server.requests.filter((entry) => entry.path === "/api/auth/token")
    ).toHaveLength(3)
  })

  it("resolves null when the session is gone", async () => {
    server.on("POST", "/api/auth/token", {
      status: 401,
      body: { code: "unauthenticated", message: "You are not signed in." }
    })

    expect(await createAuthClient().refresh()).toBeNull()
  })

  it("returns a token nearing expiry at once, refreshing behind the caller", async () => {
    // Lifetime counts from arrival, not iat.
    vi.useFakeTimers()
    try {
      const first = fakeAccessToken()
      const second = fakeAccessToken()
      server.on("POST", "/api/auth/token", {
        body: { user },
        token: first
      })
      server.on("POST", "/api/auth/token", {
        body: { user },
        token: second
      })
      const client = createAuthClient()

      expect(await client.getToken()).toBe(first)

      vi.setSystemTime(Date.now() + 545_000)
      expect(await client.getToken()).toBe(first)

      for (let tick = 0; tick < 10; tick++) await Promise.resolve()
      expect(
        server.requests.filter((request) => request.path === "/api/auth/token")
      ).toHaveLength(2)
      expect(await client.getToken()).toBe(second)
    } finally {
      vi.useRealTimers()
    }
  })

  it("drops a refresh that lands after a sign-out, so the session cannot come back", async () => {
    const scripted = globalThis.fetch
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let finished = () => {}
    const completed = new Promise<void>((resolve) => {
      finished = resolve
    })
    vi.stubGlobal(
      "fetch",
      async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).endsWith("/api/auth/token")) await gate

        const response = await scripted(input, init)
        if (String(input).endsWith("/api/auth/token")) finished()
        return response
      }
    )
    vi.useFakeTimers()
    server.on("POST", "/api/auth/sign-in/code", {
      body: { user },
      token: fakeAccessToken()
    })
    server.on("POST", "/api/auth/sign-out", { status: 204 })
    server.on("POST", "/api/auth/token", {
      body: { user },
      token: fakeAccessToken()
    })
    server.on("POST", "/api/auth/token", { body: null })
    const client = createAuthClient()

    try {
      const nearingExpiry = await client.signInWithCode({
        code: "123456"
      })
      const onRefresh = vi.fn()
      vi.setSystemTime(Date.now() + 545_000)
      expect(await client.getToken({ onRefresh })).toBe(nearingExpiry.token)

      await client.signOut()
      release()
      await completed

      expect(await client.getToken()).toBeNull()
      expect(onRefresh).not.toHaveBeenCalled()
      expect(
        server.requests.filter((request) => request.path === "/api/auth/token")
      ).toHaveLength(2)
    } finally {
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })

  it("never hands a refresh from before a sign-out the one after it", async () => {
    const scripted = globalThis.fetch
    const gates: Array<() => void> = []
    vi.stubGlobal(
      "fetch",
      async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).endsWith("/api/auth/token"))
          await new Promise<void>((resolve) => gates.push(resolve))
        return scripted(input, init)
      }
    )
    vi.useFakeTimers()
    server.on("POST", "/api/auth/sign-in/code", {
      body: { user },
      token: fakeAccessToken()
    })
    server.on("POST", "/api/auth/sign-out", { status: 204 })
    server.on("POST", "/api/auth/token", {
      body: { user },
      token: fakeAccessToken()
    })
    server.on("POST", "/api/auth/token", {
      body: { user: { ...user, id: "user-2" } },
      token: fakeAccessToken({ userId: "user-2", sessionId: "session-2" })
    })
    const client = createAuthClient()

    try {
      const nearingExpiry = await client.signInWithCode({ code: "123456" })
      const onRefresh = vi.fn()
      vi.setSystemTime(Date.now() + 545_000)
      expect(await client.getToken({ onRefresh })).toBe(nearingExpiry.token)

      await client.signOut()
      const after = client.refresh()
      for (let tick = 0; tick < 10; tick++) await Promise.resolve()
      gates[0]?.()
      for (let tick = 0; tick < 500; tick++) await Promise.resolve()
      gates[1]?.()
      await after
      for (let tick = 0; tick < 50; tick++) await Promise.resolve()

      expect(onRefresh).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })

  it("waits for the new token when the cached one is nearly spent", async () => {
    vi.useFakeTimers()
    try {
      const spent = fakeAccessToken()
      const fresh = fakeAccessToken()
      server.on("POST", "/api/auth/token", {
        body: { user },
        token: spent
      })
      server.on("POST", "/api/auth/token", {
        body: { user },
        token: fresh
      })
      const client = createAuthClient()

      expect(await client.getToken()).toBe(spent)

      vi.setSystemTime(Date.now() + 595_000)
      expect(await client.getToken()).toBe(fresh)
    } finally {
      vi.useRealTimers()
    }
  })

  it("shares one refresh between concurrent callers", async () => {
    server.on("POST", "/api/auth/token", {
      body: { user },
      token: fakeAccessToken()
    })
    const client = createAuthClient()

    await Promise.all(Array.from({ length: 5 }, () => client.getToken()))

    expect(
      server.requests.filter((request) => request.path === "/api/auth/token")
    ).toHaveLength(1)
  })
})
