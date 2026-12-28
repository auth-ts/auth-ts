import { InvalidPhoneCodeSigninSessionTokenError, ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { normalizeVerificationCode } from "../../lib/base"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/sign_in_verify_phone_code.css?url"

const loadPage = createServerFn().handler(async () => {
  const { phoneCodeSigninSession } = await redirectOnError(
    auth.validateRequestPhoneCodeSigninSessionToken(getRequest()),
    InvalidPhoneCodeSigninSessionTokenError,
    "/sign-in",
    "phone_code_signin_session_token"
  )

  const userPhoneNumber = await redirectOnError(
    auth.getPhoneCodeSigninSessionUserPhoneNumber(phoneCodeSigninSession.id),
    ItemNotFoundError,
    "/sign-in",
    "phone_code_signin_session_token"
  )

  return {
    phoneCodeSigninSessionId: phoneCodeSigninSession.id,
    userPhoneNumber
  }
})

export const Route = createFileRoute("/sign-in/verify-phone-code")({
  head: () => ({
    meta: [{ title: "Sign in with text message code | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: SignInVerifyPhoneCodePage
})

function SignInVerifyPhoneCodePage() {
  const { phoneCodeSigninSessionId, userPhoneNumber } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function expire() {
    alert("Your session has expired.")
    await navigate({ to: "/sign-in" })
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const phoneCode = normalizeVerificationCode(
      new FormData(event.currentTarget).get("phone_code") as string
    )

    void run("verify", async () => {
      const result = await authClient.sendAction("verify_phone_code_signin_phone_code", {
        phoneCodeSigninSessionId,
        phoneCode
      })

      if (!result.ok) {
        if (result.errorCode === "invalid_phone_code_signin_session_token") {
          return await expire()
        }

        return getErrorMessage(result.errorCode)
      }

      window.location.assign("/account")
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_phone_code_signin", {
        phoneCodeSigninSessionId
      })

      if (!result.ok) {
        if (result.errorCode === "invalid_phone_code_signin_session_token") {
          return await expire()
        }

        return getErrorMessage(result.errorCode)
      }

      await navigate({ to: "/sign-in" })
    })
  }

  return (
    <>
      <h1>Sign in with text message code</h1>
      <p>We sent a one-time code to {userPhoneNumber}.</p>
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
