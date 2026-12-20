import { isAuthError } from "@auth-ts/core/client"
import { LockClosedIcon } from "@heroicons/react/24/outline"
import { useState } from "react"
import { useCountdown } from "../hooks/use-countdown"
import { useReportError } from "../hooks/use-report-error"
import { authClient } from "../lib/auth-client"
import { PASSWORD_RULES } from "../lib/password-rules"
import type { Notice } from "./notice"
import { NoticeAlert } from "./notice"

export function UpdatePasswordDialog({
  userName,
  hasPassword,
  onClose,
  onExpired,
  onUpdated
}: {
  userName: string
  hasPassword: boolean
  onClose: () => void
  onExpired: (error: unknown) => void
  onUpdated: () => void
}) {
  const [newPassword, setNewPassword] = useState("")
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState<"set" | "cancel" | null>(null)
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
        (error.errorCode === "invalid_password_update_session_token" ||
          error.errorCode === "session_mismatch")
      ) {
        onExpired(error)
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

  const set = () =>
    run("set", async () => {
      await authClient.setPasswordUpdateNewPassword({ newPassword })
      onUpdated()
    })

  const cancel = () =>
    run("cancel", async () => {
      await authClient.cancelPasswordUpdate()
      onClose()
    })

  return (
    <dialog open className="modal modal-open">
      <div className="modal-box flex flex-col gap-4">
        <h3 className="flex items-center gap-2 text-lg font-semibold">
          <LockClosedIcon className="size-5" />
          {hasPassword ? "Set your new password" : "Set a password"}
        </h3>
        <p className="text-sm text-base-content/70">{PASSWORD_RULES}</p>
        {notice ? <NoticeAlert notice={notice} /> : null}
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            void set()
          }}
        >
          <input
            name="email"
            autoComplete="username"
            value={userName}
            readOnly
            hidden
          />
          <label className="flex flex-col gap-1 text-sm">
            {hasPassword ? "New password" : "Password"}
            <input
              autoFocus
              type="password"
              required
              autoComplete="new-password"
              minLength={10}
              maxLength={100}
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              className="input w-full"
            />
          </label>
          <div className="modal-action mt-0">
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
            <button
              type="submit"
              disabled={cooldown > 0 || busy !== null}
              className="btn btn-primary btn-sm"
            >
              {busy === "set" ? (
                <span className="loading loading-spinner loading-xs" />
              ) : null}
              {cooldown > 0
                ? `Try again in ${cooldown}s`
                : hasPassword
                  ? "Update password"
                  : "Set password"}
            </button>
          </div>
        </form>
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
