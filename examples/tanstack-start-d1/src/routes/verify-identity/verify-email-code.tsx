import { InvalidIdentityVerificationSessionTokenError, ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { deleteCookie, normalizeEmailCode } from "../../lib/base"
import { getIdentityErrorRedirect, verifiedActionPaths } from "../../lib/identity"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireAuthSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/verify_identity_verify_email_code.css?url"

const loadPage = createServerFn().handler(async () => {
  const [authSession, authSessionToken] = await requireAuthSession()
  const [identityVerificationSession, identityVerificationSessionToken] = await redirectOnError(
    auth.validateRequestIdentityVerificationSessionToken(getRequest()),
    InvalidIdentityVerificationSessionTokenError,
    "/sign-in",
    "identity_verification_session_token"
  )
  if (identityVerificationSession.authSessionId !== authSession.id) {
    redirectTo("/account", "identity_verification_session_token")
  }
  if (identityVerificationSession.emailCodeHash === null) {
    redirectTo("/verify-identity")
  }
  const userEmailAddress = await redirectOnError(
    auth.getIdentityVerificationSessionUserEmailAddress(identityVerificationSession.id),
    ItemNotFoundError,
    "/sign-in",
    "identity_verification_session_token"
  )
  return {
    authSessionToken,
    identityVerificationSessionToken,
    userEmailAddress
  }
})

export const Route = createFileRoute("/verify-identity/verify-email-code")({
  head: () => ({
    meta: [{ title: "Verify identity with email code | auth.ts example" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: VerifyIdentityVerifyEmailCodePage
})

function VerifyIdentityVerifyEmailCodePage() {
  const { authSessionToken, identityVerificationSessionToken, userEmailAddress } =
    Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function handleError(errorCode: string): Promise<string | void> {
    const redirect = getIdentityErrorRedirect(errorCode)
    if (redirect !== null) {
      await navigate({ to: redirect })
      return
    }
    if (errorCode === "email_code_not_issued") {
      alert("Your session has expired.")
      await navigate({ to: "/verify-identity" })
      return
    }
    return getErrorMessage(errorCode)
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const emailCode = normalizeEmailCode(
      new FormData(event.currentTarget).get("email_code") as string
    )
    void run("verify", async () => {
      const result = await authClient.sendAction<{ verifiedAction: string }>(
        "verify_identity_verification_email_code",
        { authSessionToken, identityVerificationSessionToken, emailCode }
      )
      if (!result.ok) {
        return await handleError(result.errorCode)
      }
      deleteCookie("identity_verification_session_token")
      const path = verifiedActionPaths[result.values.verifiedAction]
      if (path === undefined) {
        return getErrorMessage("unexpected_error")
      }
      await navigate({ to: path })
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("revoke_identity_verification_email_code", {
        authSessionToken,
        identityVerificationSessionToken
      })
      if (!result.ok) {
        return await handleError(result.errorCode)
      }
      await navigate({ to: "/verify-identity" })
    })
  }

  return (
    <>
      <h1>Verify identity with email code</h1>
      <p>We sent a one-time code to {userEmailAddress}.</p>
      <form id="verify-email-code-form" onSubmit={handleSubmit}>
        <label htmlFor="verify-email-code-form-email-code-input">Code</label>
        <input
          id="verify-email-code-form-email-code-input"
          name="email_code"
          autoComplete="one-time-code"
          required
        />
        <button id="verify-email-code-form-submit-button" disabled={pending !== null}>
          Continue
        </button>
      </form>
      <button
        id="cancel-button"
        className="link-button"
        disabled={pending !== null}
        onClick={handleCancel}
      >
        Cancel
      </button>
    </>
  )
}
