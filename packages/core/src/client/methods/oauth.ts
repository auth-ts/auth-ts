import type { AuthorizeURLResult } from "../../endpoints/sign-in/provider/$provider"
import type { AuthClientInternals } from "../core/auth-client-internals"

/** Where to send the browser, and where to come back to. */
export interface OAuthNavigationInput {
  /** `github` or `google`. */
  provider: string
  /**
   * Path on this page's origin to return to after the flow, or a URL on one of
   * the server's `trustedOrigins`. Anything else falls back to `/`.
   */
  redirect?: string
  /** Where a failed flow returns to, with `?error=<code>`; as `redirect`. */
  errorRedirect?: string
}

// The fetch sets the state cookie first.
async function startFlow(
  internals: AuthClientInternals,
  path: string,
  input: OAuthNavigationInput,
  authenticated: boolean
) {
  if (internals.sessionStore)
    throw new Error(
      "Native provider sign-in requires an OAuth handoff and is not supported yet."
    )
  const page = new URL(globalThis.location.href)
  // The server resolves paths on its origin
  const away =
    new URL(`${internals.config.baseURL}/`, page).origin !== page.origin
  const onPage = (target: string | undefined) =>
    away && target?.startsWith("/") ? new URL(target, page.origin).href : target
  const redirect = onPage(input.redirect ?? (away ? "/" : undefined))
  const errorRedirect = onPage(input.errorRedirect ?? (away ? "/" : undefined))
  const { url } = await internals.fetchJson<AuthorizeURLResult>({
    method: "POST",
    path: `${path}/${encodeURIComponent(input.provider)}`,
    body: {
      ...(redirect ? { redirect } : {}),
      ...(errorRedirect ? { errorRedirect } : {})
    },
    authenticated
  })

  globalThis.location.assign(url)
}

/** `POST /sign-in/provider/:provider`, then navigates there. */
export function signInWithProvider(
  internals: AuthClientInternals,
  input: OAuthNavigationInput
): Promise<void> {
  return startFlow(internals, "/sign-in/provider", input, false)
}

/** `POST /identities/connect/:provider`, then navigates there. */
export function connectProvider(
  internals: AuthClientInternals,
  input: OAuthNavigationInput
): Promise<void> {
  return startFlow(internals, "/identities/connect", input, true)
}

/** `POST /user/verify/provider/:provider`, then navigates there. */
export function verifyIdentityWithProvider(
  internals: AuthClientInternals,
  input: OAuthNavigationInput
): Promise<void> {
  return startFlow(internals, "/user/verify/provider", input, true)
}
