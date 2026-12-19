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
import { getGitHubEnabled } from "../src/lib/github-enabled"
import { Route as AccountRoute } from "../src/routes/account"
import { Route as LoginRoute } from "../src/routes/login/index"

vi.mock("../src/lib/github-enabled", () => ({ getGitHubEnabled: vi.fn() }))

vi.mock("../src/lib/client", async () => {
  const { NeonPostgrestClient } = await import("@neondatabase/postgrest-js")
  const fetch = async (input: RequestInfo | URL) =>
    new URL(String(input)).pathname.endsWith("/users")
      ? Response.json({ id: "user-1", emailAddress: "ada@example.test" })
      : Response.json([])

  return {
    client: new NeonPostgrestClient({
      dataApiUrl: "https://data.example.test/rest/v1",
      options: { global: { fetch } }
    })
  }
})

const rootRoute = createRootRoute()
const routeTree = rootRoute.addChildren([
  LoginRoute.update({
    id: "/login/",
    path: "/login/",
    getParentRoute: () => rootRoute
  } as never),
  AccountRoute.update({
    id: "/account",
    path: "/account",
    getParentRoute: () => rootRoute
  } as never)
])

let unmount = () => {}

afterEach(() => unmount())

// The auth server never answers
vi.stubGlobal("fetch", () => new Promise(() => {}))

async function render(path: string, enabled: boolean) {
  vi.mocked(getGitHubEnabled).mockResolvedValue(enabled)
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] })
  })
  await router.load()
  const Page = (path === "/account" ? AccountRoute : LoginRoute).options
    .component
  if (!Page) throw new Error(`${path} has no component`)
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

  return container
}

describe.each([
  ["/login", "Sign in with a passkey", "Continue with GitHub"],
  ["/account", "Connected providers", "Link GitHub"]
])("%s", (path, loaded, label) => {
  it(`offers ${label} when GitHub is on`, async () => {
    const page = await render(path, true)

    await vi.waitFor(() => expect(page.textContent).toContain(label))
  })

  it(`hides ${label} when GitHub is off`, async () => {
    const page = await render(path, false)

    await vi.waitFor(() => expect(page.textContent).toContain(loaded))
    expect(page.textContent).not.toContain(label)
  })
})
