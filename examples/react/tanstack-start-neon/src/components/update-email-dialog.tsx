import { isAuthError } from "@auth-ts/core/client"
import { EnvelopeIcon } from "@heroicons/react/24/outline"
import { useState } from "react"
import { useCountdown } from "../hooks/use-countdown"
import { useReportError } from "../hooks/use-report-error"
import { authClient } from "../lib/auth-client"
import type { Notice } from "./notice"
import { NoticeAlert } from "./notice"

const RESEND_SECONDS = 30

const TAKEN = "This email address is already linked to an existing account."

export function UpdateEmailDialog({
  onClose,
  onExpired,
  onUpdated
}: {
  onClose: () => void
  onExpired: (error: unknown) => void
  onUpdated: () => Promise<void>
}) {
  const [step, setStep] = useState<"set" | "verify">("set")
  const [newEmail, setNewEmail] = useState("")
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [code, setCode] = useState("")
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState<
    "set" | "resend" | "verify" | "cancel" | null
  >(null)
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
        (error.errorCode === "invalid_email_address_update_session_token" ||
          error.errorCode === "session_mismatch")
      ) {
        onExpired(error)
        return
      }
      if (isAuthError(error) && error.retryAfter) {
        startCooldown(error.retryAfter)
      }
      if (
        isAuthError(error) &&
        error.errorCode === "email_address_already_used"
      ) {
        setNotice({ text: TAKEN, tone: "error" })
        return
      }
      if (
        isAuthError(error) &&
        error.errorCode === "new_email_address_already_set"
      ) {
        setStep("verify")
        return
      }
      await report(error, setNotice)
    } finally {
      setBusy(null)
    }
  }

  const set = () =>
    run("set", async () => {
      await authClient.setNewEmail({ newEmail })
      setSentTo(newEmail)
      setStep("verify")
      startCooldown(RESEND_SECONDS)
    })

  const resend = () =>
    run("resend", async () => {
      await authClient.sendEmailUpdateCode()
      startCooldown(RESEND_SECONDS)
      setNotice({
        text: "We've sent another email to your inbox.",
        tone: "info"
      })
    })

  const verify = () =>
    run("verify", async () => {
      await authClient.verifyEmailUpdate({ code })
      await onUpdated()
    })

  const cancel = () =>
    run("cancel", async () => {
      await authClient.cancelEmailUpdate()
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
          <EnvelopeIcon className="size-5" />
          {step === "set"
            ? "Set your new email address"
            : "Verify your new email address"}
        </h3>
        <p className="text-sm text-base-content/70">
          {step === "set"
            ? "The email address must be lowercase and no more than 100 characters long."
            : sentTo
              ? `We sent an 8-character verification code to ${sentTo}. It may take up to 30 seconds to arrive. Check your spam or junk folder if you don't see it.`
              : "A new email address is already set for this update, but its verification code may not have been sent. Resend the code, or cancel and start again to use a different address."}
        </p>
        {notice ? <NoticeAlert notice={notice} /> : null}
        {step === "set" ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              void set()
            }}
          >
            <label className="flex flex-col gap-1 text-sm">
              New email address
              <input
                autoFocus
                type="email"
                required
                maxLength={100}
                autoComplete="email"
                value={newEmail}
                onChange={(event) => setNewEmail(event.target.value)}
                className="input w-full"
              />
            </label>
            <div className="modal-action mt-0">
              {cancelButton}
              <button
                type="submit"
                disabled={
                  cooldown > 0 || busy !== null || newEmail.length === 0
                }
                className="btn btn-primary btn-sm"
              >
                {busy === "set" ? (
                  <span className="loading loading-spinner loading-xs" />
                ) : null}
                {cooldown > 0 ? `Try again in ${cooldown}s` : "Continue"}
              </button>
            </div>
          </form>
        ) : (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              void verify()
            }}
          >
            <label className="flex flex-col gap-1 text-sm">
              Verification code (hyphens and spaces are optional)
              <input
                autoFocus
                autoComplete="one-time-code"
                autoCapitalize="characters"
                spellCheck={false}
                required
                value={code}
                onChange={(event) => setCode(event.target.value.toUpperCase())}
                className="input w-full text-center font-mono text-lg tracking-[0.4em]"
              />
            </label>
            <div className="modal-action mt-0 flex-wrap">
              <button
                type="button"
                onClick={() => void resend()}
                disabled={cooldown > 0 || busy !== null}
                className="btn btn-ghost btn-sm"
              >
                {cooldown > 0
                  ? `Resend in ${cooldown}s`
                  : "Resend verification code"}
              </button>
              {cancelButton}
              <button
                type="submit"
                disabled={busy !== null || code.length === 0}
                className="btn btn-primary btn-sm"
              >
                {busy === "verify" ? (
                  <span className="loading loading-spinner loading-xs" />
                ) : null}
                Update email address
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
