import { describe, expect, it } from "vitest"
import type { AuthTable } from "../../src/core/auth-database"
import { createTestServer } from "../helpers/create-test-server"
import {
  readRefreshCookie,
  refreshCookieFor,
  request,
  sessionIdOf
} from "../helpers/request"
import { required } from "../helpers/required"
import { selectRows } from "../helpers/rows"

describe("generateId", () => {
  it("is unset by default, so the store names its own rows", async () => {
    const context = await createTestServer({ guest: true })

    await context.auth.handler(request("POST", "/api/auth/sign-in/guest"))

    // Whatever the store put there, core read it back rather than assuming it.
    expect(context.db.users()[0]?.id).toEqual(expect.any(String))
  })

  it("names every row core inserts, when it is set", async () => {
    const seen: AuthTable[] = []
    let minted = 0
    const context = await createTestServer({
      guest: true,
      generateId: (table) => {
        seen.push(table)
        minted += 1
        return `${table}_${minted}`
      }
    })

    await context.auth.handler(request("POST", "/api/auth/sign-in/guest"))

    expect(context.db.users()[0]?.id).toBe("users_1")
    expect(context.db.sessions()[0]?.id).toBe("sessions_2")
    expect(seen).toEqual(["users", "sessions"])
  })

  it("takes any string, dots included, as a session id", async () => {
    const context = await createTestServer({
      guest: true,
      generateId: (table) => `${table}.v1.${crypto.randomUUID()}`
    })

    const signIn = await context.auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )
    const refresh = required(readRefreshCookie(signIn), "refresh").value
    expect(sessionIdOf(refresh)).toMatch(/^sessions\.v1\./)

    const token = await context.auth.handler(
      request("POST", "/api/auth/token", {
        cookies: refreshCookieFor(refresh)
      })
    )
    expect(token.status).toBe(200)
    expect(((await token.json()) as { token?: string }).token).toEqual(
      expect.any(String)
    )
  })

  it("is awaited, so an id may come from somewhere that takes a moment", async () => {
    const context = await createTestServer({
      generateId: async (table) => `${table}_async`
    })

    await context.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )

    const [code] = await selectRows(context.db, "verifications")
    expect(code?.id).toBe("verifications_async")
  })
})
