import type { AuthInternals } from "../core/auth-internals"
import type { AuthorizeURLResult } from "../endpoints/sign-in/provider/$provider"
import { AuthApiError } from "../http/auth-api-error"
import { configuredOrigins } from "../http/check-origin"
import { validateRedirect } from "../lib/validate-redirect"
import { getCallbackURL } from "./callback-url"
import type { getProvider } from "./providers/get-provider"
import type { OAuthStatePayload } from "./state-cookie"
import { createStateCookie } from "./state-cookie"

/** Input for {@link startProviderFlow}. */
export interface StartProviderFlowInput {
  provider: string
  redirect?: string
  errorRedirect?: string
  headers?: Headers
  requestURL?: string
}

/** Sets the state cookie; returns authorize URL. */
export async function startProviderFlow(
  internals: AuthInternals,
  configured: NonNullable<ReturnType<typeof getProvider>>,
  input: StartProviderFlowInput,
  payload: Pick<
    OAuthStatePayload,
    "intent" | "additionalFields" | "userId" | "identityVerificationSessionId"
  >
) {
  for (const field of ["redirect", "errorRedirect"] as const) {
    if (input[field] !== undefined && typeof input[field] !== "string") {
      throw new AuthApiError("invalidField")
    }
  }

  const redirectURI = getCallbackURL(
    internals.config,
    input.provider,
    input.requestURL,
    input.headers
  )

  const origins = configuredOrigins(internals.config)
  const { state, codeChallenge, nonce, setCookie } = await createStateCookie(
    internals,
    input.provider,
    {
      ...payload,
      redirect: validateRedirect(input.redirect, origins),
      ...(input.errorRedirect
        ? { errorRedirect: validateRedirect(input.errorRedirect, origins) }
        : {})
    },
    internals.secureCookies
  )

  const headers = new Headers()
  headers.append("set-cookie", setCookie)

  const data: AuthorizeURLResult = {
    url: configured.provider.authorizeURL({
      credentials: configured.credentials,
      redirectURI,
      state,
      codeChallenge,
      nonce
    })
  }

  return { data, headers }
}
