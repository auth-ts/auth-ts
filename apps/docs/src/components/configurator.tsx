import { docsLink } from "~/lib/links"
import { Link } from "@tanstack/react-router"
import { useState } from "react"
import { Check, ArrowRotateLeft } from "@gravity-ui/icons"
import {
  configure,
  databases,
  getContacts,
  getIdChoices,
  methods,
  initial,
  sessionLengths,
  twoFactorMethods,
  type Config
} from "../lib/config"
import { flows } from "../lib/flows"
import { Code } from "./code"

export function Configurator() {
  const [config, set] = useState(initial)
  const [active, select] = useState("src/lib/auth.ts")

  const {
    files,
    guides,
    install,
    replicaSet,
    migrate,
    databaseNote,
    databaseSection,
    valid,
    secondStepMissing,
    delivery,
    totp
  } = configure(config)

  const contacts = getContacts(config)
  const mongo = config.database === "MongoDB"

  const file = Object.hasOwn(files, active) ? active : "src/lib/auth.ts"
  return (
    <div className="configurator not-prose">
      <aside>
        <fieldset>
          <legend>Sign-in methods</legend>
          {(Object.keys(methods) as (keyof typeof methods)[]).map((k) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={config[k]}
                onChange={() => {
                  const login =
                    k === "password" && !config.password && config.phone
                      ? config.email
                        ? "both"
                        : "phone"
                      : config.login

                  set({ ...config, login, [k]: !config[k] })
                }}
              />
              <span>
                <Check width={14} height={14} />
              </span>
              {methods[k]}
            </label>
          ))}
        </fieldset>
        {config.password && (
          <label>
            Password reset via
            <select
              value={config.login}
              onChange={(e) => set({ ...config, login: e.target.value as Config["login"] })}
            >
              <option value="email">Email address</option>
              <option value="phone">Phone number</option>
              <option value="both">Both</option>
              <option value="none">Turned off</option>
            </select>
          </label>
        )}
        <fieldset>
          <legend>Account settings</legend>
          <label>
            <input
              type="checkbox"
              checked={config.username}
              onChange={(e) => set({ ...config, username: e.target.checked })}
            />
            <span>
              <Check width={14} height={14} />
            </span>
            Usernames
          </label>
          <label>
            <input
              type="checkbox"
              checked={config.allowSignup}
              onChange={(e) => set({ ...config, allowSignup: e.target.checked })}
            />
            <span>
              <Check width={14} height={14} />
            </span>
            Allow sign-up
          </label>
          {config.password && (
            <label>
              <input
                type="checkbox"
                checked={config.twoFactor}
                onChange={(e) => set({ ...config, twoFactor: e.target.checked })}
              />
              <span>
                <Check width={14} height={14} />
              </span>
              Two-step verification
            </label>
          )}
          {config.passkey && (
            <label>
              <input
                type="checkbox"
                checked={config.allowPasskeyOnly}
                onChange={(e) => set({ ...config, allowPasskeyOnly: e.target.checked })}
              />
              <span>
                <Check width={14} height={14} />
              </span>
              Passkey-only accounts
            </label>
          )}
          {(config.google || config.github) && (
            <label>
              <input
                type="checkbox"
                checked={config.automaticLinking}
                onChange={(e) => set({ ...config, automaticLinking: e.target.checked })}
              />
              <span>
                <Check width={14} height={14} />
              </span>
              Connect accounts by email
            </label>
          )}
          <label>
            <input
              type="checkbox"
              checked={config.applicationActions}
              onChange={(e) => set({ ...config, applicationActions: e.target.checked })}
            />
            <span>
              <Check width={14} height={14} />
            </span>
            Confirm your own actions
          </label>
          <label>
            <input
              type="checkbox"
              checked={config.accountSwitching}
              onChange={(e) => set({ ...config, accountSwitching: e.target.checked })}
            />
            <span>
              <Check width={14} height={14} />
            </span>
            Account switching
          </label>
        </fieldset>
        {config.password && config.twoFactor && (
          <fieldset>
            <legend>Second step</legend>
            {(Object.keys(twoFactorMethods) as (keyof typeof twoFactorMethods)[])
              .filter((k) => k === "totp" || contacts[k])
              .map((k) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    checked={config.twoFactorMethods[k]}
                    onChange={(e) =>
                      set({
                        ...config,
                        twoFactorMethods: { ...config.twoFactorMethods, [k]: e.target.checked }
                      })
                    }
                  />
                  <span>
                    <Check width={14} height={14} />
                  </span>
                  {twoFactorMethods[k]}
                </label>
              ))}
          </fieldset>
        )}
        <label>
          Stay signed in for
          <select
            value={config.session}
            onChange={(e) => set({ ...config, session: e.target.value as Config["session"] })}
          >
            {Object.keys(sessionLengths).map((length) => (
              <option key={length}>{length}</option>
            ))}
          </select>
        </label>
        <label>
          Database
          <select
            value={config.database}
            onChange={(e) => {
              const database = e.target.value as Config["database"]
              const ids = getIdChoices(database).includes(config.ids) ? config.ids : initial.ids
              set({ ...config, database, ids })
            }}
          >
            {databases.map((db) => (
              <option key={db}>{db}</option>
            ))}
          </select>
        </label>
        <label>
          IDs
          <select
            value={config.ids}
            onChange={(e) => set({ ...config, ids: e.target.value as Config["ids"] })}
          >
            {getIdChoices(config.database).map((ids) => (
              <option key={ids}>{ids}</option>
            ))}
          </select>
        </label>
        <button
          className="quiet"
          onClick={() => {
            set(initial)
            select("src/lib/auth.ts")
          }}
        >
          <ArrowRotateLeft width={14} height={14} />
          Reset
        </button>
      </aside>
      <div aria-live="polite">
        {!valid ? (
          <p role="alert">
            {secondStepMissing
              ? "Choose at least one second step, or turn off two-step verification."
              : "Choose a code, a password or a provider for first sign-in. You can register a passkey after creating an account."}
          </p>
        ) : (
          <>
            <div className="choices">
              {Object.keys(files).map((k) => (
                <button aria-pressed={file === k} key={k} onClick={() => select(k)}>
                  {k.split("/").pop()}
                </button>
              ))}
            </div>
            <Code code={files[file]} title={file} />
            <h3>Set up your app</h3>
            <Code code={install} title="Install dependencies" />
            <p>
              Save the files above in your TanStack Start app. {databaseNote}{" "}
              <Link {...docsLink("database")} hash={databaseSection}>
                Database guide
              </Link>
            </p>
            {config.database === "Your own SQL functions" && (
              <p>
                For a database without SQL, write{" "}
                <Link {...docsLink("database")} hash="without-sql">
                  your own adapter
                </Link>{" "}
                instead.
              </p>
            )}
            {mongo && (
              <p>
                This setup is for a server that keeps running, such as Node.js. A Cloudflare Worker
                can’t use a connection again in another request, so start from the{" "}
                <a href="https://github.com/auth-ts/auth-ts/tree/main/examples/tanstack-start-mongodb">
                  Workers example
                </a>{" "}
                there.
              </p>
            )}
            {config.username && (
              <p>
                People can <Link {...docsLink("account/username")}>choose a username</Link> after
                sign-up.{" "}
                {config.password ? (
                  config.login === "none" ? (
                    "They can also use it for password sign-in."
                  ) : (
                    <>
                      They can also use it for password sign-in and{" "}
                      <Link {...docsLink("account/reset")} hash="reset-by-username">
                        password reset
                      </Link>
                      .
                    </>
                  )
                ) : (
                  "Enable Password to accept a username at sign-in."
                )}
              </p>
            )}
            {config.password && config.twoFactor && (
              <p>
                People can turn on{" "}
                <Link {...docsLink("account/two-factor")}>two-step verification</Link>. It only
                protects passwords.{" "}
                {totp && (
                  <>
                    Set TOTP_ENCRYPTION_KEY to the output of <code>openssl rand -base64 32</code>
                    .{" "}
                  </>
                )}
                {mongo ? (
                  <>
                    Before you remove it later, check that no user has{" "}
                    <code>twoFactorEnabled: true</code>.
                  </>
                ) : (
                  <>
                    Read{" "}
                    <Link {...docsLink("database")} hash="stop-using-two-step-verification">
                      how to stop using it
                    </Link>{" "}
                    before you remove it later.
                  </>
                )}
              </p>
            )}
            {config.passkey && config.allowPasskeyOnly && (
              <p>
                People can <Link {...docsLink("account/passkey-only")}>allow only passkeys</Link>{" "}
                after they save <Link {...docsLink("account/recovery-codes")}>recovery codes</Link>.{" "}
                {mongo ? (
                  <>
                    Before you remove it later, check that no user has{" "}
                    <code>passkeyOnly: true</code>.
                  </>
                ) : (
                  <>
                    Read{" "}
                    <Link {...docsLink("database")} hash="stop-allowing-passkey-only-accounts">
                      how to stop allowing it
                    </Link>{" "}
                    before you remove it later.
                  </>
                )}
              </p>
            )}
            {config.ids !== initial.ids && (
              <p>
                Choose the{" "}
                <Link {...docsLink("database")} hash="ids">
                  IDs
                </Link>{" "}
                before you have users, because their type can’t change later. Each table can also
                have its own.
              </p>
            )}
            {!config.allowSignup && (
              <p>
                Only people who already have an account can sign in. You can also{" "}
                <Link {...docsLink("sign-up/restrict")}>choose who can sign up</Link>.
              </p>
            )}
            {config.session !== "7 days" && (
              <p>
                Sessions end after {config.session} without use.{" "}
                <Link {...docsLink("sessions")} hash="change-how-long-sessions-last">
                  Change how often they are extended
                </Link>
                .
              </p>
            )}
            {config.accountSwitching && (
              <p>
                People can stay signed in to five accounts in one browser.{" "}
                <Link {...docsLink("sessions/account-switching")}>Build the account switcher</Link>,
                then{" "}
                <Link {...docsLink("sessions/account-switching")} hash="other-tabs">
                  call <code>setShownSessionId</code> in your root route
                </Link>
                , so an old tab can't change the wrong account.
              </p>
            )}
            {config.applicationActions && (
              <p>
                Replace <code>export_data</code> with the names of{" "}
                <Link {...docsLink("account/application-actions")}>
                  your actions that need an identity check
                </Link>
                .
              </p>
            )}
            {delivery && (
              <p>
                Development only. Replace the terminal logs with{" "}
                <Link {...docsLink("production/delivery")}>your email and SMS providers</Link>{" "}
                before deploying.
              </p>
            )}
            {config.password && (config.email || config.phone) && (
              <p>
                Password sign-in works with all selected identifiers.{" "}
                {config.login === "none"
                  ? "Nobody can reset a forgotten password."
                  : "Reset codes go only to the channels you chose."}{" "}
                <Link {...docsLink("sign-in/password")}>Choose who gets reset codes</Link>.
              </p>
            )}
            {(config.google || config.github) && (
              <p>
                Set the client ID and secret on your server for each provider. Register the
                following callback paths on your public origin.
              </p>
            )}
            {(config.google || config.github) && !config.automaticLinking && (
              <p>
                If the email address already has an account, people sign in to it first and then{" "}
                <Link {...docsLink("account/connect")}>connect the provider</Link>.{" "}
                <Link {...docsLink("sign-in/oauth")} hash="dont-connect-accounts-automatically">
                  Choose this for each provider
                </Link>
                .
              </p>
            )}
            {config.google && (
              <p>
                <code>/api/auth/callback/google</code> · GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET
              </p>
            )}
            {config.github && (
              <p>
                <code>/api/auth/callback/github</code> · GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET
              </p>
            )}
            {replicaSet && (
              <>
                <Code code={replicaSet} title="Start MongoDB on your computer" />
                <p>
                  If the second command can’t connect, wait a few seconds and run it again. For
                  Atlas or another server, skip both and put its connection string in .env, with the
                  name of your database before the <code>?</code>.
                </p>
              </>
            )}
            <Code
              code={migrate}
              title={mongo ? "Create the collections and indexes" : "Create the tables"}
            />
            {mongo && (
              <p>
                This only adds what’s missing. Run it before you start or deploy your app, and again
                after you update <code>@auth-ts/auth</code>. Then start your app with{" "}
                <code>pnpm dev</code>, which also reads .env. In production, set MONGODB_URI on your
                server.
              </p>
            )}
            <h3>Build the screens</h3>
            <ul>
              {guides.map((g) => (
                <li key={g}>
                  <Link {...docsLink(g)}>{flows[g].title}</Link>
                </li>
              ))}
            </ul>
            <p>
              Finish with <Link {...docsLink("sessions/current")}>a session loader</Link>,{" "}
              <Link {...docsLink("production/cleanup")}>nightly cleanup</Link>, and the{" "}
              <Link {...docsLink("production/checklist")}>production checklist</Link>.
            </p>
          </>
        )}
      </div>
    </div>
  )
}
