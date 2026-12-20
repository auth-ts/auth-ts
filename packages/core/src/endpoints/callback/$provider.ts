import type { AuthInternals } from "../../core/auth-internals"
import {
  AuthApiError,
  isAuthApiError,
  notFound,
  unauthenticated
} from "../../http/auth-api-error"
import { defineEndpoint } from "../../http/define-endpoint"
import type { AuthErrorCode } from "../../http/error-response"
import { validateAdditionalFields } from "../../http/validate-additional-fields"
import { errorName } from "../../lib/logger"
import { validateRedirect } from "../../lib/validate-redirect"
import { getCallbackURL } from "../../oauth/callback-url"
import { linkIdentity } from "../../oauth/link-identity"
import { getProvider } from "../../oauth/providers/get-provider"
import type { ProviderIdentity } from "../../oauth/providers/oauth-provider"
import { PROVIDER_DEADLINE_MS } from "../../oauth/providers/provider-response"
import { resolveOAuthUser } from "../../oauth/resolve-oauth-user"
import type { OAuthStatePayload } from "../../oauth/state-cookie"
import { clearStateCookie, readStateCookie } from "../../oauth/state-cookie"
import type { EndpointDocs } from "../../openapi/endpoint-docs"
import { issueSession } from "../../session/issue-session"
import { notifySignedIn } from "../../session/notify-signed-in"
import type { ResolvedSession } from "../../session/resolve-session"
import { resolveCallerSession } from "../../session/resolve-session"
import { readFlowToken, validateFlowToken } from "../../verification-code/flow"
import { claimAction } from "../../verification-code/identity"
import { completeIdentityVerificationWithProvider } from "../user/verify"

/** Input for finishing an OAuth flow. */
export interface CallbackProviderInput {
  provider: string
  code: string | null
  state: string | null
  /** Set when the provider reported a failure. */
  providerError: string | null
  headers: Headers
  requestURL: string
}

/** OpenAPI metadata for `GET /callback/$provider`. */
export const callbackProviderDocs: EndpointDocs<
  CallbackProviderInput,
  "provider"
> = {
  description: "The provider redirects here. Not called directly.",
  tag: "Sign in",
  auth: "none",
  params: { provider: "The provider the flow started with." },
  query: {
    code: { type: "string", description: "The provider's authorization code." },
    state: { type: "string", description: "Must match the state cookie." },
    error: {
      type: "string",
      description:
        "Set when the provider reported a failure, e.g. the user cancelled."
    }
  },
  responses: {
    302: {
      description:
        "Redirects to the `redirect` recorded at the start, with `?error=` when the flow failed. An identity check signs no one in.",
      setsCookie: "refresh",
      redirect: true
    }
  }
}

/** Provider callback. */
export const callbackProvider = defineEndpoint({
  method: "GET",
  path: "/callback/$provider",
  requires: "providers",
  parse: ({ request, params }): CallbackProviderInput => {
    const url = new URL(request.url)

    return {
      provider: params.provider ?? "",
      code: url.searchParams.get("code"),
      state: url.searchParams.get("state"),
      providerError: url.searchParams.get("error"),
      headers: request.headers,
      requestURL: request.url
    }
  },
  run: async (internals, input: CallbackProviderInput) => {
    const { config } = internals
    const configured = getProvider(config.providers, input.provider)
    if (!configured) throw notFound()

    const secure = internals.secureCookies
    const clearState = clearStateCookie(internals, secure)

    let payload: OAuthStatePayload | undefined
    try {
      // Cleared on every path, so never replayable.
      payload = await readStateCookie(
        internals,
        input.headers,
        input.state,
        input.provider,
        secure
      )

      if (input.providerError || !input.code)
        throw new AuthApiError("provider_denied")

      const additionalFields = validateAdditionalFields(
        config.user.additionalFields,
        payload.additionalFields
      )

      const exchange = configured.provider
        .exchangeCode({
          credentials: configured.credentials,
          redirectURI: getCallbackURL(
            config,
            input.provider,
            input.requestURL,
            input.headers
          ),
          code: input.code,
          codeVerifier: payload.codeVerifier,
          nonce: payload.nonce,
          signal: AbortSignal.timeout(PROVIDER_DEADLINE_MS)
        })
        .catch((error: unknown) => {
          // Anything but a rejected code means unreachable.
          if (isAuthApiError(error)) throw error
          internals.log.error("oauth provider request failed", {
            provider: input.provider,
            errorName: errorName(error)
          })
          internals.log.debug("oauth provider request failed", {
            provider: input.provider,
            error: String(error)
          })
          throw new AuthApiError("provider_unavailable")
        })
      const [identity, active] = await Promise.all([
        exchange,
        resolveCallerSession(internals, input)
      ])

      if (payload.intent === "verifyIdentity") {
        if (!active || active.user.id !== payload.userId) {
          throw unauthenticated()
        }
        await completeIdentityVerificationWithProvider(
          internals,
          { userId: active.user.id, sessionId: active.session.id },
          payload.verificationId,
          input.provider,
          identity
        )

        const headers = new Headers({ location: payload.redirect })
        headers.append("set-cookie", clearState)

        return { data: undefined, status: 302, headers }
      }

      if (payload.intent === "connect") {
        // Bound to the session that started it
        if (!active || active.user.id !== payload.userId) {
          throw unauthenticated()
        }
        return await connectIdentity(
          internals,
          input,
          active,
          payload.verificationId,
          identity,
          clearState,
          payload.redirect
        )
      }

      // Linked identities are never re-pointed at guests.
      const { user, created } = await resolveOAuthUser(
        internals,
        input.provider,
        identity,
        {
          additionalFields,
          ...(active?.user.type === "guest" ? { guest: active.user } : {})
        }
      )

      const issued = await issueSession(internals, {
        user,
        headers: input.headers,
        amr: ["fed"],
        caller: active
      })
      internals.log.info("providerSigninCompleted", {
        provider: input.provider,
        userId: user.id,
        authSessionId: issued.session.id
      })
      if (!created) {
        await notifySignedIn(internals, { ...issued, headers: input.headers })
      }

      const headers = new Headers(issued.headers)
      headers.append("set-cookie", clearState)
      headers.set("location", payload.redirect)

      return { data: undefined, status: 302, headers }
    } catch (error) {
      const target = payload ? (payload.errorRedirect ?? "/") : config.baseURL
      if (isAuthApiError(error)) {
        internals.log.info("providerCallbackFailed", {
          provider: input.provider,
          errorCode: error.errorCode
        })
        if (target) {
          return errorRedirect(internals, error.errorCode, clearState, target)
        }
      }

      const headers = new Headers({ "set-cookie": clearState })
      if (!isAuthApiError(error)) {
        internals.log.error("oauth callback failed", {
          errorName: errorName(error)
        })
        internals.log.debug("oauth callback failed", { error: String(error) })
        throw new AuthApiError("unexpected_error", { headers })
      }
      throw new AuthApiError(error.errorCode, {
        status: error.status,
        headers,
        ...(error.retryAfter === undefined
          ? {}
          : { retryAfter: error.retryAfter })
      })
    }
  }
})

// State is forgeable; the action is not.
async function connectIdentity(
  internals: AuthInternals,
  input: CallbackProviderInput,
  resolved: ResolvedSession,
  verificationId: string | undefined,
  identity: ProviderIdentity,
  clearState: string,
  redirect: string
) {
  const flow = await validateFlowToken(
    internals,
    readFlowToken(internals, input, "providerConnectionSessionToken"),
    ["provider_connection"]
  )
  if (flow.id !== verificationId || flow.sessionId !== resolved.session.id) {
    throw new AuthApiError("session_mismatch")
  }
  if (!flow.identityVerified) throw new AuthApiError("identity_not_verified")

  await claimAction(internals, flow.id)
  await linkIdentity(internals, resolved.user.id, input.provider, identity)
  internals.log.info("providerConnectionCompleted", {
    provider: input.provider,
    userId: resolved.user.id,
    authSessionId: resolved.session.id,
    providerConnectionSessionId: flow.id
  })

  const headers = new Headers({ location: redirect })
  headers.append("set-cookie", clearState)

  return { data: undefined, status: 302, headers }
}

function errorRedirect(
  internals: AuthInternals,
  code: AuthErrorCode,
  clearState: string,
  redirect: string
) {
  // The base only lets relative paths parse.
  const target = new URL(redirect, "http://redirect.invalid")
  target.searchParams.set("error", code)
  if (internals.requestId) {
    target.searchParams.set("requestId", internals.requestId)
  }

  const headers = new Headers({
    location: redirect.startsWith("/")
      ? validateRedirect(`${target.pathname}${target.search}${target.hash}`)
      : target.href
  })
  headers.append("set-cookie", clearState)

  return { data: undefined, status: 302, headers }
}
