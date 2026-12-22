import { InvalidApplicationActionSessionTokenError } from "@auth-ts/auth"
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "../../lib/auth"
import { authClient } from "../../lib/auth-client"
import { exportData } from "../../lib/data-export"
import { getErrorMessage } from "../../lib/messages"
import { redirectOnError, redirectTo, requireAuthSession } from "../../lib/session"
import { useAction } from "../../lib/use-action"
import stylesheet from "../../styles/export_data_confirm.css?url"

const loadPage = createServerFn().handler(async () => {
  const { authSession } = await requireAuthSession()

  const { applicationActionSession } = await redirectOnError(
    auth.validateRequestApplicationActionSessionToken(getRequest()),
    InvalidApplicationActionSessionTokenError,
    "/account",
    "application_action_session_token"
  )

  if (
    applicationActionSession.authSessionId !== authSession.id ||
    applicationActionSession.action !== "export_data"
  ) {
    redirectTo("/account", "application_action_session_token")
  }

  if (!applicationActionSession.identityVerified) {
    redirectTo("/verify-identity")
  }

  return { operationId: applicationActionSession.operationId }
})

export const Route = createFileRoute("/export-data/confirm")({
  head: () => ({
    meta: [{ title: "Export your data | auth.ts demo" }],
    links: [{ rel: "stylesheet", href: stylesheet }]
  }),
  loader: () => loadPage(),
  component: ExportDataConfirmPage
})

function download(fileName: string, value: unknown): void {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: "application/json" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = fileName
  link.click()
  URL.revokeObjectURL(url)
}

function ExportDataConfirmPage() {
  const { operationId } = Route.useLoaderData()
  const navigate = useNavigate()
  const router = useRouter()
  const { pending, run } = useAction()

  async function handleErrorCode(errorCode: string): Promise<string | void> {
    if (errorCode === "invalid_auth_session_token") {
      alert("Your session has expired.")
      await navigate({ to: "/sign-in" })
      return
    }

    if (
      errorCode === "invalid_application_action_session_token" ||
      errorCode === "session_mismatch"
    ) {
      alert("This request has expired. Please start again.")
      await navigate({ to: "/account" })
      return
    }

    if (errorCode === "identity_not_verified") {
      await navigate({ to: "/verify-identity" })
      return
    }

    // Another tab may have started a new one.
    if (errorCode === "conflict") {
      alert("This request has changed. Please check it again.")
      await router.invalidate()
      return
    }

    return getErrorMessage(errorCode)
  }

  function handleConfirm() {
    void run("confirm", async () => {
      const result = await exportData({ data: operationId })

      if (result.errorCode !== null) {
        return await handleErrorCode(result.errorCode)
      }

      download("account-data.json", result.dataExport)
      await navigate({ to: "/account" })
    })
  }

  function handleCancel() {
    void run("cancel", async () => {
      const result = await authClient.sendAction("cancel_application_action", { operationId })

      if (!result.ok) {
        return await handleErrorCode(result.errorCode)
      }

      await navigate({ to: "/account" })
    })
  }

  return (
    <>
      <h1>Export your data</h1>
      <p>
        This downloads a file with your account information, passkeys, connected accounts and active
        sessions.
      </p>
      <div id="controls">
        <button
          id="confirm-button"
          className="block-button"
          disabled={pending !== null}
          onClick={handleConfirm}
        >
          Export data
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
