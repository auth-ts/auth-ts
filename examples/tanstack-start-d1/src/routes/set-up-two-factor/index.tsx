import { InvalidTwoFactorRegistrationSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { useState } from "react"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { normalizeVerificationCode } from "../../lib/base"
import { getErrorMessage } from "../../lib/messages"
import { QRCode } from "../../lib/qr-code"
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

  return {
    twoFactorRegistrationSessionId: twoFactorRegistrationSession.id,
    userEmailAddressSet: user.emailAddress !== null,
    userPhoneNumberSet: user.phoneNumber !== null,
    twoFactorMethods: await auth.getUserTwoFactorMethods(user.id)
  }
})

export const Route = createFileRoute("/set-up-two-factor/")({
  head: () => ({
    meta: [{ title: "Set up two-step verification | auth.ts demo" }],
    links: [
      { rel: "stylesheet", href: recoveryCodesStylesheet },
      { rel: "stylesheet", href: stylesheet }
    ]
  }),
  loader: () => loadPage(),
  component: SetUpTwoFactorPage
})

function SetUpTwoFactorPage() {
  const {
    twoFactorRegistrationSessionId,
    userEmailAddressSet,
    userPhoneNumberSet,
    twoFactorMethods
  } = Route.useLoaderData()

  const [totpKey, setTOTPKey] = useState<{
    totpKey: string
    totpAlgorithm: string
    totpKeyURI: string
  } | null>(null)

  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([])
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function handleErrorCode(errorCode: string): Promise<string | void> {
    const redirect = getTwoFactorRegistrationErrorRedirect(errorCode)

    if (redirect !== null) {
      await navigate({ to: redirect })
      return
    }

    return getErrorMessage(errorCode)
  }

  function handleChooseTOTP() {
    void run("totp", async () => {
      const result = await authClient.sendAction("issue_two_factor_registration_totp_key", {
        twoFactorRegistrationSessionId
      })

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      setTOTPKey(result.values)
    })
  }

  function handleChooseEmailCode() {
    void run("email-code", async () => {
      const result = await authClient.sendAction("issue_two_factor_registration_email_code", {
        twoFactorRegistrationSessionId
      })

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      await navigate({ to: "/set-up-two-factor/verify-email-code" })
    })
  }

  function handleChoosePhoneCode() {
    void run("phone-code", async () => {
      const result = await authClient.sendAction("issue_two_factor_registration_phone_code", {
        twoFactorRegistrationSessionId
      })

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      await navigate({ to: "/set-up-two-factor/verify-phone-code" })
    })
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const totp = normalizeVerificationCode(new FormData(event.currentTarget).get("totp") as string)

    void run("submit", async () => {
      const result = await authClient.sendAction("verify_two_factor_registration_totp", {
        twoFactorRegistrationSessionId,
        totp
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

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_two_factor_registration", {
        twoFactorRegistrationSessionId
      })

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      await navigate({ to: "/account" })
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

  if (totpKey !== null) {
    return (
      <>
        <h1>Set up your authenticator app</h1>
        <p>
          Scan this QR code with your authenticator app, then enter the code it shows.
          {twoFactorMethods.includes("totp") ? " Your current app isn't replaced until then." : ""}
        </p>
        <QRCode value={totpKey.totpKeyURI} label="QR code for your authenticator app" />
        {totpKey.totpAlgorithm === "SHA1" ? null : (
          <p>
            Not every app supports {totpKey.totpAlgorithm}, and some show wrong codes without an
            error. If its codes aren't accepted, try another app.
          </p>
        )}
        <p>
          Can't scan it? Enter this key in your app instead. It's for codes based on the time, with{" "}
          {totpKey.totpAlgorithm}, 6 digits and 30 seconds:
        </p>
        <p id="totp-key">{totpKey.totpKey.match(/.{4}/g)!.join(" ")}</p>
        <a id="open-authenticator-app-link" href={totpKey.totpKeyURI} className="link-button">
          Open an authenticator app on this device
        </a>
        <form id="verify-totp-form" onSubmit={handleSubmit}>
          <label htmlFor="verify-totp-form-totp-input">6-digit code</label>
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
        <button
          id="cancel-button"
          className="link-button"
          disabled={pending !== null}
          onClick={() => setTOTPKey(null)}
        >
          Choose another method
        </button>
      </>
    )
  }

  return (
    <>
      <h1>
        {twoFactorMethods.length < 1
          ? "Set up two-step verification"
          : "Add a two-step verification method"}
      </h1>
      <p>
        Choose how you get your codes. An authenticator app is the safest of the three, because
        nobody can take over your codes with your email inbox or phone number.
        {twoFactorMethods.length < 1 ? "" : " The methods you already have stay set up."}
      </p>
      <div id="controls">
        <button
          id="choose-totp-button"
          className="block-button"
          disabled={pending !== null}
          onClick={handleChooseTOTP}
        >
          {twoFactorMethods.includes("totp") ? "Replace authenticator app" : "Authenticator app"}
        </button>
        {userEmailAddressSet && !twoFactorMethods.includes("email_code") ? (
          <button
            id="choose-email-code-button"
            className="link-button"
            disabled={pending !== null}
            onClick={handleChooseEmailCode}
          >
            Email
          </button>
        ) : null}
        {userPhoneNumberSet && !twoFactorMethods.includes("phone_code") ? (
          <button
            id="choose-phone-code-button"
            className="link-button"
            disabled={pending !== null}
            onClick={handleChoosePhoneCode}
          >
            Text message
          </button>
        ) : null}
      </div>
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
