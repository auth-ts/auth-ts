import { describe, expect, it } from "vitest"
import type { AuthUser } from "../../src/core/auth-database"
import { SESSION_TRANSPORT_HEADER } from "../../src/shared/session-transport"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode } from "../helpers/flows"
import { generateTestKeys } from "../helpers/generate-test-keys"
import {
  mintToken,
  readRefreshCookie,
  refreshCookieFor,
  request
} from "../helpers/request"
import { required } from "../helpers/required"

const native = { [SESSION_TRANSPORT_HEADER]: "bearer" }

async function failingClaims(multiUser: boolean) {
  let fail = false
  const server = await createTestServer({
    multiUser,
    guest: true,
    jwt: {
      privateKey: (await generateTestKeys("ES256")).privateKeyPem,
      claims: async () => {
        if (fail) throw new Error("claims unavailable")
        return {}
      }
    }
  })

  return {
    server,
    failNext: (value: boolean) => {
      fail = value
    }
  }
}

describe.each([false, true])(
  "a sign-in whose token cannot be minted (multiUser %s)",
  (multiUser) => {
    it("keeps the browser's earlier session and leaves no new one", async () => {
      const { server, failNext } = await failingClaims(multiUser)
      const { user, refreshToken } = await signInWithCode(server)
      const [before] = server.db.sessions()
      const cookies = refreshCookieFor(refreshToken, user.id)

      failNext(true)
      await server.auth.handler(
        request("POST", "/api/auth/sign-in/send-code", {
          body: { emailAddress: user.emailAddress },
          cookies
        })
      )
      const failed = await server.auth.handler(
        request("POST", "/api/auth/sign-in/code", {
          body: { code: required(server.sentCodes.at(-1), "code").code },
          cookies
        })
      )
      failNext(false)

      expect(failed.status).toBe(500)
      expect(readRefreshCookie(failed)).toBeUndefined()
      expect(server.db.sessions()).toEqual([before])
      expect(await mintToken(server.auth, refreshToken, user.id)).toBeTruthy()
    })

    it("keeps the native client's earlier session and leaves no new one", async () => {
      const { server, failNext } = await failingClaims(multiUser)
      const signIn = async (token?: string) => {
        const sent = await server.auth.handler(
          request("POST", "/api/auth/sign-in/send-code", {
            body: { emailAddress: "ada@example.com" },
            headers: native
          })
        )
        const { signInSessionToken } = (await sent.json()) as {
          signInSessionToken: string
        }
        return server.auth.handler(
          request("POST", "/api/auth/sign-in/code", {
            body: {
              code: required(server.sentCodes.at(-1), "code").code,
              signInSessionToken
            },
            headers: native,
            ...(token ? { token } : {})
          })
        )
      }
      const first = (await (await signIn()).json()) as {
        user: AuthUser
        token: string
        sessionToken: string
      }
      const [before] = server.db.sessions()

      failNext(true)
      const failed = await signIn(first.token)
      failNext(false)

      expect(failed.status).toBe(500)
      expect(server.db.sessions()).toEqual([before])
      const refreshed = await server.auth.handler(
        request("POST", "/api/auth/token", {
          headers: { ...native, authorization: `Bearer ${first.sessionToken}` }
        })
      )
      expect(refreshed.status).toBe(200)
      expect(((await refreshed.json()) as { user: AuthUser }).user.id).toBe(
        first.user.id
      )
    })

    it("keeps the guest session a sign-in would have replaced", async () => {
      const { server, failNext } = await failingClaims(multiUser)
      const guest = await server.auth.handler(
        request("POST", "/api/auth/sign-in/guest")
      )
      const guestId = ((await guest.json()) as { user: AuthUser }).user.id
      const refreshToken = required(readRefreshCookie(guest), "cookie").value
      const cookies = refreshCookieFor(refreshToken, guestId)

      failNext(true)
      await server.auth.handler(
        request("POST", "/api/auth/sign-in/send-code", {
          body: { emailAddress: "ada@example.com" },
          cookies
        })
      )
      const failed = await server.auth.handler(
        request("POST", "/api/auth/sign-in/code", {
          body: { code: required(server.sentCodes.at(-1), "code").code },
          cookies
        })
      )
      failNext(false)

      expect(failed.status).toBe(500)
      expect(server.db.sessions().map(({ userId }) => userId)).toEqual([
        guestId
      ])
      expect(await mintToken(server.auth, refreshToken, guestId)).toBeTruthy()
    })
  }
)
