import { InvalidIdentityVerificationSessionTokenError } from "@auth-ts/auth"
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { normalizeVerificationCode } from "../../lib/base"
import { getIdentityErrorRedirect, verifiedActionPaths } from "../../lib/identity"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireAuthSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/two_factor.css?url"

const loadPage = createServerFn().handler(async () => {
  const { authSession } = await requireAuthSession()

  const { identityVerificationSession } = await redirectOnError(
    auth.validateRequestIdentityVerificationSessionToken(getRequest()),
    InvalidIdentityVerificationSessionTokenError,
    "/sign-in",
    "identity_verification_session_token"
  )

  if (identityVerificationSession.authSessionId !== authSession.id) {
    redirectTo("/account", "identity_verification_session_token")
  }

  if (!identityVerificationSession.userPasswordVerified) {
    redirectTo("/verify-identity")
  }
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
  const navigate = useNavigate()
  const { pending, run } = useAction()

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const totp = normalizeVerificationCode(new FormData(event.currentTarget).get("totp") as string)

    void run("verify", async () => {
      const result = await authClient.sendAction("verify_identity_verification_totp", {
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
      <Link
        id="use-recovery-code-link"
        to="/verify-identity/verify-recovery-code"
        className="link-button"
      >
        Use a recovery code
      </Link>
      <Link id="cancel-button" to="/verify-identity" className="link-button">
        Cancel
      </Link>
    </>
  )
}
