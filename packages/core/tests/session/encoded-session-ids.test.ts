import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthClient } from "../../src/client/core/create-auth-client"
import { openBrowser } from "../helpers/browser"
import { required } from "../helpers/required"

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("cookie session ids outside ASCII", () => {
  it("refresh, switch, list and sign out", async () => {
    let next = 0
    const browser = await openBrowser({
      multiUser: true,
      generateId: (table) =>
        table === "sessions" ? `${next++},€ a.b%` : crypto.randomUUID()
    })
    const client = browser.tab()
    const signIn = async (tab: AuthClient, emailAddress: string) => {
      await tab.sendSignInCode({ emailAddress })
      const result = await tab.signInWithCode({
        code: required(browser.server.sentCodes.at(-1), "code").code
      })
      if (!("user" in result)) throw new Error("No sign-in")
      return result.user.id
    }
    const ada = await signIn(client, "ada@example.com")
    const bob = await signIn(client, "bob@example.com")

    expect((await browser.tab().refresh())?.user.id).toBe(bob)
    expect((await client.switchUser({ userId: ada })).id).toBe(ada)
    expect((await client.listUsers()).map(({ id }) => id).sort()).toEqual(
      [ada, bob].sort()
    )

    await client.signOut({ userId: ada })
    expect(browser.server.db.sessions().map(({ userId }) => userId)).toEqual([
      bob
    ])
    expect((await browser.tab().refresh())?.user.id).toBe(bob)
  })
})
