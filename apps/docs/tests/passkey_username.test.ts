import { resolve } from "node:path"
import { type ComponentType, createElement, isValidElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

const examples = ["tanstack-start-d1", "tanstack-start-mongodb", "tanstack-start-neon"] as const

const accounts = {
  a: { sessionId: "session-a", userId: "user-a", emailAddress: "a@example.com" },
  b: { sessionId: "session-b", userId: "user-b", emailAddress: "b@example.com" }
}

interface PasskeyUsernameModule {
  changePasskeyUsername: <Result extends { ok: boolean }>(
    sendChange: () => Promise<Result>
  ) => Promise<Result>
}

// The account that the session cookie belongs to, which every tab shares.
let active = accounts.a
let hasPasskeys = true
// What the pages asked the server for.
const serverCalls: Promise<unknown>[] = []
const signal = vi.fn(async () => {})
const navigate = vi.fn(async () => {})

// Runs the handlers here instead of sending a request.
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = {
      validator: () => builder,
      handler: (handler: (options: unknown) => Promise<unknown>) => (options: unknown) => {
        const call = handler(options)
        serverCalls.push(call)
        return call
      }
    }

    return builder
  }
}))

vi.mock("@tanstack/react-start/server", () => ({ getRequest: vi.fn(), deleteCookie: vi.fn() }))

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({
    ...options,
    useLoaderData: () => ({ userEmailAddress: "a@example.com", userPhoneNumber: "+14155550123" })
  }),
  useNavigate: () => navigate
}))

beforeEach(() => {
  active = accounts.a
  hasPasskeys = true
  serverCalls.length = 0
  const PublicKeyCredential = { signalCurrentUserDetails: signal }
  vi.stubGlobal("PublicKeyCredential", PublicKeyCredential)
  vi.stubGlobal("window", { PublicKeyCredential, location: { hostname: "example.com" } })
})

afterEach(() => {
  signal.mockClear()
  navigate.mockClear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.resetModules()
})

const getSource = (example: string) =>
  resolve(import.meta.dirname, "../../../examples", example, "src")

async function loadExample(example: string) {
  const lib = `${getSource(example)}/lib`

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

  const { setShownSessionId } = (await import(`${lib}/auth-client.ts`)) as {
    setShownSessionId: (sessionId: string) => void
  }

  const { changePasskeyUsername } = (await import(
    `${lib}/passkey-username.ts`
  )) as PasskeyUsernameModule

  setShownSessionId(accounts.a.sessionId)
  return { changePasskeyUsername, setShownSessionId }
}

// Nothing waits for the update, so without this a test could end before it signals.
async function finishUpdate(): Promise<void> {
  await Promise.all(serverCalls)
  await new Promise((next) => setTimeout(next))
}

function expectUpdate({ userId, emailAddress }: (typeof accounts)["a"]): void {
  expect(signal).toHaveBeenCalledExactlyOnceWith({
    rpId: "example.com",
    userId: Buffer.from(`handle-${userId}`).toString("base64url"),
    name: emailAddress,
    displayName: emailAddress
  })
}

describe.each(examples)("%s", (example) => {
  test("updates the name of the user's passkeys, and returns the result", async () => {
    const { changePasskeyUsername } = await loadExample(example)
    const result = { ok: true, values: {} }
    expect(await changePasskeyUsername(async () => result)).toBe(result)
    await finishUpdate()
    expectUpdate(accounts.a)
  })

  test("doesn't wait for the update", async () => {
    const { changePasskeyUsername } = await loadExample(example)
    const { promise, resolve } = Promise.withResolvers<void>()
    signal.mockImplementationOnce(() => promise)
    await changePasskeyUsername(async () => ({ ok: true }))
    expect(signal).not.toHaveBeenCalled()
    await finishUpdate()
    expect(signal).toHaveBeenCalledOnce()
    resolve()
  })

  test("has nothing to update for someone without passkeys", async () => {
    const { changePasskeyUsername } = await loadExample(example)
    const errors = vi.spyOn(console, "error")
    hasPasskeys = false
    await changePasskeyUsername(async () => ({ ok: true }))
    await finishUpdate()
    expect(serverCalls).toHaveLength(1)
    expect(signal).not.toHaveBeenCalled()
    expect(errors).not.toHaveBeenCalled()
  })

  test("updates nothing when the change fails", async () => {
    const { changePasskeyUsername } = await loadExample(example)
    const result = { ok: false, errorCode: "conflict" }
    expect(await changePasskeyUsername(async () => result)).toBe(result)
    const error = new Error("offline")
    await expect(changePasskeyUsername(() => Promise.reject(error))).rejects.toBe(error)
    await finishUpdate()
    expect(serverCalls).toHaveLength(0)
    expect(signal).not.toHaveBeenCalled()
  })

  // This page still shows the first account, or loaded the second one during the request.
  test.each([accounts.a, accounts.b])(
    "doesn't update another account's passkeys after a switch in another tab, showing $sessionId",
    async (shown) => {
      const { changePasskeyUsername, setShownSessionId } = await loadExample(example)
      const errors = vi.spyOn(console, "error")

      // The server saves the change for the first account. Another tab switches before the response.
      await changePasskeyUsername(async () => {
        active = accounts.b
        setShownSessionId(shown.sessionId)
        return { ok: true }
      })

      await finishUpdate()
      expect(serverCalls).toHaveLength(1)
      expect(signal).not.toHaveBeenCalled()
      expect(errors).not.toHaveBeenCalled()
    }
  )

  // The examples don't name passkeys after the username, so changing it doesn't update them.
  describe.each([
    { page: "update-email-address/set-new-email-address", element: "remove-button" },
    {
      page: "update-email-address/verify-new-email-address",
      element: "verify-verification-code-form"
    },
    { page: "update-phone-number/set-new-phone-number", element: "remove-button" },
    {
      page: "update-phone-number/verify-new-phone-number",
      element: "verify-verification-code-form"
    }
  ])("$page", ({ page, element }) => {
    // Presses the button or sends the form, once the server answers with this.
    async function submit(response: object): Promise<void> {
      await loadExample(example)
      const fetch = vi.fn(async () => Response.json({ requestId: "a", ...response }))
      vi.stubGlobal("fetch", fetch)
      vi.stubGlobal("alert", vi.fn())
      vi.stubGlobal("confirm", () => true)

      vi.stubGlobal(
        "FormData",
        class {
          get = () => "12345678"
        }
      )

      const { Route } = (await import(`${getSource(example)}/routes/${page}.tsx`)) as {
        Route: { component: ComponentType }
      }

      const { onClick, onSubmit } = findProps(Route.component, element)

      ;(onClick ?? onSubmit)!({ preventDefault() {} })
      await vi.waitFor(() => expect(navigate).toHaveBeenCalled())
      expect(fetch).toHaveBeenCalledOnce()
      await finishUpdate()
    }

    test("updates passkeys after the change", async () => {
      await submit({ ok: true, values: {} })
      expectUpdate(accounts.a)
      expect(navigate).toHaveBeenCalledExactlyOnceWith({ to: "/account" })
    })

    test("doesn't when it fails", async () => {
      await submit({ ok: false, errorCode: "invalid_session_token" })
      expect(serverCalls).toHaveLength(0)
      expect(signal).not.toHaveBeenCalled()
    })
  })
})

type Handlers = Partial<Record<"onClick" | "onSubmit", (event: object) => void>>

function findProps(component: ComponentType, id: string): Handlers {
  let found: Handlers | undefined

  function visit(node: ReactNode): void {
    if (Array.isArray(node)) {
      node.forEach(visit)
    } else if (isValidElement<Handlers & { id?: string; children?: ReactNode }>(node)) {
      if (node.props.id === id) {
        found = node.props
      }

      visit(node.props.children)
    }
  }

  // Hooks only work while it renders.
  renderToStaticMarkup(
    createElement(() => {
      visit((component as () => ReactNode)())
      return null
    })
  )

  return found ?? expect.fail(`${id} is missing`)
}
