import { InvalidAccountRecoverySessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { useState } from "react"
import { getAccountRecoveryErrorRedirect } from "../../lib/account-recovery"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { getErrorMessage } from "../../lib/messages"
import { RecoveryCodes } from "../../lib/recovery-codes"
import { redirectOnError, redirectTo } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/recovery_codes.css?url"

const loadPage = createServerFn().handler(async () => {
  const { accountRecoverySession } = await redirectOnError(
    auth.validateRequestAccountRecoverySessionToken(getRequest()),
    InvalidAccountRecoverySessionTokenError,
    "/recover-account",
    "account_recovery_session_token"
  )

  if (
    !accountRecoverySession.passkeyVerified ||
    accountRecoverySession.passkeyWebauthnAuthenticatorId === null
  ) {
    return redirectTo("/recover-account/register-passkey")
  }

  return {
    accountRecoverySessionId: accountRecoverySession.id,
    passkeyNameSuggestion:
      auth.getWebauthnAuthenticatorName(accountRecoverySession.passkeyWebauthnAuthenticatorId) ?? ""
  }
})

export const Route = createFileRoute("/recover-account/set-passkey-name")({
  head: () => ({
    meta: [{ title: "Name your passkey | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: RecoverAccountSetPasskeyNamePage
})

function RecoverAccountSetPasskeyNamePage() {
  const { accountRecoverySessionId, passkeyNameSuggestion } = Route.useLoaderData()
  const navigate = useNavigate()
  const { pending, run } = useAction()
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([])

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const passkeyName = (new FormData(event.currentTarget).get("passkey_name") as string).trim()

    void run("submit", async () => {
      const result = await authClient.sendAction("set_account_recovery_passkey_name", {
        accountRecoverySessionId,
        passkeyName
      })

      if (!result.ok) {
        const redirect = getAccountRecoveryErrorRedirect(result.errorCode)

        if (redirect !== null) {
          await navigate({ to: redirect })
          return
        }

        return getErrorMessage(result.errorCode)
      }

      setRecoveryCodes(result.values.recoveryCodes)
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_account_recovery", {
        accountRecoverySessionId
      })

      if (!result.ok) {
        const redirect = getAccountRecoveryErrorRedirect(result.errorCode)

        if (redirect !== null) {
          await navigate({ to: redirect })
          return
        }

        return getErrorMessage(result.errorCode)
      }

      alert(
        "The passkey you created isn't linked to an account. You can delete it from your device, password manager, or security key."
      )

      await navigate({ to: "/sign-in" })
    })
  }

  if (recoveryCodes.length > 0) {
    return (
      <>
        <h1>Save your new recovery codes</h1>
        <p>
          Your account is recovered. Your old passkeys and recovery codes no longer work, and all
          other devices are signed out.
        </p>
        <RecoveryCodes
          recoveryCodes={recoveryCodes}
          onContinue={() => window.location.assign("/account")}
        />
      </>
    )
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
