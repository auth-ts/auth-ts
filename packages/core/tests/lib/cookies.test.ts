import { afterEach, describe, expect, it, vi } from "vitest"

import {
  parseCookies,
  readCookie,
  requestCookies
} from "../../src/lib/parse-cookies"
import {
  clearCookie,
  serializeCookie,
  shouldUseSecureCookies
} from "../../src/lib/serialize-cookie"
import {
  activeCookie,
  readActiveCookie,
  readRefreshCookies,
  refreshCookieName
} from "../../src/session/session-cookies"

afterEach(() => {
  vi.useRealTimers()
})

describe("parseCookies", () => {
  it("parses a multi-cookie header", () => {
    const cookies = parseCookies("a=1; b=two; c=three")
    expect(cookies.get("a")).toBe("1")
    expect(cookies.get("b")).toBe("two")
    expect(cookies.get("c")).toBe("three")
  })

  it("returns empty for absent or blank headers", () => {
    expect(parseCookies(null).size).toBe(0)
    expect(parseCookies(undefined).size).toBe(0)
    expect(parseCookies("").size).toBe(0)
  })

  it("percent-decodes values, round-tripping serializeCookie", () => {
    const setCookie = serializeCookie({
      name: "auth-ts.accounts",
      value: '["a","b"]',
      path: "/api/auth"
    })
    const value = setCookie.slice(
      setCookie.indexOf("=") + 1,
      setCookie.indexOf(";")
    )
    expect(
      parseCookies(`auth-ts.accounts=${value}`).get("auth-ts.accounts")
    ).toBe('["a","b"]')
  })

  it("skips malformed segments instead of throwing", () => {
    const cookies = parseCookies("garbage; a=1; =2; b=")
    expect(cookies.get("a")).toBe("1")
    expect(cookies.get("b")).toBe("")
    expect(cookies.has("garbage")).toBe(false)
  })

  it("drops a name sent twice with different values rather than guessing", () => {
    const cookies = parseCookies(
      "auth-ts.refresh=mine; a=1; auth-ts.refresh=theirs"
    )
    expect(cookies.has("auth-ts.refresh")).toBe(false)
    expect(cookies.get("a")).toBe("1")

    expect(parseCookies("s=one; s=two; s=one").has("s")).toBe(false)
  })

  it("keeps a name repeated with the same value, which is unambiguous", () => {
    expect(parseCookies("s=same; s=same").get("s")).toBe("same")
    expect(parseCookies("s=a%20b; s=a b").get("s")).toBe("a b")
  })

  it("reads a named cookie off Headers regardless of header case", () => {
    const headers = new Headers({ Cookie: "auth-ts.refresh=abc" })
    expect(readCookie(headers, "auth-ts.refresh")).toBe("abc")
    expect(readCookie(headers, "missing")).toBeUndefined()
  })
})

describe("requestCookies", () => {
  it("parses once per Headers object and answers the same map", () => {
    const headers = new Headers({ cookie: "a=1; b=2" })

    const first = requestCookies(headers)
    expect(first.get("a")).toBe("1")
    expect(requestCookies(headers)).toBe(first)
  })

  it("re-parses when the header changes under it", () => {
    const headers = new Headers({ cookie: "a=1" })
    expect(requestCookies(headers).get("a")).toBe("1")

    headers.set("cookie", "a=2")
    expect(requestCookies(headers).get("a")).toBe("2")

    headers.delete("cookie")
    expect(requestCookies(headers).size).toBe(0)
  })
})

describe("serializeCookie", () => {
  it("always sets HttpOnly, SameSite=Lax, Secure, and the path", () => {
    const setCookie = serializeCookie({
      name: "auth-ts.refresh",
      value: "token",
      path: "/api/auth",
      maxAge: "30d"
    })
    expect(setCookie).toContain("HttpOnly")
    expect(setCookie).toContain("SameSite=Lax")
    expect(setCookie).toContain("Secure")
    expect(setCookie).toContain("Path=/api/auth")
    expect(setCookie).toContain("Max-Age=2592000")
  })

  it("never emits a Domain attribute, keeping the cookie host-only", () => {
    const setCookie = serializeCookie({
      name: "auth-ts.refresh",
      value: "token",
      path: "/"
    })
    expect(setCookie.toLowerCase()).not.toContain("domain")
  })

  it("prefixes the name with __Host- only where the browser accepts it", () => {
    const at = (path: string, secure?: boolean) =>
      serializeCookie({ name: "auth-ts.refresh", value: "v", path, secure })

    expect(at("/")).toMatch(/^__Host-auth-ts\.refresh=/)
    expect(at("/", false)).toMatch(/^auth-ts\.refresh=/)
    expect(at("/api/auth")).toMatch(/^auth-ts\.refresh=/)
    expect(clearCookie("auth-ts.refresh", "/")).toMatch(
      /^__Host-auth-ts\.refresh=;/
    )
    expect(clearCookie("auth-ts.refresh", "/", false)).toMatch(
      /^auth-ts\.refresh=;/
    )
  })

  it("omits Max-Age when no lifetime is given", () => {
    expect(serializeCookie({ name: "s", value: "v", path: "/" })).not.toContain(
      "Max-Age"
    )
  })

  it("drops Secure only when explicitly relaxed for localhost", () => {
    const setCookie = serializeCookie({
      name: "s",
      value: "v",
      path: "/",
      secure: false
    })
    expect(setCookie).not.toContain("Secure")
    expect(setCookie).toContain("HttpOnly")
  })
})

describe("activeCookie", () => {
  const internals = (secureCookies = true, ttl = "10d") =>
    ({
      secureCookies,
      config: {
        session: { ttl },
        cookie: { name: "auth-ts.refresh", path: "/" }
      }
    }) as never

  it("holds the token under the plain cookie name, as private as the session cookies", () => {
    expect(activeCookie(internals(), "s1.secret")).toBe(
      "__Host-auth-ts.refresh=s1.secret; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=34560000"
    )
  })

  it("lasts as long as a session that outlasts 400 days", () => {
    expect(activeCookie(internals(true, "2y"), "s1.secret")).toContain(
      "Max-Age=63115200"
    )
  })

  it("drops Secure and the prefix on plain-HTTP localhost", () => {
    expect(activeCookie(internals(false), "s1.secret")).toBe(
      "auth-ts.refresh=s1.secret; Path=/; HttpOnly; SameSite=Lax; Max-Age=34560000"
    )
  })

  it("clears on the same scope it was set with", () => {
    expect(activeCookie(internals())).toBe(
      "__Host-auth-ts.refresh=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0"
    )
  })
})

describe("readActiveCookie", () => {
  const read = (secureCookies: boolean, cookie: string) =>
    readActiveCookie(
      {
        config: { cookie: { name: "auth-ts.refresh", path: "/" } },
        secureCookies
      } as never,
      new Headers({ cookie })
    )

  it("reads the __Host- name over a plain one", () => {
    expect(
      read(true, "auth-ts.refresh=s1.planted; __Host-auth-ts.refresh=s2.real")
    ).toEqual({ sessionId: "s2", token: "s2.real" })
  })

  it("ignores a plain name where the server writes __Host- ones", () => {
    expect(read(true, "auth-ts.refresh=s1.planted")).toBeUndefined()
  })

  it("reads the plain name on plain-HTTP localhost", () => {
    expect(read(false, "auth-ts.refresh=s1.secret")).toEqual({
      sessionId: "s1",
      token: "s1.secret"
    })
  })

  it.each([
    ["has no session id", "__Host-auth-ts.refresh=secret"],
    ["is empty", "__Host-auth-ts.refresh="],
    [
      "is only a session's own cookie",
      "__Host-auth-ts.refresh.ada.s1=s1.secret"
    ]
  ])("finds none when the cookie %s", (_, cookie) => {
    expect(read(true, cookie)).toBeUndefined()
  })
})

describe("clearCookie", () => {
  it("expires immediately on the same path it was set with", () => {
    const setCookie = clearCookie("auth-ts.refresh", "/api/auth")
    expect(setCookie).toContain("Max-Age=0")
    expect(setCookie).toContain("Path=/api/auth")
    expect(setCookie).toContain("HttpOnly")
  })
})

describe("shouldUseSecureCookies", () => {
  it("is true for https anywhere", () => {
    expect(shouldUseSecureCookies("https://example.com/api/auth/token")).toBe(
      true
    )
    expect(shouldUseSecureCookies("https://localhost:3000/x")).toBe(true)
  })

  it("is relaxed only for plain-http loopback", () => {
    expect(shouldUseSecureCookies("http://localhost:3000/x")).toBe(false)
    expect(shouldUseSecureCookies("http://127.0.0.1:3000/x")).toBe(false)
    expect(shouldUseSecureCookies("http://example.com/x")).toBe(true)
  })

  it("assumes secure with no URL to inspect", () => {
    expect(shouldUseSecureCookies()).toBe(true)
    expect(shouldUseSecureCookies(undefined)).toBe(true)
  })
})

describe("readRefreshCookies", () => {
  const read = (path: string, secureCookies: boolean, cookie: string) =>
    readRefreshCookies(
      {
        config: { cookie: { name: "auth-ts.refresh", path } },
        secureCookies
      } as never,
      new Headers({ cookie })
    )
  const both =
    "auth-ts.refresh.ada.s1=s1.planted; __Host-auth-ts.refresh.ada.s1=s1.real; auth-ts.refresh.grace.s2=s2.planted"

  it("ignores plain names where the server writes __Host- ones", async () => {
    expect(await read("/", true, both)).toEqual([
      { userId: "ada", sessionId: "s1", token: "s1.real" }
    ])
  })

  it("reads plain names on plain-HTTP localhost, where the server writes them", async () => {
    expect(await read("/", false, both)).toEqual([
      { userId: "ada", sessionId: "s1", token: "s1.real" },
      { userId: "grace", sessionId: "s2", token: "s2.planted" }
    ])
  })

  it("reads plain names under a narrowed path, which cannot carry __Host-", async () => {
    expect(await read("/api/auth", true, both)).toContainEqual({
      userId: "grace",
      sessionId: "s2",
      token: "s2.planted"
    })
  })

  it("puts the active session's cookie first", async () => {
    expect(
      (
        await read(
          "/",
          true,
          "__Host-auth-ts.refresh.ada.s1=s1.one; __Host-auth-ts.refresh.grace.s2=s2.two; __Host-auth-ts.refresh=s2.two"
        )
      ).map(({ userId }) => userId)
    ).toEqual(["grace", "ada"])
  })

  it("keeps every session a user holds a cookie for", async () => {
    expect(
      await read(
        "/",
        true,
        "__Host-auth-ts.refresh.ada.s1=s1.one; __Host-auth-ts.refresh.ada.s2=s2.two"
      )
    ).toEqual([
      { userId: "ada", sessionId: "s1", token: "s1.one" },
      { userId: "ada", sessionId: "s2", token: "s2.two" }
    ])
  })

  it.each([
    ["names another session than its token", "ada.s1=s2.secret"],
    ["carries a token with no id", "ada.s1=secret"],
    ["carries a token with no secret part", "ada.s1=s1x"],
    ["carries a token for a longer id", "ada.s1=s1.x.secret"],
    ["names no session", "ada=s1.secret"],
    ["names no user", ".s1=s1.secret"],
    ["has a third segment", "ada.s1.extra=s1.secret"],
    ["is empty", "ada.s1="]
  ])("ignores a cookie that %s", async (_, cookie) => {
    expect(await read("/", true, `__Host-auth-ts.refresh.${cookie}`)).toEqual(
      []
    )
  })
})

describe("ids inside a cookie name", () => {
  // Ids need not be UUIDs.
  const config = {
    cookie: { name: "auth-ts.refresh", path: "/api/auth" }
  } as Parameters<typeof refreshCookieName>[0]
  it.each([
    ["dots", "ada.lovelace@example.com", "2026.session.1"],
    ["percent signs", "100%", "%2E%25"],
    ["cookie separators", "a;b=c d", "x=y; (z),'!*"],
    ["both at once", "a.b;c%2E", "d.e=f%"]
  ])("round-trip with %s", async (_, userId, sessionId) => {
    const token = `${encodeURIComponent(sessionId)}.secret`
    const name = refreshCookieName(config, { userId, sessionId })
    expect(name).toMatch(/^auth-ts\.refresh\.[^.;=, ()]+\.[^.;=, ()]+$/)

    const headers = new Headers({
      cookie: serializeCookie({ name, value: token, path: "/api/auth" }).split(
        ";"
      )[0] as string
    })

    expect(await readRefreshCookies({ config } as never, headers)).toEqual([
      { userId, sessionId, token }
    ])
  })
})
