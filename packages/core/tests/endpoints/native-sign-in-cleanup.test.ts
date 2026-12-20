import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthClient } from "../../src/client/core/create-auth-client"
import { createAuthClient } from "../../src/client/core/create-auth-client"
import type { SessionStorage } from "../../src/client/lib/session-storage"
import {
  createTestServer,
  type TestServer
} from "../helpers/create-test-server"
import { required } from "../helpers/required"

afterEach(() => {
  vi.restoreAllMocks()
})

async function setUp() {
  const server = await createTestServer({ multiUser: true })
  let release = () => {}
  let reached = false
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let holding = false
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const incoming = new Request(String(url), init)
    const { action } = (await incoming.clone().json()) as { action: string }
    if (holding && action === "get_access_token") {
      holding = false
      reached = true
      await gate
    }
    return server.auth.handler(incoming)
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
  const client = createAuthClient({
    baseURL: "https://app.example.com",
    sessionStorage
  })
  const ada = await signIn(server, client, "ada@example.com")
  const grace = await signIn(server, client, "grace@example.com")
  await client.switchUser({ userId: ada.user.id })
  holding = true
  const signingIn = signIn(server, client, "ada@example.com")
  await vi.waitFor(() => expect(reached).toBe(true))

  return { server, client, ada, grace, signingIn, release }
}

async function signIn(server: TestServer, client: AuthClient, email: string) {
  await client.sendSignInCode({ email })
  return client.signInWithCode({
    code: required(server.sentCodes.at(-1), "code").code
  })
}

describe("a native sign-in awaiting its cleanup", () => {
  it("returns its own user and token after a switch", async () => {
    const { client, ada, grace, signingIn, release } = await setUp()

    await client.switchUser({ userId: grace.user.id })
    release()
    const signedIn = await signingIn

    expect(signedIn.user.id).toBe(ada.user.id)
    expect(client.decodeToken(signedIn.token)?.claims.sub).toBe(ada.user.id)
  })

  it("keeps an identity check started meanwhile", async () => {
    const { server, client, signingIn, release } = await setUp()

    await client.startEmailUpdate()
    release()
    await signingIn
    await client.sendIdentityCode()

    expect(
      await client.verifyIdentity({
        code: required(server.sentCodes.at(-1), "code").code
      })
    ).toEqual({ verifyingAction: "email_address_update" })
  })
})
