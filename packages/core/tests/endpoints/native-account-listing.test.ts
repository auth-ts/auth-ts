import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthClient } from "../../src/client/core/create-auth-client"
import { createAuthClient } from "../../src/client/core/create-auth-client"
import type { SessionStorage } from "../../src/client/lib/session-storage"
import { createSessionStore } from "../../src/client/lib/session-storage"
import type { AuthOptions } from "../../src/core/auth-options"
import {
  MAX_SESSIONS,
  MAX_SESSIONS_LENGTH,
  SESSIONS_HEADER
} from "../../src/shared/session-transport"
import { createTestServer } from "../helpers/create-test-server"
import { request } from "../helpers/request"
import { required } from "../helpers/required"

const origin = "https://app.example.com"

async function nativeApp(options: Partial<AuthOptions> = {}) {
  const context = await createTestServer({
    guest: true,
    multiUser: true,
    ...options
  })
  const lists: string[] = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const incoming = new Request(String(url), init)
    if (new URL(incoming.url).pathname === "/api/auth/users")
      lists.push(incoming.headers.get(SESSIONS_HEADER) ?? "")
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
  const start = () => createAuthClient({ baseURL: origin, sessionStorage })
  const signIn = async (client: AuthClient, emailAddress: string) => {
    await client.sendSignInCode({ emailAddress })
    const result = await client.signInWithCode({
      code: required(context.sentCodes.at(-1), "code").code
    })
    if (!("user" in result)) throw new Error("No sign-in")
    return result.user.id
  }
  const signInMany = async (client: AuthClient, count: number) => {
    const ids: string[] = []
    for (let index = 0; index < count; index++)
      ids.push(await signIn(client, `user${index}@example.com`))
    return ids
  }
  const end = (userId: string) =>
    context.db.delete({ table: "sessions", where: { userId: { eq: userId } } })
  const stored = async () =>
    Object.keys(
      (await createSessionStore(sessionStorage, origin, "/api/auth").read())
        .accounts
    ).sort()

  return { context, lists, start, signIn, signInMany, end, stored }
}

const ids = (users: Array<{ id: string }>) => users.map(({ id }) => id).sort()

const sizes = (lists: string[]) => lists.map((list) => list.split(",").length)

const guests = (context: { db: { users(): Array<{ type: string }> } }) =>
  context.db.users().filter(({ type }) => type === "guest")

function sessionIds(padding: string) {
  let next = 0
  return (table: string) =>
    table === "sessions"
      ? `s${String(next++).padStart(3, "0")},${padding}`
      : crypto.randomUUID()
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe("native listUsers after the active account ended", () => {
  it("lists the live account on the first call after a restart", async () => {
    const { start, signIn, end, stored } = await nativeApp()
    const client = start()
    const ada = await signIn(client, "ada@example.com")
    const bob = await signIn(client, "bob@example.com")
    await end(bob)

    expect(ids(await start().listUsers())).toEqual([ada])
    expect(await stored()).toEqual([ada])
  })
})

describe("native guest sign-in beside a parked account", () => {
  it("refuses while the client still holds the ended account's token", async () => {
    const { context, start, signIn, end, stored } = await nativeApp()
    const client = start()
    const ada = await signIn(client, "ada@example.com")
    const bob = await signIn(client, "bob@example.com")
    await end(bob)

    await expect(client.signInAsGuest()).rejects.toMatchObject({
      code: "guestRequiresSignOut"
    })
    expect(guests(context)).toHaveLength(0)
    expect(ids(await client.listUsers())).toEqual([ada])
    expect(await stored()).toEqual([ada])
  })

  it("signs in once every stored account has ended", async () => {
    const { context, start, signIn, end } = await nativeApp()
    const client = start()
    await end(await signIn(client, "ada@example.com"))
    await end(await signIn(client, "bob@example.com"))

    const guest = await client.signInAsGuest()

    expect(guests(context)).toHaveLength(1)
    expect(ids(await client.listUsers())).toEqual([guest.user.id])
  })
})

describe("native listUsers batches", { timeout: 30_000 }, () => {
  it(`sends ${MAX_SESSIONS} credentials in one request`, async () => {
    const { lists, start, signInMany } = await nativeApp()
    const client = start()
    const users = await signInMany(client, MAX_SESSIONS)

    expect(ids(await client.listUsers())).toEqual([...users].sort())
    expect(sizes(lists)).toEqual([MAX_SESSIONS])
  })

  it(`splits ${MAX_SESSIONS + 1} credentials and removes an ended one`, async () => {
    const { lists, start, signInMany, end, stored } = await nativeApp()
    const client = start()
    const users = await signInMany(client, MAX_SESSIONS + 1)

    expect(ids(await client.listUsers())).toEqual([...users].sort())
    expect(sizes(lists)).toEqual([MAX_SESSIONS, 1])

    const parked = required(users[0], "parked")
    await end(parked)
    const live = users.filter((id) => id !== parked).sort()

    expect(ids(await client.listUsers())).toEqual(live)
    expect(await stored()).toEqual(live)
    expect(sizes(lists.slice(2))).toEqual([MAX_SESSIONS, 1])
  })

  it.each([
    [2676, [3, 1]],
    [2677, [2, 2]]
  ])(
    "fits encoded credentials of padding %i as %j",
    async (length, expected) => {
      vi.spyOn(crypto, "getRandomValues").mockImplementation((array) => array)
      const { lists, start, signInMany } = await nativeApp({
        generateId: sessionIds("x".repeat(length))
      })
      const client = start()
      const users = await signInMany(client, 4)

      expect(ids(await client.listUsers())).toEqual([...users].sort())
      expect(sizes(lists)).toEqual(expected)
      expect(lists[0]?.length).toBe(
        expected[0] === 3 ? MAX_SESSIONS_LENGTH : 5463
      )
    }
  )
})

describe("native listUsers with free-form session ids", () => {
  it("lists ids holding a comma, a space and a dot", async () => {
    const { start, signIn, end, stored } = await nativeApp({
      generateId: sessionIds("a b.c")
    })
    const client = start()
    const ada = await signIn(client, "ada@example.com")
    const bob = await signIn(client, "bob@example.com")
    const cy = await signIn(client, "cy@example.com")

    expect(ids(await client.listUsers())).toEqual([ada, bob, cy].sort())

    await end(ada)
    expect(ids(await client.listUsers())).toEqual([bob, cy].sort())
    expect(await stored()).toEqual([bob, cy].sort())
  })

  it.each([
    ["a broken escape", "%E0%A4%A.AAAA"],
    ["raw whitespace", "a b.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA%3D"]
  ])("refuses %s as malformed", async (_, sessions) => {
    const { context, start, signIn } = await nativeApp()
    await signIn(start(), "ada@example.com")
    const token = required(await start().getToken(), "token")

    const response = await context.auth.handler(
      request("GET", "/api/auth/users", {
        token,
        headers: { "x-auth-transport": "bearer", [SESSIONS_HEADER]: sessions }
      })
    )

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: "invalidField" })
  })
})
