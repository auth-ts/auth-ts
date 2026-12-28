import { InvalidTwoFactorVerificationSessionTokenError } from "@auth-ts/auth"
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { normalizeEmailCode } from "../../lib/base"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError } from "../../lib/session"
import {
  getTwoFactorVerificationErrorRedirect,
  validateTwoFactorMethodSearch
} from "../../lib/two-factor"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/two_factor.css?url"

const loadPage = createServerFn().handler(async () => {
  const { twoFactorVerificationSession } = await redirectOnError(
    auth.validateRequestTwoFactorVerificationSessionToken(getRequest()),
    InvalidTwoFactorVerificationSessionTokenError,
    "/sign-in",
    "two_factor_verification_session_token"
  )

  const { recoveryCodeRequired } = twoFactorVerificationSession
  return { twoFactorVerificationSessionId: twoFactorVerificationSession.id, recoveryCodeRequired }
})

export const Route = createFileRoute("/verify-two-factor/recovery-code")({
  head: () => ({
    meta: [{ title: "Use a recovery code | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  validateSearch: validateTwoFactorMethodSearch,
  loader: () => loadPage(),
  component: VerifyTwoFactorRecoveryCodePage
})

function VerifyTwoFactorRecoveryCodePage() {
  const { twoFactorVerificationSessionId, recoveryCodeRequired } = Route.useLoaderData()
  const search = Route.useSearch()
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function handleErrorCode(errorCode: string): Promise<string | void> {
    const redirect = getTwoFactorVerificationErrorRedirect(errorCode)

    if (redirect !== null) {
      await navigate({ to: redirect })
      return
    }

    return getErrorMessage(errorCode)
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const recoveryCode = normalizeEmailCode(
      new FormData(event.currentTarget).get("recovery_code") as string
    )

    void run("submit", async () => {
      const result = await authClient.sendAction("verify_two_factor_verification_recovery_code", {
        twoFactorVerificationSessionId,
        recoveryCode
      })

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      if (result.values.verifiedAction === "signin") {
        window.location.assign("/account")
        return
      }

      await navigate({ to: "/reset-password/set-new-password" })
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_two_factor_verification", {
        twoFactorVerificationSessionId
      })

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      await navigate({
        to: result.values.cancelledAction === "signin" ? "/sign-in" : "/reset-password"
      })
    })
  }

  return (
    <>
      <h1>Use a recovery code</h1>
      <p>Enter one of your unused recovery codes. It only works once.</p>
      <form id="recovery-code-form" onSubmit={handleSubmit}>
        <label htmlFor="recovery-code-form-recovery-code-input">
          Recovery code (hyphens and spaces are optional)
        </label>
        <input
          id="recovery-code-form-recovery-code-input"
          name="recovery_code"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          required
        />
        <button id="recovery-code-form-submit-button" disabled={pending !== null}>
          Continue
        </button>
      </form>
      {recoveryCodeRequired ? null : (
        <Link
          id="try-another-way-link"
          to="/verify-two-factor"
          search={search}
          className="link-button"
        >
          Try another way
        </Link>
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
