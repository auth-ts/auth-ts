import { describe, expect, it } from "vitest"
import {
  parseCookies,
  readCookie,
  requestCookies
} from "../../src/lib/parse-cookies"
import {
  clearCookie,
  clearHintCookie,
  serializeCookie,
  serializeHintCookie,
  shouldUseSecureCookies
} from "../../src/lib/serialize-cookie"
import {
  activeHint,
  readRefreshCookies,
  refreshCookieName
} from "../../src/session/session-cookies"
import { hintedUser } from "../../src/shared/hint-cookie"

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

describe("serializeHintCookie", () => {
  it("is readable by script and rooted at the site, unlike every other cookie here", () => {
    const setCookie = serializeHintCookie({ value: "in", maxAge: "30d" })

    expect(setCookie).toContain("auth-ts.hint=in")
    expect(setCookie).not.toContain("HttpOnly")
    // Not cookie.path: document.cookie only exposes cookies covering the page.
    expect(setCookie).toContain("Path=/")
    expect(setCookie).toContain("SameSite=Lax")
    expect(setCookie).toContain("Secure")
    expect(setCookie).toContain("Max-Age=2592000")
  })

  it("carries a Domain only when one is given", () => {
    expect(
      serializeHintCookie({ value: "out", maxAge: "30d" }).toLowerCase()
    ).not.toContain("domain")
    expect(
      serializeHintCookie({
        value: "out",
        maxAge: "30d",
        domain: "example.com"
      })
    ).toContain("Domain=example.com")
  })

  it("drops Secure alongside the cookie it shadows", () => {
    expect(
      serializeHintCookie({ value: "in", maxAge: "30d", secure: false })
    ).not.toContain("Secure")
  })
})

describe("clearHintCookie", () => {
  it("expires on the same scope it was set with", () => {
    const setCookie = clearHintCookie({ domain: "example.com" })

    expect(setCookie).toContain("Max-Age=0")
    expect(setCookie).toContain("Path=/")
    expect(setCookie).toContain("Domain=example.com")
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
  const read = (path: string, secureCookies: boolean) =>
    readRefreshCookies(
      {
        config: { cookie: { name: "auth-ts.refresh", path } },
        secureCookies
      } as never,
      new Headers({
        cookie:
          "auth-ts.refresh.ada=planted; __Host-auth-ts.refresh.ada=real; auth-ts.refresh.grace=planted"
      })
    )

  it("ignores plain names where the server writes __Host- ones", () => {
    // A sibling subdomain can set the plain name; only this host can set __Host-.
    const tokens = read("/", true)

    expect(tokens.get("ada")).toBe("real")
    expect(tokens.has("grace")).toBe(false)
  })

  it("reads plain names on plain-HTTP localhost, where the server writes them", () => {
    const tokens = read("/", false)

    expect(tokens.get("ada")).toBe("real")
    expect(tokens.get("grace")).toBe("planted")
  })

  it("reads plain names under a narrowed path, which cannot carry __Host-", () => {
    expect(read("/api/auth", true).get("grace")).toBe("planted")
  })
})

describe("a user id inside a cookie", () => {
  // `generateId` is the consumer's, so an id is not guaranteed to be a UUID.
  const hostile = "a;b=c d"
  const config = {
    cookie: { name: "auth-ts.refresh", path: "/api/auth" }
  } as Parameters<typeof refreshCookieName>[0]

  it("survives a name a raw id would have broken", () => {
    const name = refreshCookieName(config, hostile)
    expect(name).toBe("auth-ts.refresh.a%3Bb%3Dc%20d")

    const headers = new Headers({
      cookie: serializeCookie({
        name,
        value: "the-token",
        path: "/api/auth"
      }).split(";")[0] as string
    })

    expect(readRefreshCookies({ config } as never, headers).get(hostile)).toBe(
      "the-token"
    )
  })

  it("encodes the hint, which carries the same id as a value", () => {
    const hint = serializeHintCookie({ value: hostile, maxAge: "1h" })
    expect(hint.startsWith("auth-ts.hint=a%3Bb%3Dc%20d;")).toBe(true)
    expect(
      readCookie(
        new Headers({ cookie: hint.split(";")[0] as string }),
        "auth-ts.hint"
      )
    ).toBe(hostile)
  })

  it("is read back from a stamped hint, dots and all", () => {
    const internals = { config: { session: { ttl: "30d" }, cookie: {} } }
    const written = (userId: string) =>
      readCookie(
        new Headers({
          cookie: activeHint(internals as never, userId).split(";")[0] as string
        }),
        "auth-ts.hint"
      )

    expect(hintedUser(written("ada.lovelace@example.com"))).toBe(
      "ada.lovelace@example.com"
    )
    expect(hintedUser(written(hostile))).toBe(hostile)
    expect(written("ada")).not.toBe(written("ada"))
    expect(written("out")).not.toBe("out")
  })

  it("names nobody without a stamp", () => {
    expect(hintedUser("out")).toBeUndefined()
    expect(hintedUser("ada")).toBeUndefined()
    expect(hintedUser(".stamp")).toBeUndefined()
    expect(hintedUser(undefined)).toBeUndefined()
  })
})
