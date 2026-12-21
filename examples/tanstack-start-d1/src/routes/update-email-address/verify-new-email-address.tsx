import { InvalidEmailAddressUpdateSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { deleteCookie, normalizeVerificationCode } from "../../lib/base"
import { getEmailAddressUpdateErrorRedirect } from "../../lib/email-address-update"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireAuthSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/update_email_address_verify_new_email_address.css?url"

const loadPage = createServerFn().handler(async () => {
  const [authSession, authSessionToken] = await requireAuthSession()
  const [emailAddressUpdateSession, emailAddressUpdateSessionToken] = await redirectOnError(
    auth.validateRequestEmailAddressUpdateSessionToken(getRequest()),
    InvalidEmailAddressUpdateSessionTokenError,
    "/account",
    "email_address_update_session_token"
  )
  if (emailAddressUpdateSession.authSessionId !== authSession.id) {
    redirectTo("/account", "email_address_update_session_token")
  }
  if (!emailAddressUpdateSession.identityVerified) {
    redirectTo("/verify-identity")
  }
  if (emailAddressUpdateSession.newEmailAddress === null) {
    return redirectTo("/update-email-address/set-new-email-address")
  }
  return {
    authSessionToken,
    emailAddressUpdateSessionToken,
    newEmailAddress: emailAddressUpdateSession.newEmailAddress
  }
})

export const Route = createFileRoute("/update-email-address/verify-new-email-address")({
  head: () => ({
    meta: [{ title: "Verify your new email address | auth.ts example" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: UpdateEmailAddressVerifyNewEmailAddressPage
})

function UpdateEmailAddressVerifyNewEmailAddressPage() {
  const { authSessionToken, emailAddressUpdateSessionToken, newEmailAddress } =
    Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function handleError(errorCode: string): Promise<string | void> {
    const redirect = getEmailAddressUpdateErrorRedirect(errorCode)
    if (redirect !== null) {
      await navigate({ to: redirect })
      return
    }
    return getErrorMessage(errorCode)
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const verificationCode = normalizeVerificationCode(
      new FormData(event.currentTarget).get("verification_code") as string
    )
    void run("verify", async () => {
      const result = await authClient.sendAction(
        "verify_email_address_update_new_email_address_verification_code",
        { authSessionToken, emailAddressUpdateSessionToken, verificationCode }
      )
      if (!result.ok) {
        return await handleError(result.errorCode)
      }
      deleteCookie("email_address_update_session_token")
      await navigate({ to: "/account" })
    })
  }

  function handleResend() {
    void run("resend", async () => {
      const result = await authClient.sendAction(
        "send_email_address_update_new_email_address_verification_code",
        { authSessionToken, emailAddressUpdateSessionToken }
      )
      if (!result.ok) {
        return await handleError(result.errorCode)
      }
      alert("We've sent another email to your inbox.")
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_email_address_update", {
        authSessionToken,
        emailAddressUpdateSessionToken
      })
      if (!result.ok) {
        return await handleError(result.errorCode)
      }
      deleteCookie("email_address_update_session_token")
      await navigate({ to: "/account" })
    })
  }

  return (
    <>
      <h1>Verify your new email address</h1>
      <p>
        We sent an 8-digit verification code to {newEmailAddress}. It may take up to 30 seconds to
        arrive. Check your spam or junk folder if you don't see it.
      </p>
      <form id="verify-verification-code-form" onSubmit={handleSubmit}>
        <label htmlFor="verify-verification-code-form-verification-code-input">
          Verification code (hyphens and spaces are optional)
        </label>
        <input
          id="verify-verification-code-form-verification-code-input"
          name="verification_code"
          autoComplete="one-time-code"
          required
        />
        <button id="verify-verification-code-form-submit-button" disabled={pending !== null}>
          Update email address
        </button>
      </form>
      <div id="controls">
        <button
          id="resend-verification-code-button"
          className="link-button"
          disabled={pending !== null}
          onClick={handleResend}
        >
          Resend verification code
        </button>
        <button
          id="cancel-button"
          className="link-button"
          disabled={pending !== null}
          onClick={handleCancel}
        >
          Cancel
        </button>
      </div>
    </>
  )
}
