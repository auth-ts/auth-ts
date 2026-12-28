import { InvalidIdentityVerificationSessionTokenError } from "@auth-ts/auth"
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { normalizeVerificationCode } from "../../lib/base"
import { getIdentityErrorRedirect, verifiedActionPaths } from "../../lib/identity"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/two_factor.css?url"

const loadPage = createServerFn().handler(async () => {
  const { session } = await requireSession()

  const { identityVerificationSession } = await redirectOnError(
    auth.validateRequestIdentityVerificationSessionToken(getRequest()),
    InvalidIdentityVerificationSessionTokenError,
    "/sign-in",
    "identity_verification_session_token"
  )

  if (identityVerificationSession.sessionId !== session.id) {
    redirectTo("/account", "identity_verification_session_token")
  }

  const { twoFactorMethods, userPasswordVerified } = identityVerificationSession

  if (!userPasswordVerified || !twoFactorMethods.includes("totp")) {
    redirectTo("/verify-identity")
  }

  return { identityVerificationSessionId: identityVerificationSession.id }
})

export const Route = createFileRoute("/verify-identity/verify-totp")({
  head: () => ({
    meta: [{ title: "Verify identity with authenticator app | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: VerifyIdentityVerifyTOTPPage
})

function VerifyIdentityVerifyTOTPPage() {
  const { identityVerificationSessionId } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const totp = normalizeVerificationCode(new FormData(event.currentTarget).get("totp") as string)

    void run("verify", async () => {
      const result = await authClient.sendAction("verify_identity_verification_totp", {
        identityVerificationSessionId,
        totp
      })

      if (!result.ok) {
        const redirect = getIdentityErrorRedirect(result.errorCode)

        if (redirect !== null) {
          await navigate({ to: redirect })
          return
        }

        return getErrorMessage(result.errorCode)
      }

      const path = verifiedActionPaths[result.values.verifiedAction]

      if (path === undefined) {
        return getErrorMessage("unexpected_error")
      }

      await navigate({ to: path })
    })
  }

  return (
    <>
      <h1>Verify identity with authenticator app</h1>
      <p>Enter the 6-digit code your authenticator app shows for auth.ts demo.</p>
      <form id="verify-totp-form" onSubmit={handleSubmit}>
        <label htmlFor="verify-totp-form-totp-input">Code</label>
        <input
          id="verify-totp-form-totp-input"
          name="totp"
          inputMode="numeric"
          autoComplete="one-time-code"
          required
        />
        <button id="verify-totp-form-submit-button" disabled={pending !== null}>
          Continue
        </button>
      </form>
      <Link id="try-another-way-link" to="/verify-identity" className="link-button">
        Try another way
      </Link>
    </>
  )
}
