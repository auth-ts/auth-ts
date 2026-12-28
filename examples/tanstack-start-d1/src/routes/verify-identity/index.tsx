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
  verifiedActionPaths
} from "../../lib/identity"
import { getErrorMessage } from "../../lib/messages"
import {
  getEnabledOAuthProviders,
  oauthProviderNames,
  useErrorAlert,
  validateErrorSearch
} from "../../lib/oauth"
import { redirectOnError, redirectTo, requireSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/verify_identity.css?url"
import { getAssertionValues, getPasskeyCredential, encodeBase64 } from "../../lib/webauthn"

const loadPage = createServerFn().handler(async () => {
  const { session } = await requireSession()

  const { identityVerificationSession } = await redirectOnError(
    auth.validateRequestIdentityVerificationSessionToken(getRequest()),
    InvalidIdentityVerificationSessionTokenError,
    "/sign-in",
    "identity_verification_session_token"
  )

  if (identityVerificationSession.sessionId !== session.id) {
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

  const user = await auth.getUser(session.userId)
  const passkeyCount = await auth.getUserPasskeyCount(session.userId)
  const oauthAccounts = await auth.getUserOAuthAccounts(session.userId)
  const { verifyingAction, passkeyVerificationChallenge } = identityVerificationSession

  const methods = getIdentityVerificationMethods({
    user,
    verifyingAction,
    userPasswordVerified: identityVerificationSession.userPasswordVerified,
    twoFactorMethods: identityVerificationSession.twoFactorMethods,
    passkeyCount,
    oauthAccounts,
    enabledOAuthProviders: getEnabledOAuthProviders(),
    canSendCodes
  })

  return {
    identityVerificationSessionId: identityVerificationSession.id,
    identityVerificationPasskeyVerificationChallenge:
      passkeyVerificationChallenge === null ? null : encodeBase64(passkeyVerificationChallenge),
    verifyingAction,
    operationId,
    verificationMethods: methods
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
    identityVerificationSessionId,
    identityVerificationPasskeyVerificationChallenge,
    verifyingAction,
    operationId,
    verificationMethods
  } = Route.useLoaderData()

  const { error } = Route.useSearch()
  useErrorAlert(error)

  const navigate = useNavigate()
  const router = useRouter()
  const { pending, run } = useAction()

  async function handleError(errorCode: string): Promise<string | void> {
    const redirect = getIdentityErrorRedirect(errorCode)

    if (redirect !== null) {
      await navigate({ to: redirect })
      return
    }

    if (errorCode === "passkey_not_found") {
      return "This passkey has been deleted."
    }

    // Another tab may have started something else, which this must not cancel.
    if (errorCode === "conflict") {
      alert("This request has changed. Please check it again.")
      await router.invalidate()
      return
    }

    return getErrorMessage(errorCode)
  }

  function handleVerifyWithPasskey(challenge: string) {
    void run("passkey", async () => {
      const idsResult = await authClient.sendAction("get_webauthn_credential_ids")

      if (!idsResult.ok) {
        return await handleError(idsResult.errorCode)
      }

      let credential: PublicKeyCredential | null

      try {
        credential = await getPasskeyCredential(challenge, idsResult.values.webauthnCredentialIds)
      } catch (error) {
        console.error(error)
        return
      }

      if (credential === null) {
        return
      }

      const result = await authClient.sendAction(
        "verify_identity_verification_passkey_webauthn_signature",
        { identityVerificationSessionId, ...getAssertionValues(credential) }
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
          identityVerificationSessionId,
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
      const result = await authClient.sendAction("issue_identity_verification_email_code", {
        identityVerificationSessionId
      })

      if (!result.ok) {
        return await handleError(result.errorCode)
      }

      await navigate({ to: "/verify-identity/verify-email-code" })
    })
  }

  function handleVerifyWithPhoneCode() {
    void run("phone-code", async () => {
      const result = await authClient.sendAction("issue_identity_verification_phone_code", {
        identityVerificationSessionId
      })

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
          ? await authClient.sendAction("cancel_identity_verification", {
              identityVerificationSessionId
            })
          : await authClient.sendAction("cancel_application_action", { operationId })

      if (!result.ok) {
        return await handleError(result.errorCode)
      }

      await navigate({ to: "/account" })
    })
  }

  const { passkey, passwordVerificationPath, totp, emailCode, phoneCode, recoveryCode } =
    verificationMethods

  const methods: { name: string; label: string; path?: string; verify?: () => void }[] = []

  if (totp) {
    methods.push({
      name: "totp",
      label: "Verify with authenticator app",
      path: "/verify-identity/verify-totp"
    })
  }

  if (passkey && identityVerificationPasskeyVerificationChallenge !== null && !recoveryCode) {
    methods.push({
      name: "passkey",
      label: "Verify with passkeys",
      verify: () => handleVerifyWithPasskey(identityVerificationPasskeyVerificationChallenge)
    })
  }

  if (passwordVerificationPath !== undefined) {
    methods.push({
      name: "password",
      label: "Verify with password",
      path: passwordVerificationPath
    })
  }

  for (const provider of verificationMethods.oauthProviders) {
    methods.push({
      name: provider,
      label: `Verify with ${oauthProviderNames[provider]}`,
      verify: () => handleVerifyWithOAuth(provider)
    })
  }

  if (emailCode) {
    methods.push({
      name: "email-code",
      label: "Verify with email code",
      verify: handleVerifyWithEmailCode
    })
  }

  if (phoneCode) {
    methods.push({
      name: "phone-code",
      label: "Verify with text message code",
      verify: handleVerifyWithPhoneCode
    })
  }

  if (recoveryCode) {
    methods.push({
      name: "recovery-code",
      label: "Use a recovery code",
      path: "/verify-identity/verify-recovery-code"
    })
  }

  return (
    <>
      <h1>{recoveryCode ? "Two-step verification" : "Verify your identity"}</h1>
      <p>
        {recoveryCode
          ? "Your password is correct. Choose how to complete the second step."
          : "Verify your identity to continue."}
      </p>
      <div id="controls">
        {methods.map(({ name, label, path, verify }, index) => {
          const className = index === 0 ? "block-button" : "link-button"

          return path === undefined ? (
            <button
              key={name}
              id={`verify-with-${name}-button`}
              className={className}
              disabled={pending !== null}
              onClick={verify}
            >
              {label}
            </button>
          ) : (
            <Link key={name} id={`verify-with-${name}-link`} to={path} className={className}>
              {label}
            </Link>
          )
        })}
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
