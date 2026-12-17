import { AuthRequiredError } from "@neondatabase/postgrest-js"
import {
  MutationCache,
  QueryCache,
  QueryClient,
  QueryClientProvider
} from "@tanstack/react-query"
import { createRouter as createTanStackRouter } from "@tanstack/react-router"
import { getGlobalStartContext } from "@tanstack/react-start"
import { routeTree } from "./routeTree.gen"

export function getRouter() {
  const queryClient = new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => {
        if (query.state.data !== undefined) void expireSession(error)
      }
    }),
    mutationCache: new MutationCache({
      onError: (error) => void expireSession(error)
    }),
    defaultOptions: {
      queries: {
        staleTime: 5_000,
        retry: (failureCount, error) =>
          !(error instanceof AuthRequiredError) && failureCount < 3
      }
    }
  })

  const router = createTanStackRouter({
    routeTree,
    context: { queryClient },
    defaultPreload: "intent",
    scrollRestoration: true,
    ssr: { nonce: getGlobalStartContext()?.nonce },
    // biome-ignore lint/correctness/noComponentHookFactories: one router per call
    Wrap: ({ children }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )
  })

  async function expireSession(error: Error) {
    if (!(error instanceof AuthRequiredError)) return
    await router.navigate({ to: "/login", search: { error: "sessionExpired" } })
    await queryClient.resetQueries()
  }

  return router
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
