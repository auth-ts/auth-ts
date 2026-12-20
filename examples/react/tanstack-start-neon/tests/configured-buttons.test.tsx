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
import { Route as AccountRoute } from "../src/routes/account"
import { Route as LoginRoute } from "../src/routes/login/index"
import { Route as PasswordRoute } from "../src/routes/login/password"

// Runs the handler in this process
vi.mock("@tanstack/react-start", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-start")>()),
  createServerFn: () => ({ handler: (handler: () => unknown) => handler })
}))

const auth = vi.hoisted(() => ({
  config: { providers: {} } as Record<string, unknown>
}))

vi.mock("../src/lib/auth", () => ({ auth }))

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
const routeTree = rootRoute.addChildren(
  (
    [
      ["/login/", LoginRoute],
      ["/login/password", PasswordRoute],
      ["/account", AccountRoute]
    ] as const
  ).map(([path, route]) =>
    route.update({
      id: path,
      path,
      getParentRoute: () => rootRoute
    } as never)
  )
)

let unmount = () => {}

afterEach(() => unmount())

// The auth server never answers
vi.stubGlobal("fetch", () => new Promise(() => {}))

async function render(path: string, on: { email: boolean; github: boolean }) {
  auth.config = {
    providers: on.github ? { github: {} } : {},
    ...(on.email ? { email: {} } : {})
  }
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] })
  })
  await router.load()
  const Page = router.state.matches.at(-1)?.routeId.startsWith("/account")
    ? AccountRoute.options.component
    : LoginRoute.options.component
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

  return { page: container, router }
}

describe.each([
  ["/login", "Sign in with a passkey", "Continue with GitHub"],
  ["/account", "Connected providers", "Link GitHub"]
])("%s", (path, loaded, label) => {
  it(`offers ${label} when GitHub is on`, async () => {
    const { page } = await render(path, { email: true, github: true })

    await vi.waitFor(() => expect(page.textContent).toContain(label))
  })

  it(`hides ${label} when GitHub is off`, async () => {
    const { page } = await render(path, { email: true, github: false })

    await vi.waitFor(() => expect(page.textContent).toContain(loaded))
    expect(page.textContent).not.toContain(label)
  })
})

describe.each([
  [
    "/login",
    "Sign in with a passkey",
    ["We'll email you", "Email address", "Sign in with password"]
  ],
  [
    "/account",
    "Connected providers",
    ["Update email address", "Set a password", "Register passkey", "Delete"]
  ]
])("%s", (path, loaded, labels) => {
  it("offers email options when email is on", async () => {
    const { page } = await render(path, { email: true, github: false })

    await vi.waitFor(() => {
      for (const label of labels) expect(page.textContent).toContain(label)
    })
  })

  it("hides email options when email is off", async () => {
    const { page } = await render(path, { email: false, github: false })

    await vi.waitFor(() => expect(page.textContent).toContain(loaded))
    for (const label of labels) expect(page.textContent).not.toContain(label)
  })
})

it("sends an email-only page to sign-in when email is off", async () => {
  const { router } = await render("/login/password", {
    email: false,
    github: false
  })

  expect(router.state.location.pathname).toBe("/login")
})

it("keeps an email-only page when email is on", async () => {
  const { router } = await render("/login/password", {
    email: true,
    github: false
  })

  expect(router.state.location.pathname).toBe("/login/password")
})
