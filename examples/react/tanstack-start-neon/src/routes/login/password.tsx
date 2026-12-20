import { isAuthError } from "@auth-ts/core/client"
import { ArrowLeftIcon, LockClosedIcon } from "@heroicons/react/24/outline"
import { useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router"
import { useState } from "react"
import type { Notice } from "../../components/notice"
import { NoticeAlert } from "../../components/notice"
import { useCountdown } from "../../hooks/use-countdown"
import { UNEXPECTED } from "../../hooks/use-report-error"
import { authClient } from "../../lib/auth-client"
import { requireEmail } from "../../lib/email-enabled"

export const Route = createFileRoute("/login/password")({
  head: () => ({
    meta: [{ title: "Sign in with password · auth.ts Demo" }]
  }),
  beforeLoad: requireEmail,
  component: PasswordPage
})

function PasswordPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [identifier, setIdentifier] = useState("")
  const [password, setPassword] = useState("")
  const [notice, setNotice] = useState<Notice | null>(null)
  const [cooldown, startCooldown] = useCountdown()
  const [pending, setPending] = useState(false)

  const signIn = async () => {
    setNotice(null)
    setPending(true)
    try {
      await authClient.signInWithPassword(
        identifier.includes("@")
          ? { email: identifier, password }
          : { username: identifier, password }
      )
      await queryClient.invalidateQueries()
      await navigate({ to: "/todos" })
    } catch (error) {
      setPending(false)
      if (isAuthError(error) && error.retryAfter) {
        startCooldown(error.retryAfter)
      }
      setNotice(
        isAuthError(error)
          ? { text: error.message, tone: "error", requestId: error.requestId }
          : { text: UNEXPECTED, tone: "error" }
      )
    }
  }

  return (
    <section className="mx-auto max-w-sm">
      <div className="card bg-base-100 shadow-sm">
        <div className="card-body gap-5">
          <h1 className="card-title text-2xl">Sign in with password</h1>

          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              void signIn()
            }}
          >
            <fieldset className="fieldset">
              <legend className="fieldset-legend">Email or username</legend>
              <input
                required
                autoComplete="username"
                autoCapitalize="none"
                value={identifier}
                onChange={(event) => setIdentifier(event.target.value)}
                maxLength={100}
                className="input w-full"
              />
            </fieldset>
            <fieldset className="fieldset">
              <legend className="fieldset-legend">Password</legend>
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="input w-full"
              />
            </fieldset>
            <button
              type="submit"
              disabled={cooldown > 0 || pending}
              className="btn btn-primary w-full"
            >
              {pending ? (
                <span className="loading loading-spinner loading-sm" />
              ) : cooldown ? (
                `Try again in ${cooldown}s`
              ) : (
                <>
                  <LockClosedIcon className="size-4" />
                  Continue
                </>
              )}
            </button>
            <Link to="/login/reset-password" className="btn btn-ghost btn-sm">
              Forgot password
            </Link>
            <Link to="/login" className="btn btn-ghost btn-sm">
              <ArrowLeftIcon className="size-4" />
              Back
            </Link>
          </form>

          {notice ? <NoticeAlert notice={notice} /> : null}
        </div>
      </div>
    </section>
  )
}
