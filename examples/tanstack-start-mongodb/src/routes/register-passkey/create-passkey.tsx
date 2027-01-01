import { InvalidPasskeyRegistrationSessionTokenError, ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { getErrorMessage } from "../../lib/messages"
import { getPasskeyUsername } from "../../lib/passkey-username"
import { redirectOnError, redirectTo, requireSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/register_passkey_create_passkey.css?url"
import {
  createPasskeyCredential,
  encodeBase64,
  getCredentialErrorMessage
} from "../../lib/webauthn"

const loadPage = createServerFn().handler(async () => {
  const { session } = await requireSession()

  const { passkeyRegistrationSession } = await redirectOnError(
    auth.validateRequestPasskeyRegistrationSessionToken(getRequest()),
    InvalidPasskeyRegistrationSessionTokenError,
    "/account",
    "passkey_registration_session_token"
  )

  if (passkeyRegistrationSession.sessionId !== session.id) {
    redirectTo("/account", "passkey_registration_session_token")
  }

  if (!passkeyRegistrationSession.identityVerified) {
    redirectTo("/verify-identity")
  }

  if (passkeyRegistrationSession.passkeyWebauthnCredentialId !== null) {
    redirectTo("/register-passkey/set-passkey-name")
  }

  if (
    passkeyRegistrationSession.passkeyRegistrationChallenge === null ||
    passkeyRegistrationSession.pubKeyCredParams === null
  ) {
    redirectTo("/account", "passkey_registration_session_token")
  }

  const user = await redirectOnError(
    auth.getUser(session.userId),
    ItemNotFoundError,
    "/sign-in",
    "passkey_registration_session_token"
  )

  return {
    passkeyRegistrationSessionId: passkeyRegistrationSession.id,
    passkeyRegistrationChallenge: encodeBase64(
      passkeyRegistrationSession.passkeyRegistrationChallenge
    ),
    pubKeyCredParams: passkeyRegistrationSession.pubKeyCredParams,
    webauthnUserHandle: passkeyRegistrationSession.webauthnUserHandle,
    username: getPasskeyUsername(user)
  }
})

export const Route = createFileRoute("/register-passkey/create-passkey")({
  head: () => ({
    meta: [{ title: "Create a passkey | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: RegisterPasskeyCreatePasskeyPage
})

function RegisterPasskeyCreatePasskeyPage() {
  const {
    passkeyRegistrationSessionId,
    passkeyRegistrationChallenge,
    pubKeyCredParams,
    webauthnUserHandle,
    username
  } = Route.useLoaderData()

  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function handleErrorCode(errorCode: string): Promise<string | void> {
    if (errorCode === "invalid_session_token") {
      alert("Your session has expired.")
      await navigate({ to: "/sign-in" })
      return
    }

    if (
      errorCode === "invalid_passkey_registration_session_token" ||
      errorCode === "session_mismatch"
    ) {
      alert("Your session has expired.")
      await navigate({ to: "/account" })
      return
    }

    return getErrorMessage(errorCode)
  }

  function handleCreatePasskey() {
    void run("create", async () => {
      const idsResult = await authClient.sendAction("get_webauthn_credential_ids")

      if (!idsResult.ok) {
        return await handleErrorCode(idsResult.errorCode)
      }

      let credential: PublicKeyCredential

      try {
        credential = await createPasskeyCredential(
          passkeyRegistrationChallenge,
          pubKeyCredParams,
          webauthnUserHandle,
          username,
          idsResult.values.webauthnCredentialIds
        )
      } catch (error) {
        if (error instanceof DOMException && error.name === "InvalidStateError") {
          return "A passkey is already saved using your device, password manager, or security key."
        }

        return getCredentialErrorMessage(error)
      }

      const response = credential.response as AuthenticatorAttestationResponse

      const result = await authClient.sendAction(
        "set_passkey_registration_passkey_webauthn_credential",
        {
          passkeyRegistrationSessionId,
          webauthnAuthenticatorData: encodeBase64(response.getAuthenticatorData()),
          webauthnClientDataJSON: encodeBase64(response.clientDataJSON)
        }
      )

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      await navigate({ to: "/register-passkey/set-passkey-name" })
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_passkey_registration", {
        passkeyRegistrationSessionId
      })

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      await navigate({ to: "/account" })
    })
  }

  return (
    <>
      <h1>Create a passkey</h1>
      <p>Create a passkey for your account on your device, security key, or password manager.</p>
      <button
        id="create-passkey-button"
        className="block-button"
        disabled={pending !== null}
        onClick={handleCreatePasskey}
      >
        Create
      </button>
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
