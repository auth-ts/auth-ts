import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createAuthClient } from "../../../src/client/core/create-auth-client"
import {
  createSessionStore,
  type SessionStorage
} from "../../../src/client/lib/session-storage"
import { fakeAccessToken, setSessionHint } from "../helpers/fake-auth-server"

const origin = "https://app.example.com"
const account = (id: string) => ({
  user: { id, type: "user", createdAt: "2026-01-01", updatedAt: "2026-01-01" },
  token: fakeAccessToken({ userId: id, sessionId: `${id}-session` }),
  sessionToken: `${id}-session.${btoa(id.padEnd(32, "s"))}`
})

function memory(): SessionStorage {
  const items = new Map<string, string>()
  return {
    getItem: async (key) => items.get(key) ?? null,
    setItem: async (key, value) => {
      items.set(key, value)
    },
    removeItem: async (key) => {
      items.delete(key)
    }
  }
}

function fakeServer(
  signIns: ReturnType<typeof account>[],
  known = [...signIns]
) {
  const signOuts: Array<{
    authorization: string | null
    body: unknown
    credentials?: RequestCredentials
    headers: string[]
  }> = []
  const answered: Array<() => void> = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const path = new URL(String(url), origin).pathname
    const authorization = new Headers(init?.headers).get("authorization")
    if (path.endsWith("/sign-in/password")) {
      const next = signIns.shift()
      if (!signIns.length)
        await new Promise<void>((resolve) => answered.push(resolve))
      return Response.json({ ...next, multiUser: true })
    }
    if (path.endsWith("/token")) {
      const held = [...accounts.values()].find(
        ({ sessionToken }) => authorization === `Bearer ${sessionToken}`
      )
      const active = held ?? accounts.get("user-1")
      return Response.json({ ...active, multiUser: true })
    }
    if (path.endsWith("/sign-out")) {
      signOuts.push({
        authorization,
        body: JSON.parse(String(init?.body ?? "{}")),
        credentials: init?.credentials,
        headers: [...new Headers(init?.headers).keys()]
          .map((name) => name.toLowerCase())
          .sort()
      })
      return new Response(null, { status: 204 })
    }
    return Response.json({ code: "notFound" }, { status: 404 })
  })
  const accounts = new Map(known.map((signIn) => [signIn.user.id, signIn]))
  return { signOuts, answered }
}

const input = { emailAddress: "ada@example.com", password: "right" }

beforeEach(() => {
  setSessionHint("user-1")
})
afterEach(() => {
  setSessionHint(undefined)
  vi.restoreAllMocks()
})

it("a native sign-in answered after a sign-out is revoked, not stored", async () => {
  const storage = memory()
  const first = account("user-1")
  const late = account("user-2")
  const { signOuts, answered } = fakeServer([first, late])
  const client = createAuthClient({
    baseURL: origin,
    password: true,
    sessionStorage: storage
  })
  await client.signInWithPassword(input)
  const pending = client.signInWithPassword(input)
  await vi.waitFor(() => expect(answered).toHaveLength(1))
  await client.signOut()
  answered[0]?.()

  await expect(pending).rejects.toThrow(/superseded/)
  const stored = await createSessionStore(storage, origin, "/api/auth").read()
  expect(stored.accounts).toEqual({})
  expect(signOuts.map(({ authorization }) => authorization)).toContain(
    `Bearer ${late.token}`
  )
  expect(await client.getToken()).toBeNull()
})

it("a native sign-in answered after an account switch keeps the switch", async () => {
  const storage = memory()
  const first = account("user-1")
  const second = account("user-2")
  const late = account("user-3")
  const { signOuts, answered } = fakeServer([first, second, late])
  const client = createAuthClient({
    baseURL: origin,
    password: true,
    sessionStorage: storage
  })
  await client.signInWithPassword(input)
  await client.signInWithPassword(input)
  const pending = client.signInWithPassword(input)
  await vi.waitFor(() => expect(answered).toHaveLength(1))
  await client.switchUser({ userId: "user-1" })
  answered[0]?.()

  await expect(pending).rejects.toThrow(/superseded/)
  const stored = await createSessionStore(storage, origin, "/api/auth").read()
  expect(stored.active).toBe("user-1")
  expect(Object.keys(stored.accounts).sort()).toEqual(["user-1", "user-2"])
  expect(signOuts).toEqual([
    {
      authorization: `Bearer ${late.token}`,
      body: { userId: "user-3" },
      credentials: "omit",
      headers: ["authorization", "content-type", "x-auth-transport"]
    }
  ])
  expect(await client.getToken()).toBe(first.token)
})

it("a browser sign-in answered after a sign-out signs out its own session with cookies and CORS-allowed headers", async () => {
  const first = account("user-1")
  const late = account("user-2")
  const { signOuts, answered } = fakeServer([late], [first, late])
  const client = createAuthClient({ password: true })
  const pending = client.signInWithPassword(input)
  await vi.waitFor(() => expect(answered).toHaveLength(1))
  await client.signOut()
  answered[0]?.()

  await expect(pending).rejects.toThrow(/superseded/)
  expect(signOuts.at(-1)).toEqual({
    authorization: `Bearer ${late.token}`,
    body: { userId: "user-2" },
    credentials: "include",
    headers: ["authorization", "content-type"]
  })
})
