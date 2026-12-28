import { InvalidRecoveryCodeGenerationSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { useState } from "react"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { getErrorMessage } from "../../lib/messages"
import { RecoveryCodes } from "../../lib/recovery-codes"
import { redirectOnError, redirectTo, requireSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/recovery_codes.css?url"

const loadPage = createServerFn().handler(async () => {
  const { session } = await requireSession()

  const { recoveryCodeGenerationSession } = await redirectOnError(
    auth.validateRequestRecoveryCodeGenerationSessionToken(getRequest()),
    InvalidRecoveryCodeGenerationSessionTokenError,
    "/account",
    "recovery_code_generation_session_token"
  )

  if (recoveryCodeGenerationSession.sessionId !== session.id) {
    redirectTo("/account", "recovery_code_generation_session_token")
  }

  if (!recoveryCodeGenerationSession.identityVerified) {
    redirectTo("/verify-identity")
  }

  return {
    recoveryCodeGenerationSessionId: recoveryCodeGenerationSession.id,
    recoveryCodeCount: await auth.getUserRecoveryCodeCount(session.userId)
  }
})

export const Route = createFileRoute("/recovery-codes/generate")({
  head: () => ({
    meta: [{ title: "Generate recovery codes | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: RecoveryCodesGeneratePage
})

function RecoveryCodesGeneratePage() {
  const { recoveryCodeGenerationSessionId, recoveryCodeCount } = Route.useLoaderData()
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([])
  const navigate = useNavigate()
  const { pending, run } = useAction()

  async function handleErrorCode(errorCode: string): Promise<string | void> {
    if (errorCode === "invalid_session_token") {
      alert("Your session has expired.")
      await navigate({ to: "/sign-in" })
      return
    }

    if (
      errorCode === "invalid_recovery_code_generation_session_token" ||
      errorCode === "session_mismatch"
    ) {
      alert("Your session has expired.")
      await navigate({ to: "/account" })
      return
    }

    return getErrorMessage(errorCode)
  }

  function handleConfirm() {
    void run("confirm", async () => {
      const result = await authClient.sendAction("confirm_recovery_code_generation", {
        recoveryCodeGenerationSessionId
      })

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      setRecoveryCodes(result.values.recoveryCodes)
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_recovery_code_generation", {
        recoveryCodeGenerationSessionId
      })

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      await navigate({ to: "/account" })
    })
  }

  if (recoveryCodes.length > 0) {
    return (
      <>
        <h1>Save your recovery codes</h1>
        <RecoveryCodes
          recoveryCodes={recoveryCodes}
          onContinue={() => void navigate({ to: "/account" })}
        />
      </>
    )
  }

  return (
    <>
      <h1>Generate recovery codes</h1>
      <p>
        If you can't complete two-step verification or lose your passkeys, you can use a recovery
        code to get back into your account.
        {recoveryCodeCount > 0 ? " Your current recovery codes will stop working." : ""}
      </p>
      <div id="controls">
        <button
          id="confirm-button"
          className="block-button"
          disabled={pending !== null}
          onClick={handleConfirm}
        >
          Generate
        </button>
        <button
          id="cancel-button"
          className="link-button"
          disabled={pending !== null}
          onClick={handleCancel}
        >
          Cancel
        </button>
      </div>
    </>
  )
}
