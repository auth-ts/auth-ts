import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AuthClient } from "../../src/client/core/create-auth-client"
import { createAuthClient } from "../../src/client/core/create-auth-client"
import type { SessionStorage } from "../../src/client/lib/session-storage"
import { createSessionStore } from "../../src/client/lib/session-storage"
import { SESSIONS_HEADER } from "../../src/shared/session-transport"
import { createTestServer } from "../helpers/create-test-server"
import {
  action,
  errorCodeOf,
  refreshCookie,
  valuesOf
} from "../helpers/request"
import { required } from "../helpers/required"

const origin = "https://app.example.com"
const DAY = 24 * 60 * 60 * 1000
const START = new Date("2026-01-01T09:00:00.000Z").getTime()

async function device() {
  const context = await createTestServer({ multiUser: true })
  const seen: Request[] = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const incoming = new Request(String(url), init)
    seen.push(incoming.clone())
    return context.auth.handler(incoming)
  })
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
  const client = createAuthClient({ baseURL: origin, sessionStorage: storage })
  const signIn = async (email: string, on: AuthClient = client) => {
    await on.sendSignInCode({ email })
    const result = await on.signInWithCode({
      code: required(context.sentCodes.at(-1), "code").code
    })
    if (!("user" in result)) throw new Error("No sign-in")
    return result
  }
  const stored = async () =>
    (await createSessionStore(storage, origin, "/api/auth").read()).accounts
  const updatedAt = (userId: string) =>
    required(
      context.db.sessions().find((session) => session.userId === userId),
      "session"
    ).updatedAt.getTime()

  return { context, client, seen, signIn, stored, updatedAt }
}

const ids = (users: Array<{ id: string }>) => users.map(({ id }) => id).sort()

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(START)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe("native listUsers", () => {
  it("never keeps a parked account alive", async () => {
    const { client, signIn, stored, updatedAt } = await device()
    const ada = await signIn("ada@example.com")
    const bob = await signIn("bob@example.com")
    await client.switchUser({ userId: bob.user.id })
    const parked = updatedAt(ada.user.id)

    for (const day of [4, 8]) {
      vi.setSystemTime(START + day * DAY)
      expect(ids(await client.listUsers()), `day ${day}`).toEqual(
        [ada.user.id, bob.user.id].sort()
      )
      expect(updatedAt(ada.user.id), `day ${day}`).toBe(parked)
    }

    vi.setSystemTime(START + 12 * DAY)
    expect(ids(await client.listUsers())).toEqual([bob.user.id])
    expect(updatedAt(ada.user.id)).toBe(parked)
    expect(Object.keys(await stored())).toEqual([bob.user.id])
  })

  it("sends every stored credential in one request", async () => {
    const { client, seen, signIn, stored } = await device()
    await signIn("ada@example.com")
    await signIn("bob@example.com")
    seen.length = 0

    await client.listUsers()

    expect(
      await Promise.all(
        seen.map(
          async (sent) =>
            ((await sent.clone().json()) as { action: string }).action
        )
      )
    ).toEqual(["get_users"])
    const sent = required(seen[0], "request").headers.get(SESSIONS_HEADER)
    expect(sent?.split(",").map(decodeURIComponent).sort()).toEqual(
      Object.values(await stored()).sort()
    )
  })
})

describe("get_users under bearer transport", () => {
  const list = (token: string, sessions?: string) =>
    action(
      "get_users",
      {},
      {
        token,
        headers: {
          "x-auth-transport": "bearer",
          ...(sessions === undefined ? {} : { [SESSIONS_HEADER]: sessions })
        }
      }
    )

  it("credits a session to its row's owner only", async () => {
    const { context, signIn, stored } = await device()
    const ada = await signIn("ada@example.com")
    const bob = await signIn("bob@example.com")
    const accounts = await stored()
    const adaToken = required(accounts[ada.user.id], "ada")
    const bobToken = required(accounts[bob.user.id], "bob")
    const forged = `${adaToken.slice(0, adaToken.lastIndexOf("."))}${bobToken.slice(bobToken.lastIndexOf("."))}`

    const onlyBob = await context.auth.handler(list(ada.token, bobToken))
    expect(ids(await valuesOf<Array<{ id: string }>>(onlyBob))).toEqual([
      bob.user.id
    ])
    const mixed = await context.auth.handler(list(bob.token, forged))
    expect(await valuesOf(mixed)).toEqual([])
  })

  it("lists nobody without the header", async () => {
    const { context, signIn } = await device()
    const ada = await signIn("ada@example.com")

    const response = await context.auth.handler(list(ada.token))

    expect(response.status).toBe(200)
    expect(await valuesOf(response)).toEqual([])
  })

  it.each([
    ["garbage", () => "not a credential"],
    ["an empty secret", () => "session."],
    ["a short secret", () => "session.AAAA"],
    ["too many credentials", (token: string) => Array(51).fill(token).join()],
    [
      "too long a header",
      (token: string) =>
        `${"s".repeat(8192)}${token.slice(token.lastIndexOf("."))}`
    ]
  ])("refuses %s as malformed", async (_, sessions) => {
    const { context, signIn, stored } = await device()
    const ada = await signIn("ada@example.com")
    const token = required((await stored())[ada.user.id], "ada")

    const response = await context.auth.handler(
      list(ada.token, sessions(token))
    )

    expect(response.status).toBe(400)
    expect(await errorCodeOf(response)).toBe("invalid_field")
  })

  it("ignores the header under cookie transport", async () => {
    const { context, signIn, stored } = await device()
    const ada = await signIn("ada@example.com")
    const bob = await signIn("bob@example.com")
    const accounts = await stored()
    const adaToken = required(accounts[ada.user.id], "ada")

    const response = await context.auth.handler(
      action(
        "get_users",
        {},
        {
          token: ada.token,
          cookies: { [refreshCookie(ada.user.id, adaToken)]: adaToken },
          headers: {
            [SESSIONS_HEADER]: required(accounts[bob.user.id], "bob")
          }
        }
      )
    )

    expect(ids(await valuesOf<Array<{ id: string }>>(response))).toEqual([
      ada.user.id
    ])
  })
})
