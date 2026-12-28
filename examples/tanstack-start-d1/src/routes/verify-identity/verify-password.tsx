import { InvalidIdentityVerificationSessionTokenError } from "@auth-ts/auth"
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { getIdentityErrorRedirect } from "../../lib/identity"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/verify_identity_verify_email_code.css?url"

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

  const user = await auth.getUser(session.userId)

  return {
    identityVerificationSessionId: identityVerificationSession.id,
    username: user.emailAddress ?? user.phoneNumber ?? user.username ?? "",
    totp: identityVerificationSession.twoFactorMethods.includes("totp")
  }
})

export const Route = createFileRoute("/verify-identity/verify-password")({
  head: () => ({
    meta: [{ title: "Verify your password | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: VerifyIdentityVerifyPasswordPage
})

function VerifyIdentityVerifyPasswordPage() {
  const { identityVerificationSessionId, username, totp } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const password = new FormData(event.currentTarget).get("password") as string

    void run("verify", async () => {
      const result = await authClient.sendAction("verify_identity_verification_user_password", {
        identityVerificationSessionId,
        password
      })

      if (!result.ok) {
        const redirect = getIdentityErrorRedirect(result.errorCode)

        if (redirect !== null) {
          await navigate({ to: redirect })
          return
        }

        return getErrorMessage(result.errorCode)
      }

      await navigate({
        to: totp ? "/verify-identity/verify-totp" : "/verify-identity"
      })
    })
  }

  return (
    <>
      <h1>Verify your password</h1>
      <form id="verify-password-form" onSubmit={handleSubmit}>
        <input name="username" autoComplete="username" value={username} hidden readOnly />
        <label htmlFor="verify-password-form-password-input">Password</label>
        <input
          id="verify-password-form-password-input"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
        <button id="verify-password-form-submit-button" disabled={pending !== null}>
          Continue
        </button>
      </form>
      <Link id="cancel-button" to="/verify-identity" className="link-button">
        Cancel
      </Link>
    </>
  )
}
