import { createRouter as createTanStackRouter } from "@tanstack/react-router"
import { NotFound } from "~/components/not-found"
import { routeTree } from "./routeTree.gen"

// TanStack Start imports it by this name.
export function getRouter() {
  return createTanStackRouter({
    routeTree,
    defaultPreload: "intent",
    scrollRestoration: true,
    defaultNotFoundComponent: NotFound
  })
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
