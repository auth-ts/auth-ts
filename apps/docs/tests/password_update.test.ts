import { resolve } from "node:path"
import { createElement, type ComponentType } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, test, vi } from "vitest"

// Run the example loader again on each page load, with the server's latest verification.
let loaderData: unknown

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: object) => ({ ...options, useLoaderData: () => loaderData }),
  useNavigate: () => vi.fn(),
  redirect: (options: object) => options
}))

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({ handler: (fn: unknown) => fn })
}))

vi.mock("@tanstack/react-start/server", () => ({ getRequest: vi.fn(), deleteCookie: vi.fn() }))

test.each(["d1", "mongodb", "neon"])(
  "%s only offers removal after verifying the current password",
  async (db) => {
    const src = resolve(import.meta.dirname, "../../../examples/tanstack-start-" + db, "src")

    const passwordUpdateSession = {
      sessionId: "other",
      identityVerified: true,
      userPasswordVerified: false
    }

    const getUser = vi.fn(async () => ({ emailAddress: "user@example.com" }))

    vi.doMock(src + "/lib/auth.ts", () => ({
      auth: {
        validateRequestSessionToken: async () => ({ session: { id: "current", userId: "user" } }),
        validateRequestPasswordUpdateSessionToken: async () => ({
          passwordUpdateSession,
          passwordUpdateSessionToken: "private"
        }),
        getUser
      }
    }))

    const { Route } = (await import(src + "/routes/update-password/set-new-password.tsx")) as {
      Route: { loader: () => Promise<unknown>; component: ComponentType }
    }

    await expect(Route.loader()).rejects.toMatchObject({ href: "/account" })
    passwordUpdateSession.sessionId = "current"
    passwordUpdateSession.identityVerified = false
    await expect(Route.loader()).rejects.toMatchObject({ href: "/verify-identity" })
    expect(getUser).not.toHaveBeenCalled()

    passwordUpdateSession.identityVerified = true

    for (const verified of [false, true, true, false]) {
      passwordUpdateSession.userPasswordVerified = verified
      loaderData = await Route.loader()
      expect(loaderData).toEqual({ username: "user@example.com", userPasswordVerified: verified })
      const html = renderToStaticMarkup(createElement(Route.component))
      expect(html).toContain("Update password")
      expect(html.includes("Remove password")).toBe(verified)
    }
  }
)
