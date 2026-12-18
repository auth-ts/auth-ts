import { useState } from "react"

export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  cancelLabel = "Cancel",
  danger,
  onConfirm,
  onCancel
}: {
  title: string
  body: string
  confirmLabel: string
  cancelLabel?: string
  danger?: boolean
  onConfirm: () => Promise<void>
  onCancel: () => void | Promise<void>
}) {
  const [busy, setBusy] = useState<"confirm" | "cancel" | null>(null)

  const run = async (
    name: "confirm" | "cancel",
    action: () => void | Promise<void>
  ) => {
    setBusy(name)
    try {
      await action()
    } finally {
      setBusy(null)
    }
  }

  return (
    <dialog open className="modal modal-open">
      <div className="modal-box flex flex-col gap-4">
        <h3 className="text-lg font-semibold">{title}</h3>
        <p className="text-sm text-base-content/70">{body}</p>
        <div className="modal-action mt-0">
          <button
            type="button"
            onClick={() => void run("cancel", onCancel)}
            disabled={busy !== null}
            className="btn btn-ghost btn-sm"
          >
            {busy === "cancel" ? (
              <span className="loading loading-spinner loading-xs" />
            ) : null}
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={() => void run("confirm", onConfirm)}
            disabled={busy !== null}
            className={`btn btn-sm ${danger ? "btn-error" : "btn-primary"}`}
          >
            {busy === "confirm" ? (
              <span className="loading loading-spinner loading-xs" />
            ) : null}
            {confirmLabel}
          </button>
        </div>
      </div>
      <button
        type="button"
        aria-label="Close"
        onClick={() => void run("cancel", onCancel)}
        disabled={busy !== null}
        className="modal-backdrop"
      />
    </dialog>
  )
}
