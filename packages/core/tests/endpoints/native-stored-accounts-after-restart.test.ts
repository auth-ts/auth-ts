import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthClient } from "../../src/client/core/create-auth-client"
import { createAuthClient } from "../../src/client/core/create-auth-client"
import { decodeToken } from "../../src/client/lib/decode-token"
import type { SessionStorage } from "../../src/client/lib/session-storage"
import {
  createTestServer,
  type TestServer
} from "../helpers/create-test-server"
import { required } from "../helpers/required"

const origin = "https://app.example.com"

async function nativeApp(multiUser: boolean) {
  const context = await createTestServer({ guest: true, multiUser })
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
  const signIn = async (client: AuthClient, email: string) => {
    await client.sendSignInCode({ email })
    const result = await client.signInWithCode({
      code: required(context.sentCodes.at(-1), "code").code
    })
    if (!("user" in result)) throw new Error("No sign-in")
    return result
  }
  const end = (userId: string) =>
    context.db.delete({ table: "sessions", where: { userId: { eq: userId } } })

  return { context, start, signIn, end }
}

const subject = (token: string | null) =>
  decodeToken(required(token, "token"))?.claims.sub

const guests = (context: TestServer) =>
  context.db.users().filter(({ type }) => type === "guest")

afterEach(() => {
  vi.restoreAllMocks()
})

describe("native stored accounts after a restart", () => {
  it("refuses a guest while a parked account is live", async () => {
    const { context, start, signIn, end } = await nativeApp(true)
    const client = start()
    const ada = await signIn(client, "ada@example.com")
    const bob = await signIn(client, "bob@example.com")
    await end(bob.user.id)

    const restarted = start()

    await expect(restarted.signInAsGuest()).rejects.toMatchObject({
      errorCode: "guest_requires_sign_out"
    })
    expect(guests(context)).toHaveLength(0)
    expect(subject(await restarted.getToken())).toBe(ada.user.id)
    expect((await restarted.listUsers()).map(({ id }) => id)).toEqual([
      ada.user.id
    ])
  })

  it("answers the live account's token on the first call", async () => {
    const { start, signIn, end } = await nativeApp(true)
    const client = start()
    const ada = await signIn(client, "ada@example.com")
    const bob = await signIn(client, "bob@example.com")
    await end(bob.user.id)

    expect(subject(await start().getToken())).toBe(ada.user.id)
  })

  it("skips every ended account before answering", async () => {
    const { start, signIn, end } = await nativeApp(true)
    const client = start()
    const ada = await signIn(client, "ada@example.com")
    const bob = await signIn(client, "bob@example.com")
    const cy = await signIn(client, "cy@example.com")
    await client.switchUser({ userId: bob.user.id })
    await end(bob.user.id)
    await end(cy.user.id)

    expect(subject(await start().getToken())).toBe(ada.user.id)
  })

  it("signs in a guest once every stored account has ended", async () => {
    const { context, start, signIn, end } = await nativeApp(true)
    const client = start()
    const ada = await signIn(client, "ada@example.com")
    const bob = await signIn(client, "bob@example.com")
    await end(ada.user.id)
    await end(bob.user.id)

    const restarted = start()
    const guest = await restarted.signInAsGuest()

    expect(guests(context)).toHaveLength(1)
    expect(await restarted.getToken()).toBe(guest.token)
    expect((await restarted.listUsers()).map(({ id }) => id)).toEqual([
      guest.user.id
    ])
  })

  it("signs in a guest once the single account has ended", async () => {
    const { context, start, signIn, end } = await nativeApp(false)
    const client = start()
    await signIn(client, "ada@example.com")
    const bob = await signIn(client, "bob@example.com")
    await end(bob.user.id)

    const restarted = start()
    expect(await restarted.getToken()).toBeNull()
    const guest = await restarted.signInAsGuest()

    expect(guests(context)).toHaveLength(1)
    expect(await restarted.getToken()).toBe(guest.token)
  })

  it("refuses a guest while the single account is live", async () => {
    const { context, start, signIn } = await nativeApp(false)
    const client = start()
    await signIn(client, "ada@example.com")
    const bob = await signIn(client, "bob@example.com")

    const restarted = start()

    await expect(restarted.signInAsGuest()).rejects.toMatchObject({
      errorCode: "guest_requires_sign_out"
    })
    expect(guests(context)).toHaveLength(0)
    expect(subject(await restarted.getToken())).toBe(bob.user.id)
  })
})
