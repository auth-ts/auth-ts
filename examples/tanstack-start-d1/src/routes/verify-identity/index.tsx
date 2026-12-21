import { InvalidIdentityVerificationSessionTokenError } from "@auth-ts/auth"
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { deleteCookie } from "../../lib/base"
import {
  getIdentityErrorRedirect,
  passwordVerificationPaths,
  verifiedActionPaths,
  verifyingActionCookieNames
} from "../../lib/identity"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireAuthSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/verify_identity.css?url"
import { getAssertionValues, getPasskeyCredential, encodeBase64 } from "../../lib/webauthn"

const loadPage = createServerFn().handler(async () => {
  const [authSession, authSessionToken] = await requireAuthSession()
  const [identityVerificationSession, identityVerificationSessionToken] = await redirectOnError(
    auth.validateRequestIdentityVerificationSessionToken(getRequest()),
    InvalidIdentityVerificationSessionTokenError,
    "/sign-in",
    "identity_verification_session_token"
  )
  if (identityVerificationSession.authSessionId !== authSession.id) {
    redirectTo("/account", "identity_verification_session_token")
  }
  const user = await auth.getUser(authSession.userId)
  const passkeyCount = await auth.getUserPasskeyCount(authSession.userId)
  return {
    authSessionToken,
    identityVerificationSessionToken,
    identityVerificationPasskeyVerificationChallenge: encodeBase64(
      identityVerificationSession.passkeyVerificationChallenge
    ),
    verifyingAction: identityVerificationSession.verifyingAction,
    hasPasskeys: passkeyCount > 0,
    userPasswordSet: user.passwordHash !== null
  }
})

export const Route = createFileRoute("/verify-identity/")({
  head: () => ({
    meta: [{ title: "Verify your identity | auth.ts example" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: VerifyIdentityPage
})

function VerifyIdentityPage() {
  const {
    authSessionToken,
    identityVerificationSessionToken,
    identityVerificationPasskeyVerificationChallenge,
    verifyingAction,
    hasPasskeys,
    userPasswordSet
  } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()
  const passwordVerificationPath = userPasswordSet
    ? passwordVerificationPaths[verifyingAction]
    : undefined

  async function handleError(errorCode: string): Promise<string | void> {
    const redirect = getIdentityErrorRedirect(errorCode)
    if (redirect !== null) {
      await navigate({ to: redirect })
      return
    }
    if (errorCode === "passkey_not_found") {
      return "This passkey has been deleted."
    }
    return getErrorMessage(errorCode)
  }

  function handleVerifyWithPasskey() {
    void run("passkey", async () => {
      const idsResult = await authClient.sendAction<{ webauthnCredentialIds: string[] }>(
        "get_webauthn_credential_ids",
        { authSessionToken }
      )
      if (!idsResult.ok) {
        return await handleError(idsResult.errorCode)
      }
      let credential: PublicKeyCredential | null
      try {
        credential = await getPasskeyCredential(
          identityVerificationPasskeyVerificationChallenge,
          idsResult.values.webauthnCredentialIds
        )
      } catch (error) {
        console.error(error)
        return
      }
      if (credential === null) {
        return
      }
      const result = await authClient.sendAction<{ verifiedAction: string }>(
        "verify_identity_verification_passkey_webauthn_signature",
        { authSessionToken, identityVerificationSessionToken, ...getAssertionValues(credential) }
      )
      if (!result.ok) {
        return await handleError(result.errorCode)
      }
      deleteCookie("identity_verification_session_token")
      const path = verifiedActionPaths[result.values.verifiedAction]
      if (path === undefined) {
        return getErrorMessage("unexpected_error")
      }
      await navigate({ to: path })
    })
  }

  function handleVerifyWithEmailCode() {
    void run("email-code", async () => {
      const result = await authClient.sendAction("issue_identity_verification_email_code", {
        authSessionToken,
        identityVerificationSessionToken
      })
      if (!result.ok) {
        return await handleError(result.errorCode)
      }
      await navigate({ to: "/verify-identity/verify-email-code" })
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction<{ cancelledAction: string }>(
        "cancel_identity_verification",
        { authSessionToken, identityVerificationSessionToken }
      )
      if (!result.ok) {
        return await handleError(result.errorCode)
      }
      deleteCookie("identity_verification_session_token")
      const cookieName = verifyingActionCookieNames[result.values.cancelledAction]
      if (cookieName !== undefined) {
        deleteCookie(cookieName)
      }
      await navigate({ to: "/account" })
    })
  }

  return (
    <>
      <h1>Verify your identity</h1>
      <p>Verify your identity to continue.</p>
      <div id="controls">
        {hasPasskeys ? (
          <button
            id="verify-with-passkey-button"
            className="block-button"
            disabled={pending !== null}
            onClick={handleVerifyWithPasskey}
          >
            Verify with passkeys
          </button>
        ) : null}
        {passwordVerificationPath === undefined ? null : (
          <Link
            id="verify-with-password-link"
            to={passwordVerificationPath}
            className={hasPasskeys ? "link-button" : "block-button"}
          >
            Verify with password
          </Link>
        )}
        <button
          id="verify-with-email-code-button"
          className={
            hasPasskeys || passwordVerificationPath !== undefined ? "link-button" : "block-button"
          }
          disabled={pending !== null}
          onClick={handleVerifyWithEmailCode}
        >
          Verify with email code
        </button>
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
