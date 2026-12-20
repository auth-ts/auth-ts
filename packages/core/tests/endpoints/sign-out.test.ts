import { afterEach, describe, expect, it, vi } from "vitest"
import { openBrowser } from "../helpers/browser"
import { createTestServer } from "../helpers/create-test-server"
import { signInAgain, signInWithCode } from "../helpers/flows"
import {
  action,
  errorCodeOf,
  mintToken,
  REFRESH_COOKIE,
  readRefreshCookie,
  readSetCookies,
  refreshCookie,
  refreshCookieFor,
  sessionIdOf
} from "../helpers/request"

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const TRANSPORTS = ["cookie", "bearer"] as const
const SIGN_OUTS = {
  local: "sign_out",
  global: "sign_out_all_devices"
} as const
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
  scope: (typeof SCOPES)[number] = "local"
) {
  return action(
    SIGN_OUTS[scope],
    {},
    {
      token: device.token,
      ...(transport === "cookie"
        ? { cookies: refreshCookieFor(device.refreshToken, device.user.id) }
        : { headers: { "x-auth-transport": "bearer" } })
    }
  )
}

describe("sign-out", () => {
  for (const transport of TRANSPORTS) {
    for (const scope of SCOPES) {
      it(`signs out at ${scope} scope over the ${transport} transport`, async () => {
        const { server, first, second } = await twoDevices()

        const response = await server.auth.handler(
          signOutRequest(transport, first, scope)
        )

        expect(response.status).toBe(200)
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
          signOutRequest(transport, first, scope)
        )

        expect(response.status).toBe(401)
        expect(await errorCodeOf(response)).toBe("invalid_auth_session_token")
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
      server.auth.signOutAllDevices({ token: first.token })
    ).rejects.toMatchObject({ errorCode: "invalid_auth_session_token" })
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
      signOutRequest("cookie", first, "global")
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
      action("start_email_code_signin", { email: "ada@example.com" })
    )
    const replaced = await server.auth.handler(
      action(
        "verify_email_code_signin_email_code",
        { code: server.sentCodes.at(-1)?.code },
        {
          cookies: {
            ...refreshCookieFor(first.refreshToken, first.user.id),
            [REFRESH_COOKIE]: first.refreshToken
          }
        }
      )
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
      action("sign_out_all_devices", {}, { token: first.token, cookies })
    )

    expect(refused.status).toBe(401)
    const cleared = readSetCookies(refused)
    expect(cleared.has(refreshCookie(first.user.id, live))).toBe(false)
    expect(cleared.has(REFRESH_COOKIE)).toBe(false)

    const retried = await server.auth.handler(
      action(
        "sign_out_all_devices",
        {},
        { token: await mintToken(server.auth, live, first.user.id), cookies }
      )
    )

    expect(retried.status).toBe(200)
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
