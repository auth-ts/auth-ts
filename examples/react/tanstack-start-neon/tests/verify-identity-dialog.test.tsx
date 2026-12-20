// @vitest-environment happy-dom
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
import { Route as AccountRoute } from "../src/routes/account"

// Runs the handler in this process
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  createServerFn: () => ({ handler: (handler: () => unknown) => handler })
}))

vi.mock("../src/lib/auth", () => ({
  auth: { config: { providers: { github: {} } } }
}))

vi.mock("../src/lib/client", async () => {
  const { NeonPostgrestClient } = await import("@neondatabase/postgrest-js")
  const rows: Record<string, unknown> = {
    users: { id: "user-1", emailAddress: "ada@example.test" },
    identities: [{ id: "identity-1", provider: "github", label: "octocat" }],
    sessions: [{ id: "session-2", userAgent: "Firefox", ipAddress: null }]
  }
  const fetch = async (input: RequestInfo | URL) =>
    Response.json(
      rows[new URL(String(input)).pathname.split("/").at(-1) ?? ""] ?? []
    )

  return {
    client: new NeonPostgrestClient({
      dataApiUrl: "https://data.example.test/rest/v1",
      options: { global: { fetch } }
    })
  }
})

const authClient = vi.hoisted(() => ({
  startUserDeletion: async () => {},
  verifyIdentityWithProvider: async (_input: unknown) => {},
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

  return { page: container, router }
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

  it("says why verifying failed and continues nothing", async () => {
    const { page } = await render(
      "/account?verifying=account_deletion&error=providerAccountMismatch"
    )

    await vi.waitFor(() =>
      expect(page.textContent).toContain(verifyFailures.providerAccountMismatch)
    )
    expect(page.textContent).not.toContain("Are you sure")
  })
})
