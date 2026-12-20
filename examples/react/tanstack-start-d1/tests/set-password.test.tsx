// @vitest-environment happy-dom
import { AuthError } from "@auth-ts/core/client"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterContextProvider
} from "@tanstack/react-router"
import { createRoot } from "react-dom/client"
import { afterEach, describe, expect, it, vi } from "vitest"
import { Route as SetPasswordRoute } from "../src/routes/login/set-password"

vi.mock("../src/lib/email-enabled", () => ({ requireEmail: async () => {} }))

const authClient = vi.hoisted(() => ({
  setSignupPassword: async (_input: unknown) => {},
  cancelSignIn: async () => {}
}))

vi.mock("../src/lib/auth-client", () => ({ authClient }))

const rootRoute = createRootRoute()
const routeTree = rootRoute.addChildren([
  createRoute({ getParentRoute: () => rootRoute, path: "/login" }),
  SetPasswordRoute.update({
    id: "/login/set-password",
    path: "/login/set-password",
    getParentRoute: () => rootRoute
  } as never)
])

let unmount = () => {}

afterEach(() => {
  unmount()
  vi.restoreAllMocks()
})

async function render() {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/login/set-password"] })
  })
  await router.load()
  const Page = SetPasswordRoute.options.component
  if (!Page) throw new Error("/login/set-password has no component")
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
  }

  return { page: container, router }
}

describe("setting the sign-up password", () => {
  it("starts over when another account took the username at once", async () => {
    const set = vi
      .spyOn(authClient, "setSignupPassword")
      .mockRejectedValue(
        new AuthError("conflict", 409, "That step is not available right now.")
      )
    const { page, router } = await render()
    const form = await vi.waitFor(() => {
      const found = page.querySelector("form")
      if (!found) throw new Error("no form")
      return found
    })

    const password = form.querySelector<HTMLInputElement>(
      'input[type="password"]'
    )
    if (!password) throw new Error("no password input")
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )?.set?.call(password, "correct horse battery")
    password.dispatchEvent(new Event("input", { bubbles: true }))

    form.requestSubmit()

    await vi.waitFor(() => expect(set).toHaveBeenCalled())
    await vi.waitFor(() =>
      expect(router.state.location.pathname).toBe("/login")
    )
    expect(router.state.location.search).toEqual({ error: "signInExpired" })
  })
})
