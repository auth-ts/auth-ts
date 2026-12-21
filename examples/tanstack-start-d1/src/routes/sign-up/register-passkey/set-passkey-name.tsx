import { InvalidSignupSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../../lib/auth"
import { authClient } from "../../../lib/auth-client"
import { deleteCookie, setAuthSessionTokenCookie } from "../../../lib/base"
import { getErrorMessage } from "../../../lib/messages"
import { redirectOnError, redirectTo, requireSignedOut } from "../../../lib/session"
import { useAction } from "../../../lib/use-action"

const loadPage = createServerFn().handler(async () => {
  await requireSignedOut()
  const [signupSession, signupSessionToken] = await redirectOnError(
    auth.validateRequestSignupSessionToken(getRequest()),
    InvalidSignupSessionTokenError,
    "/sign-up",
    "signup_session_token"
  )
  if (!signupSession.emailAddressVerified) {
    redirectTo("/sign-up/verify-email-address")
  }
  if (signupSession.passkeyWebauthnAuthenticatorId === null) {
    return redirectTo("/sign-up/register-passkey")
  }
  const passkeyNameSuggestion =
    auth.getWebauthnAuthenticatorName(signupSession.passkeyWebauthnAuthenticatorId) ?? ""
  return {
    signupSessionToken,
    passkeyNameSuggestion
  }
})

export const Route = createFileRoute("/sign-up/register-passkey/set-passkey-name")({
  head: () => ({
    meta: [{ title: "Name your passkey | auth.ts example" }]
  }),
  loader: () => loadPage(),
  component: SignUpSetPasskeyNamePage
})

function SignUpSetPasskeyNamePage() {
  const { signupSessionToken, passkeyNameSuggestion } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const passkeyName = new FormData(event.currentTarget).get("passkey_name") as string
    void run("submit", async () => {
      const result = await authClient.sendAction<{ authSessionToken: string }>(
        "set_signup_passkey_name",
        {
          signupSessionToken,
          passkeyName
        }
      )
      if (!result.ok) {
        if (
          result.errorCode === "invalid_signup_session_token" ||
          result.errorCode === "email_address_already_used"
        ) {
          deleteCookie("signup_session_token")
          alert(
            result.errorCode === "invalid_signup_session_token"
              ? "Your session has expired."
              : "This email address is already linked to an existing account."
          )
          await navigate({ to: "/sign-up" })
          return
        }
        return getErrorMessage(result.errorCode)
      }
      setAuthSessionTokenCookie(result.values.authSessionToken)
      deleteCookie("signup_session_token")
      await navigate({ to: "/account" })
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
    </>
  )
}
