import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthClient } from "../../src/client/core/create-auth-client"
import { createAuthClient } from "../../src/client/core/create-auth-client"
import type { SessionStorage } from "../../src/client/lib/session-storage"
import { createSessionStore } from "../../src/client/lib/session-storage"
import { MAX_SESSIONS } from "../../src/shared/session-transport"
import { createTestServer } from "../helpers/create-test-server"
import { required } from "../helpers/required"

const origin = "https://app.example.com"

afterEach(() => {
  vi.restoreAllMocks()
})

async function fullApp() {
  const context = await createTestServer({ multiUser: true })
  const signOuts: Array<{
    authorization: string | null
    credentials?: RequestCredentials
  }> = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const incoming = new Request(String(url), init)
    const { action } = (await incoming.clone().json()) as { action: string }
    if (action === "sign_out")
      signOuts.push({
        authorization: incoming.headers.get("authorization"),
        credentials: init?.credentials
      })
    return context.auth.handler(incoming)
  })
  const items = new Map<string, string>()
  const sessionStorage: SessionStorage = {
    getItem: async (key) => items.get(key) ?? null,
    setItem: async (key, value) => {
      items.set(key, value)
    },
    removeItem: async (key) => {
      items.delete(key)
    }
  }
  const client = createAuthClient({ baseURL: origin, sessionStorage })
  const signIn = async (index: number, on: AuthClient = client) => {
    await on.sendSignInCode({ email: `user${index}@example.com` })
    const result = await on.signInWithCode({
      code: required(context.sentCodes.at(-1), "code").code
    })
    if (!("user" in result)) throw new Error("No sign-in")
    return result.user.id
  }
  const users: string[] = []
  for (let index = 0; index < MAX_SESSIONS; index++)
    users.push(await signIn(index))
  const stored = () =>
    createSessionStore(sessionStorage, origin, "/api/auth").read()
  signOuts.length = 0

  return { context, client, users, signIn, stored, signOuts }
}

describe(`a native app with ${MAX_SESSIONS} accounts`, {
  timeout: 60_000
}, () => {
  it("drops and signs out the oldest on a new sign-in", async () => {
    const { context, users, signIn, stored, signOuts } = await fullApp()
    const oldest = required(users[0], "oldest")

    const newest = await signIn(MAX_SESSIONS)

    const data = await stored()
    expect(Object.keys(data.accounts)).toHaveLength(MAX_SESSIONS)
    expect(data.accounts).not.toHaveProperty(oldest)
    expect(data.accounts).toHaveProperty(newest)
    expect(data.active).toBe(newest)
    expect(data.replaced).toEqual([])
    expect(signOuts).toEqual([
      { authorization: expect.stringMatching(/^Bearer /), credentials: "omit" }
    ])
    expect(
      context.db.sessions().filter(({ userId }) => userId === oldest)
    ).toEqual([])
  })

  it("goes by the order accounts were last made active", async () => {
    const { client, users, signIn, stored } = await fullApp()
    const [oldest = "", next = ""] = users
    await client.switchUser({ userId: oldest })

    await signIn(MAX_SESSIONS)

    const { accounts } = await stored()
    expect(accounts).toHaveProperty(oldest)
    expect(accounts).not.toHaveProperty(next)
  })

  it("keeps the account made active after a sign-out", async () => {
    const { client, users, signIn, stored } = await fullApp()

    await client.signOut({ userId: users.at(-1) })
    const { active } = await stored()
    await signIn(MAX_SESSIONS)
    await signIn(MAX_SESSIONS + 1)

    expect((await stored()).accounts).toHaveProperty(required(active, "active"))
    expect(active).toBe(users.at(-2))
  })

  it("drops nobody when a stored account signs in again", async () => {
    const { context, users, signIn, stored, signOuts } = await fullApp()

    await signIn(0)

    expect(Object.keys((await stored()).accounts).sort()).toEqual(
      [...users].sort()
    )
    expect(signOuts).toHaveLength(1)
    expect(context.db.sessions()).toHaveLength(MAX_SESSIONS)
  })
})
