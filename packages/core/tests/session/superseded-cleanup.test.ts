import { describe, expect, it, vi } from "vitest"
import type { AuthUser } from "../../src/core/auth-database"
import { SESSION_TRANSPORT_HEADER } from "../../src/shared/session-transport"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode } from "../helpers/flows"
import {
  action,
  mintToken,
  readRefreshCookie,
  refreshCookieFor,
  valuesOf
} from "../helpers/request"
import { required } from "../helpers/required"

const native = { [SESSION_TRANSPORT_HEADER]: "bearer" }

const failures = {
  "the old session": (where: Record<string, unknown>) => "secretHash" in where,
  "the old session's flows": (where: Record<string, unknown>) =>
    "sessionId" in where
}

describe.each(Object.entries(failures))(
  "a sign-in that cannot delete %s",
  (_, matches) => {
    async function failingCleanup() {
      const server = await createTestServer()
      const remove = server.db.delete.bind(server.db)
      let armed = false
      vi.spyOn(server.db, "delete").mockImplementation(async (query) => {
        if (armed && matches(query.where)) {
          armed = false
          throw new Error("database unavailable")
        }
        return remove(query)
      })

      return {
        server,
        arm: () => {
          armed = true
        }
      }
    }

    it("still signs the browser in", async () => {
      const { server, arm } = await failingCleanup()
      const { user, refreshToken } = await signInWithCode(server)
      const cookies = refreshCookieFor(refreshToken, user.id)
      await server.auth.handler(
        action("start_email_code_signin", { email: user.email }, { cookies })
      )

      arm()
      const again = await server.auth.handler(
        action(
          "verify_email_code_signin_email_code",
          { code: required(server.sentCodes.at(-1), "code").code },
          { cookies }
        )
      )

      expect(again.status).toBe(200)
      const replacement = required(readRefreshCookie(again), "cookie").value
      expect(await mintToken(server.auth, replacement, user.id)).toBeTruthy()
      expect(server.logCalls).toContainEqual(
        expect.objectContaining({
          level: "error",
          message: "superseded session cleanup failed"
        })
      )
    })

    it("still signs the native client in", async () => {
      const { server, arm } = await failingCleanup()
      const signIn = async (token?: string) => {
        const sent = await server.auth.handler(
          action(
            "start_email_code_signin",
            { email: "ada@example.com" },
            { headers: native }
          )
        )
        const { signInSessionToken } = await valuesOf<{
          signInSessionToken: string
        }>(sent)
        return server.auth.handler(
          action(
            "verify_email_code_signin_email_code",
            {
              code: required(server.sentCodes.at(-1), "code").code,
              signInSessionToken
            },
            { headers: native, ...(token ? { token } : {}) }
          )
        )
      }
      const first = await valuesOf<{ token: string }>(await signIn())

      arm()
      const again = await signIn(first.token)

      expect(again.status).toBe(200)
      const { sessionToken, user } = await valuesOf<{
        sessionToken: string
        user: AuthUser
      }>(again)
      const refreshed = await server.auth.handler(
        action(
          "get_access_token",
          {},
          { headers: { ...native, authorization: `Bearer ${sessionToken}` } }
        )
      )
      expect(refreshed.status).toBe(200)
      expect((await valuesOf<{ user: AuthUser }>(refreshed)).user.id).toBe(
        user.id
      )
    })
  }
)

describe("a password sign-in whose final check cannot run", () => {
  it("keeps the browser's earlier session and leaves no new one", async () => {
    const server = await createTestServer({
      password: { verifyPasswordStrength: () => true }
    })
    const post = (name: string, values: object, cookies = {}) =>
      server.auth.handler(action(name, values, { cookies }))
    const credentials = {
      email: "ada@example.com",
      password: "correct horse battery"
    }
    await post("start_email_code_signin", { email: credentials.email })
    await post("verify_email_code_signin_email_code", {
      code: required(server.sentCodes.at(-1), "code").code
    })
    const signedUp = await post("set_signup_password", {
      password: credentials.password
    })
    const { user } = await valuesOf<{ user: AuthUser }>(signedUp)
    const refreshToken = required(readRefreshCookie(signedUp), "cookie").value
    const [before] = server.db.sessions()
    const select = server.db.select.bind(server.db)
    let reads = 0
    vi.spyOn(server.db, "select").mockImplementation(async (query) => {
      if (query.table === "identities" && ++reads === 2) {
        throw new Error("database unavailable")
      }
      return select(query)
    })

    const failed = await post(
      "sign_in",
      credentials,
      refreshCookieFor(refreshToken, user.id)
    )

    expect(failed.status).toBe(500)
    expect(server.db.sessions()).toEqual([before])
    expect(await mintToken(server.auth, refreshToken, user.id)).toBeTruthy()
  })
})
