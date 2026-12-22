import type { DeviceAuthSession } from "@auth-ts/auth"
import {
  ArrowRightFromSquare,
  Check,
  ChevronDown,
  Person,
  Persons,
  Plus,
  Xmark
} from "@gravity-ui/icons"
import { Link, useNavigate, useRouter } from "@tanstack/react-router"
import { useRef } from "react"
import { authClient } from "./auth-client"
import { getErrorMessage } from "./messages"
import { useAction } from "./use-action"

function describeAccount(account: DeviceAuthSession): { name: string; detail: string | null } {
  const identifier = account.emailAddress ?? account.phoneNumber

  const name =
    account.name ??
    account.displayUsername ??
    identifier ??
    `Account ${account.userId.slice(0, 6).toUpperCase()}`

  return { name, detail: identifier === name ? null : identifier }
}

function Avatar({ account }: { account: DeviceAuthSession | undefined }) {
  const initial = account && describeAccount(account).name.charAt(0).toUpperCase()

  return (
    <span className="account-avatar" aria-hidden="true">
      {account?.picture ? (
        <img src={account.picture} alt="" referrerPolicy="no-referrer" />
      ) : initial === undefined || initial === "+" ? (
        <Person />
      ) : (
        initial
      )}
    </span>
  )
}

export function AccountSwitcher({ accounts }: { accounts: DeviceAuthSession[] }) {
  const navigate = useNavigate()
  const router = useRouter()
  const menu = useRef<HTMLDivElement>(null)
  const { pending, run } = useAction()
  const active = accounts.find((account) => account.current)

  if (accounts.length === 0) {
    return null
  }

  function handleSwitch(account: DeviceAuthSession) {
    if (account.current) {
      menu.current?.hidePopover()
      return
    }

    void run("switch", async () => {
      const result = await authClient.sendAction("switch_account", { authSessionId: account.id })

      if (!result.ok) {
        await router.invalidate()

        return result.errorCode === "auth_session_not_found"
          ? "This account is signed out. Please sign in again."
          : getErrorMessage(result.errorCode)
      }

      // Load the page again so nothing from the other account is left.
      window.location.assign("/account")
    })
  }

  function handleSignOut(account: DeviceAuthSession) {
    void run("sign-out", async () => {
      const result = await authClient.sendAction("sign_out", { authSessionId: account.id })

      if (!result.ok && result.errorCode !== "auth_session_not_found") {
        return getErrorMessage(result.errorCode)
      }

      if (!account.current) {
        await router.invalidate()
        return
      }

      menu.current?.hidePopover()
      await navigate({ to: "/sign-in" })
    })
  }

  function handleSignOutAll() {
    void run("sign-out-all", async () => {
      const result = await authClient.sendAction("sign_out_all_accounts")

      if (!result.ok) {
        return getErrorMessage(result.errorCode)
      }

      menu.current?.hidePopover()
      await navigate({ to: "/sign-in" })
    })
  }

  return (
    <div id="account-switcher">
      <button
        type="button"
        id="account-switcher-button"
        popoverTarget="account-switcher-menu"
        aria-label={
          active ? `Accounts, using ${describeAccount(active).name}` : "Choose an account"
        }
      >
        <Avatar account={active} />
        <span>{active ? describeAccount(active).name : "Choose an account"}</span>
        <ChevronDown aria-hidden="true" />
      </button>
      <div id="account-switcher-menu" popover="auto" ref={menu} role="group" aria-label="Accounts">
        <ul>
          {accounts.map((account) => {
            const { name, detail } = describeAccount(account)

            return (
              <li key={account.id}>
                <button
                  type="button"
                  className="account-switcher-account"
                  aria-current={account.current ? "true" : undefined}
                  disabled={pending !== null}
                  onClick={() => handleSwitch(account)}
                >
                  <Avatar account={account} />
                  <span className="account-description">
                    <span>{name}</span>
                    {detail === null ? null : <span className="account-detail">{detail}</span>}
                  </span>
                  {account.current ? <Check aria-hidden="true" /> : null}
                </button>
                {account.current ? null : (
                  <button
                    type="button"
                    className="account-switcher-sign-out"
                    title="Sign out"
                    aria-label={`Sign out ${name}`}
                    disabled={pending !== null}
                    onClick={() => handleSignOut(account)}
                  >
                    <Xmark aria-hidden="true" />
                  </button>
                )}
              </li>
            )
          })}
        </ul>
        <div id="account-switcher-actions">
          {accounts.length < 5 ? (
            <Link
              to="/sign-in"
              search={{ addAccount: true }}
              onClick={() => menu.current?.hidePopover()}
            >
              <Plus aria-hidden="true" />
              Add another account
            </Link>
          ) : (
            <p>Sign out of an account to add another.</p>
          )}
          {active ? (
            <button type="button" disabled={pending !== null} onClick={() => handleSignOut(active)}>
              <ArrowRightFromSquare aria-hidden="true" />
              Sign out
            </button>
          ) : null}
          {accounts.length > 1 ? (
            <button type="button" disabled={pending !== null} onClick={handleSignOutAll}>
              <Persons aria-hidden="true" />
              Sign out of all accounts
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
