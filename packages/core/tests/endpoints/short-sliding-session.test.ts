import { afterEach, describe, expect, it, vi } from "vitest"
import { createAuthClient } from "../../src/client/core/create-auth-client"
import type { SessionStorage } from "../../src/client/lib/session-storage"
import type { AuthOptions } from "../../src/core/auth-options"
import { decodeToken } from "../../src/jwt/decode-token"
import { createTestServer } from "../helpers/create-test-server"
import { generateTestKeys } from "../helpers/generate-test-keys"
import { readSetCookies } from "../helpers/request"
import { required } from "../helpers/required"

const origin = "https://app.example.com"
const MINUTE = 60_000

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function connect(native: boolean, options: Partial<AuthOptions>) {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"))
  const server = await createTestServer(options)
  const jar = new Map<string, string>()
  const items = new Map<string, string>()
  const storage: SessionStorage = {
    getItem: async (key) => items.get(key) ?? null,
    setItem: async (key, value) => {
      items.set(key, value)
    },
    removeItem: async (key) => {
      items.delete(key)
    }
  }
  const exchanges: number[] = []
  const start = Date.now()
  let pending = 0
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const headers = new Headers(init?.headers)
    if (!native) {
      headers.set("sec-fetch-site", "same-origin")
      headers.set(
        "cookie",
        [...jar].map(([name, value]) => `${name}=${value}`).join("; ")
      )
    }
    const incoming = new Request(input as string, { ...init, headers })
    const { action } = JSON.parse(String(init?.body)) as { action: string }
    if (action === "get_access_token")
      exchanges.push((Date.now() - start) / MINUTE)
    pending += 1
    try {
      const response = await server.auth.handler(incoming)
      if (!native)
        for (const [name, { value }] of readSetCookies(response)) {
          if (value === "") jar.delete(name)
          else jar.set(name, encodeURIComponent(value))
        }

      return response
    } finally {
      pending -= 1
    }
  })
  const client = createAuthClient({
    baseURL: origin,
    ...(native ? { sessionStorage: storage } : {})
  })
  await client.sendSignInCode({ email: "ada@example.com" })
  const { user, token } = await client.signInWithCode({
    code: required(server.sentCodes.at(-1), "code").code
  })

  return {
    client,
    user,
    token,
    exchanges,
    lifetimeOf: (jwt: string | null) => {
      const claims = required(decodeToken(jwt ?? ""), "token").claims
      return (required(claims.exp, "exp") - required(claims.iat, "iat")) / 60
    },
    at: async (minute: number) => {
      await vi.waitFor(() => expect(pending).toBe(0))
      vi.setSystemTime(start + minute * MINUTE)
    }
  }
}

const transports: Array<[string, boolean]> = [
  ["browser", false],
  ["native", true]
]

describe("a sliding session shorter than the access token", () => {
  it.each(transports)(
    "stays signed in on a %s client used every five minutes",
    async (_, native) => {
      const { client, user, at } = await connect(native, {
        session: { ttl: "30m" }
      })

      for (let minute = 5; minute <= 240; minute += 5) {
        await at(minute)
        expect(await client.getToken(), `minute ${minute}`).not.toBeNull()
        expect(
          await client.updateUser({ name: `Ada at ${minute}` }),
          `minute ${minute}`
        ).toMatchObject({ id: user.id })
      }
    }
  )

  it.each(transports)(
    "stays signed in on a %s client used at least every 14 minutes",
    async (_, native) => {
      const { client, user, at } = await connect(native, {
        session: { ttl: "30m" }
      })

      let minute = 0
      for (const gap of [14, 0.5, 14, 14, 1, 13, 14, 7, 7.5, 14, 2, 14, 14]) {
        minute += gap
        await at(minute)
        expect(
          await client.updateUser({ name: `Ada at ${minute}` }),
          `minute ${minute}`
        ).toMatchObject({ id: user.id })
      }
    }
  )

  it("issues tokens that are stale by half the session lifetime", async () => {
    const { client, token, lifetimeOf, at, exchanges } = await connect(false, {
      session: { ttl: "30m" }
    })

    expect(lifetimeOf(token)).toBe(16)
    await at(10)
    client.clearToken()
    expect(lifetimeOf(await client.getToken())).toBe(6)
    await at(14.5)
    client.clearToken()
    expect(lifetimeOf(await client.getToken())).toBe(1.5)
    await at(15)
    expect(lifetimeOf(await client.getToken())).toBe(1.5)
    await at(15.5)
    expect(lifetimeOf(await client.getToken())).toBe(1.5)
    await at(15.6)
    expect(lifetimeOf(await client.getToken())).toBe(16)
    expect(exchanges).toEqual([10, 14.5, 15.5])
  })

  it("signs the client out after the session lifetime without use", async () => {
    const { client, at } = await connect(false, { session: { ttl: "30m" } })

    await at(31)

    expect(await client.getToken()).toBeNull()
  })

  it("keeps a shorter jwt.ttl", async () => {
    const { token, lifetimeOf } = await connect(false, {
      session: { ttl: "30m" },
      jwt: {
        privateKey: (await generateTestKeys()).privateKeyPem,
        ttl: "5m"
      }
    })

    expect(lifetimeOf(token)).toBe(5)
  })
})

describe("access token lifetimes the session does not shorten", () => {
  it("leaves the default configuration at one hour", async () => {
    const { client, token, lifetimeOf, at } = await connect(false, {})

    expect(lifetimeOf(token)).toBe(60)
    for (const minute of [1, 30, 59, 59.9, 60, 61, 150]) {
      await at(minute)
      client.clearToken()
      expect(lifetimeOf(await client.getToken()), `minute ${minute}`).toBe(60)
    }
  })

  it("accepts a session shorter than the client's refresh margin", async () => {
    const { client, token, lifetimeOf, at } = await connect(false, {
      session: { ttl: "40s" }
    })

    expect(lifetimeOf(token) * 60).toBe(40)
    for (let second = 15; second <= 300; second += 15) {
      await at(second / 60)
      expect(await client.getToken(), `second ${second}`).not.toBeNull()
    }
  })
})

describe("a session that does not slide", () => {
  it("issues no token that outlives the session", async () => {
    const { client, token, lifetimeOf, at } = await connect(false, {
      session: { ttl: "8h", sliding: false }
    })
    const end = Date.now() / 1000 + 8 * 60 * 60

    expect(lifetimeOf(token)).toBe(60)
    await at(7 * 60 + 59)
    client.clearToken()
    const late = await client.getToken()
    expect(lifetimeOf(late)).toBe(1)
    expect(
      required(decodeToken(late ?? ""), "token").claims.exp
    ).toBeLessThanOrEqual(end)
    await at(8 * 60 + 1)
    client.clearToken()
    expect(await client.getToken()).toBeNull()
  })

  it("caps tokens at a session shorter than jwt.ttl", async () => {
    const { client, token, lifetimeOf, at } = await connect(false, {
      session: { ttl: "30m", sliding: false }
    })

    expect(lifetimeOf(token)).toBe(30)
    await at(20)
    client.clearToken()
    expect(lifetimeOf(await client.getToken())).toBe(10)
    await at(31)
    client.clearToken()
    expect(await client.getToken()).toBeNull()
  })
})
