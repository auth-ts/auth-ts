import { InvalidAccountRecoverySessionTokenError, ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { getAccountRecoveryErrorRedirect } from "../../lib/account-recovery"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { getErrorMessage } from "../../lib/messages"
import { getPasskeyUsername } from "../../lib/passkey-username"
import { redirectOnError, redirectTo } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/register_passkey_create_passkey.css?url"
import {
  createPasskeyCredential,
  encodeBase64,
  getAssertionValues,
  getCredentialErrorMessage,
  getPasskeyCredential
} from "../../lib/webauthn"

const loadPage = createServerFn().handler(async () => {
  const { accountRecoverySession } = await redirectOnError(
    auth.validateRequestAccountRecoverySessionToken(getRequest()),
    InvalidAccountRecoverySessionTokenError,
    "/recover-account",
    "account_recovery_session_token"
  )

  if (accountRecoverySession.passkeyVerified) {
    redirectTo("/recover-account/set-passkey-name")
  }

  if (
    accountRecoverySession.passkeyRegistrationChallenge === null ||
    accountRecoverySession.pubKeyCredParams === null
  ) {
    redirectTo("/recover-account", "account_recovery_session_token")
  }

  const user = await redirectOnError(
    auth.getUser(accountRecoverySession.userId),
    ItemNotFoundError,
    "/recover-account",
    "account_recovery_session_token"
  )

  return {
    accountRecoverySessionId: accountRecoverySession.id,
    webauthnUserHandle: accountRecoverySession.webauthnUserHandle,
    username: getPasskeyUsername(user),
    passkeyRegistrationChallenge: encodeBase64(accountRecoverySession.passkeyRegistrationChallenge),
    pubKeyCredParams: accountRecoverySession.pubKeyCredParams,
    passkeyVerificationChallenge: encodeBase64(accountRecoverySession.passkeyVerificationChallenge),
    webauthnCredentialId:
      accountRecoverySession.passkeyWebauthnCredentialId === null
        ? null
        : encodeBase64(accountRecoverySession.passkeyWebauthnCredentialId)
  }
})

export const Route = createFileRoute("/recover-account/register-passkey")({
  head: () => ({
    meta: [{ title: "Create a passkey | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: RecoverAccountRegisterPasskeyPage
})

function RecoverAccountRegisterPasskeyPage() {
  const {
    accountRecoverySessionId,
    webauthnUserHandle,
    username,
    passkeyRegistrationChallenge,
    pubKeyCredParams,
    passkeyVerificationChallenge,
    webauthnCredentialId
  } = Route.useLoaderData()

  const navigate = useNavigate()
  const router = useRouter()
  const { pending, run } = useAction()

  async function handleErrorCode(errorCode: string): Promise<string | void> {
    const redirect = getAccountRecoveryErrorRedirect(errorCode)

    if (redirect !== null) {
      await navigate({ to: redirect })
      return
    }

    return getErrorMessage(errorCode)
  }

  function handleCreatePasskey() {
    void run("create", async () => {
      let credential: PublicKeyCredential

      try {
        credential = await createPasskeyCredential(
          passkeyRegistrationChallenge,
          pubKeyCredParams,
          webauthnUserHandle,
          username,
          []
        )
      } catch (error) {
        return getCredentialErrorMessage(error)
      }

      const response = credential.response as AuthenticatorAttestationResponse

      const result = await authClient.sendAction(
        "set_account_recovery_passkey_webauthn_credential",
        {
          accountRecoverySessionId,
          webauthnAuthenticatorData: encodeBase64(response.getAuthenticatorData()),
          webauthnClientDataJSON: encodeBase64(response.clientDataJSON)
        }
      )

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      await router.invalidate()
    })
  }

  function handleVerifyPasskey(credentialId: string) {
    void run("verify", async () => {
      let credential: PublicKeyCredential | null

      try {
        credential = await getPasskeyCredential(passkeyVerificationChallenge, [credentialId])
      } catch (error) {
        return getCredentialErrorMessage(error)
      }

      if (credential === null) {
        return
      }

      const { webauthnCredentialId: _, ...values } = getAssertionValues(credential)

      const result = await authClient.sendAction(
        "verify_account_recovery_passkey_webauthn_signature",
        { accountRecoverySessionId, ...values }
      )

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      await navigate({ to: "/recover-account/set-passkey-name" })
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_account_recovery", {
        accountRecoverySessionId
      })

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      await navigate({ to: "/sign-in" })
    })
  }

  return (
    <>
      {webauthnCredentialId === null ? (
        <>
          <h1>Create a passkey</h1>
          <p>
            Create a new passkey on your device, security key, or password manager. It will replace
            the passkeys you lost.
          </p>
          <button
            id="create-passkey-button"
            className="block-button"
            disabled={pending !== null}
            onClick={handleCreatePasskey}
          >
            Create
          </button>
        </>
      ) : (
        <>
          <h1>Verify your new passkey</h1>
          <p>Use the passkey you just created to make sure it works.</p>
          <button
            id="verify-passkey-button"
            className="block-button"
            disabled={pending !== null}
            onClick={() => handleVerifyPasskey(webauthnCredentialId)}
          >
            Verify
          </button>
          <button
            id="create-passkey-button"
            className="link-button"
            disabled={pending !== null}
            onClick={handleCreatePasskey}
          >
            Create another passkey instead
          </button>
        </>
      )}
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
