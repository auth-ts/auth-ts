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

async function signedOutWithPasskey() {
  const server = await createTestServer()
  const heldStarts: Array<() => void> = []
  let holdStarts = false
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input as string, init)
    const { action } = (await request.clone().json()) as { action: string }
    const response = await server.auth.handler(request)
    if (holdStarts && action === "start_passkey_signin")
      await new Promise<void>((release) => heldStarts.push(release))
    return response
  })

  const authenticator = await createAuthenticator()
  const events: string[] = []
  const answers: Array<() => void> = []
  const webauthn: WebauthnAdapter = {
    get: ({ challenge, mediation, signal }) => {
      const prompt = mediation ?? "button"
      events.push(`open ${prompt}`)

      return new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => {
          events.push(`abort ${prompt}`)
          reject(signal.reason)
        })
        answers.push(() => resolve(authenticator.assertion(challenge)))
      })
    },
    create: () => authenticator.registration()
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

  await client.sendSignInCode({ email: "ada@example.com" })
  const { user } = await client.signInWithCode({ code: lastCode() })
  await client.startPasskeyRegistration()
  await client.sendIdentityCode()
  await client.verifyIdentity({ code: lastCode() })
  await client.setPasskeyWebauthnCredential({ userName: "ada@example.com" })
  await client.setPasskeyName({ passkeyName: "Phone" })
  await client.signOut()
  holdStarts = true

  return {
    server,
    client,
    user,
    events,
    startsHeld: (count: number) =>
      vi.waitFor(() => expect(heldStarts).toHaveLength(count)),
    releaseStart: (index: number) => required(heldStarts[index], "start")(),
    promptsOpen: (count: number) =>
      vi.waitFor(() => expect(answers).toHaveLength(count)),
    answer: (index: number) => required(answers[index], "prompt")()
  }
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 20))

describe("passkey autofill and the button, started together", () => {
  it("opens only the button's prompt when its start answers first", async () => {
    const {
      client,
      user,
      events,
      startsHeld,
      releaseStart,
      promptsOpen,
      answer
    } = await signedOutWithPasskey()
    const autofill = client.signInWithPasskey({ mediation: "conditional" })
    const autofillFailure = autofill.catch((error: unknown) => error)
    const button = client.signInWithPasskey()
    await startsHeld(2)

    releaseStart(1)
    await promptsOpen(1)
    releaseStart(0)
    await settled()

    expect(events).toEqual(["open button"])
    expect(await autofillFailure).toMatchObject({ name: "AbortError" })
    answer(0)
    expect((await button).user.id).toBe(user.id)
    expect(events).toEqual(["open button"])
  })

  it("opens only the button's prompt when the autofill start answers first", async () => {
    const {
      client,
      user,
      events,
      startsHeld,
      releaseStart,
      promptsOpen,
      answer
    } = await signedOutWithPasskey()
    const autofill = client.signInWithPasskey({ mediation: "conditional" })
    const autofillFailure = autofill.catch((error: unknown) => error)
    const button = client.signInWithPasskey()
    await startsHeld(2)

    releaseStart(0)
    await settled()

    expect(events).toEqual([])
    expect(await autofillFailure).toMatchObject({ name: "AbortError" })
    releaseStart(1)
    await promptsOpen(1)
    answer(0)
    expect((await button).user.id).toBe(user.id)
    expect(events).toEqual(["open button"])
  })

  it("still closes an open autofill prompt for the button", async () => {
    const {
      client,
      user,
      events,
      startsHeld,
      releaseStart,
      promptsOpen,
      answer
    } = await signedOutWithPasskey()
    const autofill = client.signInWithPasskey({ mediation: "conditional" })
    const autofillFailure = autofill.catch((error: unknown) => error)
    await startsHeld(1)
    releaseStart(0)
    await promptsOpen(1)

    const button = client.signInWithPasskey()
    await promptsOpen(2)

    expect(await autofillFailure).toMatchObject({ name: "AbortError" })
    answer(1)
    expect((await button).user.id).toBe(user.id)
    expect(events).toEqual([
      "open conditional",
      "abort conditional",
      "open button"
    ])
  })
})

describe("cancelPasskeySignIn while the start is pending", () => {
  it("cancels that attempt and never opens its prompt", async () => {
    const { server, client, events, startsHeld, releaseStart } =
      await signedOutWithPasskey()
    const signIn = client.signInWithPasskey()
    const signInFailure = signIn.catch((error: unknown) => error)
    await startsHeld(1)

    const cancelled = client.cancelPasskeySignIn()
    releaseStart(0)

    await expect(cancelled).resolves.toBeUndefined()
    expect(await signInFailure).toMatchObject({ name: "AbortError" })
    await settled()
    expect(events).toEqual([])
    expect(server.db.rows("verifications")).toEqual([])
  })

  it("leaves a sign-in called after it alone", async () => {
    const {
      client,
      user,
      events,
      startsHeld,
      releaseStart,
      promptsOpen,
      answer
    } = await signedOutWithPasskey()
    const first = client.signInWithPasskey().catch((error: unknown) => error)
    await startsHeld(1)
    const cancelled = client.cancelPasskeySignIn()
    const second = client.signInWithPasskey()
    await startsHeld(2)

    releaseStart(0)
    await cancelled
    releaseStart(1)
    await promptsOpen(1)
    answer(0)

    expect(await first).toMatchObject({ name: "AbortError" })
    expect((await second).user.id).toBe(user.id)
    expect(events).toEqual(["open button"])
  })
})
