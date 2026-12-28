import { InvalidIdentityVerificationSessionTokenError, ItemNotFoundError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { normalizeVerificationCode } from "../../lib/base"
import { getIdentityErrorRedirect, verifiedActionPaths } from "../../lib/identity"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/verify_identity_verify_phone_code.css?url"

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

  const userPhoneNumber = await redirectOnError(
    auth.getIdentityVerificationSessionUserPhoneNumber(identityVerificationSession.id),
    ItemNotFoundError,
    "/verify-identity"
  )

  return {
    identityVerificationSessionId: identityVerificationSession.id,
    userPhoneNumber
  }
})

export const Route = createFileRoute("/verify-identity/verify-phone-code")({
  head: () => ({
    meta: [{ title: "Verify identity with text message code | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: VerifyIdentityVerifyPhoneCodePage
})

function VerifyIdentityVerifyPhoneCodePage() {
  const { identityVerificationSessionId, userPhoneNumber } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function handleError(errorCode: string): Promise<string | void> {
    const redirect = getIdentityErrorRedirect(errorCode)

    if (redirect !== null) {
      await navigate({ to: redirect })
      return
    }

    if (errorCode === "phone_code_not_issued") {
      alert("Request a new code to continue.")
      await navigate({ to: "/verify-identity" })
      return
    }

    return getErrorMessage(errorCode)
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const phoneCode = normalizeVerificationCode(
      new FormData(event.currentTarget).get("phone_code") as string
    )

    void run("verify", async () => {
      const result = await authClient.sendAction("verify_identity_verification_phone_code", {
        identityVerificationSessionId,
        phoneCode
      })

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

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("revoke_identity_verification_phone_code", {
        identityVerificationSessionId
      })

      if (!result.ok) {
        return await handleError(result.errorCode)
      }

      await navigate({ to: "/verify-identity" })
    })
  }

  return (
    <>
      <h1>Verify identity with text message code</h1>
      <p>Enter the one-time code sent to {userPhoneNumber}.</p>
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
