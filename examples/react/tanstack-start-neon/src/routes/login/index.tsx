import { isAuthError } from "@auth-ts/core/client"
import {
  EnvelopeIcon,
  KeyIcon,
  LockClosedIcon,
  UserIcon
} from "@heroicons/react/24/outline"
import { useQueryClient } from "@tanstack/react-query"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { useCallback, useEffect, useState } from "react"
import { GitHubIcon } from "../../components/github-icon"
import type { Notice } from "../../components/notice"
import { NoticeAlert } from "../../components/notice"
import { useCountdown } from "../../hooks/use-countdown"
import { UNEXPECTED } from "../../hooks/use-report-error"
import { useUser } from "../../hooks/use-user"
import { authClient } from "../../lib/auth-client"
import { getEmailEnabled } from "../../lib/email-enabled"
import { getGitHubEnabled } from "../../lib/github-enabled"
import { SIGN_IN_EMAIL_KEY } from "../../lib/sign-in-email"

export const Route = createFileRoute("/login/")({
  head: ({ loaderData }) => ({
    meta: [
      { title: "Sign in · auth.ts Demo" },
      {
        name: "description",
        content: loaderData?.emailEnabled
          ? "Sign in with an email code, a password, a passkey, GitHub, or as a guest."
          : "Sign in with a passkey, GitHub, or as a guest."
      }
    ]
  }),
  loader: async () => {
    const [emailEnabled, githubEnabled] = await Promise.all([
      getEmailEnabled(),
      getGitHubEnabled()
    ])
    return { emailEnabled, githubEnabled }
  },
  component: LoginPage,
  validateSearch: (
    search: Record<string, unknown>
  ): { error?: string; requestId?: string } => ({
    ...(typeof search.error === "string" ? { error: search.error } : {}),
    ...(typeof search.requestId === "string"
      ? { requestId: search.requestId }
      : {})
  })
})

const signInFailures: Record<string, string> = {
  providerDenied: "That sign-in was cancelled.",
  providerRejected: "That sign-in could not be completed. Please try again.",
  providerEmailUnverified:
    "Verify your email address with that provider, then try again.",
  providerUnavailable: "The provider did not respond. Please try again.",
  providerConflict: "That account is already connected to a different user.",
  invalidState: "That sign-in attempt expired. Please start again.",
  sessionExpired: "Your session has expired.",
  signInExpired:
    "That code expired or was already used. Enter your email address to get a new one.",
  signInNotFound: "Enter your email address to get a sign-in code.",
  passwordResetExpired:
    "That password reset expired or was already used. Please start again."
}

function LoginPage() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { data: user } = useUser()
  const [emailAddress, setEmailAddress] = useState("")
  const { error, requestId } = Route.useSearch()
  const { emailEnabled, githubEnabled } = Route.useLoaderData()
  const [notice, setNotice] = useState<Notice | null>(
    error
      ? {
          text: signInFailures[error] ?? "That sign-in failed.",
          tone: "error",
          ...(requestId ? { requestId } : {})
        }
      : null
  )
  const [cooldown, startCooldown] = useCountdown()
  const [pending, setPending] = useState<string | null>(null)

  // bfcache restores the GitHub spinner; clear it.
  useEffect(() => {
    const reset = (event: PageTransitionEvent) => {
      if (event.persisted) setPending(null)
    }
    window.addEventListener("pageshow", reset)
    return () => window.removeEventListener("pageshow", reset)
  }, [])

  const report = useCallback(
    (error: unknown) => {
      setPending(null)
      if (isAuthError(error) && error.retryAfter) {
        startCooldown(error.retryAfter)
      }

      setNotice(
        isAuthError(error)
          ? { text: error.message, tone: "error", requestId: error.requestId }
          : { text: UNEXPECTED, tone: "error" }
      )
    },
    [startCooldown]
  )

  const openTodos = useCallback(async () => {
    await queryClient.invalidateQueries()
    await navigate({ to: "/todos" })
  }, [queryClient, navigate])

  useEffect(() => {
    const controller = new AbortController()
    // Strict mode aborts its first mount
    queueMicrotask(async () => {
      if (controller.signal.aborted) return
      try {
        await authClient.signInWithPasskey({
          mediation: "conditional",
          signal: controller.signal
        })
        await openTodos()
      } catch (error) {
        if (isAuthError(error)) report(error)
      }
    })
    return () => controller.abort()
  }, [openTodos, report])

  const requestCode = async () => {
    setNotice(null)
    setPending("send")
    try {
      await authClient.sendSignInCode({ emailAddress })
      sessionStorage.setItem(SIGN_IN_EMAIL_KEY, emailAddress)
      await navigate({ to: "/login/code" })
    } catch (error) {
      report(error)
    }
  }

  const continueWithPasskey = async () => {
    setNotice(null)
    setPending("passkey")
    try {
      await authClient.signInWithPasskey()
      await openTodos()
    } catch (error) {
      if (error instanceof DOMException) setPending(null)
      else report(error)
    }
  }

  const continueWithGitHub = async () => {
    setNotice(null)
    setPending("github")
    try {
      await authClient.signInWithProvider({
        provider: "github",
        redirect: "/todos",
        errorRedirect: "/login"
      })
    } catch (error) {
      report(error)
    }
  }

  const continueAsGuest = async () => {
    setNotice(null)
    setPending("guest")
    try {
      await authClient.signInAsGuest()
      await openTodos()
    } catch (error) {
      report(error)
    }
  }

  return (
    <section className="mx-auto max-w-sm">
      <div className="card bg-base-100 shadow-sm">
        <div className="card-body gap-5">
          <div>
            <h1 className="card-title text-2xl">Sign in</h1>
            {emailEnabled ? (
              <p className="text-sm text-base-content/60">
                We'll email you a one-time code. A new address then sets a
                password.
              </p>
            ) : null}
            {user?.type === "guest" ? (
              <p className="mt-2 text-sm text-base-content/60">
                You're signed in as a guest. Sign in to keep everything you've
                made so far.
              </p>
            ) : null}
          </div>

          {emailEnabled ? (
            <form
              className="flex flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault()
                void requestCode()
              }}
            >
              <fieldset className="fieldset">
                <legend className="fieldset-legend">
                  Email address (lowercase)
                </legend>
                <input
                  type="email"
                  required
                  autoComplete="email webauthn"
                  value={emailAddress}
                  onChange={(event) => setEmailAddress(event.target.value)}
                  maxLength={100}
                  className="input w-full"
                />
              </fieldset>
              <button
                type="submit"
                disabled={cooldown > 0 || pending !== null}
                className="btn btn-primary w-full"
              >
                {pending === "send" ? (
                  <span className="loading loading-spinner loading-sm" />
                ) : cooldown ? (
                  `Try again in ${cooldown}s`
                ) : (
                  <>
                    <EnvelopeIcon className="size-4" />
                    Continue
                  </>
                )}
              </button>
            </form>
          ) : null}

          {notice ? <NoticeAlert notice={notice} /> : null}

          {emailEnabled ? <div className="divider my-0 text-xs">or</div> : null}

          <div className="flex flex-col gap-2">
            {emailEnabled ? (
              <button
                type="button"
                onClick={() => void navigate({ to: "/login/password" })}
                disabled={pending !== null}
                className="btn btn-outline w-full"
              >
                <LockClosedIcon className="size-4" />
                Sign in with password
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void continueWithPasskey()}
              disabled={pending !== null}
              className="btn btn-outline w-full"
            >
              {pending === "passkey" ? (
                <span className="loading loading-spinner loading-sm" />
              ) : (
                <KeyIcon className="size-4" />
              )}
              Sign in with a passkey
            </button>
            {githubEnabled ? (
              <button
                type="button"
                onClick={() => void continueWithGitHub()}
                disabled={pending !== null}
                className="btn btn-outline w-full"
              >
                {pending === "github" ? (
                  <span className="loading loading-spinner loading-sm" />
                ) : (
                  <GitHubIcon className="size-4" />
                )}
                Continue with GitHub
              </button>
            ) : null}
            {/* Guests need a signed-out browser. */}
            {user ? null : (
              <button
                type="button"
                onClick={() => void continueAsGuest()}
                disabled={pending !== null}
                className="btn btn-ghost w-full"
              >
                {pending === "guest" ? (
                  <span className="loading loading-spinner loading-sm" />
                ) : (
                  <UserIcon className="size-4" />
                )}
                Continue as guest
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
