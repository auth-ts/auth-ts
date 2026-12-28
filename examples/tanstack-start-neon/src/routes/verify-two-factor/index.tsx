import { InvalidTwoFactorVerificationSessionTokenError } from "@auth-ts/auth"
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { normalizeEmailCode, normalizeVerificationCode } from "../../lib/base"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo } from "../../lib/session"
import {
  getTwoFactorVerificationErrorRedirect,
  twoFactorVerificationLabels,
  validateTwoFactorMethodSearch
} from "../../lib/two-factor"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/two_factor.css?url"

const loadPage = createServerFn().handler(async () => {
  const { twoFactorVerificationSession } = await redirectOnError(
    auth.validateRequestTwoFactorVerificationSessionToken(getRequest()),
    InvalidTwoFactorVerificationSessionTokenError,
    "/sign-in",
    "two_factor_verification_session_token"
  )

  const { verifyingAction, twoFactorMethods } = twoFactorVerificationSession

  const [firstMethod] = twoFactorMethods

  if (firstMethod === undefined) {
    redirectTo("/verify-two-factor/recovery-code")
  }

  return {
    twoFactorVerificationSessionId: twoFactorVerificationSession.id,
    verifyingAction,
    firstMethod,
    twoFactorMethods
  }
})

export const Route = createFileRoute("/verify-two-factor/")({
  head: () => ({
    meta: [{ title: "Two-step verification | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  validateSearch: validateTwoFactorMethodSearch,
  loader: () => loadPage(),
  component: VerifyTwoFactorPage
})

function VerifyTwoFactorPage() {
  const { twoFactorVerificationSessionId, verifyingAction, firstMethod, twoFactorMethods } =
    Route.useLoaderData()

  const search = Route.useSearch()
  const { method } = search

  const twoFactorMethod =
    method !== undefined && twoFactorMethods.includes(method) ? method : firstMethod

  // The URL only controls which form to show. The server checks the method and code.
  const requested = twoFactorMethod === "email_code" ? "emailRequested" : "textRequested"
  const codeRequested = search[requested]
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function handleErrorCode(errorCode: string): Promise<string | void> {
    const redirect = getTwoFactorVerificationErrorRedirect(errorCode)

    if (redirect !== null) {
      await navigate({ to: redirect })
      return
    }

    if (errorCode === "email_code_not_issued" || errorCode === "phone_code_not_issued") {
      await navigate({
        to: "/verify-two-factor",
        search: { ...search, [requested]: undefined },
        replace: true
      })

      return "Request a new code to continue."
    }

    return getErrorMessage(errorCode)
  }

  function handleSendCode() {
    void run("send-code", async () => {
      const result = await authClient.sendAction(
        twoFactorMethod === "email_code"
          ? "issue_two_factor_verification_email_code"
          : "issue_two_factor_verification_phone_code",
        { twoFactorVerificationSessionId }
      )

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      await navigate({
        to: "/verify-two-factor",
        search: { ...search, method: twoFactorMethod, [requested]: true },
        replace: true
      })
    })
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const formData = new FormData(event.currentTarget)
    const code = formData.get("code") as string
    const rememberDevice = formData.has("remember-device")

    void run("submit", async () => {
      const result =
        twoFactorMethod === "totp"
          ? await authClient.sendAction("verify_two_factor_verification_totp", {
              twoFactorVerificationSessionId,
              totp: normalizeVerificationCode(code),
              rememberDevice
            })
          : twoFactorMethod === "email_code"
            ? await authClient.sendAction("verify_two_factor_verification_email_code", {
                twoFactorVerificationSessionId,
                emailCode: normalizeEmailCode(code),
                rememberDevice
              })
            : await authClient.sendAction("verify_two_factor_verification_phone_code", {
                twoFactorVerificationSessionId,
                phoneCode: normalizeVerificationCode(code),
                rememberDevice
              })

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      if (result.values.verifiedAction === "signin") {
        window.location.assign("/account")
        return
      }

      await navigate({ to: "/reset-password/set-new-password" })
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_two_factor_verification", {
        twoFactorVerificationSessionId
      })

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      await navigate({
        to: result.values.cancelledAction === "signin" ? "/sign-in" : "/reset-password"
      })
    })
  }

  const recipient = twoFactorMethod === "email_code" ? "email address" : "phone number"

  return (
    <>
      <h1>Two-step verification</h1>
      <p>
        {twoFactorMethod === "totp"
          ? "Enter the 6-digit code your authenticator app shows for auth.ts demo."
          : codeRequested
            ? `Enter the code sent to the ${recipient} on your account. It may take up to 30 seconds to arrive.`
            : `We'll send a code to the ${recipient} on your account.`}
      </p>
      {twoFactorMethod === "totp" || codeRequested ? (
        <form key={twoFactorMethod} id="verify-two-factor-form" onSubmit={handleSubmit}>
          <label htmlFor="verify-two-factor-form-code-input">Code</label>
          <input
            id="verify-two-factor-form-code-input"
            name="code"
            inputMode={twoFactorMethod === "email_code" ? "text" : "numeric"}
            autoComplete="one-time-code"
            autoFocus
            required
          />
          {verifyingAction === "signin" ? (
            <label id="remember-device">
              <input type="checkbox" name="remember-device" />
              Remember this device for 30 days
            </label>
          ) : null}
          <button id="verify-two-factor-form-submit-button" disabled={pending !== null}>
            Continue
          </button>
        </form>
      ) : null}
      {twoFactorMethod === "totp" ? null : (
        <button
          id="send-code-button"
          className={codeRequested ? "link-button" : "block-button"}
          disabled={pending !== null}
          onClick={handleSendCode}
        >
          {codeRequested ? "Send a new code" : "Send code"}
        </button>
      )}
      <section id="other-methods">
        <h2>Try another way</h2>
        <ul>
          {twoFactorMethods
            .filter((otherMethod) => otherMethod !== twoFactorMethod)
            .map((otherMethod) => (
              <li key={otherMethod}>
                <Link
                  to="/verify-two-factor"
                  search={{ ...search, method: otherMethod }}
                  className="link-button"
                >
                  {twoFactorVerificationLabels[otherMethod]}
                </Link>
              </li>
            ))}
          <li>
            <Link to="/verify-two-factor/recovery-code" search={search} className="link-button">
              Use a recovery code
            </Link>
          </li>
        </ul>
      </section>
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
