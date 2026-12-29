import { readdir, readFile } from "node:fs/promises"
import { resolve, sep } from "node:path"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

const examples = ["tanstack-start-d1", "tanstack-start-mongodb", "tanstack-start-neon"] as const

const accounts = {
  a: { sessionId: "session-a", userId: "user-a", emailAddress: "a@example.com" },
  b: { sessionId: "session-b", userId: "user-b", emailAddress: "b@example.com" }
}

interface AuthClientModule {
  authClient: { sendAction: (action: string) => Promise<unknown> }
  getShownSessionId: () => string | undefined
  setShownSessionId: (sessionId: string) => void
}

interface PasskeyUsernameModule {
  updatePasskeyUsername: (sessionId: string | undefined) => Promise<void>
}

// The account that the session cookie belongs to, which every tab shares.
let active = accounts.a
let hasPasskeys = true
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
  hasPasskeys = true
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
    auth: {
      getUser: async (id: string) => ({ id, emailAddress: active.emailAddress }),
      getUserPasskeys: async (userId: string) =>
        hasPasskeys
          ? [{ webauthnUserHandle: `handle-${userId}` }, { webauthnUserHandle: `handle-${userId}` }]
          : []
    }
  }))

  vi.doMock(`${lib}/session.ts`, () => ({
    requireSession: async () => ({ session: { id: active.sessionId, userId: active.userId } })
  }))

  const authClientModule = (await import(`${lib}/auth-client.ts`)) as AuthClientModule

  const { updatePasskeyUsername } = (await import(
    `${lib}/passkey-username.ts`
  )) as PasskeyUsernameModule

  authClientModule.setShownSessionId(accounts.a.sessionId)
  return { ...authClientModule, updatePasskeyUsername }
}

describe.each(examples)("%s", (example) => {
  test("updates the name of the user's passkeys", async () => {
    const { getShownSessionId, updatePasskeyUsername } = await loadExample(example)
    await updatePasskeyUsername(getShownSessionId())

    expect(signal).toHaveBeenCalledExactlyOnceWith({
      rpId: "example.com",
      userId: Buffer.from(`handle-${accounts.a.userId}`).toString("base64url"),
      name: accounts.a.emailAddress,
      displayName: accounts.a.emailAddress
    })
  })

  test("has nothing to update for someone without passkeys", async () => {
    const { getShownSessionId, updatePasskeyUsername } = await loadExample(example)
    const errors = vi.spyOn(console, "error")
    hasPasskeys = false
    await updatePasskeyUsername(getShownSessionId())
    expect(signal).not.toHaveBeenCalled()
    expect(errors).not.toHaveBeenCalled()
  })

  // This page still shows the first account, or loaded the second one during the request.
  test.each([accounts.a, accounts.b])(
    "doesn't update another account's passkeys after a switch in another tab, showing $sessionId",
    async (shown) => {
      const { authClient, getShownSessionId, setShownSessionId, updatePasskeyUsername } =
        await loadExample(example)

      // The server saves the change for the first account. Another tab switches before the response.
      vi.stubGlobal("fetch", async () => {
        active = accounts.b
        setShownSessionId(shown.sessionId)
        return Response.json({ ok: true, requestId: "a", values: {} })
      })

      const errors = vi.spyOn(console, "error")
      const sessionId = getShownSessionId()

      await authClient.sendAction("verify_email_address_update_new_email_address_verification_code")

      expect(active).toBe(accounts.b)
      expect(getShownSessionId()).toBe(shown.sessionId)
      await updatePasskeyUsername(sessionId)

      expect(signal).not.toHaveBeenCalled()
      expect(errors).not.toHaveBeenCalled()
    }
  )

  // The test above can't see where the pages get the ID. The examples don't name passkeys after the
  // username, so changing it must not update them.
  test("updates passkeys only after email and phone changes, for the session before each", async () => {
    const routes = resolve(import.meta.dirname, "../../../examples", example, "src/routes")
    const files = await readdir(routes, { recursive: true, encoding: "utf8" })
    const updates: string[] = []

    for (const file of files.filter((name) => name.endsWith(".tsx"))) {
      const source = await readFile(resolve(routes, file), "utf8")
      const calls = source.split("updatePasskeyUsername(").slice(0, -1)

      for (const before of calls) {
        const change = before.slice(before.lastIndexOf("void run("))

        expect(change, file).toMatch(
          /getShownSessionId\(\)\s+const result = await authClient\.send/
        )

        updates.push(file.split(sep).join("/"))
      }
    }

    expect(updates.sort()).toEqual([
      "update-email-address/set-new-email-address.tsx",
      "update-email-address/verify-new-email-address.tsx",
      "update-phone-number/set-new-phone-number.tsx",
      "update-phone-number/verify-new-phone-number.tsx"
    ])
  })
})
