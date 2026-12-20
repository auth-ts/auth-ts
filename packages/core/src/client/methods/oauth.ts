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
  action: string,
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
    action,
    values: {
      provider: input.provider,
      ...(redirect ? { redirect } : {}),
      ...(errorRedirect ? { errorRedirect } : {})
    },
    authenticated
  })

  globalThis.location.assign(url)
}

/** `start_provider_signin`, then navigates there. */
export function signInWithProvider(
  internals: AuthClientInternals,
  input: OAuthNavigationInput
): Promise<void> {
  return startFlow(internals, "start_provider_signin", input, false)
}

/** `start_provider_connection_provider_signin`, then navigates there. */
export function connectProvider(
  internals: AuthClientInternals,
  input: OAuthNavigationInput
): Promise<void> {
  return startFlow(
    internals,
    "start_provider_connection_provider_signin",
    input,
    true
  )
}

/** `start_identity_verification_provider_signin`, then navigates there. */
export function verifyIdentityWithProvider(
  internals: AuthClientInternals,
  input: OAuthNavigationInput
): Promise<void> {
  return startFlow(
    internals,
    "start_identity_verification_provider_signin",
    input,
    true
  )
}
