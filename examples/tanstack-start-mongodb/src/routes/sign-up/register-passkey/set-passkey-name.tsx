import { InvalidSignupSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../../lib/auth"
import { authClient } from "../../../lib/auth-client"
import { getErrorMessage } from "../../../lib/messages"
import { redirectOnError, redirectTo } from "../../../lib/session"
import { useAction } from "../../../lib/use-action"
import stylesheet from "../../../styles/sign_up_set_passkey_name.css?url"

const loadPage = createServerFn().handler(async () => {
  const { signupSession } = await redirectOnError(
    auth.validateRequestSignupSessionToken(getRequest()),
    InvalidSignupSessionTokenError,
    "/sign-up",
    "signup_session_token"
  )

  if (!signupSession.emailAddressVerified && !signupSession.phoneNumberVerified) {
    redirectTo("/sign-up/verify-email-address")
  }

  if (signupSession.passkeyWebauthnAuthenticatorId === null) {
    return redirectTo("/sign-up/register-passkey")
  }

  const passkeyNameSuggestion =
    auth.getWebauthnAuthenticatorName(signupSession.passkeyWebauthnAuthenticatorId) ?? ""

  return {
    signupSessionId: signupSession.id,
    passkeyNameSuggestion
  }
})

export const Route = createFileRoute("/sign-up/register-passkey/set-passkey-name")({
  head: () => ({
    meta: [{ title: "Name your passkey | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: SignUpSetPasskeyNamePage
})

function SignUpSetPasskeyNamePage() {
  const { signupSessionId, passkeyNameSuggestion } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const passkeyName = (new FormData(event.currentTarget).get("passkey_name") as string).trim()

    void run("submit", async () => {
      const result = await authClient.sendAction("set_signup_passkey_name", {
        signupSessionId,
        passkeyName
      })

      if (!result.ok) {
        if (
          result.errorCode === "invalid_signup_session_token" ||
          result.errorCode === "email_address_already_used" ||
          result.errorCode === "phone_number_already_used"
        ) {
          alert(
            result.errorCode === "invalid_signup_session_token"
              ? "Your session has expired."
              : getErrorMessage(result.errorCode)
          )

          await navigate({ to: "/sign-up" })
          return
        }

        return getErrorMessage(result.errorCode)
      }

      window.location.assign("/account")
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_signup", { signupSessionId })

      if (!result.ok) {
        if (result.errorCode === "invalid_signup_session_token") {
          alert("Your session has expired.")
          await navigate({ to: "/sign-up" })
          return
        }

        return getErrorMessage(result.errorCode)
      }

      alert(
        "The passkey you created isn't linked to an account. You can delete it from your device, password manager, or security key."
      )

      await navigate({ to: "/sign-up" })
    })
  }

  return (
    <>
      <h1>Name your passkey</h1>
      <p>
        Give your passkey a name so you can easily recognize and manage it later. The name must
        contain only standard characters (excluding double quotes) and must be 50 characters or
        fewer.
      </p>
      <form id="set-passkey-name-form" onSubmit={handleSubmit}>
        <label htmlFor="set-passkey-name-form-name-input">Passkey name</label>
        <input
          id="set-passkey-name-form-name-input"
          name="passkey_name"
          required
          defaultValue={passkeyNameSuggestion}
        />
        <button id="set-passkey-name-form-submit-button" disabled={pending !== null}>
          Complete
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
