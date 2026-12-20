import { importSPKI, jwtVerify } from "jose"
import { afterEach, describe, expect, it, vi } from "vitest"
import { beforeWrite } from "../helpers/before-write"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode } from "../helpers/flows"
import { generateTestKeys } from "../helpers/generate-test-keys"
import {
  action,
  readRefreshCookie,
  refreshCookieFor,
  valuesOf
} from "../helpers/request"
import { required } from "../helpers/required"

const START = Date.parse("2026-01-01T00:00:00.000Z")
const EIGHT_HOURS = 8 * 60 * 60 * 1000

afterEach(() => {
  vi.useRealTimers()
})

async function fixedSession(ttl: string) {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(START)
  const { privateKeyPem, publicKeyPem } = await generateTestKeys()
  const server = await createTestServer({
    session: { ttl, sliding: false },
    jwt: { privateKey: privateKeyPem }
  })
  const publicKey = await importSPKI(publicKeyPem, "ES256")
  const verify = (token: string) => jwtVerify(token, publicKey)

  return { server, verify }
}

async function snapshot(response: Response) {
  const { requestId: _, ...body } = ((await response.json()) ?? {}) as Record<
    string,
    unknown
  >

  return {
    status: response.status,
    body,
    cookies: response.headers.getSetCookie()
  }
}

describe("a fixed session's access token", () => {
  it("verifies strictly with 750 ms of the session left", async () => {
    const { server, verify } = await fixedSession("8h")
    const { refreshToken } = await signInWithCode(server)
    vi.setSystemTime(START + EIGHT_HOURS - 750)

    const response = await server.auth.handler(
      action(
        "get_access_token",
        {},
        { cookies: refreshCookieFor(refreshToken) }
      )
    )
    const { token } = await valuesOf<{ token: string }>(response)

    const { payload } = await verify(token)
    expect(payload.exp).toBe((START + EIGHT_HOURS) / 1000)
  })

  it("verifies strictly at sign-in with a one-second session", async () => {
    const { server, verify } = await fixedSession("1s")
    beforeWrite(server.db, (write) => {
      if ("insert" in write && write.insert.table === "sessions")
        vi.setSystemTime(Date.now() + 10)
    })

    const { token } = await signInWithCode(server)

    const { payload } = await verify(token)
    expect(payload.exp).toBe(START / 1000 + 1)
  })

  it.each([
    ["cookie", false],
    ["bearer", true]
  ])(
    "answers over %s as for an expired session when the session ends before signing",
    async (_, bearer) => {
      const { server } = await fixedSession("8h")
      const headers: Record<string, string> = bearer
        ? { "x-auth-transport": "bearer" }
        : {}
      const sent = await server.auth.handler(
        action(
          "start_email_code_signin",
          { email: "ada@example.com" },
          { headers }
        )
      )
      const { signInSessionToken } = await valuesOf<{
        signInSessionToken?: string
      }>(sent)
      const signedIn = await server.auth.handler(
        action(
          "verify_email_code_signin_email_code",
          {
            code: required(server.sentCodes.at(-1), "code").code,
            ...(signInSessionToken ? { signInSessionToken } : {})
          },
          { headers }
        )
      )
      const { sessionToken } = await valuesOf<{
        sessionToken?: string
      }>(signedIn.clone())
      const exchange = () =>
        server.auth.handler(
          action(
            "get_access_token",
            {},
            sessionToken
              ? {
                  headers: {
                    ...headers,
                    authorization: `Bearer ${sessionToken}`
                  }
                }
              : {
                  cookies: refreshCookieFor(
                    required(readRefreshCookie(signedIn), "refresh").value
                  )
                }
          )
        )
      vi.setSystemTime(START + EIGHT_HOURS - 750)
      const release = beforeWrite(server.db, (write) => {
        if ("update" in write && write.update.table === "sessions")
          vi.setSystemTime(START + EIGHT_HOURS + 250)
      })

      const ended = await snapshot(await exchange())
      release()
      const expired = await snapshot(await exchange())

      expect(ended).toEqual(expired)
      expect(ended.status).toBe(bearer ? 401 : 200)
    }
  )
})
