import { expect, vi } from "vitest"
import { createAuthClient } from "../../src/client/core/create-auth-client"
import type { AuthOptions } from "../../src/core/auth-options"
import {
  HINT_COOKIE_NAME,
  readHints,
  winningHint
} from "../../src/shared/hint-cookie"
import { createTestServer } from "./create-test-server"
import { refreshCookieUser } from "./request"
import { required } from "./required"

export const APP_ORIGIN = "https://app.example.com"
const DAY = 24 * 60 * 60

/** A deployment: its label, server options and auth origin. */
export type Deployment = [string, Partial<AuthOptions>, string]

const split = { trustedOrigins: [APP_ORIGIN] }
export const SAME_ORIGIN: Deployment[] = [
  ["on one origin", {}, APP_ORIGIN],
  ["on one origin with multiUser", { multiUser: true }, APP_ORIGIN]
]
export const OTHER_ORIGIN: Deployment[] = [
  ["on another origin", split, "https://auth.example.com"],
  [
    "on another origin with cookie.hintDomain",
    { ...split, cookie: { hintDomain: "example.com" } },
    "https://auth.example.com"
  ]
]
export const DEPLOYMENTS = [...SAME_ORIGIN, ...OTHER_ORIGIN]
/** The three origins' layouts, each with `multiUser`. */
export const MULTI_USER = DEPLOYMENTS.slice(1).map(
  ([label, options, auth]): Deployment => [
    label,
    { ...options, multiUser: true },
    auth
  ]
)

/**
 * A browser on the app's origin, talking to a real server.
 *
 * Its jar honours `Max-Age`, `Domain` and `HttpOnly`. A held response reaches
 * the jar only when released, so responses can be applied out of order.
 * `capScriptCookies` keeps a cookie a script wrote for seven days at most.
 */
export async function openBrowser(
  options: Partial<AuthOptions> = {},
  auth = APP_ORIGIN,
  { capScriptCookies = false } = {}
) {
  const server = await createTestServer(options)
  const jar = new Map<
    string,
    {
      name: string
      value: string
      httpOnly: boolean
      host?: string
      expiresAt: number
    }
  >()
  const scriptWritten: string[] = []
  const write = (setCookie: string, from: string, byScript = false) => {
    const [pair = "", ...rest] = setCookie.split(";")
    const attributes = rest.join(";")
    const name = pair.slice(0, pair.indexOf("=")).trim()
    const domain = /Domain=([^;]+)/i.exec(attributes)?.[1]
    const maxAge = /Max-Age=(\d+)/i.exec(attributes)?.[1]
    const key = `${name} ${domain ?? from}`
    if (maxAge === "0") return void jar.delete(key)

    if (byScript) scriptWritten.push(name)
    const seconds = maxAge === undefined ? Number.POSITIVE_INFINITY : +maxAge
    jar.set(key, {
      name,
      value: pair.slice(pair.indexOf("=") + 1).trim(),
      httpOnly: /HttpOnly/i.test(attributes),
      ...(domain ? {} : { host: from }),
      expiresAt:
        Date.now() +
        (byScript && capScriptCookies ? Math.min(seconds, 7 * DAY) : seconds) *
          1000
    })
  }
  const visible = (to: string) =>
    [...jar.values()].filter(
      ({ host, expiresAt }) =>
        expiresAt > Date.now() && (host === undefined || host === to)
    )
  const cookieHeader = (to: string) =>
    visible(to)
      .map((cookie) => `${cookie.name}=${cookie.value}`)
      .join("; ")
  vi.stubGlobal("location", { origin: APP_ORIGIN, href: `${APP_ORIGIN}/` })
  vi.stubGlobal("document", {
    get cookie() {
      return visible(APP_ORIGIN)
        .filter((cookie) => !cookie.httpOnly)
        .map((cookie) => `${cookie.name}=${cookie.value}`)
        .join("; ")
    },
    set cookie(value: string) {
      write(value, APP_ORIGIN, true)
    }
  })
  const asked: string[] = []
  const held: Array<{ path: string; gate: Promise<void>; reached: boolean }> =
    []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const headers = new Headers(init?.headers)
    headers.set(
      "sec-fetch-site",
      auth === APP_ORIGIN ? "same-origin" : "same-site"
    )
    headers.set("origin", APP_ORIGIN)
    headers.set("cookie", cookieHeader(auth))
    const incoming = new Request(input as string, { ...init, headers })
    const path = new URL(incoming.url).pathname.replace("/api/auth", "")
    asked.push(path)
    const response = await server.auth.handler(incoming)
    const hold = held.find((entry) => entry.path === path && !entry.reached)
    if (hold) {
      hold.reached = true
      await hold.gate
    }
    for (const setCookie of response.headers.getSetCookie())
      write(setCookie, auth)

    return response
  })
  const tab = () => createAuthClient({ baseURL: auth })

  return {
    server,
    asked,
    tab,
    /** Names of the cookies a script wrote, deletes aside. */
    scriptWritten,
    /** The hint a page on the app's origin goes by. */
    hint: () => winningHint(readHints(globalThis.document.cookie)),
    /** Every hint cookie the auth server would be sent. */
    hints: () => readHints(cookieHeader(auth)),
    /** The user the auth server would take as active. */
    hintedUser: () => winningHint(readHints(cookieHeader(auth)))?.userId,
    /** Stores a cookie as if `from` had set it. */
    receive: (setCookie: string, from = auth) => write(setCookie, from),
    /** The user of each refresh cookie the auth server would be sent. */
    refreshCookies: () =>
      visible(auth)
        .filter(({ name }) => !name.startsWith(HINT_COOKIE_NAME))
        .map(({ name }) => refreshCookieUser(name)),
    /** A page request to the app, answered by its own server. */
    async navigate(page: (request: Request) => Promise<Response>) {
      const response = await page(
        new Request(`${APP_ORIGIN}/`, {
          headers: { cookie: cookieHeader(APP_ORIGIN) }
        })
      )
      for (const setCookie of response.headers.getSetCookie())
        write(setCookie, APP_ORIGIN)

      return response
    },
    /** Whoever a fresh page load finds signed in. */
    async load() {
      const page = tab()
      const token = await page.getToken()
      return token ? page.decodeToken(token)?.claims : null
    },
    async signIn(emailAddress: string, client = tab()) {
      await client.sendSignInCode({ emailAddress })
      return client.signInWithCode({
        code: required(server.sentCodes.at(-1), "code").code
      })
    },
    /** Holds the next response for `path` until the returned function runs. */
    hold(path: string) {
      let release = () => {}
      const entry = {
        path,
        reached: false,
        gate: new Promise<void>((resolve) => {
          release = resolve
        })
      }
      held.push(entry)

      return {
        /** Resolves once the server has answered. */
        answered: () => vi.waitFor(() => expect(entry.reached).toBe(true)),
        release
      }
    }
  }
}
