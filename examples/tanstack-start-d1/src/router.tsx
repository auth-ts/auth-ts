import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  return createRouter({
    routeTree,
    scrollRestoration: true,
    defaultErrorComponent: () => (
      <>
        <h1>An unexpected error occurred</h1>
        <p>Something went wrong. Please refresh the page or try again later.</p>
      </>
    ),
    defaultNotFoundComponent: () => <p>404 page not found</p>,
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
