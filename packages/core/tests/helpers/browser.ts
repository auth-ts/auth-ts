import { expect, vi } from "vitest"
import { createAuthClient } from "../../src/client/core/create-auth-client"
import type { AuthOptions } from "../../src/core/auth-options"
import { readHints, winningHint } from "../../src/shared/hint-cookie"
import { createTestServer } from "./create-test-server"
import { refreshCookieUser } from "./request"
import { required } from "./required"

export const APP_ORIGIN = "https://app.example.com"
const DAY = 24 * 60 * 60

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
export const MULTI_USER = DEPLOYMENTS.slice(1).map(
  ([label, options, auth]): Deployment => [
    label,
    { ...options, multiUser: true },
    auth
  ]
)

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
    const omit = init?.credentials === "omit"
    if (!omit) headers.set("cookie", cookieHeader(auth))
    const incoming = new Request(input as string, { ...init, headers })
    const path = new URL(incoming.url).pathname.replace("/api/auth", "")
    asked.push(path)
    const response = await server.rawHandler(incoming)
    const hold = held.find((entry) => entry.path === path && !entry.reached)
    if (hold) {
      hold.reached = true
      await hold.gate
    }
    if (!omit)
      for (const setCookie of response.headers.getSetCookie())
        write(setCookie, auth)

    return response
  })
  const tab = () => createAuthClient({ baseURL: auth })

  return {
    server,
    asked,
    tab,
    scriptWritten,
    hint: () => winningHint(readHints(globalThis.document.cookie)),
    hints: () => readHints(cookieHeader(auth)),
    hintedUser: () => winningHint(readHints(cookieHeader(auth)))?.userId,
    receive: (setCookie: string, from = auth) => write(setCookie, from),
    refreshCookies: () =>
      visible(auth)
        .filter(({ name }) =>
          name.replace(/^__Host-/, "").startsWith("auth-ts.refresh.")
        )
        .map(({ name }) => refreshCookieUser(name)),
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
    async visit(url: string) {
      const response = await server.rawHandler(
        new Request(url, {
          headers: {
            cookie: cookieHeader(new URL(url).origin),
            "sec-fetch-site": "cross-site"
          }
        })
      )
      for (const setCookie of response.headers.getSetCookie())
        write(setCookie, new URL(url).origin)

      return response
    },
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
        answered: () => vi.waitFor(() => expect(entry.reached).toBe(true)),
        release
      }
    }
  }
}
