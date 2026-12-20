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
  const unreachable = new Set<string>()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const incoming = new Request(input as string, init)
    const path = new URL(incoming.url).pathname.replace("/api/auth", "")
    paths.push(path)
    if (
      offline.has(path) ||
      unreachable.has(incoming.headers.get("authorization")?.slice(7) ?? "")
    )
      throw new TypeError("Failed to fetch")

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
    unreachable,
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
    expect((await device.store.read()).replaced).toEqual([
      { userId: ada.user.id, token: replaced }
    ])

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
      activated: [],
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
      where: { id: { eq: sessionIdOf(required(replaced, "replaced").token) } }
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

describe("signing out while a replaced session cannot be revoked", () => {
  async function parked() {
    const device = await connect()
    const ada = await device.signIn("ada@example.com")
    const grace = await device.signIn("grace@example.com")
    const replaced = required(
      (await device.store.read()).accounts[ada.user.id],
      "credential"
    )
    device.unreachable.add(replaced)
    const again = await device.signIn("ada@example.com")

    return { device, ada, grace, replaced, again }
  }

  it("still signs in", async () => {
    const { device, ada, replaced, again } = await parked()

    expect(again.user.id).toBe(ada.user.id)
    expect(device.sessionsOf(ada.user.id)).toHaveLength(2)
    expect((await device.store.read()).replaced).toEqual([
      { userId: ada.user.id, token: replaced }
    ])
  })

  it("rejects after ending every other session, and retries on the next sign-out", async () => {
    const { device, ada, replaced } = await parked()

    await expect(device.client.signOut()).rejects.toMatchObject({
      name: "AuthNetworkError"
    })

    expect(device.server.db.sessions().map((session) => session.id)).toEqual([
      sessionIdOf(replaced)
    ])
    expect(await device.store.read()).toEqual({
      accounts: {},
      activated: [],
      multiUser: true,
      replaced: [{ userId: ada.user.id, token: replaced }]
    })
    expect(await device.client.getToken()).toBeNull()

    device.unreachable.clear()
    await device.client.signOut()

    expect(device.server.db.sessions()).toEqual([])
    expect((await device.store.read()).replaced).toEqual([])
  })

  it("resolves for another user, leaving the credential queued", async () => {
    const { device, ada, grace, replaced } = await parked()

    await device.client.signOut({ userId: grace.user.id })

    expect(device.sessionsOf(grace.user.id)).toEqual([])
    expect(device.sessionsOf(ada.user.id)).toHaveLength(2)
    expect((await device.store.read()).replaced).toEqual([
      { userId: ada.user.id, token: replaced }
    ])
  })

  it("rejects for the user it belongs to, then retries without their account", async () => {
    const { device, ada, grace, replaced } = await parked()

    await expect(
      device.client.signOut({ userId: ada.user.id })
    ).rejects.toMatchObject({ name: "AuthNetworkError" })

    expect(device.sessionsOf(ada.user.id)).toEqual([sessionIdOf(replaced)])
    expect(Object.keys((await device.store.read()).accounts)).toEqual([
      grace.user.id
    ])

    device.unreachable.clear()
    await device.client.signOut({ userId: ada.user.id })

    expect(device.sessionsOf(ada.user.id)).toEqual([])
    expect(device.sessionsOf(grace.user.id)).toHaveLength(1)
    await expect(
      device.client.signOut({ userId: ada.user.id })
    ).rejects.toMatchObject({ code: "notFound" })
  })

  it("ends the sessions it can reach when one account's sign-out fails", async () => {
    const device = await connect()
    const ada = await device.signIn("ada@example.com")
    const grace = await device.signIn("grace@example.com")
    const stored = await device.store.read()
    device.unreachable.add(required(stored.accounts[ada.user.id], "credential"))

    await expect(device.client.signOut()).rejects.toMatchObject({
      name: "AuthNetworkError"
    })

    expect(device.sessionsOf(grace.user.id)).toEqual([])
    expect(device.sessionsOf(ada.user.id)).toHaveLength(1)
    expect(Object.keys((await device.store.read()).accounts)).toEqual([
      ada.user.id
    ])
  })
})
