import { afterEach, describe, expect, it, vi } from "vitest"
import { createAuthClient } from "../../../src/client/core/create-auth-client"
import type { SessionStorage } from "../../../src/client/lib/session-storage"
import type { WebauthnAdapter } from "../../../src/client/lib/webauthn"
import { createTestServer } from "../../helpers/create-test-server"
import { required } from "../../helpers/required"
import { createAuthenticator, ORIGIN } from "../../helpers/webauthn"

afterEach(() => {
  vi.restoreAllMocks()
})

async function passkeyApp() {
  const server = await createTestServer()
  const heldStarts: Array<() => void> = []
  let starts = 0
  let holdStarts = false
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const { action } = JSON.parse(String(init?.body)) as { action: string }
    const response = await server.auth.handler(
      new Request(input as string, init)
    )
    if (action === "start_passkey_signin") {
      starts += 1
      if (holdStarts)
        await new Promise<void>((release) => heldStarts.push(release))
    }
    return response
  })

  const authenticator = await createAuthenticator()
  const events: string[] = []
  const answers: Array<() => void> = []
  const prompt = <Result>(
    name: string,
    signal: AbortSignal,
    answer: () => Promise<Result>
  ) => {
    events.push(`open ${name}`)
    return new Promise<Result>((resolve, reject) => {
      signal.addEventListener("abort", () => {
        events.push(`abort ${name}`)
        reject(signal.reason)
      })
      answers.push(() => resolve(answer()))
    })
  }
  let promptCreates = false
  const webauthn: WebauthnAdapter = {
    get: ({ challenge, mediation, signal }) =>
      prompt(mediation ?? "button", signal, () =>
        authenticator.assertion(challenge)
      ),
    create: ({ signal }) =>
      promptCreates
        ? prompt("create", signal, () => authenticator.registration())
        : authenticator.registration()
  }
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
  const client = createAuthClient({ baseURL: ORIGIN, sessionStorage, webauthn })
  const lastCode = () => required(server.sentCodes.at(-1), "code").code
  const register = async () => {
    await client.startPasskeyRegistration()
    await client.sendIdentityCode()
    await client.verifyIdentity({ code: lastCode() })
  }

  await client.sendSignInCode({ email: "ada@example.com" })
  const { user } = await client.signInWithCode({ code: lastCode() })

  return {
    client,
    user,
    events,
    register,
    starts: () => starts,
    signOutWithPasskey: async () => {
      await register()
      await client.setPasskeyWebauthnCredential({ userName: "ada@example.com" })
      await client.setPasskeyName({ passkeyName: "Phone" })
      await client.signOut()
      holdStarts = true
    },
    promptCreates: () => {
      promptCreates = true
    },
    startsHeld: (count: number) =>
      vi.waitFor(() => expect(heldStarts).toHaveLength(count)),
    releaseStart: (index: number) => required(heldStarts[index], "start")(),
    promptsOpen: (count: number) =>
      vi.waitFor(() => expect(answers).toHaveLength(count)),
    answer: (index: number) => required(answers[index], "prompt")()
  }
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 20))

describe("a passkey call that arrives already aborted", () => {
  it.each([
    ["button", undefined],
    ["autofill", "conditional" as const]
  ])("leaves a pending %s start alone", async (_, mediation) => {
    const app = await passkeyApp()
    await app.signOutWithPasskey()
    const pending = app.client.signInWithPasskey(mediation ? { mediation } : {})
    await app.startsHeld(1)

    await expect(
      app.client.signInWithPasskey({ signal: AbortSignal.abort() })
    ).rejects.toMatchObject({ name: "AbortError" })
    await expect(
      app.client.signInWithPasskey({
        mediation: "conditional",
        signal: AbortSignal.abort()
      })
    ).rejects.toMatchObject({ name: "AbortError" })
    await settled()
    expect(app.starts()).toBe(1)

    app.releaseStart(0)
    await app.promptsOpen(1)
    app.answer(0)
    expect((await pending).user.id).toBe(app.user.id)
    expect(app.events).toEqual([`open ${mediation ?? "button"}`])
  })

  it("leaves an open sign-in prompt alone and starts nothing", async () => {
    const app = await passkeyApp()
    await app.signOutWithPasskey()
    const autofill = app.client.signInWithPasskey({ mediation: "conditional" })
    await app.startsHeld(1)
    app.releaseStart(0)
    await app.promptsOpen(1)

    await expect(
      app.client.signInWithPasskey({ signal: AbortSignal.abort() })
    ).rejects.toMatchObject({ name: "AbortError" })
    await settled()
    expect(app.starts()).toBe(1)

    app.answer(0)
    expect((await autofill).user.id).toBe(app.user.id)
    expect(app.events).toEqual(["open conditional"])
  })

  it("leaves an open registration prompt alone", async () => {
    const app = await passkeyApp()
    await app.register()
    app.promptCreates()
    const registration = app.client.setPasskeyWebauthnCredential({
      userName: "ada@example.com"
    })
    await app.promptsOpen(1)

    await expect(
      app.client.setPasskeyWebauthnCredential({
        userName: "ada@example.com",
        signal: AbortSignal.abort()
      })
    ).rejects.toMatchObject({ name: "AbortError" })
    await expect(
      app.client.signInWithPasskey({
        mediation: "conditional",
        signal: AbortSignal.abort()
      })
    ).rejects.toMatchObject({ name: "AbortError" })
    await settled()
    expect(app.starts()).toBe(0)

    app.answer(0)
    await expect(registration).resolves.toHaveProperty("passkeyNameSuggestion")
    expect(app.events).toEqual(["open create"])
  })
})
