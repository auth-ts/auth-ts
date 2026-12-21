import { InvalidSignupSessionTokenError } from "@auth-ts/auth"
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../../lib/auth"
import { authClient } from "../../../lib/auth-client"
import { deleteCookie, setAuthSessionTokenCookie } from "../../../lib/base"
import { getErrorMessage } from "../../../lib/messages"
import { redirectOnError, redirectTo, requireSignedOut } from "../../../lib/session"
import { useAction } from "../../../lib/use-action"
import stylesheet from "../../../styles/sign_up_register_passkey.css?url"
import {
  createPasskeyCredential,
  encodeBase64,
  getCredentialErrorMessage
} from "../../../lib/webauthn"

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
  if (signupSession.passkeyWebauthnCredentialId !== null) {
    redirectTo("/sign-up/register-passkey/set-passkey-name")
  }
  return {
    signupSessionToken,
    signupTargetUserId: signupSession.targetUserId,
    signupEmailAddress: signupSession.emailAddress
  }
})

export const Route = createFileRoute("/sign-up/register-passkey/")({
  head: () => ({
    meta: [{ title: "Register a passkey | auth.ts example" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: SignUpRegisterPasskeyPage
})

function SignUpRegisterPasskeyPage() {
  const { signupSessionToken, signupTargetUserId, signupEmailAddress } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function expire(text: string) {
    deleteCookie("signup_session_token")
    alert(text)
    await navigate({ to: "/sign-up" })
  }

  function handleCreatePasskey() {
    void run("create", async () => {
      let credential: PublicKeyCredential
      try {
        credential = await createPasskeyCredential(signupTargetUserId, signupEmailAddress, [])
      } catch (error) {
        return getCredentialErrorMessage(error)
      }
      const response = credential.response as AuthenticatorAttestationResponse
      const result = await authClient.sendAction("set_signup_passkey_webauthn_credential", {
        signupSessionToken,
        webauthnAuthenticatorData: encodeBase64(response.getAuthenticatorData())
      })
      if (!result.ok) {
        if (result.errorCode === "invalid_signup_session_token") {
          return await expire("Your session has expired.")
        }
        return getErrorMessage(result.errorCode)
      }
      await navigate({ to: "/sign-up/register-passkey/set-passkey-name" })
    })
  }

  function handleSkip() {
    void run("skip", async () => {
      const result = await authClient.sendAction<{ authSessionToken: string }>(
        "complete_signup_without_passkey_registration",
        {
          signupSessionToken
        }
      )
      if (!result.ok) {
        if (result.errorCode === "invalid_signup_session_token") {
          return await expire("Your session has expired.")
        }
        if (result.errorCode === "email_address_already_used") {
          return await expire("This email address is already linked to an existing account.")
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
      <h1>Register a passkey</h1>
      <p>
        Passkeys are secure login credentials stored on your device, password manager, or security
        key that allow you to sign in using your device PIN or biometrics.
      </p>
      <div id="controls">
        <button
          id="create-passkey-button"
          className="block-button"
          disabled={pending !== null}
          onClick={handleCreatePasskey}
        >
          Create a passkey
        </button>
        <Link id="set-password-link" to="/sign-up/set-password" className="link-button">
          Set a password
        </Link>
        <button
          id="skip-button"
          className="link-button"
          disabled={pending !== null}
          onClick={handleSkip}
        >
          Skip
        </button>
      </div>
    </>
  )
}
