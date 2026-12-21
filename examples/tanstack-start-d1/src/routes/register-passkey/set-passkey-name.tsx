import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { deleteCookie, sendActionRequest } from "../../lib/client"
import { getErrorMessage } from "../../lib/messages"
import { redirectTo, requireAuthSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"

const loadPage = createServerFn().handler(async () => {
  const { authSessionToken } = await requireAuthSession()
  const passkeyRegistrationSession = await auth.getPasskeyRegistrationSession(getRequest())
  if (passkeyRegistrationSession === null) {
    return redirectTo("/account", "passkey_registration_session_token")
  }
  if (!passkeyRegistrationSession.identityVerified) {
    return redirectTo("/verify-identity")
  }
  if (!passkeyRegistrationSession.passkeyWebauthnCredentialSet) {
    return redirectTo("/register-passkey/create-passkey")
  }
  return {
    authSessionToken,
    passkeyRegistrationSessionToken: passkeyRegistrationSession.passkeyRegistrationSessionToken,
    passkeyNameSuggestion: passkeyRegistrationSession.passkeyAuthenticatorName ?? ""
  }
})

export const Route = createFileRoute("/register-passkey/set-passkey-name")({
  head: () => ({
    meta: [{ title: "Name your passkey | auth.ts example" }]
  }),
  loader: () => loadPage(),
  component: RegisterPasskeySetPasskeyNamePage
})

function RegisterPasskeySetPasskeyNamePage() {
  const { authSessionToken, passkeyRegistrationSessionToken, passkeyNameSuggestion } =
    Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const passkeyName = (new FormData(event.currentTarget).get("passkey_name") as string).trim()
    void run("submit", async () => {
      const result = await sendActionRequest("set_passkey_registration_passkey_name", {
        authSessionToken,
        passkeyRegistrationSessionToken,
        passkeyName
      })
      if (!result.ok) {
        if (result.errorCode === "invalid_auth_session_token") {
          deleteCookie("auth_session_token")
          deleteCookie("passkey_registration_session_token")
          alert("Your session has expired.")
          await navigate({ to: "/sign-in" })
          return
        }
        if (
          result.errorCode === "invalid_passkey_registration_session_token" ||
          result.errorCode === "session_mismatch" ||
          result.errorCode === "passkey_limit_reached"
        ) {
          deleteCookie("passkey_registration_session_token")
          alert(
            result.errorCode === "passkey_limit_reached"
              ? "Passkey limit reached."
              : "Your session has expired."
          )
          await navigate({ to: "/account" })
          return
        }
        return getErrorMessage(result.errorCode)
      }
      deleteCookie("passkey_registration_session_token")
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
