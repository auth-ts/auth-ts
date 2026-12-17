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
  activeHint,
  hintCookie,
  readRefreshCookies,
  refreshCookieName
} from "../../src/session/session-cookies"
import { hintValue, readHints, winningHint } from "../../src/shared/hint-cookie"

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
    // A tossed cookie from a sibling subdomain arrives beside the real one, and
    // the header says nothing about which is which.
    const cookies = parseCookies(
      "auth-ts.refresh=mine; a=1; auth-ts.refresh=theirs"
    )
    expect(cookies.has("auth-ts.refresh")).toBe(false)
    expect(cookies.get("a")).toBe("1")

    // Three copies, and the name stays gone — a later copy cannot resurrect it.
    expect(parseCookies("s=one; s=two; s=one").has("s")).toBe(false)
  })

  it("keeps a name repeated with the same value, which is unambiguous", () => {
    expect(parseCookies("s=same; s=same").get("s")).toBe("same")
    // Equality is on the decoded value, since that is what the caller reads.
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

describe("hintCookie", () => {
  const internals = (secureCookies = true, hintDomain?: string) =>
    ({
      secureCookies,
      config: { session: { ttl: "10d" }, cookie: { hintDomain } }
    }) as never

  it("is readable by script and rooted at the site, unlike every other cookie here", () => {
    expect(hintCookie(internals(), "auth-ts.hint.7", "out")).toBe(
      // Not cookie.path: document.cookie only exposes cookies covering the page.
      "auth-ts.hint.7=out; Path=/; SameSite=Lax; Secure; Max-Age=34560000"
    )
  })

  it("lasts as long as a session that outlasts 400 days", () => {
    expect(
      hintCookie(
        {
          secureCookies: true,
          config: { session: { ttl: "2y" }, cookie: {} }
        } as never,
        "auth-ts.hint.7",
        "out"
      )
    ).toContain("Max-Age=63115200")
  })

  it("carries a Domain only when one is configured", () => {
    expect(
      hintCookie(internals(), "auth-ts.hint.7", "out").toLowerCase()
    ).not.toContain("domain")
    expect(
      hintCookie(internals(true, "example.com"), "auth-ts.hint.7", "out")
    ).toContain("Domain=example.com")
  })

  it("drops Secure alongside the cookie it shadows", () => {
    expect(hintCookie(internals(false), "auth-ts.hint.7", "out")).not.toContain(
      "Secure"
    )
  })

  it("expires one name on the same scope it was set with", () => {
    expect(hintCookie(internals(true, "example.com"), "auth-ts.hint.7")).toBe(
      "auth-ts.hint.7=; Path=/; SameSite=Lax; Secure; Domain=example.com; Max-Age=0"
    )
  })
})

describe("readHints", () => {
  const winner = (cookies: string) => winningHint(readHints(cookies))

  it("goes by the greatest stamp, compared as a number", () => {
    expect(
      winner(
        "auth-ts.hint.9=user.grace; theme=dark; auth-ts.hint.10=user.ada; auth-ts.hint.8=out"
      )
    ).toEqual({
      name: "auth-ts.hint.10",
      stamp: 10,
      value: "user.ada",
      userId: "ada"
    })
    expect(winner("auth-ts.hint.10=out; auth-ts.hint.9=user.ada")).toEqual({
      name: "auth-ts.hint.10",
      stamp: 10,
      value: "out"
    })
  })

  it("has no winner when one stamp carries two values", () => {
    expect(winner("auth-ts.hint.5=user.ada; auth-ts.hint.5=out")).toBeNull()
    expect(
      winner("auth-ts.hint.5=user.ada; auth-ts.hint.5=out; auth-ts.hint.4=out")
    ).toBeNull()
    expect(
      winner("auth-ts.hint.5=user.ada; auth-ts.hint.5=user.ada")?.userId
    ).toBe("ada")
    expect(
      winner("auth-ts.hint.6=out; auth-ts.hint.5=user.ada; auth-ts.hint.5=out")
        ?.stamp
    ).toBe(6)
  })

  it("finds none in a header without one", () => {
    expect(winner("theme=dark")).toBeUndefined()
    expect(winner("")).toBeUndefined()
    expect(readHints(null)).toEqual([])
    expect(readHints(undefined)).toEqual([])
  })

  it.each([
    ["no stamp", "auth-ts.hint=user.ada"],
    ["an empty stamp", "auth-ts.hint.=user.ada"],
    ["a leading zero", "auth-ts.hint.07=user.ada"],
    ["a sign", "auth-ts.hint.-7=user.ada"],
    ["a fraction", "auth-ts.hint.7.5=user.ada"],
    ["an exponent", "auth-ts.hint.1e3=user.ada"],
    ["letters", "auth-ts.hint.abc=user.ada"],
    ["hex", "auth-ts.hint.0x10=user.ada"],
    ["seventeen digits", "auth-ts.hint.10000000000000000=user.ada"],
    [
      "a stamp past the largest safe integer",
      "auth-ts.hint.9007199254740992=user.ada"
    ],
    ["thousands of digits", `auth-ts.hint.${"9".repeat(4000)}=user.ada`],
    ["a prefix on the name", "__Host-auth-ts.hint.7=user.ada"],
    ["a longer name", "auth-ts.hinted.7=user.ada"],
    ["a bare id", "auth-ts.hint.7=ada"],
    ["an empty value", "auth-ts.hint.7="],
    ["the marker in other case", "auth-ts.hint.7=OUT"],
    ["broken percent-encoding", "auth-ts.hint.7=user.%E0%A4%A"]
  ])("ignores a hint with %s", (_, cookie) => {
    expect(readHints(cookie)).toEqual([])
    expect(
      winner(`auth-ts.hint.3=user.grace; ${cookie}; auth-ts.hint.2=out`)?.userId
    ).toBe("grace")
  })

  it("accepts zero and the largest safe integer", () => {
    expect(
      readHints("auth-ts.hint.0=out; auth-ts.hint.9007199254740991=out").map(
        ({ stamp }) => stamp
      )
    ).toEqual([Number.MAX_SAFE_INTEGER, 0])
  })

  it.each([
    ["the marker itself", "out"],
    ["the empty string", ""],
    ["the user prefix", "user."],
    ["dots", "ada.lovelace@example.com"],
    ["percent signs", "100%25%"],
    ["cookie separators", "a;b=c d, e"],
    ["another hint", "x; auth-ts.hint.99=out"],
    ["quotes and slashes", `"a\\b'`],
    ["text outside ASCII", "ädá-日本"]
  ])("round-trips a user id that is %s", (_, userId) => {
    const value = hintValue(userId)
    expect(value).toMatch(/^user\.[^\s;,="\\]*$/)

    expect(readHints(`auth-ts.hint.7=${value}; auth-ts.hint.6=out`)).toEqual([
      { name: "auth-ts.hint.7", stamp: 7, value, userId },
      { name: "auth-ts.hint.6", stamp: 6, value: "out" }
    ])
  })

  it("writes nobody as a value no user id encodes to", () => {
    expect(hintValue()).toBe("out")
    expect(hintValue("out")).toBe("user.out")
  })
})

describe("activeHint", () => {
  const internals = {
    secureCookies: true,
    config: { session: { ttl: "10d" }, cookie: {} }
  } as never
  const write = (cookie: string, userId?: string) =>
    activeHint(internals, new Headers({ cookie }), userId).map(
      (setCookie) => setCookie.split(";")[0]
    )

  it("stamps the clock when nothing newer was presented", () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(1_800_000_000_000)

    expect(write("theme=dark", "ada")).toEqual([
      "auth-ts.hint.1800000000000=user.ada"
    ])
    expect(activeHint(internals, undefined)).toEqual([
      "auth-ts.hint.1800000000000=out; Path=/; SameSite=Lax; Secure; Max-Age=34560000"
    ])
  })

  it("clears every presented hint by its exact name", () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(1_800_000_000_000)

    expect(
      write(
        "auth-ts.hint.5=user.grace; auth-ts.hint.1700000000000=out; auth-ts.hint.5=out; auth-ts.hint.07=user.x",
        "ada"
      )
    ).toEqual([
      "auth-ts.hint.1700000000000=",
      "auth-ts.hint.5=",
      "auth-ts.hint.1800000000000=user.ada"
    ])
  })

  it("goes one past a presented stamp that is ahead of the clock", () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(1_800_000_000_000)

    expect(write("auth-ts.hint.1800000000000=user.grace", "ada")).toEqual([
      "auth-ts.hint.1800000000000=",
      "auth-ts.hint.1800000000001=user.ada"
    ])
    expect(write("auth-ts.hint.4000000000000000=user.grace", "ada")).toEqual([
      "auth-ts.hint.4000000000000000=",
      "auth-ts.hint.4000000000000001=user.ada"
    ])
  })

  it("rewrites the last name there is rather than pass it", () => {
    expect(write("auth-ts.hint.9007199254740991=user.grace", "ada")).toEqual([
      "auth-ts.hint.9007199254740991=user.ada"
    ])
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

  it("ignores plain names where the server writes __Host- ones", () => {
    // A sibling subdomain can set the plain name; only this host can set __Host-.
    expect(read("/", true, both)).toEqual([
      { userId: "ada", sessionId: "s1", token: "s1.real" }
    ])
  })

  it("reads plain names on plain-HTTP localhost, where the server writes them", () => {
    expect(read("/", false, both)).toEqual([
      { userId: "ada", sessionId: "s1", token: "s1.real" },
      { userId: "grace", sessionId: "s2", token: "s2.planted" }
    ])
  })

  it("reads plain names under a narrowed path, which cannot carry __Host-", () => {
    expect(read("/api/auth", true, both)).toContainEqual({
      userId: "grace",
      sessionId: "s2",
      token: "s2.planted"
    })
  })

  it("keeps every session a user holds a cookie for", () => {
    expect(
      read(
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
  ])("ignores a cookie that %s", (_, cookie) => {
    expect(read("/", true, `__Host-auth-ts.refresh.${cookie}`)).toEqual([])
  })
})

describe("ids inside a cookie name", () => {
  // `generateId` is the consumer's, so an id is not guaranteed to be a UUID.
  const config = {
    cookie: { name: "auth-ts.refresh", path: "/api/auth" }
  } as Parameters<typeof refreshCookieName>[0]
  it.each([
    ["dots", "ada.lovelace@example.com", "2026.session.1"],
    ["percent signs", "100%", "%2E%25"],
    ["cookie separators", "a;b=c d", "x=y; (z),'!*"],
    ["both at once", "a.b;c%2E", "d.e=f%"]
  ])("round-trip with %s", (_, userId, sessionId) => {
    const token = `${sessionId}.secret`
    const name = refreshCookieName(config, { userId, sessionId })
    expect(name).toMatch(/^auth-ts\.refresh\.[^.;=, ()]+\.[^.;=, ()]+$/)

    const headers = new Headers({
      cookie: serializeCookie({ name, value: token, path: "/api/auth" }).split(
        ";"
      )[0] as string
    })

    expect(readRefreshCookies({ config } as never, headers)).toEqual([
      { userId, sessionId, token }
    ])
  })
})
