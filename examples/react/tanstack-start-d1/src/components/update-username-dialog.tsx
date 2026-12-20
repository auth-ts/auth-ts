import { isAuthError } from "@auth-ts/core/client"
import { AtSymbolIcon } from "@heroicons/react/24/outline"
import { useState } from "react"
import { useReportError } from "../hooks/use-report-error"
import { authClient } from "../lib/auth-client"
import { USERNAME_RULES } from "../lib/username-rules"
import type { Notice } from "./notice"
import { NoticeAlert } from "./notice"

export function UpdateUsernameDialog({
  initialUsername,
  onClose,
  onExpired,
  onUpdated
}: {
  initialUsername: string
  onClose: () => void
  onExpired: (error: unknown) => void
  onUpdated: (removed: boolean) => void
}) {
  const [newUsername, setNewUsername] = useState(initialUsername)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState<"set" | "cancel" | null>(null)
  const report = useReportError()
  const removing = newUsername.trim() === ""

  const run = async (name: typeof busy, action: () => Promise<void>) => {
    setBusy(name)
    setNotice(null)
    try {
      await action()
    } catch (error) {
      if (
        isAuthError(error) &&
        (error.errorCode === "invalid_username_update_session_token" ||
          error.errorCode === "session_mismatch" ||
          error.errorCode === "conflict")
      ) {
        onExpired(error)
        return
      }
      await report(error, setNotice)
    } finally {
      setBusy(null)
    }
  }

  const set = () =>
    run("set", async () => {
      await authClient.setNewUsername({
        newUsername: removing ? null : newUsername
      })
      onUpdated(removing)
    })

  const cancel = () =>
    run("cancel", async () => {
      await authClient.cancelUsernameUpdate()
      onClose()
    })

  return (
    <dialog open className="modal modal-open">
      <div className="modal-box flex flex-col gap-4">
        <h3 className="flex items-center gap-2 text-lg font-semibold">
          <AtSymbolIcon className="size-5" />
          Set your username
        </h3>
        <p className="text-sm text-base-content/70">
          {USERNAME_RULES} Leave it empty to remove your username.
        </p>
        {notice ? <NoticeAlert notice={notice} /> : null}
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            void set()
          }}
        >
          <label className="flex flex-col gap-1 text-sm">
            Username
            <input
              autoFocus
              autoComplete="off"
              maxLength={31}
              value={newUsername}
              onChange={(event) => setNewUsername(event.target.value)}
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
              disabled={busy !== null}
              className="btn btn-primary btn-sm"
            >
              {busy === "set" ? (
                <span className="loading loading-spinner loading-xs" />
              ) : null}
              {removing ? "Remove username" : "Save username"}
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
