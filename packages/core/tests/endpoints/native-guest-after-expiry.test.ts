import { afterEach, describe, expect, it, vi } from "vitest"
import { createAuthClient } from "../../src/client/core/create-auth-client"
import { decodeToken } from "../../src/client/lib/decode-token"
import type { SessionStorage } from "../../src/client/lib/session-storage"
import { createTestServer } from "../helpers/create-test-server"
import { required } from "../helpers/required"

const origin = "https://app.example.com"

async function nativeApp() {
  const context = await createTestServer({ guest: true })
  vi.spyOn(globalThis, "fetch").mockImplementation((url, init) =>
    context.auth.handler(new Request(String(url), init))
  )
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
  const start = () => createAuthClient({ baseURL: origin, sessionStorage })

  return { context, start }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe("native guest sign-in with a stored session", () => {
  it("signs in the first time once the stored session has expired", async () => {
    const { context, start } = await nativeApp()
    const first = await start().signInAsGuest()
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(Date.now() + 11 * 24 * 60 * 60_000)

    const restarted = start()
    const second = await restarted.signInAsGuest()

    expect(second.user.id).not.toBe(first.user.id)
    expect(await restarted.getToken()).toBe(second.token)
    expect(
      context.db.sessions().filter(({ userId }) => userId === second.user.id)
    ).toHaveLength(1)
  })

  it("still refuses while the stored account is live, after a restart too", async () => {
    const { context, start } = await nativeApp()
    const guest = await start().signInAsGuest()
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(Date.now() + 61 * 60_000)

    const restarted = start()

    await expect(restarted.signInAsGuest()).rejects.toMatchObject({
      errorCode: "guest_requires_sign_out"
    })
    expect(context.db.users()).toHaveLength(1)
    expect(
      decodeToken(required(await restarted.getToken(), "token"))?.claims.sub
    ).toBe(guest.user.id)
  })
})
