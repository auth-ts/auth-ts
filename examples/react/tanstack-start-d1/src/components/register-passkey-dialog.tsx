import { isAuthError } from "@auth-ts/core/client"
import { KeyIcon } from "@heroicons/react/24/outline"
import { useState } from "react"
import { useCountdown } from "../hooks/use-countdown"
import { UNEXPECTED, useReportError } from "../hooks/use-report-error"
import { authClient } from "../lib/auth-client"
import type { Notice } from "./notice"
import { NoticeAlert } from "./notice"

const promptFailures: Record<string, string> = {
  NotAllowedError: "Request cancelled. Please try again.",
  NotSupportedError:
    "Your device, password manager, or security key is not supported.",
  InvalidStateError:
    "A passkey is already saved using your device, password manager, or security key."
}

export function RegisterPasskeyDialog({
  userName,
  onClose,
  onExpired,
  onRegistered
}: {
  userName: string
  onClose: () => void
  onExpired: (error: unknown) => void
  onRegistered: (passkeyName: string) => Promise<void>
}) {
  const [step, setStep] = useState<"create" | "name">("create")
  const [passkeyName, setPasskeyName] = useState("")
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState<"create" | "name" | "cancel" | null>(null)
  const [cooldown, startCooldown] = useCountdown()
  const report = useReportError()

  const run = async (name: typeof busy, action: () => Promise<void>) => {
    setBusy(name)
    setNotice(null)
    try {
      await action()
    } catch (error) {
      if (
        isAuthError(error) &&
        (error.errorCode === "invalid_passkey_registration_session_token" ||
          error.errorCode === "session_mismatch")
      ) {
        onExpired(error)
        return
      }
      if (error instanceof DOMException) {
        setNotice({
          text: promptFailures[error.name] ?? UNEXPECTED,
          tone: "error"
        })
        return
      }
      if (isAuthError(error) && error.retryAfter) {
        startCooldown(error.retryAfter)
      }
      await report(error, setNotice)
    } finally {
      setBusy(null)
    }
  }

  const create = () =>
    run("create", async () => {
      const { passkeyNameSuggestion } =
        await authClient.setPasskeyWebauthnCredential({
          userName,
          relyingPartyName: "auth.ts Demo"
        })
      setPasskeyName(passkeyNameSuggestion ?? "")
      setStep("name")
    })

  const name = () =>
    run("name", async () => {
      const passkey = await authClient.setPasskeyName({ passkeyName })
      await onRegistered(passkey.name)
    })

  const cancel = () =>
    run("cancel", async () => {
      await authClient.cancelPasskeyRegistration()
      onClose()
    })

  const cancelButton = (
    <button
      type="button"
      onClick={() => void cancel()}
      disabled={busy !== null}
      className="btn btn-ghost btn-sm"
    >
      {busy === "cancel" ? (
        <span className="loading loading-spinner loading-xs" />
      ) : null}
      Cancel
    </button>
  )

  return (
    <dialog open className="modal modal-open">
      <div className="modal-box flex flex-col gap-4">
        <h3 className="flex items-center gap-2 text-lg font-semibold">
          <KeyIcon className="size-5" />
          {step === "create" ? "Create a passkey" : "Name your passkey"}
        </h3>
        <p className="text-sm text-base-content/70">
          {step === "create"
            ? "Create a passkey for your account on your device, security key, or password manager."
            : "Give your passkey a name so you can easily recognize and manage it later. The name must contain only standard characters (excluding double quotes) and must be 50 characters or fewer."}
        </p>
        {notice ? <NoticeAlert notice={notice} /> : null}
        {step === "create" ? (
          <div className="modal-action mt-0">
            {cancelButton}
            <button
              type="button"
              onClick={() => void create()}
              disabled={cooldown > 0 || busy !== null}
              className="btn btn-primary btn-sm"
            >
              {busy === "create" ? (
                <span className="loading loading-spinner loading-xs" />
              ) : null}
              {cooldown > 0 ? `Try again in ${cooldown}s` : "Create"}
            </button>
          </div>
        ) : (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              void name()
            }}
          >
            <label className="flex flex-col gap-1 text-sm">
              Passkey name
              <input
                autoFocus
                required
                maxLength={50}
                value={passkeyName}
                onChange={(event) => setPasskeyName(event.target.value)}
                className="input w-full"
              />
            </label>
            <div className="modal-action mt-0">
              {cancelButton}
              <button
                type="submit"
                disabled={
                  cooldown > 0 || busy !== null || passkeyName.length === 0
                }
                className="btn btn-primary btn-sm"
              >
                {busy === "name" ? (
                  <span className="loading loading-spinner loading-xs" />
                ) : null}
                {cooldown > 0 ? `Try again in ${cooldown}s` : "Complete"}
              </button>
            </div>
          </form>
        )}
      </div>
      <button
        type="button"
        aria-label="Close"
        onClick={() => void cancel()}
        disabled={busy !== null}
        className="modal-backdrop"
      />
    </dialog>
  )
}
