import {
  InvalidApplicationActionSessionTokenError,
  InvalidIdentityVerificationSessionTokenError
} from "@auth-ts/auth"
import { Link, createFileRoute, useNavigate, useRouter } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { canSendCodes } from "../../lib/codes"
import {
  getIdentityErrorRedirect,
  getIdentityVerificationMethods,
  passwordVerificationPaths,
  verifiedActionPaths
} from "../../lib/identity"
import { getErrorMessage } from "../../lib/messages"
import {
  getEnabledOAuthProviders,
  oauthProviderNames,
  useErrorAlert,
  validateErrorSearch
} from "../../lib/oauth"
import { redirectOnError, redirectTo, requireAuthSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/verify_identity.css?url"
import { getAssertionValues, getPasskeyCredential, encodeBase64 } from "../../lib/webauthn"

const loadPage = createServerFn().handler(async () => {
  const { authSession } = await requireAuthSession()

  const { identityVerificationSession } = await redirectOnError(
    auth.validateRequestIdentityVerificationSessionToken(getRequest()),
    InvalidIdentityVerificationSessionTokenError,
    "/sign-in",
    "identity_verification_session_token"
  )

  if (identityVerificationSession.authSessionId !== authSession.id) {
    redirectTo("/account", "identity_verification_session_token")
  }

  let operationId: string | null = null

  if (identityVerificationSession.verifyingAction === "application_action") {
    const { applicationActionSession } = await redirectOnError(
      auth.validateRequestApplicationActionSessionToken(getRequest()),
      InvalidApplicationActionSessionTokenError,
      "/account",
      "identity_verification_session_token",
      "application_action_session_token"
    )

    operationId = applicationActionSession.operationId
  }

  const user = await auth.getUser(authSession.userId)
  const passkeyCount = await auth.getUserPasskeyCount(authSession.userId)
  const oauthAccounts = await auth.getUserOAuthAccounts(authSession.userId)
  const { verifyingAction } = identityVerificationSession

  const methods = getIdentityVerificationMethods({
    user,
    verifyingAction,
    passkeyCount,
    oauthAccounts,
    enabledOAuthProviders: getEnabledOAuthProviders(),
    canSendCodes
  })

  return {
    identityVerificationPasskeyVerificationChallenge: encodeBase64(
      identityVerificationSession.passkeyVerificationChallenge
    ),
    verifyingAction,
    operationId,
    hasPasskeys: methods.passkey,
    userPasswordSet: !user.passkeyOnly && user.passwordHash !== null,
    userEmailAddressSet: methods.emailCode,
    userPhoneNumberSet: methods.phoneCode,
    oauthProviders: methods.oauthProviders
  }
})

export const Route = createFileRoute("/verify-identity/")({
  head: () => ({
    meta: [{ title: "Verify your identity | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  validateSearch: validateErrorSearch,
  loader: () => loadPage(),
  component: VerifyIdentityPage
})

function VerifyIdentityPage() {
  const {
    identityVerificationPasskeyVerificationChallenge,
    verifyingAction,
    operationId,
    hasPasskeys,
    userPasswordSet,
    userEmailAddressSet,
    userPhoneNumberSet,
    oauthProviders
  } = Route.useLoaderData()

  const { error } = Route.useSearch()
  useErrorAlert(error)

  const navigate = useNavigate()
  const router = useRouter()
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

    // Another tab may have started a new export, which this must not cancel.
    if (errorCode === "conflict" && operationId !== null) {
      alert("This request has changed. Please check it again.")
      await router.invalidate()
      return
    }

    return getErrorMessage(errorCode)
  }

  function handleVerifyWithPasskey() {
    void run("passkey", async () => {
      const idsResult = await authClient.sendAction("get_webauthn_credential_ids")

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

      const result = await authClient.sendAction(
        "verify_identity_verification_passkey_webauthn_signature",
        getAssertionValues(credential)
      )

      if (!result.ok) {
        return await handleError(result.errorCode)
      }

      const path = verifiedActionPaths[result.values.verifiedAction]

      if (path === undefined) {
        return getErrorMessage("unexpected_error")
      }

      await navigate({ to: path })
    })
  }

  function handleVerifyWithOAuth(provider: string) {
    void run(provider, async () => {
      const result = await authClient.sendAction(
        "issue_identity_verification_oauth_authorization_url",
        {
          provider,
          redirectURL: verifiedActionPaths[verifyingAction] ?? "/account",
          errorURL: "/verify-identity"
        }
      )

      if (!result.ok) {
        return await handleError(result.errorCode)
      }

      window.location.href = result.values.authorizationURL
    })
  }

  function handleVerifyWithEmailCode() {
    void run("email-code", async () => {
      const result = await authClient.sendAction("issue_identity_verification_email_code")

      if (!result.ok) {
        return await handleError(result.errorCode)
      }

      await navigate({ to: "/verify-identity/verify-email-code" })
    })
  }

  function handleVerifyWithPhoneCode() {
    void run("phone-code", async () => {
      const result = await authClient.sendAction("issue_identity_verification_phone_code")

      if (!result.ok) {
        return await handleError(result.errorCode)
      }

      await navigate({ to: "/verify-identity/verify-phone-code" })
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result =
        operationId === null
          ? await authClient.sendAction("cancel_identity_verification")
          : await authClient.sendAction("cancel_application_action", { operationId })

      if (!result.ok) {
        return await handleError(result.errorCode)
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
        {oauthProviders.map((provider, index) => (
          <button
            key={provider}
            className={
              hasPasskeys || passwordVerificationPath !== undefined || index > 0
                ? "link-button"
                : "block-button"
            }
            disabled={pending !== null}
            onClick={() => handleVerifyWithOAuth(provider)}
          >
            Verify with {oauthProviderNames[provider]}
          </button>
        ))}
        {userEmailAddressSet ? (
          <button
            id="verify-with-email-code-button"
            className={
              hasPasskeys || passwordVerificationPath !== undefined || oauthProviders.length > 0
                ? "link-button"
                : "block-button"
            }
            disabled={pending !== null}
            onClick={handleVerifyWithEmailCode}
          >
            Verify with email code
          </button>
        ) : null}
        {userPhoneNumberSet ? (
          <button
            id="verify-with-phone-code-button"
            className={
              hasPasskeys ||
              passwordVerificationPath !== undefined ||
              oauthProviders.length > 0 ||
              userEmailAddressSet
                ? "link-button"
                : "block-button"
            }
            disabled={pending !== null}
            onClick={handleVerifyWithPhoneCode}
          >
            Verify with text message code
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
