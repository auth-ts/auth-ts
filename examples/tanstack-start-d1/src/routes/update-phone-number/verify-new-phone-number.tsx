import { InvalidPhoneNumberUpdateSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient, getShownSessionId } from "../../lib/auth-client"
import { normalizeVerificationCode } from "../../lib/base"
import { getPhoneNumberUpdateErrorRedirect } from "../../lib/phone-number-update"
import { getErrorMessage } from "../../lib/messages"
import { updatePasskeyUsername } from "../../lib/passkey-username"
import { redirectOnError, redirectTo, requireSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/update_phone_number_verify_new_phone_number.css?url"

const loadPage = createServerFn().handler(async () => {
  const { session } = await requireSession()

  const { phoneNumberUpdateSession } = await redirectOnError(
    auth.validateRequestPhoneNumberUpdateSessionToken(getRequest()),
    InvalidPhoneNumberUpdateSessionTokenError,
    "/account",
    "phone_number_update_session_token"
  )

  if (phoneNumberUpdateSession.sessionId !== session.id) {
    redirectTo("/account", "phone_number_update_session_token")
  }

  if (!phoneNumberUpdateSession.identityVerified) {
    redirectTo("/verify-identity")
  }

  if (phoneNumberUpdateSession.newPhoneNumber === null) {
    return redirectTo("/update-phone-number/set-new-phone-number")
  }

  return {
    phoneNumberUpdateSessionId: phoneNumberUpdateSession.id,
    newPhoneNumber: phoneNumberUpdateSession.newPhoneNumber
  }
})

export const Route = createFileRoute("/update-phone-number/verify-new-phone-number")({
  head: () => ({
    meta: [{ title: "Verify your new phone number | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: UpdatePhoneNumberVerifyNewPhoneNumberPage
})

function UpdatePhoneNumberVerifyNewPhoneNumberPage() {
  const { phoneNumberUpdateSessionId, newPhoneNumber } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function handleError(errorCode: string): Promise<string | void> {
    const redirect = getPhoneNumberUpdateErrorRedirect(errorCode)

    if (redirect !== null) {
      await navigate({ to: redirect })
      return
    }

    if (errorCode === "incorrect_verification_code") {
      return "Incorrect or expired verification code."
    }

    return getErrorMessage(errorCode)
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const verificationCode = normalizeVerificationCode(
      new FormData(event.currentTarget).get("verification_code") as string
    )

    void run("verify", async () => {
      const sessionId = getShownSessionId()

      const result = await authClient.sendAction(
        "verify_phone_number_update_new_phone_number_verification_code",
        { phoneNumberUpdateSessionId, verificationCode }
      )

      if (!result.ok) {
        return await handleError(result.errorCode)
      }

      void updatePasskeyUsername(sessionId)
      await navigate({ to: "/account" })
    })
  }

  function handleResend() {
    void run("resend", async () => {
      const result = await authClient.sendAction(
        "send_phone_number_update_new_phone_number_verification_code",
        { phoneNumberUpdateSessionId }
      )

      if (!result.ok) {
        return await handleError(result.errorCode)
      }

      alert("We've sent you another text message.")
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_phone_number_update", {
        phoneNumberUpdateSessionId
      })

      if (!result.ok) {
        return await handleError(result.errorCode)
      }

      await navigate({ to: "/account" })
    })
  }

  return (
    <>
      <h1>Verify your new phone number</h1>
      <p>
        We sent a 6-digit verification code to {newPhoneNumber}. It may take up to 30 seconds to
        arrive.
      </p>
      <form id="verify-verification-code-form" onSubmit={handleSubmit}>
        <label htmlFor="verify-verification-code-form-verification-code-input">
          Verification code
        </label>
        <input
          id="verify-verification-code-form-verification-code-input"
          name="verification_code"
          inputMode="numeric"
          autoComplete="one-time-code"
          required
        />
        <button id="verify-verification-code-form-submit-button" disabled={pending !== null}>
          Update phone number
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
