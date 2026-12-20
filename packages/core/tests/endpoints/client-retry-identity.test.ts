import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthClient } from "../../src/client/core/create-auth-client"
import { createAuthClient } from "../../src/client/core/create-auth-client"
import type { SessionStorage } from "../../src/client/lib/session-storage"
import type { AuthOptions } from "../../src/core/auth-options"
import { createTestServer } from "../helpers/create-test-server"
import { readSetCookies } from "../helpers/request"
import { required } from "../helpers/required"

const origin = "https://app.example.com"

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function connect(native: boolean, options: Partial<AuthOptions> = {}) {
  const server = await createTestServer(options)
  const jar = new Map<string, string>()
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
  const sent: string[] = []
  let beforeUpdate: (() => Promise<unknown>) | undefined
  let refusals = 0
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const headers = new Headers(init?.headers)
    if (!native) {
      headers.set("sec-fetch-site", "same-origin")
      headers.set(
        "cookie",
        [...jar].map(([name, value]) => `${name}=${value}`).join("; ")
      )
    }
    const incoming = new Request(input as string, { ...init, headers })
    const { action } = (await incoming.clone().json()) as { action: string }
    sent.push(action)
    if (action === "update_user") {
      const run = beforeUpdate
      beforeUpdate = undefined
      await run?.()
      if (refusals-- > 0)
        return Response.json(
          { errorCode: "invalid_auth_session_token" },
          { status: 401 }
        )
    }
    const response = await server.auth.handler(incoming)
    if (!native)
      for (const [name, { value }] of readSetCookies(response)) {
        if (value === "") jar.delete(name)
        else jar.set(name, encodeURIComponent(value))
      }

    return response
  })
  const client = () =>
    createAuthClient({
      baseURL: origin,
      ...(native ? { sessionStorage: storage } : {})
    })

  return {
    server,
    client,
    signIn: async (auth: AuthClient, email: string) => {
      await auth.sendSignInCode({ email })
      return auth.signInWithCode({
        code: required(server.sentCodes.at(-1), "code").code
      })
    },
    updates: () => sent.filter((action) => action === "update_user"),
    beforeNextUpdate(run: () => Promise<unknown>) {
      beforeUpdate = run
    },
    refuseNextUpdate() {
      refusals = 1
    },
    nameOf: (userId: string) =>
      server.db.users().find((user) => user.id === userId)?.name
  }
}

describe("an authenticated request retried after its credential is refused", () => {
  it("is not resent as the account another tab left active", async () => {
    const browser = await connect(false, { multiUser: true })
    const first = browser.client()
    const second = browser.client()
    const ada = await browser.signIn(first, "ada@example.com")
    const grace = await browser.signIn(second, "grace@example.com")
    await second.signOut({ userId: ada.user.id })

    await expect(first.updateUser({ name: "Ada" })).rejects.toMatchObject({
      name: "AuthError",
      errorCode: "user_mismatch",
      status: 403
    })

    expect(browser.updates()).toHaveLength(1)
    expect(browser.nameOf(grace.user.id)).toBeNull()
    expect(first.decodeToken((await first.getToken()) ?? "")?.claims.sub).toBe(
      grace.user.id
    )
  })

  it("is not resent as the account a replacing sign-in left active", async () => {
    const browser = await connect(false)
    const first = browser.client()
    await browser.signIn(first, "ada@example.com")
    const grace = await browser.signIn(browser.client(), "grace@example.com")

    await expect(first.updateUser({ name: "Ada" })).rejects.toMatchObject({
      errorCode: "user_mismatch"
    })

    expect(browser.updates()).toHaveLength(1)
    expect(browser.nameOf(grace.user.id)).toBeNull()
  })

  it("is not resent as the account shared native storage moved to", async () => {
    const device = await connect(true, { multiUser: true })
    const first = device.client()
    const grace = await device.signIn(first, "grace@example.com")
    const ada = await device.signIn(first, "ada@example.com")
    const second = device.client()
    device.beforeNextUpdate(() => second.signOut({ userId: ada.user.id }))

    await expect(first.updateUser({ name: "Ada" })).rejects.toMatchObject({
      name: "AuthError",
      errorCode: "user_mismatch",
      status: 403
    })

    expect(device.updates()).toHaveLength(1)
    expect(device.nameOf(grace.user.id)).toBeNull()
    expect(first.decodeToken((await first.getToken()) ?? "")?.claims.sub).toBe(
      grace.user.id
    )
  })

  it.each([
    ["browser", false],
    ["native", true]
  ])("is resent once as the same user on a %s client", async (_, native) => {
    const context = await connect(native)
    const client = context.client()
    const ada = await context.signIn(client, "ada@example.com")
    context.refuseNextUpdate()

    expect(await client.updateUser({ name: "Ada" })).toMatchObject({
      id: ada.user.id,
      name: "Ada"
    })

    expect(context.updates()).toHaveLength(2)
    expect(context.nameOf(ada.user.id)).toBe("Ada")
  })

  it.each([
    ["with multiUser", true],
    ["without multiUser", false]
  ])(
    "is sent after the same user signed in again from another native client %s",
    async (_, multiUser) => {
      const device = await connect(true, { multiUser })
      const first = device.client()
      const ada = await device.signIn(first, "ada@example.com")
      await device.signIn(device.client(), "ada@example.com")

      expect(await first.updateUser({ name: "Ada" })).toMatchObject({
        id: ada.user.id,
        name: "Ada"
      })
      expect(device.updates()).toHaveLength(1)
    }
  )

  it("lets a native client start and continue a flow after the same user signed in again elsewhere", async () => {
    const device = await connect(true)
    const first = device.client()
    await device.signIn(first, "ada@example.com")
    await device.signIn(device.client(), "ada@example.com")
    const codes = device.server.sentCodes.length

    await first.startEmailUpdate()
    await first.sendIdentityCode()

    expect(device.server.sentCodes).toHaveLength(codes + 1)
  })

  it("is resent once after the same user signed in again in another tab", async () => {
    const browser = await connect(false)
    const first = browser.client()
    const ada = await browser.signIn(first, "ada@example.com")
    await browser.signIn(browser.client(), "ada@example.com")

    expect(await first.updateUser({ name: "Ada" })).toMatchObject({
      id: ada.user.id,
      name: "Ada"
    })
    expect(browser.updates()).toHaveLength(2)
  })
})

describe("an authenticated request made after another client changed the account", () => {
  const HELD_TOKEN_IS_SPENT = 59 * 60_000 + 55_000

  it.each([
    ["with multiUser", { multiUser: true }],
    ["without multiUser", {}]
  ])(
    "is not sent as the account another tab signed in to %s",
    async (_, options) => {
      vi.useFakeTimers({ toFake: ["Date"] })
      const browser = await connect(false, options)
      const first = browser.client()
      await browser.signIn(first, "ada@example.com")
      const grace = await browser.signIn(browser.client(), "grace@example.com")
      vi.setSystemTime(Date.now() + HELD_TOKEN_IS_SPENT)

      await expect(first.updateUser({ name: "Ada" })).rejects.toMatchObject({
        name: "AuthError",
        errorCode: "user_mismatch",
        status: 403
      })

      expect(browser.updates()).toHaveLength(0)
      expect(browser.nameOf(grace.user.id)).toBeNull()
    }
  )

  it("is not sent as the account another tab switched to", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const browser = await connect(false, { multiUser: true })
    const first = browser.client()
    const second = browser.client()
    const ada = await browser.signIn(first, "ada@example.com")
    const grace = await browser.signIn(second, "grace@example.com")
    await first.switchUser({ userId: ada.user.id })
    await second.switchUser({ userId: grace.user.id })
    vi.setSystemTime(Date.now() + HELD_TOKEN_IS_SPENT)

    await expect(first.updateUser({ name: "Ada" })).rejects.toMatchObject({
      errorCode: "user_mismatch"
    })

    expect(browser.updates()).toHaveLength(0)
  })

  it("does not answer a read with the other account's data", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const browser = await connect(false, { multiUser: true })
    const first = browser.client()
    await browser.signIn(first, "ada@example.com")
    await browser.signIn(browser.client(), "grace@example.com")
    vi.setSystemTime(Date.now() + HELD_TOKEN_IS_SPENT)

    await expect(first.listPasskeys()).rejects.toMatchObject({
      errorCode: "user_mismatch"
    })
  })

  it.each([
    ["with multiUser", true],
    ["without multiUser", false]
  ])(
    "is not sent as the account shared native storage moved to %s",
    async (_, multiUser) => {
      const device = await connect(true, { multiUser })
      const first = device.client()
      await device.signIn(first, "ada@example.com")
      const grace = await device.signIn(device.client(), "grace@example.com")

      await expect(first.updateUser({ name: "Ada" })).rejects.toMatchObject({
        name: "AuthError",
        errorCode: "user_mismatch",
        status: 403
      })

      expect(device.updates()).toHaveLength(0)
      expect(device.nameOf(grace.user.id)).toBeNull()
    }
  )

  it.each([
    ["browser", false],
    ["native", true]
  ])(
    "is sent once getToken has reported the new account on a %s client",
    async (_, native) => {
      vi.useFakeTimers({ toFake: ["Date"] })
      const context = await connect(native, { multiUser: true })
      const first = context.client()
      await context.signIn(first, "ada@example.com")
      const grace = await context.signIn(context.client(), "grace@example.com")
      vi.setSystemTime(Date.now() + HELD_TOKEN_IS_SPENT)

      expect(
        first.decodeToken((await first.getToken()) ?? "")?.claims.sub
      ).toBe(grace.user.id)
      expect(await first.updateUser({ name: "Grace" })).toMatchObject({
        id: grace.user.id
      })
    }
  )

  it.each([
    ["browser", false],
    ["native", true]
  ])("is sent by a %s client that held no token", async (_, native) => {
    const context = await connect(native)
    const grace = await context.signIn(context.client(), "grace@example.com")

    expect(await context.client().updateUser({ name: "Grace" })).toMatchObject({
      id: grace.user.id
    })
  })

  it.each([
    ["browser", false],
    ["native", true]
  ])(
    "is sent as the account this %s client switched or signed in to",
    async (_, native) => {
      vi.useFakeTimers({ toFake: ["Date"] })
      const context = await connect(native, { multiUser: true })
      const client = context.client()
      const ada = await context.signIn(client, "ada@example.com")
      const grace = await context.signIn(client, "grace@example.com")

      expect(await client.updateUser({ name: "Grace" })).toMatchObject({
        id: grace.user.id
      })
      await client.switchUser({ userId: ada.user.id })
      vi.setSystemTime(Date.now() + HELD_TOKEN_IS_SPENT)

      expect(await client.updateUser({ name: "Ada" })).toMatchObject({
        id: ada.user.id
      })
    }
  )
})
