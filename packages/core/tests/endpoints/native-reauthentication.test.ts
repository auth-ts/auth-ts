import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthClient } from "../../src/client/core/create-auth-client"
import { createAuthClient } from "../../src/client/core/create-auth-client"
import {
  createSessionStore,
  type SessionStorage
} from "../../src/client/lib/session-storage"
import { createTestServer } from "../helpers/create-test-server"
import { sessionIdOf } from "../helpers/request"
import { required } from "../helpers/required"

const origin = "https://app.example.com"

afterEach(() => {
  vi.restoreAllMocks()
})

async function connect(multiUser = true) {
  const server = await createTestServer({ multiUser })
  const items = new Map<string, string>()
  const storage: SessionStorage = {
    getItem: async (key) => items.get(key) ?? null,
    setItem: async (key, value) => {
      items.set(key, value)
    },
    removeItem: async (key) => {
      items.delete(key)
    }
  }
  const paths: string[] = []
  const offline = new Set<string>()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const incoming = new Request(input as string, init)
    const path = new URL(incoming.url).pathname.replace("/api/auth", "")
    paths.push(path)
    if (offline.has(path)) throw new TypeError("Failed to fetch")

    return server.auth.handler(incoming)
  })
  const client = createAuthClient({ baseURL: origin, sessionStorage: storage })
  const store = createSessionStore(storage, origin, "/api/auth")

  return {
    server,
    client,
    store,
    paths,
    offline,
    signIn: async (emailAddress: string, auth: AuthClient = client) => {
      await auth.sendSignInCode({ emailAddress })
      return auth.signInWithCode({
        code: required(server.sentCodes.at(-1), "code").code
      })
    },
    sessionsOf: (userId: string) =>
      server.db
        .sessions()
        .filter((session) => session.userId === userId)
        .map((session) => session.id)
  }
}

describe("signing in again as a user native storage already holds", () => {
  it("retires the parked session it replaces and leaves the others alone", async () => {
    const device = await connect()
    const ada = await device.signIn("ada@example.com")
    const grace = await device.signIn("grace@example.com")
    const graceSession = device.sessionsOf(grace.user.id)
    const graceCredential = (await device.store.read()).accounts[grace.user.id]

    await device.signIn("ada@example.com")

    const stored = await device.store.read()
    expect(device.sessionsOf(ada.user.id)).toEqual([
      sessionIdOf(required(stored.accounts[ada.user.id], "credential"))
    ])
    expect(stored.replaced).toEqual([])
    expect(device.sessionsOf(grace.user.id)).toEqual(graceSession)
    expect(stored.accounts[grace.user.id]).toBe(graceCredential)
    expect(
      (await device.client.listUsers()).map((user) => user.id).sort()
    ).toEqual([ada.user.id, grace.user.id].sort())

    await device.client.signOut()
    expect(device.server.db.sessions()).toEqual([])
  })

  it("has the server retire the active session in the same request", async () => {
    const device = await connect()
    const ada = await device.signIn("ada@example.com")
    device.offline.add("/sign-out")

    await device.signIn("ada@example.com")

    expect(device.sessionsOf(ada.user.id)).toHaveLength(1)
    expect((await device.store.read()).replaced).toEqual([])
  })

  it("keeps a credential it could not revoke and retries at the next sign-in", async () => {
    const device = await connect()
    const ada = await device.signIn("ada@example.com")
    const grace = await device.signIn("grace@example.com")
    const replaced = (await device.store.read()).accounts[ada.user.id]
    device.offline.add("/sign-out")

    const again = await device.signIn("ada@example.com")

    expect(again.user.id).toBe(ada.user.id)
    expect(
      device.client.decodeToken((await device.client.getToken()) ?? "")?.claims
        .sub
    ).toBe(ada.user.id)
    expect(device.sessionsOf(ada.user.id)).toHaveLength(2)
    expect((await device.store.read()).replaced).toEqual([replaced])

    device.offline.clear()
    await device.signIn("grace@example.com")

    const stored = await device.store.read()
    expect(stored.replaced).toEqual([])
    expect(device.sessionsOf(ada.user.id)).toEqual([
      sessionIdOf(required(stored.accounts[ada.user.id], "credential"))
    ])
    expect(device.sessionsOf(grace.user.id)).toEqual([
      sessionIdOf(required(stored.accounts[grace.user.id], "credential"))
    ])
  })

  it("retries a failed revocation when everyone signs out", async () => {
    const device = await connect()
    const ada = await device.signIn("ada@example.com")
    await device.signIn("grace@example.com")
    device.offline.add("/sign-out")
    await device.signIn("ada@example.com")
    expect(device.sessionsOf(ada.user.id)).toHaveLength(2)

    await expect(device.client.signOut()).rejects.toThrow()
    expect((await device.store.read()).replaced).toHaveLength(1)

    device.offline.clear()
    await device.client.signOut()

    expect(device.server.db.sessions()).toEqual([])
    expect(await device.store.read()).toEqual({
      accounts: {},
      multiUser: false,
      replaced: []
    })
  })

  it("forgets a replaced credential whose session is already gone", async () => {
    const device = await connect()
    const ada = await device.signIn("ada@example.com")
    await device.signIn("grace@example.com")
    device.offline.add("/sign-out")
    await device.signIn("ada@example.com")
    const [replaced] = (await device.store.read()).replaced
    await device.server.db.delete({
      table: "sessions",
      where: { id: { eq: sessionIdOf(required(replaced, "replaced")) } }
    })

    await device.signIn("lin@example.com")

    expect((await device.store.read()).replaced).toEqual([])
    expect(device.sessionsOf(ada.user.id)).toHaveLength(1)
  })

  it("leaves one session when multiUser is off", async () => {
    const device = await connect(false)
    await device.signIn("ada@example.com")
    await device.signIn("ada@example.com")

    expect(device.server.db.sessions()).toHaveLength(1)
    expect((await device.store.read()).replaced).toEqual([])
  })
})
