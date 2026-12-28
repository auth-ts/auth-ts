import { InvalidTwoFactorRegistrationSessionTokenError } from "@auth-ts/auth"
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { useState } from "react"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { normalizeVerificationCode } from "../../lib/base"
import { getErrorMessage } from "../../lib/messages"
import { RecoveryCodes } from "../../lib/recovery-codes"
import { redirectOnError, redirectTo, requireSession } from "../../lib/session"
import { getTwoFactorRegistrationErrorRedirect } from "../../lib/two-factor"
import { useAction } from "../../lib/use-action"
import recoveryCodesStylesheet from "../../styles/recovery_codes.css?url"
import stylesheet from "../../styles/two_factor.css?url"

const loadPage = createServerFn().handler(async () => {
  const { session } = await requireSession()

  const { twoFactorRegistrationSession } = await redirectOnError(
    auth.validateRequestTwoFactorRegistrationSessionToken(getRequest()),
    InvalidTwoFactorRegistrationSessionTokenError,
    "/account",
    "two_factor_registration_session_token"
  )

  if (twoFactorRegistrationSession.sessionId !== session.id) {
    redirectTo("/account", "two_factor_registration_session_token")
  }

  if (!twoFactorRegistrationSession.identityVerified) {
    redirectTo("/verify-identity")
  }

  const user = await auth.getUser(session.userId)

  if (user.phoneNumber === null) {
    redirectTo("/set-up-two-factor")
  }

  return {
    twoFactorRegistrationSessionId: twoFactorRegistrationSession.id,
    userPhoneNumber: user.phoneNumber
  }
})

export const Route = createFileRoute("/set-up-two-factor/verify-phone-code")({
  head: () => ({
    meta: [{ title: "Verify text message code | auth.ts demo" }],
    links: [
      { rel: "stylesheet", href: recoveryCodesStylesheet },
      { rel: "stylesheet", href: stylesheet }
    ]
  }),
  loader: () => loadPage(),
  component: SetUpTwoFactorVerifyPhoneCodePage
})

function SetUpTwoFactorVerifyPhoneCodePage() {
  const { twoFactorRegistrationSessionId, userPhoneNumber } = Route.useLoaderData()
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([])
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function handleErrorCode(errorCode: string): Promise<string | void> {
    const redirect = getTwoFactorRegistrationErrorRedirect(errorCode)

    if (redirect !== null) {
      await navigate({ to: redirect })
      return
    }

    if (errorCode === "phone_code_not_issued") {
      return "Request a new code to continue."
    }

    return getErrorMessage(errorCode)
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const phoneCode = normalizeVerificationCode(
      new FormData(event.currentTarget).get("phone_code") as string
    )

    void run("submit", async () => {
      const result = await authClient.sendAction("verify_two_factor_registration_phone_code", {
        twoFactorRegistrationSessionId,
        phoneCode
      })

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      if (result.values.recoveryCodes === undefined) {
        await navigate({ to: "/account" })
        return
      }

      setRecoveryCodes(result.values.recoveryCodes)
    })
  }

  function handleSendCode() {
    void run("send-code", async () => {
      const result = await authClient.sendAction("issue_two_factor_registration_phone_code", {
        twoFactorRegistrationSessionId
      })

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      return "We sent a new code."
    })
  }

  if (recoveryCodes.length > 0) {
    return (
      <>
        <h1>Save your recovery codes</h1>
        <RecoveryCodes
          recoveryCodes={recoveryCodes}
          onContinue={() => void navigate({ to: "/account" })}
        />
      </>
    )
  }

  return (
    <>
      <h1>Verify text message code</h1>
      <p>Enter the code sent to {userPhoneNumber}. It may take up to 30 seconds to arrive.</p>
      <form id="verify-phone-code-form" onSubmit={handleSubmit}>
        <label htmlFor="verify-phone-code-form-phone-code-input">Code</label>
        <input
          id="verify-phone-code-form-phone-code-input"
          name="phone_code"
          inputMode="numeric"
          autoComplete="one-time-code"
          required
        />
        <button id="verify-phone-code-form-submit-button" disabled={pending !== null}>
          Continue
        </button>
      </form>
      <button
        id="send-code-button"
        className="link-button"
        disabled={pending !== null}
        onClick={handleSendCode}
      >
        Send a new code
      </button>
      <Link id="cancel-button" to="/set-up-two-factor" className="link-button">
        Choose another method
      </Link>
    </>
  )
}
