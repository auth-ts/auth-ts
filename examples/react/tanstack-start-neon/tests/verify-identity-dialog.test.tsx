// @vitest-environment happy-dom
import { AuthError } from "@auth-ts/core/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider
} from "@tanstack/react-router"
import { createRoot } from "react-dom/client"
import { afterEach, describe, expect, it, vi } from "vitest"
import { verifyFailures } from "../src/components/verify-identity-dialog"
import { CONNECT_GITHUB } from "../src/lib/connect-github"
import { Route as AccountRoute } from "../src/routes/account"

// Runs the handler in this process
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  createServerFn: () => ({ handler: (handler: () => unknown) => handler })
}))

const config = vi.hoisted(
  (): Record<string, unknown> => ({ providers: { github: {} } })
)

vi.mock("../src/lib/auth", () => ({ auth: { config } }))

const user = vi.hoisted(() => ({
  current: {
    id: "user-1",
    email: "ada@example.test" as string | null,
    type: "user",
    username: null as string | null,
    displayUsername: null as string | null
  },
  loaded: Promise.resolve()
}))

vi.mock("../src/lib/client", async () => {
  const { NeonPostgrestClient } = await import("@neondatabase/postgrest-js")
  const rows: Record<string, unknown> = {
    passkeys: [{ id: "passkey-1", name: "123" }],
    identities: [{ id: "identity-1", provider: "github", label: "octocat" }],
    sessions: [{ id: "session-2", userAgent: "Firefox", ipAddress: null }]
  }
  const fetch = async (input: RequestInfo | URL) => {
    const table = new URL(String(input)).pathname.split("/").at(-1) ?? ""
    if (table === "users") await user.loaded
    return Response.json(table === "users" ? user.current : (rows[table] ?? []))
  }

  return {
    client: new NeonPostgrestClient({
      dataApiUrl: "https://data.example.test/rest/v1",
      options: { global: { fetch } }
    })
  }
})

const authClient = vi.hoisted(() => ({
  startUserDeletion: async () => {},
  startPasskeyDeletion: async (_input: unknown) => {},
  startProviderConnection: async () => {},
  startIdentityDeletion: async () => {},
  cancelSessionRevocation: async () => {},
  deleteIdentity: async (_input: unknown) => {},
  connectProvider: async (_input: unknown) => {},
  signInWithProvider: async (_input: unknown) => {},
  verifyIdentityWithProvider: async (_input: unknown) => {},
  startUsernameUpdate: async () => {},
  cancelUsernameUpdate: async () => {},
  setNewUsername: async (_input: unknown) => {},
  getToken: async () => null,
  decodeToken: () => null,
  listUsers: async () => []
}))

vi.mock("../src/lib/auth-client", () => ({ authClient }))

const rootRoute = createRootRoute()
const routeTree = rootRoute.addChildren([
  AccountRoute.update({
    id: "/account",
    path: "/account",
    getParentRoute: () => rootRoute
  } as never)
])

let unmount = () => {}

afterEach(() => {
  unmount()
  vi.restoreAllMocks()
  user.loaded = Promise.resolve()
  user.current = {
    id: "user-1",
    email: "ada@example.test",
    type: "user",
    username: null,
    displayUsername: null
  }
  delete config.email
})

async function render(path: string) {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] })
  })
  await router.load()
  const Page = AccountRoute.options.component
  if (!Page) throw new Error("/account has no component")
  const queryClient = new QueryClient()
  const container = document.createElement("div")
  document.body.appendChild(container)
  const root = createRoot(container)
  root.render(
    <QueryClientProvider client={queryClient}>
      <RouterContextProvider router={router}>
        <Page />
      </RouterContextProvider>
    </QueryClientProvider>
  )
  unmount = () => {
    root.unmount()
    container.remove()
    queryClient.clear()
  }

  return { page: container, router, queryClient }
}

async function click(page: HTMLElement, label: string) {
  const button = await vi.waitFor(() => {
    const found = [...page.querySelectorAll("button")].find(
      (candidate) => candidate.textContent?.trim() === label
    )
    if (!found) throw new Error(`no ${label} button`)
    return found
  })
  button.click()
}

describe("a GitHub user with email off", () => {
  it("can register passkeys, revoke sessions and delete the account", async () => {
    const { page } = await render("/account")

    await vi.waitFor(() => {
      for (const label of ["Register passkey", "Revoke", "Delete account"]) {
        expect(page.textContent).toContain(label)
      }
    })
  })

  it("verifies with GitHub and comes back to the action", async () => {
    const verify = vi.spyOn(authClient, "verifyIdentityWithProvider")
    const { page } = await render("/account")

    await click(page, "Delete account")
    await click(page, "Verify with GitHub")

    await vi.waitFor(() =>
      expect(verify).toHaveBeenCalledWith({
        provider: "github",
        redirect: "/account?verifying=account_deletion",
        errorRedirect: "/account?verifying=account_deletion"
      })
    )
  })
})

describe("coming back from GitHub", () => {
  it("continues a verified deletion", async () => {
    const { page, router } = await render("/account?verifying=account_deletion")

    await vi.waitFor(() =>
      expect(page.textContent).toContain(
        "Are you sure you want to delete your account?"
      )
    )
    expect(router.state.location.search).toEqual({})
  })

  it("continues a verified revocation of that device", async () => {
    const { page } = await render(
      "/account?verifying=session_revocation&target=session-2&label=Firefox"
    )

    await vi.waitFor(() =>
      expect(page.textContent).toContain(
        "Are you sure you want to sign out Firefox?"
      )
    )
  })

  it("does not reopen a cancelled dialog when the page remounts", async () => {
    const { page, queryClient } = await render(
      "/account?verifying=session_revocation&target=session-2&label=Firefox"
    )
    await vi.waitFor(() => expect(page.textContent).toContain("Firefox?"))

    await click(page, "Cancel")
    await vi.waitFor(() => expect(page.textContent).not.toContain("Firefox?"))
    let load = () => {}
    user.loaded = new Promise((resolve) => {
      load = resolve
    })
    void queryClient.resetQueries()
    await vi.waitFor(() => expect(page.textContent).not.toContain("Revoke"))
    load()

    await vi.waitFor(() => expect(page.textContent).toContain("Revoke"))
    expect(page.textContent).not.toContain("Are you sure")
  })

  it("says why verifying failed and continues nothing", async () => {
    const { page } = await render(
      "/account?verifying=account_deletion&error=provider_account_mismatch"
    )

    await vi.waitFor(() =>
      expect(page.textContent).toContain(
        verifyFailures.provider_account_mismatch
      )
    )
    expect(page.textContent).not.toContain("Are you sure")
  })
})

describe("a passkey whose name reads as JSON", () => {
  it("comes back from GitHub with its name as text", async () => {
    const verify = vi.spyOn(authClient, "verifyIdentityWithProvider")
    const { page } = await render("/account")

    await click(page, "Delete")
    await click(page, "Verify with GitHub")
    await vi.waitFor(() => expect(verify).toHaveBeenCalled())
    const [input] = verify.mock.lastCall ?? []
    const { redirect } = input as { redirect: string }
    unmount()
    const back = await render(redirect)

    await vi.waitFor(() =>
      expect(back.page.textContent).toContain(
        'Are you sure you want to delete passkey "123"?'
      )
    )
  })
})

describe("linking GitHub", () => {
  it("verifies identity first, then continues to GitHub", async () => {
    const verify = vi.spyOn(authClient, "verifyIdentityWithProvider")
    const { page } = await render("/account")

    await click(page, "Link GitHub")
    await click(page, "Verify with GitHub")

    await vi.waitFor(() =>
      expect(verify).toHaveBeenCalledWith(
        expect.objectContaining({
          redirect: "/account?verifying=provider_connection"
        })
      )
    )
  })

  it("continues to GitHub after coming back verified", async () => {
    const connect = vi.spyOn(authClient, "connectProvider")
    const { page } = await render("/account?verifying=provider_connection")

    await click(page, "Continue to GitHub")

    await vi.waitFor(() => expect(connect).toHaveBeenCalledWith(CONNECT_GITHUB))
  })

  it("signs a guest in with GitHub, which keeps the guest's data", async () => {
    user.current = { ...user.current, email: null, type: "guest" }
    const start = vi.spyOn(authClient, "startProviderConnection")
    const signIn = vi.spyOn(authClient, "signInWithProvider")
    const { page } = await render("/account")

    await click(page, "Link GitHub")

    await vi.waitFor(() => expect(signIn).toHaveBeenCalledWith(CONNECT_GITHUB))
    expect(start).not.toHaveBeenCalled()
  })
})

describe("disconnecting GitHub", () => {
  it("verifies identity first, naming the identity", async () => {
    const start = vi.spyOn(authClient, "startIdentityDeletion")
    const verify = vi.spyOn(authClient, "verifyIdentityWithProvider")
    const { page } = await render("/account")

    await click(page, "Disconnect")
    await click(page, "Verify with GitHub")

    expect(start).toHaveBeenCalled()
    await vi.waitFor(() =>
      expect(verify).toHaveBeenCalledWith(
        expect.objectContaining({
          redirect:
            "/account?verifying=identity_deletion&target=identity-1&label=octocat"
        })
      )
    )
  })

  it("disconnects after coming back verified", async () => {
    const remove = vi.spyOn(authClient, "deleteIdentity")
    const { page } = await render(
      "/account?verifying=identity_deletion&target=identity-1&label=octocat"
    )

    await vi.waitFor(() =>
      expect(page.textContent).toContain(
        "Are you sure you want to disconnect octocat?"
      )
    )
    await click(page, "Disconnect provider")

    await vi.waitFor(() =>
      expect(remove).toHaveBeenCalledWith({ id: "identity-1" })
    )
  })
  it("says why it keeps the last way to sign in", async () => {
    vi.spyOn(authClient, "deleteIdentity").mockRejectedValue(
      new AuthError(
        "last_sign_in_method",
        409,
        "That is your only way to sign in. Add another before disconnecting it."
      )
    )
    const { page } = await render(
      "/account?verifying=identity_deletion&target=identity-1&label=octocat"
    )

    await click(page, "Disconnect provider")

    await vi.waitFor(() =>
      expect(page.textContent).toContain("That is your only way to sign in.")
    )
  })
})

describe("a username change verified with GitHub", () => {
  const typeInto = async (
    page: HTMLElement,
    selector: string,
    text: string
  ) => {
    const input = await vi.waitFor(() => {
      const found = page.querySelector(selector)
      if (!(found instanceof HTMLInputElement)) throw new Error("no input")
      return found
    })
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )?.set?.call(input, text)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  }
  const saveUsername = async (page: HTMLElement) => {
    const form = await vi.waitFor(() => {
      const found = page
        .querySelector('input[placeholder="Choose a username"]')
        ?.closest("form")
      if (!found) throw new Error("no username form")
      return found
    })
    form.requestSubmit()
  }
  const dialogInput = (page: HTMLElement) =>
    page.querySelector<HTMLInputElement>("dialog input")?.value

  it("carries the new username through GitHub", async () => {
    config.email = {}
    const verify = vi.spyOn(authClient, "verifyIdentityWithProvider")
    const { page } = await render("/account")

    await typeInto(page, 'input[placeholder="Choose a username"]', "Grace")
    await saveUsername(page)
    await click(page, "Verify with GitHub")
    await vi.waitFor(() => expect(verify).toHaveBeenCalled())
    const [input] = verify.mock.lastCall ?? []
    const { redirect } = input as { redirect: string }
    unmount()
    const back = await render(redirect)

    await vi.waitFor(() => expect(dialogInput(back.page)).toBe("Grace"))
  })

  it("carries an empty username through GitHub, to remove it", async () => {
    config.email = {}
    user.current = { ...user.current, username: "ada", displayUsername: "Ada" }
    const verify = vi.spyOn(authClient, "verifyIdentityWithProvider")
    const { page } = await render("/account")

    await typeInto(page, 'input[placeholder="Choose a username"]', "")
    await saveUsername(page)
    await click(page, "Verify with GitHub")
    await vi.waitFor(() => expect(verify).toHaveBeenCalled())
    const [input] = verify.mock.lastCall ?? []
    const { redirect } = input as { redirect: string }
    unmount()
    const back = await render(redirect)

    await vi.waitFor(() => expect(dialogInput(back.page)).toBe(""))
    await click(back.page, "Remove username")
  })

  it("closes and asks to start over when the change is spent", async () => {
    config.email = {}
    vi.spyOn(authClient, "setNewUsername").mockRejectedValue(
      new AuthError("conflict", 409, "That step is not available right now.")
    )
    const { page } = await render(
      "/account?verifying=username_update&username=Grace"
    )
    await vi.waitFor(() => expect(dialogInput(page)).toBe("Grace"))

    await click(page, "Save username")

    await vi.waitFor(() =>
      expect(page.textContent).toContain(
        "Your username change was interrupted."
      )
    )
    expect(page.querySelector("dialog input")).toBeNull()
  })

  it("forgets the carried username once cancelled", async () => {
    config.email = {}
    user.current = { ...user.current, username: "ada", displayUsername: "Ada" }
    const cancel = vi.spyOn(authClient, "cancelUsernameUpdate")
    const { page } = await render(
      "/account?verifying=username_update&username=Grace"
    )
    await vi.waitFor(() => expect(dialogInput(page)).toBe("Grace"))

    await click(page, "Cancel")

    await vi.waitFor(() => expect(cancel).toHaveBeenCalled())
    await vi.waitFor(() =>
      expect(
        page.querySelector<HTMLInputElement>(
          'input[placeholder="Choose a username"]'
        )?.value
      ).toBe("Ada")
    )
  })
})
