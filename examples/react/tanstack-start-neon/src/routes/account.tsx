import { isAuthError, type SignOutInput } from "@auth-ts/core/client"
import {
  ArrowRightStartOnRectangleIcon,
  ArrowsRightLeftIcon,
  AtSymbolIcon,
  CheckIcon,
  EnvelopeIcon,
  KeyIcon,
  LinkSlashIcon,
  LockClosedIcon,
  TrashIcon,
  XMarkIcon
} from "@heroicons/react/24/outline"
import {
  useQuery,
  useRevalidateTables,
  useUpdateMutation
} from "@supabase-cache-helpers/postgrest-react-query"
import {
  useQueryClient,
  useQuery as useReactQuery
} from "@tanstack/react-query"
import { createFileRoute, Navigate, useNavigate } from "@tanstack/react-router"
import { useCallback, useEffect, useState } from "react"
import { ConfirmDialog } from "../components/confirm-dialog"
import { GitHubIcon } from "../components/github-icon"
import type { Notice } from "../components/notice"
import { NoticeAlert } from "../components/notice"
import { PendingSpinner } from "../components/pending-spinner"
import { RegisterPasskeyDialog } from "../components/register-passkey-dialog"
import { UpdateEmailDialog } from "../components/update-email-dialog"
import { UpdatePasswordDialog } from "../components/update-password-dialog"
import { UpdateUsernameDialog } from "../components/update-username-dialog"
import type {
  Resume,
  VerifyIdentity
} from "../components/verify-identity-dialog"
import {
  useIdentityVerification,
  verifyFailures
} from "../components/verify-identity-dialog"
import { UNEXPECTED, useReportError } from "../hooks/use-report-error"
import { useUser } from "../hooks/use-user"
import { authClient } from "../lib/auth-client"
import { client } from "../lib/client"
import { CONNECT_GITHUB, connectFailures } from "../lib/connect-github"
import { getEmailEnabled } from "../lib/email-enabled"
import { getGitHubEnabled } from "../lib/github-enabled"

export const Route = createFileRoute("/account")({
  head: () => ({
    meta: [
      { title: "Account · auth.ts Demo" },
      {
        name: "description",
        content:
          "Manage your profile, password, passkeys, connected providers, sessions and account."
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
  component: AccountPage,
  validateSearch: (
    search: Record<string, unknown>
  ): {
    error?: string
    requestId?: string
    verifying?: string
    target?: string
    label?: string
    username?: string
  } =>
    Object.fromEntries(
      [
        "error",
        "requestId",
        "verifying",
        "target",
        "label",
        "username"
      ].flatMap((key) =>
        typeof search[key] === "string" ? [[key, search[key]]] : []
      )
    )
})

type SetNotice = (notice: Notice | null) => void
type SettleResume = (verifying: string) => void
type SignOut = (input?: SignOutInput) => Promise<void>

const MAX_PASSKEYS = 10

function AccountPage() {
  const { data: user, isPending } = useUser()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { error, requestId, verifying, target, label, username } =
    Route.useSearch()
  const { emailEnabled, githubEnabled } = Route.useLoaderData()
  const [notice, setNotice] = useState<Notice | null>(
    error
      ? {
          text: verifying
            ? (verifyFailures[error] ?? "Your identity could not be verified.")
            : (connectFailures[error] ?? "GitHub could not be linked."),
          tone: "error",
          ...(requestId ? { requestId } : {})
        }
      : null
  )
  const [resume, setResume] = useState<Resume | null>(
    verifying && !error
      ? {
          verifying,
          ...(target ? { target } : {}),
          ...(label ? { label } : {}),
          ...(username === undefined ? {} : { username })
        }
      : null
  )
  const settleResume = useCallback(
    (settled: string) =>
      setResume((current) => (current?.verifying === settled ? null : current)),
    []
  )
  useEffect(() => {
    if (verifying) void navigate({ to: "/account", search: {}, replace: true })
  }, [verifying, navigate])
  const identifier = user?.email ?? user?.phoneNumber
  const passkeys = useQuery(
    client
      .from("passkeys")
      .select("id,name")
      .order("createdAt", { ascending: true }),
    { enabled: Boolean(identifier) }
  )
  const identities = useQuery(
    client
      .from("identities")
      .select("id,provider,label")
      .order("provider", { ascending: true })
  )
  const hasPassword = identities.data?.some(
    ({ provider }) => provider === "password"
  )
  const hasPasskey = Boolean(passkeys.data?.length)
  const providers =
    githubEnabled &&
    identities.data?.some(({ provider }) => provider === "github")
      ? ["github"]
      : []
  const canVerify = emailEnabled || hasPasskey || providers.length > 0
  const identity = useIdentityVerification(
    emailEnabled ? (identifier ?? "your address") : null,
    hasPasskey,
    hasPassword ? (user?.email ?? null) : null,
    providers
  )

  const report = useReportError()

  const signOut: SignOut = async (input) => {
    try {
      await authClient.signOut(input)
      await queryClient.resetQueries()
      await navigate({ to: "/login" })
    } catch (error) {
      await report(error, setNotice)
    }
  }

  if (isPending) return <PendingSpinner />

  if (!user) return <Navigate to="/login" replace />

  return (
    <section className="flex flex-col gap-6">
      <div className="flex items-center gap-4">
        {user.image ? (
          <div className="avatar">
            <div className="w-14 rounded-full">
              <img src={user.image} alt="" />
            </div>
          </div>
        ) : null}
        <div>
          <h1 className="text-2xl font-semibold">Account</h1>
          <p className="text-sm text-base-content/60">
            {user.displayUsername ?? identifier ?? "Guest account"}
          </p>
        </div>
      </div>

      {notice ? <NoticeAlert notice={notice} /> : null}

      <ProfileCard
        userId={user.id}
        name={user.name}
        email={user.email}
        setNotice={setNotice}
        verifyIdentity={identity.verifyIdentity}
        resume={resume}
        settleResume={settleResume}
      />
      {emailEnabled && identifier ? (
        <UsernameCard
          username={user.username}
          displayUsername={user.displayUsername}
          setNotice={setNotice}
          verifyIdentity={identity.verifyIdentity}
          resume={resume}
          settleResume={settleResume}
        />
      ) : null}
      {emailEnabled && user.email && hasPassword !== undefined ? (
        <PasswordCard
          userId={user.id}
          userName={user.email}
          hasPassword={hasPassword}
          setNotice={setNotice}
          verifyIdentity={identity.verifyIdentity}
          resume={resume}
          settleResume={settleResume}
          signOut={signOut}
        />
      ) : null}
      {identifier && canVerify ? (
        <PasskeysCard
          passkeys={passkeys.data ?? []}
          userName={identifier}
          setNotice={setNotice}
          verifyIdentity={identity.verifyIdentity}
          resume={resume}
          settleResume={settleResume}
        />
      ) : null}
      <ProvidersCard
        identities={identities.data?.filter(
          ({ provider }) => provider !== "password"
        )}
        setNotice={setNotice}
        isGuest={user.type === "guest"}
        canVerify={canVerify}
        verifyIdentity={identity.verifyIdentity}
        resume={resume}
        settleResume={settleResume}
      />
      <SessionsCard
        canRevoke={canVerify}
        setNotice={setNotice}
        verifyIdentity={identity.verifyIdentity}
        resume={resume}
        settleResume={settleResume}
      />
      <SwitchUserCard userId={user.id} setNotice={setNotice} />
      <SignOutButtons userId={user.id} signOut={signOut} />
      {identifier && canVerify ? (
        <DeleteCard
          verifyIdentity={identity.verifyIdentity}
          resume={resume}
          settleResume={settleResume}
        />
      ) : null}
      {identity.dialog}
    </section>
  )
}

function ProfileCard({
  userId,
  name,
  email,
  setNotice,
  verifyIdentity,
  resume,
  settleResume
}: {
  userId: string
  name: string | null
  email: string | null
  setNotice: SetNotice
  verifyIdentity: VerifyIdentity
  resume: Resume | null
  settleResume: SettleResume
}) {
  // null until the user edits
  const [draftName, setDraftName] = useState<string | null>(null)
  const [emailUpdate, setEmailUpdate] = useState<
    "starting" | "verified" | null
  >(resume?.verifying === "email_address_update" ? "verified" : null)
  useEffect(() => {
    if (!emailUpdate) settleResume("email_address_update")
  }, [emailUpdate, settleResume])
  const revalidateUsers = useRevalidateTables([{ table: "users" }])
  const report = useReportError()
  const { emailEnabled } = Route.useLoaderData()

  const startEmailUpdate = async () => {
    setNotice(null)
    setEmailUpdate("starting")
    try {
      await authClient.startEmailUpdate()
      setEmailUpdate(
        (await verifyIdentity({ verifying: "email_address_update" }))
          ? "verified"
          : null
      )
    } catch (error) {
      setEmailUpdate(null)
      await report(error, setNotice)
    }
  }

  const rename = useUpdateMutation(client.from("users"), ["id"], null, {
    onSuccess: () => {
      setDraftName(null)
      setNotice({ text: "Saved.", tone: "success" })
    },
    onError: () => setNotice({ text: UNEXPECTED, tone: "error" })
  })

  const nameUnchanged =
    draftName === null ||
    draftName.trim() === "" ||
    draftName.trim() === (name ?? "")

  return (
    <div className="card bg-base-100 shadow-sm">
      <div className="card-body gap-4">
        <h2 className="card-title">Profile</h2>
        <form
          className="join w-full"
          onSubmit={(event) => {
            event.preventDefault()
            if (draftName) rename.mutate({ id: userId, name: draftName.trim() })
          }}
        >
          <input
            value={draftName ?? name ?? ""}
            onChange={(event) => setDraftName(event.target.value)}
            placeholder="Your name"
            className="input join-item flex-1"
          />
          <button
            type="submit"
            disabled={nameUnchanged || rename.isPending}
            className="btn btn-primary join-item"
          >
            <CheckIcon className="size-4" />
            Save
          </button>
        </form>
        {email ? (
          <div className="flex items-center justify-between gap-4 text-sm">
            <span className="text-base-content/70">{email}</span>
            {emailEnabled ? (
              <button
                type="button"
                onClick={() => void startEmailUpdate()}
                disabled={emailUpdate !== null}
                className="btn btn-outline btn-sm"
              >
                {emailUpdate === "starting" ? (
                  <span className="loading loading-spinner loading-xs" />
                ) : (
                  <EnvelopeIcon className="size-4" />
                )}
                Update email address
              </button>
            ) : null}
          </div>
        ) : null}
        {emailUpdate === "verified" ? (
          <UpdateEmailDialog
            onClose={() => setEmailUpdate(null)}
            onExpired={(error) => {
              setEmailUpdate(null)
              void report(error, setNotice)
            }}
            onUpdated={async () => {
              setEmailUpdate(null)
              setNotice({ text: "Email address updated.", tone: "success" })
              await revalidateUsers()
            }}
          />
        ) : null}
      </div>
    </div>
  )
}

function UsernameCard({
  username,
  displayUsername,
  setNotice,
  verifyIdentity,
  resume,
  settleResume
}: {
  username: string | null
  displayUsername: string | null
  setNotice: SetNotice
  verifyIdentity: VerifyIdentity
  resume: Resume | null
  settleResume: SettleResume
}) {
  const [draft, setDraft] = useState<string | null>(
    resume?.verifying === "username_update" ? (resume.username ?? null) : null
  )
  const [recasing, setRecasing] = useState(false)
  const [update, setUpdate] = useState<"starting" | "verified" | null>(
    resume?.verifying === "username_update" ? "verified" : null
  )
  useEffect(() => {
    if (!update) settleResume("username_update")
  }, [update, settleResume])
  const queryClient = useQueryClient()
  const revalidateUsers = useRevalidateTables([{ table: "users" }])
  const refreshUser = () =>
    Promise.all([
      revalidateUsers(),
      queryClient.invalidateQueries({ queryKey: ["users"] })
    ])
  const report = useReportError()
  const typed = (draft ?? displayUsername ?? "").trim()

  const save = async () => {
    setNotice(null)
    if (username && typed.toLowerCase() === username) {
      setRecasing(true)
      try {
        await authClient.updateUser({ displayUsername: typed })
        setDraft(null)
        setNotice({ text: "Saved.", tone: "success" })
        await refreshUser()
      } catch (error) {
        await report(error, setNotice)
      } finally {
        setRecasing(false)
      }
      return
    }
    setUpdate("starting")
    try {
      await authClient.startUsernameUpdate()
      if (
        await verifyIdentity({ verifying: "username_update", username: typed })
      ) {
        setUpdate("verified")
        return
      }
    } catch (error) {
      await report(error, setNotice)
    }
    setUpdate(null)
    setDraft(null)
  }

  return (
    <div className="card bg-base-100 shadow-sm">
      <div className="card-body gap-4">
        <div>
          <h2 className="card-title">Username</h2>
          <p className="text-sm text-base-content/60">
            {displayUsername
              ? "Sign in with it and your password."
              : "No username set."}
          </p>
        </div>
        <form
          className="join w-full"
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <input
            value={draft ?? displayUsername ?? ""}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Choose a username"
            autoComplete="off"
            maxLength={31}
            className="input join-item flex-1"
          />
          <button
            type="submit"
            disabled={
              draft === null ||
              typed === (displayUsername ?? "") ||
              recasing ||
              update !== null
            }
            className="btn btn-primary join-item"
          >
            {recasing || update === "starting" ? (
              <span className="loading loading-spinner loading-xs" />
            ) : (
              <AtSymbolIcon className="size-4" />
            )}
            Save
          </button>
        </form>
        {update === "verified" ? (
          <UpdateUsernameDialog
            initialUsername={draft === null ? (displayUsername ?? "") : typed}
            onClose={() => {
              setUpdate(null)
              setDraft(null)
            }}
            onExpired={(error) => {
              setUpdate(null)
              setDraft(null)
              if (isAuthError(error) && error.errorCode === "conflict") {
                setNotice({
                  text: "Your username change was interrupted. Please save it again to start over.",
                  tone: "error",
                  requestId: error.requestId
                })
                return
              }
              void report(error, setNotice)
            }}
            onUpdated={async (removed) => {
              setUpdate(null)
              setDraft(null)
              setNotice({
                text: removed ? "Username removed." : "Username updated.",
                tone: "success"
              })
              await refreshUser()
            }}
          />
        ) : null}
      </div>
    </div>
  )
}

function PasswordCard({
  userId,
  userName,
  hasPassword,
  setNotice,
  verifyIdentity,
  resume,
  settleResume,
  signOut
}: {
  userId: string
  userName: string
  hasPassword: boolean
  setNotice: SetNotice
  verifyIdentity: VerifyIdentity
  resume: Resume | null
  settleResume: SettleResume
  signOut: SignOut
}) {
  const [update, setUpdate] = useState<
    "starting" | "verified" | "updated" | null
  >(resume?.verifying === "password_update" ? "verified" : null)
  useEffect(() => {
    if (!update) settleResume("password_update")
  }, [update, settleResume])
  const revalidateIdentities = useRevalidateTables([{ table: "identities" }])
  const report = useReportError()

  const startUpdate = async () => {
    setNotice(null)
    setUpdate("starting")
    try {
      await authClient.startPasswordUpdate()
      setUpdate(
        (await verifyIdentity({ verifying: "password_update" }))
          ? "verified"
          : null
      )
    } catch (error) {
      setUpdate(null)
      await report(error, setNotice)
    }
  }

  return (
    <div className="card bg-base-100 shadow-sm">
      <div className="card-body gap-4">
        <div className="flex items-center justify-between gap-4">
          <h2 className="card-title">Password</h2>
          <button
            type="button"
            onClick={() => void startUpdate()}
            disabled={update !== null}
            className="btn btn-outline btn-sm"
          >
            {update === "starting" ? (
              <span className="loading loading-spinner loading-xs" />
            ) : (
              <LockClosedIcon className="size-4" />
            )}
            {hasPassword ? "Change password" : "Set a password"}
          </button>
        </div>
        {hasPassword ? null : (
          <p className="text-sm text-base-content/60">No password set.</p>
        )}
      </div>
      {update === "verified" ? (
        <UpdatePasswordDialog
          userName={userName}
          hasPassword={hasPassword}
          onClose={() => setUpdate(null)}
          onExpired={(error) => {
            setUpdate(null)
            void report(error, setNotice)
          }}
          onUpdated={async () => {
            setUpdate(hasPassword ? "updated" : null)
            setNotice({
              text: hasPassword ? "Password updated." : "Password set.",
              tone: "success"
            })
            await revalidateIdentities()
          }}
        />
      ) : null}
      {update === "updated" ? (
        <ConfirmDialog
          title="Sign out of all devices"
          body="Your password was updated. Do you want to sign out of all devices? This device will be signed out too."
          confirmLabel="Sign out"
          cancelLabel="Stay signed in"
          onConfirm={async () => {
            await signOut({ scope: "global", userId })
            setUpdate(null)
          }}
          onCancel={() => setUpdate(null)}
        />
      ) : null}
    </div>
  )
}

function PasskeysCard({
  passkeys,
  userName,
  setNotice,
  verifyIdentity,
  resume,
  settleResume
}: {
  passkeys: { id: string; name: string }[]
  userName: string
  setNotice: SetNotice
  verifyIdentity: VerifyIdentity
  resume: Resume | null
  settleResume: SettleResume
}) {
  const revalidatePasskeys = useRevalidateTables([{ table: "passkeys" }])
  const report = useReportError()
  const [registration, setRegistration] = useState<
    "starting" | "verified" | null
  >(resume?.verifying === "passkey_registration" ? "verified" : null)
  useEffect(() => {
    if (!registration) settleResume("passkey_registration")
  }, [registration, settleResume])
  const [deleting, setDeleting] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<{
    id: string
    name: string
  } | null>(
    resume?.verifying === "passkey_deletion" && resume.target
      ? { id: resume.target, name: resume.label ?? "" }
      : null
  )
  useEffect(() => {
    if (!confirming) settleResume("passkey_deletion")
  }, [confirming, settleResume])
  const busy = registration !== null || deleting !== null || confirming !== null

  const startRegistration = async () => {
    setNotice(null)
    setRegistration("starting")
    try {
      await authClient.startPasskeyRegistration()
      setRegistration(
        (await verifyIdentity({ verifying: "passkey_registration" }))
          ? "verified"
          : null
      )
    } catch (error) {
      setRegistration(null)
      await report(error, setNotice)
    }
  }

  const startDeletion = async (id: string, name: string) => {
    setNotice(null)
    setDeleting(id)
    try {
      await authClient.startPasskeyDeletion({ passkeyId: id })
      if (
        await verifyIdentity({
          verifying: "passkey_deletion",
          target: id,
          label: name
        })
      )
        setConfirming({ id, name })
    } catch (error) {
      await report(error, setNotice)
    } finally {
      setDeleting(null)
    }
  }

  const remove = async ({ id, name }: { id: string; name: string }) => {
    try {
      await authClient.deletePasskey({ id })
      setNotice({ text: `Deleted passkey "${name}".`, tone: "success" })
    } catch (error) {
      await report(error, setNotice)
    } finally {
      setConfirming(null)
      await revalidatePasskeys()
    }
  }

  const cancelDeletion = async () => {
    try {
      await authClient.cancelPasskeyDeletion()
    } catch (error) {
      await report(error, setNotice)
    } finally {
      setConfirming(null)
    }
  }

  return (
    <div className="card bg-base-100 shadow-sm">
      <div className="card-body gap-4">
        <div className="flex items-center justify-between gap-4">
          <h2 className="card-title">Passkeys</h2>
          {passkeys.length < MAX_PASSKEYS ? (
            <button
              type="button"
              onClick={() => void startRegistration()}
              disabled={busy}
              className="btn btn-outline btn-sm"
            >
              {registration === "starting" ? (
                <span className="loading loading-spinner loading-xs" />
              ) : (
                <KeyIcon className="size-4" />
              )}
              Register passkey
            </button>
          ) : null}
        </div>
        <p className="text-sm text-base-content/60">
          Passkeys are secure login credentials stored on your device, password
          manager, or security key that allow you to sign in using your device
          PIN or biometrics.
        </p>
        {passkeys.length === 0 ? null : (
          <ul className="list rounded-box bg-base-200">
            {passkeys.map((passkey) => (
              <li key={passkey.id} className="list-row items-center">
                <span className="list-col-grow truncate text-sm">
                  {passkey.name}
                </span>
                <button
                  type="button"
                  onClick={() => void startDeletion(passkey.id, passkey.name)}
                  disabled={busy}
                  className="btn btn-ghost btn-sm"
                >
                  {deleting === passkey.id ? (
                    <span className="loading loading-spinner loading-xs" />
                  ) : (
                    <TrashIcon className="size-4" />
                  )}
                  Delete
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {registration === "verified" ? (
        <RegisterPasskeyDialog
          userName={userName}
          onClose={() => setRegistration(null)}
          onExpired={(error) => {
            setRegistration(null)
            void report(error, setNotice)
          }}
          onRegistered={async (name) => {
            setRegistration(null)
            setNotice({
              text: `Registered passkey "${name}".`,
              tone: "success"
            })
            await revalidatePasskeys()
          }}
        />
      ) : null}
      {confirming ? (
        <ConfirmDialog
          title="Delete a passkey"
          body={`Are you sure you want to delete passkey "${confirming.name}"? This action is permanent and cannot be undone.`}
          confirmLabel="Delete passkey"
          danger
          onConfirm={() => remove(confirming)}
          onCancel={cancelDeletion}
        />
      ) : null}
    </div>
  )
}

function ProvidersCard({
  identities,
  setNotice,
  isGuest,
  canVerify,
  verifyIdentity,
  resume,
  settleResume
}: {
  identities?: { id: string; provider: string; label: string | null }[]
  setNotice: SetNotice
  isGuest: boolean
  canVerify: boolean
  verifyIdentity: VerifyIdentity
  resume: Resume | null
  settleResume: SettleResume
}) {
  const revalidateIdentities = useRevalidateTables([{ table: "identities" }])

  const report = useReportError()
  const [linking, setLinking] = useState(false)
  const [verified, setVerified] = useState(
    resume?.verifying === "provider_connection"
  )
  useEffect(() => {
    if (!verified) settleResume("provider_connection")
  }, [verified, settleResume])
  const [disconnecting, setDisconnecting] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<{
    id: string
    name: string
  } | null>(
    resume?.verifying === "identity_deletion" && resume.target
      ? { id: resume.target, name: resume.label ?? "this provider" }
      : null
  )
  useEffect(() => {
    if (!confirming) settleResume("identity_deletion")
  }, [confirming, settleResume])
  const busy =
    linking || verified || disconnecting !== null || confirming !== null
  const { githubEnabled } = Route.useLoaderData()

  const linkGitHub = async () => {
    setNotice(null)
    setLinking(true)
    try {
      if (isGuest) {
        await authClient.signInWithProvider(CONNECT_GITHUB)
        return
      }
      await authClient.startProviderConnection()
      setVerified(await verifyIdentity({ verifying: "provider_connection" }))
    } catch (error) {
      await report(error, setNotice)
    } finally {
      setLinking(false)
    }
  }

  const continueToGitHub = async () => {
    try {
      await authClient.connectProvider(CONNECT_GITHUB)
    } catch (error) {
      setVerified(false)
      await report(error, setNotice)
    }
  }

  const cancelLink = async () => {
    try {
      await authClient.cancelProviderConnection()
    } catch (error) {
      await report(error, setNotice)
    } finally {
      setVerified(false)
    }
  }

  const startDisconnect = async (id: string, name: string) => {
    setNotice(null)
    setDisconnecting(id)
    try {
      await authClient.startIdentityDeletion()
      if (
        await verifyIdentity({
          verifying: "identity_deletion",
          target: id,
          label: name
        })
      )
        setConfirming({ id, name })
    } catch (error) {
      await report(error, setNotice)
    } finally {
      setDisconnecting(null)
    }
  }

  const disconnect = async ({ id, name }: { id: string; name: string }) => {
    try {
      await authClient.deleteIdentity({ id })
      setNotice({ text: `Disconnected ${name}.`, tone: "success" })
    } catch (error) {
      await report(error, setNotice)
    } finally {
      setConfirming(null)
      await revalidateIdentities()
    }
  }

  const cancelDisconnect = async () => {
    try {
      await authClient.cancelIdentityDeletion()
    } catch (error) {
      await report(error, setNotice)
    } finally {
      setConfirming(null)
    }
  }

  return (
    <div className="card bg-base-100 shadow-sm">
      <div className="card-body gap-4">
        <div className="flex items-center justify-between gap-4">
          <h2 className="card-title">Connected providers</h2>
          {githubEnabled && (isGuest || canVerify) ? (
            <button
              type="button"
              onClick={() => void linkGitHub()}
              disabled={busy}
              className="btn btn-outline btn-sm"
            >
              {linking ? (
                <span className="loading loading-spinner loading-xs" />
              ) : (
                <GitHubIcon className="size-4" />
              )}
              Link GitHub
            </button>
          ) : null}
        </div>
        {identities?.length === 0 ? (
          <p className="text-sm text-base-content/60">None linked.</p>
        ) : (
          <ul className="list rounded-box bg-base-200">
            {(identities ?? []).map((identity) => (
              <li key={identity.id} className="list-row items-center">
                <span className="badge badge-neutral capitalize">
                  {identity.provider}
                </span>
                <span className="list-col-grow text-sm text-base-content/60">
                  {identity.label}
                </span>
                {canVerify ? (
                  <button
                    type="button"
                    onClick={() =>
                      void startDisconnect(
                        identity.id,
                        identity.label ?? identity.provider
                      )
                    }
                    disabled={busy}
                    className="btn btn-ghost btn-sm"
                  >
                    {disconnecting === identity.id ? (
                      <span className="loading loading-spinner loading-xs" />
                    ) : (
                      <LinkSlashIcon className="size-4" />
                    )}
                    Disconnect
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
      {verified ? (
        <ConfirmDialog
          title="Link GitHub"
          body="Your identity is verified. Continue to GitHub to link your account."
          confirmLabel="Continue to GitHub"
          onConfirm={continueToGitHub}
          onCancel={cancelLink}
        />
      ) : null}
      {confirming ? (
        <ConfirmDialog
          title="Disconnect a provider"
          body={`Are you sure you want to disconnect ${confirming.name}?`}
          confirmLabel="Disconnect provider"
          onConfirm={() => disconnect(confirming)}
          onCancel={cancelDisconnect}
        />
      ) : null}
    </div>
  )
}

function SessionsCard({
  canRevoke,
  setNotice,
  verifyIdentity,
  resume,
  settleResume
}: {
  canRevoke: boolean
  setNotice: SetNotice
  verifyIdentity: VerifyIdentity
  resume: Resume | null
  settleResume: SettleResume
}) {
  // Core's default sliding session.ttl, 10d
  const [liveSince] = useState(() =>
    new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString()
  )
  const sessions = useQuery(
    client
      .from("sessions")
      .select("id,userAgent,ipAddress")
      .gt("updatedAt", liveSince)
      .order("createdAt", { ascending: false })
  )
  const revalidateSessions = useRevalidateTables([{ table: "sessions" }])
  const report = useReportError()
  const [revoking, setRevoking] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<{
    id: string
    device: string
  } | null>(
    resume?.verifying === "session_revocation" && resume.target
      ? { id: resume.target, device: resume.label ?? "that device" }
      : null
  )
  useEffect(() => {
    if (!confirming) settleResume("session_revocation")
  }, [confirming, settleResume])
  const thisDevice = useReactQuery({
    queryKey: ["sid"],
    queryFn: async () => {
      const token = await authClient.getToken()
      return (token && authClient.decodeToken(token)?.claims.sid) || null
    }
  })

  const startRevocation = async (id: string, device: string) => {
    setNotice(null)
    setRevoking(id)
    try {
      await authClient.startSessionRevocation()
      if (
        await verifyIdentity({
          verifying: "session_revocation",
          target: id,
          label: device
        })
      )
        setConfirming({ id, device })
    } catch (error) {
      await report(error, setNotice)
    } finally {
      setRevoking(null)
    }
  }

  const revoke = async ({ id, device }: { id: string; device: string }) => {
    try {
      await authClient.revokeSession({ id })
      setNotice({
        text: `Signed out ${device}. It stays signed in until its current token expires, up to an hour.`,
        tone: "success"
      })
    } catch (error) {
      await report(error, setNotice)
    } finally {
      setConfirming(null)
      await revalidateSessions()
    }
  }

  const cancelRevocation = async () => {
    try {
      await authClient.cancelSessionRevocation()
    } catch (error) {
      await report(error, setNotice)
    } finally {
      setConfirming(null)
    }
  }

  return (
    <div className="card bg-base-100 shadow-sm">
      <div className="card-body gap-4">
        <h2 className="card-title">Sessions</h2>
        <ul className="list rounded-box bg-base-200">
          {(sessions.data ?? []).map((session) => (
            <li key={session.id} className="list-row items-center">
              <div className="list-col-grow min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    className="truncate text-sm"
                    title={session.userAgent ?? undefined}
                  >
                    {session.userAgent ?? "Unknown device"}
                  </span>
                </div>
                <div className="text-xs text-base-content/60">
                  {session.ipAddress ?? "no ip"}
                </div>
              </div>
              {session.id === thisDevice.data ? (
                <span className="badge badge-soft badge-sm">This device</span>
              ) : canRevoke ? (
                <button
                  type="button"
                  onClick={() =>
                    void startRevocation(
                      session.id,
                      session.userAgent ?? "that device"
                    )
                  }
                  disabled={revoking !== null || confirming !== null}
                  className="btn btn-ghost btn-sm"
                >
                  {revoking === session.id ? (
                    <span className="loading loading-spinner loading-xs" />
                  ) : (
                    <XMarkIcon className="size-4" />
                  )}
                  Revoke
                </button>
              ) : null}
            </li>
          ))}
        </ul>
        {canRevoke ? (
          <p className="text-xs text-base-content/60">
            Revoking asks you to verify your identity each time. A revoked
            device keeps working until its current access token expires — an
            hour by default.
          </p>
        ) : null}
      </div>
      {confirming ? (
        <ConfirmDialog
          title="Sign out a device"
          body={`Are you sure you want to sign out ${confirming.device}?`}
          confirmLabel="Sign out device"
          onConfirm={() => revoke(confirming)}
          onCancel={cancelRevocation}
        />
      ) : null}
    </div>
  )
}

function SwitchUserCard({
  userId,
  setNotice
}: {
  userId: string
  setNotice: SetNotice
}) {
  const queryClient = useQueryClient()
  const report = useReportError()
  const [switching, setSwitching] = useState<string | null>(null)

  const switchTo = async (id: string) => {
    setSwitching(id)
    try {
      await authClient.switchUser({ userId: id })
      await queryClient.resetQueries()
    } catch (error) {
      await report(error, setNotice)
    } finally {
      setSwitching(null)
    }
  }
  const users = useReactQuery({
    queryKey: ["users"],
    queryFn: authClient.listUsers,
    // 404 means multiUser is off
    retry: false
  })

  if (!users.data || users.data.length <= 1) return null

  return (
    <div className="card bg-base-100 shadow-sm">
      <div className="card-body gap-4">
        <h2 className="card-title">Switch user</h2>
        <ul className="list rounded-box bg-base-200">
          {users.data.map((signedIn) => (
            <li key={signedIn.id} className="list-row items-center">
              <span className="list-col-grow text-sm">
                {signedIn.displayUsername ??
                  signedIn.email ??
                  `Guest ${signedIn.id.slice(0, 8)}`}
              </span>
              {signedIn.id === userId ? (
                <span className="badge badge-soft badge-sm">current</span>
              ) : (
                <button
                  type="button"
                  onClick={() => void switchTo(signedIn.id)}
                  disabled={switching !== null}
                  className="btn btn-outline btn-sm"
                >
                  {switching === signedIn.id ? (
                    <span className="loading loading-spinner loading-xs" />
                  ) : (
                    <ArrowsRightLeftIcon className="size-4" />
                  )}
                  Switch
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

function SignOutButtons({
  userId,
  signOut
}: {
  userId: string
  signOut: SignOut
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmingAll, setConfirmingAll] = useState(false)
  const buttons: { label: string; input?: SignOutInput }[] = [
    { label: "Sign out" },
    { label: "Sign out this account", input: { userId } },
    { label: "Sign out of all devices", input: { scope: "global" } }
  ]

  const run = async (label: string, input?: SignOutInput) => {
    setBusy(label)
    try {
      await signOut(input)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-wrap gap-2">
      {buttons.map(({ label, input }) => (
        <button
          key={label}
          type="button"
          onClick={() =>
            input?.scope === "global"
              ? setConfirmingAll(true)
              : void run(label, input)
          }
          disabled={busy !== null}
          className="btn btn-outline btn-sm"
        >
          {busy === label ? (
            <span className="loading loading-spinner loading-xs" />
          ) : (
            <ArrowRightStartOnRectangleIcon className="size-4" />
          )}
          {label}
        </button>
      ))}
      {confirmingAll ? (
        <ConfirmDialog
          title="Sign out of all devices"
          body="Do you want to sign out of all devices?"
          confirmLabel="Sign out"
          onConfirm={async () => {
            await run("Sign out of all devices", { scope: "global" })
            setConfirmingAll(false)
          }}
          onCancel={() => setConfirmingAll(false)}
        />
      ) : null}
    </div>
  )
}

function DeleteCard({
  verifyIdentity,
  resume,
  settleResume
}: {
  verifyIdentity: VerifyIdentity
  resume: Resume | null
  settleResume: SettleResume
}) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  // Own notice: the page alert is offscreen
  const [deletionNotice, setDeletionNotice] = useState<Notice | null>(null)
  const [starting, setStarting] = useState(false)
  const [confirming, setConfirming] = useState(
    resume?.verifying === "account_deletion"
  )
  useEffect(() => {
    if (!confirming) settleResume("account_deletion")
  }, [confirming, settleResume])

  const report = useReportError()

  const startDeletion = async () => {
    setDeletionNotice(null)
    setStarting(true)
    try {
      await authClient.startUserDeletion()
      setConfirming(await verifyIdentity({ verifying: "account_deletion" }))
    } catch (error) {
      await report(error, setDeletionNotice)
    } finally {
      setStarting(false)
    }
  }

  const removeAccount = async () => {
    try {
      await authClient.deleteUser()
      await queryClient.resetQueries()
      await navigate({ to: "/login" })
    } catch (error) {
      await report(error, setDeletionNotice)
    } finally {
      setConfirming(false)
    }
  }

  const cancelDeletion = async () => {
    try {
      await authClient.cancelUserDeletion()
    } catch (error) {
      await report(error, setDeletionNotice)
    } finally {
      setConfirming(false)
    }
  }

  return (
    <div className="card border border-error/30 bg-base-100 shadow-sm">
      <div className="card-body gap-4">
        <h2 className="card-title text-error">Delete your account</h2>
        <p className="text-sm text-base-content/60">
          Deleting your account will permanently remove all your data.
        </p>
        {deletionNotice ? <NoticeAlert notice={deletionNotice} /> : null}
        <div className="card-actions">
          <button
            type="button"
            onClick={() => void startDeletion()}
            disabled={starting || confirming}
            className="btn btn-error"
          >
            {starting ? (
              <span className="loading loading-spinner loading-sm" />
            ) : (
              <TrashIcon className="size-4" />
            )}
            Delete account
          </button>
        </div>
      </div>
      {confirming ? (
        <ConfirmDialog
          title="Delete your account"
          body="Are you sure you want to delete your account? This action is permanent and cannot be undone."
          confirmLabel="Delete account"
          danger
          onConfirm={removeAccount}
          onCancel={cancelDeletion}
        />
      ) : null}
    </div>
  )
}
