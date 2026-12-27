import { resolve } from "node:path"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

const examples = ["tanstack-start-d1", "tanstack-start-mongodb", "tanstack-start-neon"] as const

const accounts = {
  a: { sessionId: "session-a", userId: "user-a", emailAddress: "a@example.com" },
  b: { sessionId: "session-b", userId: "user-b", emailAddress: "b@example.com" }
}

interface AuthClientModule {
  authClient: { sendAction: (action: string) => Promise<unknown> }
  setShownSessionId: (sessionId: string) => void
}

interface PasskeyUsernameModule {
  updatePasskeyUsername: () => Promise<void>
}

// The account that the session cookie belongs to, which every tab shares.
let active = accounts.a
const signal = vi.fn(async () => {})

// Runs the handlers here instead of sending a request.
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = {
      validator: () => builder,
      handler: (handler: (options: unknown) => unknown) => async (options: unknown) =>
        await handler(options)
    }

    return builder
  }
}))

beforeEach(() => {
  active = accounts.a
  const PublicKeyCredential = { signalCurrentUserDetails: signal }
  vi.stubGlobal("PublicKeyCredential", PublicKeyCredential)
  vi.stubGlobal("window", { PublicKeyCredential, location: { hostname: "example.com" } })
})

afterEach(() => {
  signal.mockClear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.resetModules()
})

async function loadExample(example: (typeof examples)[number]) {
  const lib = resolve(import.meta.dirname, "../../../examples", example, "src/lib")

  vi.doMock(`${lib}/auth.ts`, () => ({
    auth: { getUser: async (id: string) => ({ id, emailAddress: active.emailAddress }) }
  }))

  vi.doMock(`${lib}/session.ts`, () => ({
    requireSession: async () => ({ session: { id: active.sessionId, userId: active.userId } })
  }))

  const { authClient, setShownSessionId } = (await import(
    `${lib}/auth-client.ts`
  )) as AuthClientModule

  const { updatePasskeyUsername } = (await import(
    `${lib}/passkey-username.ts`
  )) as PasskeyUsernameModule

  setShownSessionId(accounts.a.sessionId)
  return { authClient, updatePasskeyUsername }
}

describe.each(examples)("%s", (example) => {
  test("updates the name of the user's passkeys", async () => {
    const { updatePasskeyUsername } = await loadExample(example)
    await updatePasskeyUsername()

    expect(signal).toHaveBeenCalledExactlyOnceWith({
      rpId: "example.com",
      userId: Buffer.from(accounts.a.userId).toString("base64url"),
      name: accounts.a.emailAddress,
      displayName: accounts.a.emailAddress
    })
  })

  test("doesn't update another account's passkeys after a switch in another tab", async () => {
    const { authClient, updatePasskeyUsername } = await loadExample(example)

    // The server saves the change for the first account. Another tab switches before the response.
    vi.stubGlobal("fetch", async () => {
      active = accounts.b
      return Response.json({ ok: true, values: {} })
    })

    const errors = vi.spyOn(console, "error")
    await authClient.sendAction("verify_email_address_update_new_email_address_verification_code")
    expect(active).toBe(accounts.b)
    await updatePasskeyUsername()

    expect(signal).not.toHaveBeenCalled()
    expect(errors).not.toHaveBeenCalled()
  })
})
