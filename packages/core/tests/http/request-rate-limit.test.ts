import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createTestServer } from "../helpers/create-test-server"
import { request } from "../helpers/request"
import { selectRows } from "../helpers/rows"

const from = (ipAddress: string, header = "cf-connecting-ip") => ({
  headers: { [header]: ipAddress }
})

describe.each(["memory", "database"] as const)(
  "the per-request limit, %s storage",
  (storage) => {
    beforeEach(() => {
      vi.useFakeTimers()
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it("gives one address 100 requests, then one more each second", async () => {
      const { auth } = await createTestServer({
        openapi: true,
        rateLimit: { storage }
      })
      const send = () =>
        auth.handler(
          request("GET", "/api/auth/openapi.json", from("203.0.113.7"))
        )

      for (let count = 0; count < 100; count++) {
        expect((await send()).status, String(count)).toBe(200)
      }
      const refused = await send()
      expect(refused.status).toBe(429)
      expect(refused.headers.get("retry-after")).toBe("1")
      expect(await refused.json()).toMatchObject({
        code: "rateLimited",
        retryAfter: 1
      })

      vi.advanceTimersByTime(1000)
      expect((await send()).status).toBe(200)
      expect((await send()).status).toBe(429)

      vi.advanceTimersByTime(3000)
      for (let count = 0; count < 3; count++) {
        expect((await send()).status).toBe(200)
      }
      expect((await send()).status).toBe(429)
    })

    it("never refills past capacity", async () => {
      const { auth } = await createTestServer({
        openapi: true,
        rateLimit: { storage, requests: { capacity: 2, refill: "1s" } }
      })
      const send = () =>
        auth.handler(
          request("GET", "/api/auth/openapi.json", from("203.0.113.7"))
        )

      await send()
      vi.advanceTimersByTime(60_000)
      expect((await send()).status).toBe(200)
      expect((await send()).status).toBe(200)
      expect((await send()).status).toBe(429)
    })

    it("spends one bucket across every endpoint, missing routes included", async () => {
      const { auth, sentCodes } = await createTestServer({
        openapi: true,
        rateLimit: { storage, requests: { capacity: 3, refill: "1s" } }
      })
      const options = from("203.0.113.7")

      const responses = [
        await auth.handler(request("GET", "/api/auth/openapi.json", options)),
        await auth.handler(request("GET", "/api/auth/no-such-route", options)),
        await auth.handlers.getToken(
          request("POST", "/api/auth/token", options)
        ),
        await auth.handler(
          request("POST", "/api/auth/sign-in/send-code", {
            ...options,
            body: { emailAddress: "ada@example.com" }
          })
        ),
        await auth.handlers.getOpenAPIDocument(
          request("GET", "/api/auth/openapi.json", options)
        )
      ]

      expect(responses.map(({ status }) => status)).toEqual([
        200, 404, 200, 429, 429
      ])
      expect(sentCodes).toHaveLength(0)
    })

    it("keeps a bucket per address", async () => {
      const { auth, db } = await createTestServer({
        openapi: true,
        rateLimit: { storage, requests: { capacity: 1, refill: "1s" } }
      })
      const send = (ipAddress: string) =>
        auth.handler(request("GET", "/api/auth/openapi.json", from(ipAddress)))

      expect((await send("203.0.113.7")).status).toBe(200)
      expect((await send("203.0.113.7")).status).toBe(429)
      expect((await send("2001:db8::1")).status).toBe(200)
      expect((await send("2001:db8::1")).status).toBe(429)

      expect(
        (await selectRows(db, "rateLimits")).map(({ key }) => key).sort()
      ).toEqual(
        storage === "database"
          ? ["request:2001:db8:0:0::/64", "request:203.0.113.7"]
          : []
      )
    })

    it("keys an IPv6 client by its /64, and a v4-mapped one as IPv4", async () => {
      const { auth, db } = await createTestServer({
        openapi: true,
        rateLimit: { storage, requests: { capacity: 1, refill: "1h" } }
      })
      const status = async (ipAddress: string) =>
        (
          await auth.handler(
            request("GET", "/api/auth/openapi.json", from(ipAddress))
          )
        ).status

      expect(await status("2001:db8:1:2:3:4:5:6")).toBe(200)
      for (const sameNetwork of [
        "2001:db8:1:2::1",
        "2001:DB8:1:2:FFFF::9",
        "2001:0db8:0001:0002:0:0:0:1",
        "2001:db8:1:2::203.0.113.7"
      ]) {
        expect(await status(sameNetwork), sameNetwork).toBe(429)
      }
      expect(await status("2001:db8:1:3::1")).toBe(200)
      expect(await status("::1")).toBe(200)
      expect(await status("0:0:0:0:ffff:ffff:ffff:ffff")).toBe(429)

      expect(await status("203.0.113.7")).toBe(200)
      for (const mapped of [
        "::ffff:203.0.113.7",
        "::FFFF:CB00:7107",
        "0:0:0:0:0:ffff:cb00:7107"
      ]) {
        expect(await status(mapped), mapped).toBe(429)
      }
      expect(await status("203.0.113.8")).toBe(200)

      for (let count = 0; count < 3; count++) {
        expect(await status("fe80::1%eth0")).toBe(200)
      }

      expect(
        (await selectRows(db, "rateLimits")).map(({ key }) => key).sort()
      ).toEqual(
        storage === "database"
          ? [
              "request:0:0:0:0::/64",
              "request:2001:db8:1:2::/64",
              "request:2001:db8:1:3::/64",
              "request:203.0.113.7",
              "request:203.0.113.8"
            ]
          : []
      )
    })

    it("does not apply without an address", async () => {
      const { auth, db } = await createTestServer({
        openapi: true,
        rateLimit: { storage, requests: { capacity: 1, refill: "1s" } }
      })

      for (const options of [
        {},
        from(""),
        from("203.0.113.7", "x-forwarded-for"),
        from("203.0.113.7", "x-real-ip")
      ]) {
        for (let count = 0; count < 3; count++) {
          const response = await auth.handler(
            request("GET", "/api/auth/openapi.json", options)
          )
          expect(response.status, JSON.stringify(options)).toBe(200)
        }
      }
      expect(await selectRows(db, "rateLimits")).toHaveLength(0)
    })

    it("treats a header value that is not an address as missing", async () => {
      const { auth, db } = await createTestServer({
        openapi: true,
        rateLimit: { storage, requests: { capacity: 1, refill: "1s" } }
      })

      for (const value of [
        "203.0.113.7:54321",
        "9.9.9.9, 203.0.113.7",
        "junk",
        `${"a".repeat(100)}b`
      ]) {
        for (let count = 0; count < 3; count++) {
          const response = await auth.handler(
            request("GET", "/api/auth/openapi.json", from(value))
          )
          expect(response.status, value).toBe(200)
        }
      }
      expect(await selectRows(db, "rateLimits")).toHaveLength(0)
    })

    it("keeps a malformed header value out of the session row", async () => {
      const server = await createTestServer({ rateLimit: { storage } })
      const malformed = from("203.0.113.7:54321")

      await server.auth.handler(
        request("POST", "/api/auth/sign-in/send-code", {
          ...malformed,
          body: { emailAddress: "ada@example.com" }
        })
      )
      const response = await server.auth.handler(
        request("POST", "/api/auth/sign-in/code", {
          ...malformed,
          body: { code: server.sentCodes.at(-1)?.code }
        })
      )

      expect(response.status).toBe(200)
      expect(
        server.db.sessions().map(({ ipAddress }) => ipAddress ?? null)
      ).toEqual([null])
    })

    it("reads the header ipAddressHeader names", async () => {
      const { auth } = await createTestServer({
        openapi: true,
        ipAddressHeader: "X-Real-IP",
        rateLimit: { storage, requests: { capacity: 1, refill: "1s" } }
      })
      const send = (header: string) =>
        auth.handler(
          request("GET", "/api/auth/openapi.json", from("203.0.113.7", header))
        )

      expect((await send("cf-connecting-ip")).status).toBe(200)
      expect((await send("cf-connecting-ip")).status).toBe(200)
      expect((await send("x-real-ip")).status).toBe(200)
      expect((await send("x-real-ip")).status).toBe(429)
    })

    it("leaves in-process calls alone", async () => {
      const { auth } = await createTestServer({
        openapi: true,
        rateLimit: { storage, requests: { capacity: 1, refill: "1s" } }
      })
      const headers = new Headers({ "cf-connecting-ip": "203.0.113.7" })

      for (let count = 0; count < 3; count++) {
        await expect(
          auth.sendSignInCode({
            emailAddress: `ada${count}@example.com`,
            headers
          })
        ).resolves.toBeDefined()
      }
    })
  }
)

describe("a missing client IP", () => {
  it("logs one warning per process", async () => {
    vi.resetModules()
    const fresh = await import("../helpers/create-test-server")
    const send = async (headers: Record<string, string>) => {
      const server = await fresh.createTestServer({ openapi: true })
      await server.auth.handler(
        request("GET", "/api/auth/openapi.json", { headers })
      )
      await server.auth.handler(
        request("GET", "/api/auth/openapi.json", { headers })
      )

      return server.logCalls.filter(({ level }) => level === "warn")
    }

    expect(await send({ "cf-connecting-ip": "203.0.113.7" })).toEqual([])
    expect(await send({})).toEqual([
      {
        level: "warn",
        message: "no client IP in ipAddressHeader; no per-IP limit",
        data: expect.objectContaining({ header: "cf-connecting-ip" })
      }
    ])
    expect(await send({})).toEqual([])
    expect(await send({ "cf-connecting-ip": "junk" })).toEqual([])
  })
})
