import { afterEach, describe, expect, it, vi } from "vitest"
import { openBrowser } from "../helpers/browser"
import { createTestServer } from "../helpers/create-test-server"
import { signInAgain, signInWithCode } from "../helpers/flows"
import {
  mintToken,
  REFRESH_COOKIE,
  readRefreshCookie,
  readSetCookies,
  refreshCookie,
  refreshCookieFor,
  request,
  sessionIdOf
} from "../helpers/request"

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const TRANSPORTS = ["cookie", "bearer"] as const
const SCOPES = ["local", "global"] as const

async function twoDevices() {
  const server = await createTestServer()
  const first = await signInWithCode(server)
  const second = await signInAgain(server, "ada@example.com")

  return { server, first, second }
}

function signOutRequest(
  transport: (typeof TRANSPORTS)[number],
  device: { token: string; refreshToken: string; user: { id: string } },
  body?: object
) {
  return request("POST", "/api/auth/sign-out", {
    token: device.token,
    ...(body ? { body } : {}),
    ...(transport === "cookie"
      ? { cookies: refreshCookieFor(device.refreshToken, device.user.id) }
      : { headers: { "x-auth-transport": "bearer" } })
  })
}

describe("sign-out", () => {
  for (const transport of TRANSPORTS) {
    for (const scope of SCOPES) {
      it(`signs out at ${scope} scope over the ${transport} transport`, async () => {
        const { server, first, second } = await twoDevices()

        const response = await server.auth.handler(
          signOutRequest(transport, first, { scope })
        )

        expect(response.status).toBe(204)
        expect(server.db.sessions().map(({ id }) => id)).toEqual(
          scope === "local" ? [sessionIdOf(second.refreshToken)] : []
        )
        const cleared = readSetCookies(response).get(
          refreshCookie(first.user.id, first.refreshToken)
        )
        if (transport === "cookie")
          expect(cleared?.attributes).toContain("Max-Age=0")
        else expect(cleared).toBeUndefined()
      })

      it(`refuses a revoked session at ${scope} scope over the ${transport} transport`, async () => {
        const { server, first, second } = await twoDevices()
        await server.auth.handler(signOutRequest(transport, first))

        const response = await server.auth.handler(
          signOutRequest(transport, first, { scope })
        )

        expect(response.status).toBe(401)
        expect(((await response.json()) as { code: string }).code).toBe(
          "unauthenticated"
        )
        expect(server.db.sessions().map(({ id }) => id)).toEqual([
          sessionIdOf(second.refreshToken)
        ])
        const cleared = readSetCookies(response).get(
          refreshCookie(first.user.id, first.refreshToken)
        )
        if (transport === "cookie")
          expect(cleared?.attributes).toContain("Max-Age=0")
        else expect(cleared).toBeUndefined()
      })
    }
  }

  it("refuses a revoked session in-process", async () => {
    const { server, first, second } = await twoDevices()
    await server.auth.signOut({ token: first.token })

    await expect(
      server.auth.signOut({ token: first.token, scope: "global" })
    ).rejects.toMatchObject({ code: "unauthenticated" })
    expect(server.db.sessions().map(({ id }) => id)).toEqual([
      sessionIdOf(second.refreshToken)
    ])
  })

  it("refuses an expired session", async () => {
    const { server, first, second } = await twoDevices()
    await server.db.update({
      table: "sessions",
      where: { id: { eq: sessionIdOf(first.refreshToken) } },
      values: {
        createdAt: new Date(Date.now() - 366 * 86_400_000),
        updatedAt: new Date(Date.now() - 366 * 86_400_000)
      }
    })

    const response = await server.auth.handler(
      signOutRequest("cookie", first, { scope: "global" })
    )

    expect(response.status).toBe(401)
    expect(server.db.sessions().map(({ id }) => id)).toContain(
      sessionIdOf(second.refreshToken)
    )
  })

  it("keeps the live session's cookies when a replaced session signs out", async () => {
    const server = await createTestServer()
    const elsewhere = await signInWithCode(server)
    const first = await signInWithCode(server)
    await server.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )
    const replaced = await server.auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: { code: server.sentCodes.at(-1)?.code },
        cookies: {
          ...refreshCookieFor(first.refreshToken, first.user.id),
          [REFRESH_COOKIE]: first.refreshToken
        }
      })
    )
    const live = readRefreshCookie(replaced)?.value ?? ""
    const cookies = {
      ...refreshCookieFor(live, first.user.id),
      [REFRESH_COOKIE]: live
    }
    expect(
      server.db
        .sessions()
        .map(({ id }) => id)
        .sort()
    ).toEqual([sessionIdOf(elsewhere.refreshToken), sessionIdOf(live)].sort())

    const refused = await server.auth.handler(
      request("POST", "/api/auth/sign-out", {
        token: first.token,
        body: { scope: "global" },
        cookies
      })
    )

    expect(refused.status).toBe(401)
    const cleared = readSetCookies(refused)
    expect(cleared.has(refreshCookie(first.user.id, live))).toBe(false)
    expect(cleared.has(REFRESH_COOKIE)).toBe(false)

    const retried = await server.auth.handler(
      request("POST", "/api/auth/sign-out", {
        token: await mintToken(server.auth, live, first.user.id),
        body: { scope: "global" },
        cookies
      })
    )

    expect(retried.status).toBe(204)
    expect(server.db.sessions()).toEqual([])
  })

  it("signs out everywhere from a tab holding a replaced session's token", async () => {
    const browser = await openBrowser()
    const elsewhere = await signInWithCode(browser.server)
    const stale = browser.tab()
    await browser.signIn("ada@example.com", stale)
    await browser.signIn("ada@example.com")
    expect(browser.server.db.sessions()).toHaveLength(2)
    expect(browser.server.db.sessions().map(({ id }) => id)).toContain(
      sessionIdOf(elsewhere.refreshToken)
    )

    await stale.signOut({ scope: "global" })

    expect(browser.server.db.sessions()).toEqual([])
  })
})
