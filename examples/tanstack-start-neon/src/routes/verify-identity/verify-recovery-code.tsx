import { InvalidIdentityVerificationSessionTokenError } from "@auth-ts/auth"
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { normalizeEmailCode } from "../../lib/base"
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

  if (!identityVerificationSession.userPasswordVerified) {
    redirectTo("/verify-identity")
  }

  return { identityVerificationSessionId: identityVerificationSession.id }
})

export const Route = createFileRoute("/verify-identity/verify-recovery-code")({
  head: () => ({
    meta: [{ title: "Verify identity with recovery code | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: VerifyIdentityVerifyRecoveryCodePage
})

function VerifyIdentityVerifyRecoveryCodePage() {
  const { identityVerificationSessionId } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const recoveryCode = normalizeEmailCode(
      new FormData(event.currentTarget).get("recovery_code") as string
    )

    void run("verify", async () => {
      const result = await authClient.sendAction("verify_identity_verification_recovery_code", {
        identityVerificationSessionId,
        recoveryCode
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
      <h1>Verify identity with recovery code</h1>
      <p>Enter one of your unused recovery codes. It only works once.</p>
      <form id="verify-recovery-code-form" onSubmit={handleSubmit}>
        <label htmlFor="verify-recovery-code-form-recovery-code-input">
          Recovery code (hyphens and spaces are optional)
        </label>
        <input
          id="verify-recovery-code-form-recovery-code-input"
          name="recovery_code"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          required
        />
        <button id="verify-recovery-code-form-submit-button" disabled={pending !== null}>
          Continue
        </button>
      </form>
      <Link id="cancel-button" to="/verify-identity" className="link-button">
        Cancel
      </Link>
    </>
  )
}
