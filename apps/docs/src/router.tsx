import { docsLink } from "~/lib/links"
import { Link, createRouter } from "@tanstack/react-router"
import { routeTree } from "./routeTree.gen"

export function getRouter() {
  return createRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultNotFoundComponent: () => (
      <main className="mx-auto my-32 text-center">
        <h1 className="text-3xl">Page not found</h1>
        <Link {...docsLink()} className="underline">
          Open the documentation
        </Link>
      </main>
    )
  })
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
