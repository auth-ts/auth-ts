import { describe, expect, it } from "vitest"
import { createTestServer } from "../helpers/create-test-server"
import { signInAgain, signInWithCode } from "../helpers/flows"
import {
  readSetCookies,
  refreshCookie,
  refreshCookieFor,
  request,
  sessionIdOf
} from "../helpers/request"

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
})
