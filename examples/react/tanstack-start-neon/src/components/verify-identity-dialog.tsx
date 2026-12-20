import { isAuthError } from "@auth-ts/core/client"
import { ShieldCheckIcon } from "@heroicons/react/24/outline"
import { useRouter } from "@tanstack/react-router"
import { useState } from "react"
import { useCountdown } from "../hooks/use-countdown"
import { useReportError } from "../hooks/use-report-error"
import { authClient } from "../lib/auth-client"
import type { Notice } from "./notice"
import { NoticeAlert } from "./notice"

export interface Resume {
  verifying: string
  target?: string
  label?: string
  username?: string
}

export type VerifyIdentity = (resume: Resume) => Promise<boolean>

const PROVIDER_NAMES: Record<string, string> = {
  github: "GitHub",
  google: "Google"
}

export const verifyFailures: Record<string, string> = {
  provider_account_mismatch:
    "That is not the account connected to you. Sign in with the connected one.",
  provider_denied: "Verifying your identity was cancelled.",
  provider_rejected: "Your identity could not be verified. Please try again.",
  provider_unavailable: "The provider did not respond. Please try again.",
  invalid_state: "That attempt expired. Please start again.",
  invalid_identity_verification_session_token:
    "That action expired. Please start again.",
  session_mismatch:
    "That action was started from another session. Please start again.",
  invalid_auth_session_token:
    "You were signed out before your identity was verified. Please start again."
}

export function useIdentityVerification(
  destination: string | null,
  hasPasskey: boolean,
  passwordUserName: string | null,
  providers: string[]
) {
  const [settle, setSettle] = useState<{
    resume: Resume
    resolve: (verified: boolean) => void
    reject: (error: unknown) => void
  } | null>(null)

  const verifyIdentity: VerifyIdentity = (resume) =>
    new Promise((resolve, reject) => setSettle({ resume, resolve, reject }))

  const dialog = settle ? (
    <VerifyIdentityDialog
      destination={destination}
      hasPasskey={hasPasskey}
      passwordUserName={passwordUserName}
      providers={providers}
      resume={settle.resume}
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
  passwordUserName,
  providers,
  resume,
  onSettled,
  onExpired
}: {
  destination: string | null
  hasPasskey: boolean
  passwordUserName: string | null
  providers: string[]
  resume: Resume
  onSettled: (verified: boolean) => void
  onExpired: (error: unknown) => void
}) {
  const [step, setStep] = useState<"start" | "code" | "password">("start")
  const [code, setCode] = useState("")
  const [password, setPassword] = useState("")
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState<
    "send" | "passkey" | "password" | "provider" | "verify" | "cancel" | null
  >(null)
  const [cooldown, startCooldown] = useCountdown()
  const report = useReportError()
  const router = useRouter()

  const run = async (name: typeof busy, action: () => Promise<void>) => {
    setBusy(name)
    setNotice(null)
    try {
      await action()
    } catch (error) {
      // The user closed the passkey prompt
      if (error instanceof DOMException) return
      if (
        isAuthError(error) &&
        (error.errorCode === "invalid_identity_verification_session_token" ||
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

  const verifyWithProvider = (provider: string) =>
    run("provider", async () => {
      const back = router.buildLocation({ to: "/account", search: resume }).href
      await authClient.verifyIdentityWithProvider({
        provider,
        redirect: back,
        errorRedirect: back
      })
    })

  const verify = () =>
    run("verify", async () => {
      await authClient.verifyIdentity({ code })
      onSettled(true)
    })

  const verifyWithPassword = () =>
    run("password", async () => {
      await authClient.verifyIdentityWithPassword({ password })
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
            : step === "code"
              ? "Verify identity with email code"
              : "Verify your password"}
        </h3>
        <p className="text-sm text-base-content/70">
          {step === "start"
            ? "Verify your identity to continue."
            : step === "code"
              ? `We sent a one-time code to ${destination}.`
              : "Enter your current password."}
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
            {destination ? (
              <button
                type="button"
                onClick={() => void send()}
                disabled={cooldown > 0 || busy !== null}
                className={`btn btn-sm ${hasPasskey || passwordUserName || providers.length ? "btn-outline" : "btn-primary"}`}
              >
                {busy === "send" ? (
                  <span className="loading loading-spinner loading-xs" />
                ) : null}
                {cooldown > 0
                  ? `Try again in ${cooldown}s`
                  : "Verify with email code"}
              </button>
            ) : null}
            {passwordUserName ? (
              <button
                type="button"
                onClick={() => {
                  setNotice(null)
                  setStep("password")
                }}
                disabled={busy !== null}
                className={`btn btn-sm ${hasPasskey || providers.length ? "btn-outline" : "btn-primary"}`}
              >
                Verify with password
              </button>
            ) : null}
            {providers.map((provider) => (
              <button
                key={provider}
                type="button"
                onClick={() => void verifyWithProvider(provider)}
                disabled={busy !== null}
                className={`btn btn-sm ${hasPasskey ? "btn-outline" : "btn-primary"}`}
              >
                {busy === "provider" ? (
                  <span className="loading loading-spinner loading-xs" />
                ) : null}
                Verify with {PROVIDER_NAMES[provider] ?? provider}
              </button>
            ))}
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
        ) : step === "password" ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              void verifyWithPassword()
            }}
          >
            <input
              name="email"
              autoComplete="username"
              value={passwordUserName ?? ""}
              readOnly
              hidden
            />
            <label className="flex flex-col gap-1 text-sm">
              Password
              <input
                autoFocus
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="input w-full"
              />
            </label>
            <div className="modal-action mt-0">
              <button
                type="button"
                onClick={() => {
                  setNotice(null)
                  setPassword("")
                  setStep("start")
                }}
                disabled={busy !== null}
                className="btn btn-ghost btn-sm"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  cooldown > 0 || busy !== null || password.length === 0
                }
                className="btn btn-primary btn-sm"
              >
                {busy === "password" ? (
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
