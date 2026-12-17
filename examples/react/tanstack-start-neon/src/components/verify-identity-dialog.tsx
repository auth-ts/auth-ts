import { isAuthError } from "@auth-ts/core/client"
import { ShieldCheckIcon } from "@heroicons/react/24/outline"
import { useState } from "react"
import { useCountdown } from "../hooks/use-countdown"
import { useReportError } from "../hooks/use-report-error"
import { authClient } from "../lib/auth-client"
import type { Notice } from "./notice"
import { NoticeAlert } from "./notice"

export type VerifyIdentity = () => Promise<boolean>

export function useIdentityVerification(
  destination: string,
  hasPasskey: boolean
) {
  const [settle, setSettle] = useState<{
    resolve: (verified: boolean) => void
    reject: (error: unknown) => void
  } | null>(null)

  const verifyIdentity: VerifyIdentity = () =>
    new Promise((resolve, reject) => setSettle({ resolve, reject }))

  const dialog = settle ? (
    <VerifyIdentityDialog
      destination={destination}
      hasPasskey={hasPasskey}
      onSettled={(verified) => {
        setSettle(null)
        settle.resolve(verified)
      }}
      onExpired={(error) => {
        setSettle(null)
        settle.reject(error)
      }}
    />
  ) : null

  return { verifyIdentity, dialog }
}

function VerifyIdentityDialog({
  destination,
  hasPasskey,
  onSettled,
  onExpired
}: {
  destination: string
  hasPasskey: boolean
  onSettled: (verified: boolean) => void
  onExpired: (error: unknown) => void
}) {
  const [step, setStep] = useState<"start" | "code">("start")
  const [code, setCode] = useState("")
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState<
    "send" | "passkey" | "verify" | "cancel" | null
  >(null)
  const [cooldown, startCooldown] = useCountdown()
  const report = useReportError()

  const run = async (name: typeof busy, action: () => Promise<void>) => {
    setBusy(name)
    setNotice(null)
    try {
      await action()
    } catch (error) {
      // The user closed the passkey prompt
      if (error instanceof DOMException) return
      if (isAuthError(error) && error.code === "invalidCode") {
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

  const send = () =>
    run("send", async () => {
      await authClient.sendIdentityCode()
      setStep("code")
    })

  const verifyWithPasskey = () =>
    run("passkey", async () => {
      await authClient.verifyIdentityWithPasskey()
      onSettled(true)
    })

  const verify = () =>
    run("verify", async () => {
      await authClient.verifyIdentity({ code })
      onSettled(true)
    })

  const revokeCode = () =>
    run("cancel", async () => {
      await authClient.revokeIdentityCode()
      setCode("")
      setStep("start")
    })

  const cancel = () =>
    run("cancel", async () => {
      await authClient.cancelIdentityVerification()
      onSettled(false)
    })

  return (
    <dialog open className="modal modal-open">
      <div className="modal-box flex flex-col gap-4">
        <h3 className="flex items-center gap-2 text-lg font-semibold">
          <ShieldCheckIcon className="size-5" />
          {step === "start"
            ? "Verify your identity"
            : "Verify identity with email code"}
        </h3>
        <p className="text-sm text-base-content/70">
          {step === "start"
            ? "Verify your identity to continue."
            : `We sent a one-time code to ${destination}.`}
        </p>
        {notice ? <NoticeAlert notice={notice} /> : null}
        {step === "start" ? (
          <div className="modal-action mt-0 flex-wrap">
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
              type="button"
              onClick={() => void send()}
              disabled={cooldown > 0 || busy !== null}
              className={`btn btn-sm ${hasPasskey ? "btn-outline" : "btn-primary"}`}
            >
              {busy === "send" ? (
                <span className="loading loading-spinner loading-xs" />
              ) : null}
              {cooldown > 0
                ? `Try again in ${cooldown}s`
                : "Verify with email code"}
            </button>
            {hasPasskey ? (
              <button
                type="button"
                onClick={() => void verifyWithPasskey()}
                disabled={busy !== null}
                className="btn btn-primary btn-sm"
              >
                {busy === "passkey" ? (
                  <span className="loading loading-spinner loading-xs" />
                ) : null}
                Verify with passkey
              </button>
            ) : null}
          </div>
        ) : (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              void verify()
            }}
          >
            <label className="flex flex-col gap-1 text-sm">
              Code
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
            <div className="modal-action mt-0">
              <button
                type="button"
                onClick={() => void revokeCode()}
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
                disabled={cooldown > 0 || busy !== null || code.length === 0}
                className="btn btn-primary btn-sm"
              >
                {busy === "verify" ? (
                  <span className="loading loading-spinner loading-xs" />
                ) : null}
                {cooldown > 0 ? `Try again in ${cooldown}s` : "Continue"}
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
