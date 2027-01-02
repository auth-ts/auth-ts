import { ArrowDown, ArrowRotateLeft, Check } from "@gravity-ui/icons"
import { Link } from "@tanstack/react-router"
import { type ReactNode, useEffect, useLayoutEffect, useState } from "react"
import { docsLink } from "~/lib/links"
import {
  apps,
  type Config,
  configure,
  databases,
  getContacts,
  getIdChoices,
  initial,
  methods,
  parseConfig,
  resetChannels,
  sessionLengths,
  type Setup,
  twoFactorMethods
} from "../lib/config"
import { flows } from "../lib/flows"
import { Code } from "./code"
import { Text } from "./text"

const storageKey = "auth-ts-configurator"
const firstFile = "src/lib/auth.ts"

// The page is rendered without a browser first, where React has no layout.
const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect

function keys<T extends object>(value: T) {
  return Object.keys(value) as (keyof T & string)[]
}

/** Keeps the choices of this tab, also when someone reads a guide and comes back. */
function useChoices() {
  const [config, setConfig] = useState(initial)
  const [file, setFile] = useState(firstFile)
  const [restored, setRestored] = useState(false)

  useBrowserLayoutEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "null")

      if (saved !== null) {
        setConfig(parseConfig(saved.config))
        if (typeof saved.file === "string") setFile(saved.file)
      }
    } catch {
      // Storage can be blocked, and its contents can be from another version of this page.
    }

    setRestored(true)
  }, [])

  useEffect(() => {
    if (!restored) return

    try {
      sessionStorage.setItem(storageKey, JSON.stringify({ config, file }))
    } catch {
      // Then the choices only last until the page closes.
    }
  }, [config, file, restored])

  return { config, setConfig, file, setFile }
}

function Checkbox({
  checked,
  onChange,
  children
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  children: ReactNode
}) {
  return (
    <label>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        <Check width={14} height={14} />
      </span>
      {children}
    </label>
  )
}

function Select<T extends string>({
  label,
  value,
  options,
  onChange
}: {
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <label>
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value as T)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  )
}

const list = <T extends string>(values: readonly T[]) =>
  values.map((value) => ({ value, label: value }))

const entries = <T extends string>(values: Record<T, string>) =>
  keys(values).map((value) => ({ value, label: values[value] }))

function Files({
  setup: { files, fileInfo },
  selected,
  onSelect
}: {
  setup: Setup
  selected: string
  onSelect: (path: string) => void
}) {
  // Another choice can take away the file that was open.
  const path = Object.hasOwn(files, selected) && selected !== ".env" ? selected : firstFile

  const groups = [
    { action: "create", label: "New files" },
    { action: "merge", label: "Add to your own files" }
  ] as const

  return (
    <>
      {groups.map(({ action, label }) => {
        // The next step has this one, together with what to fill in.
        const paths = keys(files).filter(
          (name) => name !== ".env" && fileInfo[name].action === action
        )

        if (paths.length === 0) return null

        return (
          <div key={action} className="file-group" role="group" aria-label={label}>
            <span aria-hidden="true">{label}</span>
            <div className="choices">
              {paths.map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={name === path}
                  title={name}
                  onClick={() => onSelect(name)}
                >
                  {/* The route for every action has no name of its own. */}
                  {name.endsWith("/$.ts") ? "auth/$.ts" : name.split("/").pop()}
                </button>
              ))}
            </div>
          </div>
        )
      })}
      <Code code={files[path]} title={path} />
      <p>
        <strong>{fileInfo[path].action === "create" ? "New file. " : "Add to your file. "}</strong>
        <Text>{fileInfo[path].note}</Text>
      </p>
    </>
  )
}

export function Configurator() {
  const { config, setConfig, file, setFile } = useChoices()
  const setup = configure(config)
  const { files, guides, notes, steps, databaseSection, valid, secondStepMissing } = setup
  const change = (values: Partial<Config>) => setConfig({ ...config, ...values })
  const contacts = getContacts(config)
  const methodMissing = !valid && !secondStepMissing
  const chosen = keys(methods).filter((name) => config[name])

  return (
    <div className="configurator not-prose">
      <aside aria-label="Your choices">
        <Select
          label="Your app"
          value={config.app}
          options={entries(apps)}
          onChange={(app) => change({ app })}
        />
        <Select
          label="Database"
          value={config.database}
          options={list(databases)}
          onChange={(database) => {
            const ids = getIdChoices(database).includes(config.ids) ? config.ids : initial.ids
            change({ database, ids })
          }}
        />
        {config.app === "existing" && config.database !== "MongoDB" && (
          <fieldset>
            <legend className="sr-only">Tables</legend>
            <Checkbox checked={config.plural} onChange={(plural) => change({ plural })}>
              Plural table names
            </Checkbox>
          </fieldset>
        )}
        <fieldset aria-describedby={methodMissing ? "methods-error" : undefined}>
          <legend>Sign-in methods</legend>
          {keys(methods).map((name) => (
            <Checkbox
              key={name}
              checked={config[name]}
              onChange={(checked) => {
                const login =
                  name === "password" && checked && config.phone
                    ? config.email
                      ? "both"
                      : "phone"
                    : config.login

                change({ login, [name]: checked })
              }}
            >
              {methods[name]}
            </Checkbox>
          ))}
          {methodMissing && (
            <p id="methods-error" className="error" role="alert">
              Choose a code, a password or a provider for the first sign-in.
              {config.passkey && " People add a passkey once they have an account."}
            </p>
          )}
        </fieldset>
        {config.password && (
          <Select
            label="Password reset via"
            value={config.login}
            options={entries(resetChannels)}
            onChange={(login) => change({ login })}
          />
        )}
        <fieldset>
          <legend>Account settings</legend>
          <Checkbox checked={config.username} onChange={(username) => change({ username })}>
            Usernames
          </Checkbox>
          <Checkbox
            checked={config.allowSignup}
            onChange={(allowSignup) => change({ allowSignup })}
          >
            Allow sign-up
          </Checkbox>
          {config.password && (
            <Checkbox checked={config.twoFactor} onChange={(twoFactor) => change({ twoFactor })}>
              Two-step verification
            </Checkbox>
          )}
          {config.passkey && (
            <Checkbox
              checked={config.allowPasskeyOnly}
              onChange={(allowPasskeyOnly) => change({ allowPasskeyOnly })}
            >
              Passkey-only accounts
            </Checkbox>
          )}
          {(config.google || config.github) && (
            <Checkbox
              checked={config.automaticLinking}
              onChange={(automaticLinking) => change({ automaticLinking })}
            >
              Connect accounts by email
            </Checkbox>
          )}
          <Checkbox
            checked={config.applicationActions}
            onChange={(applicationActions) => change({ applicationActions })}
          >
            Confirm your own actions
          </Checkbox>
          <Checkbox
            checked={config.accountSwitching}
            onChange={(accountSwitching) => change({ accountSwitching })}
          >
            Account switching
          </Checkbox>
        </fieldset>
        {config.password && config.twoFactor && (
          <fieldset aria-describedby={secondStepMissing ? "second-step-error" : undefined}>
            <legend>Second step</legend>
            {keys(twoFactorMethods)
              .filter((name) => name === "totp" || contacts[name])
              .map((name) => (
                <Checkbox
                  key={name}
                  checked={config.twoFactorMethods[name]}
                  onChange={(checked) =>
                    change({ twoFactorMethods: { ...config.twoFactorMethods, [name]: checked } })
                  }
                >
                  {twoFactorMethods[name]}
                </Checkbox>
              ))}
            {secondStepMissing && (
              <p id="second-step-error" className="error" role="alert">
                Choose at least one, or turn off two-step verification.
              </p>
            )}
          </fieldset>
        )}
        <Select
          label="Stay signed in for"
          value={config.session}
          options={list(keys(sessionLengths))}
          onChange={(session) => change({ session })}
        />
        <Select
          label="IDs"
          value={config.ids}
          options={list(getIdChoices(config.database))}
          onChange={(ids) => change({ ids })}
        />
        <button
          type="button"
          className="quiet"
          onClick={() => {
            setConfig(initial)
            setFile(firstFile)
          }}
        >
          <ArrowRotateLeft width={14} height={14} />
          Reset
        </button>
        {valid && (
          <a className="to-files" href="#copy-the-files">
            View {keys(files).length} files <ArrowDown width={14} height={14} />
          </a>
        )}
      </aside>
      <div>
        {/* Short, because this is read out after every change. */}
        <p className="sr-only" role="status">
          {valid
            ? `${keys(files).length} files for ${chosen.map((name) => methods[name]).join(", ")} on ${config.database}`
            : ""}
        </p>
        {valid ? (
          <>
            {steps.map(({ id, title, text, commands, list: items }, i) => (
              <section key={id} aria-labelledby={id === "files" ? "copy-the-files" : "step-" + id}>
                <h2 id={id === "files" ? "copy-the-files" : "step-" + id}>
                  {i + 1}. {title}
                </h2>
                {text.map((paragraph) => (
                  <p key={paragraph}>
                    <Text>{paragraph}</Text>
                  </p>
                ))}
                {id === "files" && <Files setup={setup} selected={file} onSelect={setFile} />}
                {id === "environment" && (
                  <div className="command">
                    <Code code={files[".env"]} title=".env" />
                    <p>
                      <Text>{setup.fileInfo[".env"].note}</Text>
                    </p>
                  </div>
                )}
                {commands.map(({ title: name, code, note }) => (
                  <div key={name} className="command">
                    <Code code={code} title={name} />
                    {note && (
                      <p>
                        <Text>{note}</Text>
                      </p>
                    )}
                  </div>
                ))}
                {items &&
                  (id === "sign-in" ? (
                    <ol>
                      {items.map((item) => (
                        <li key={item}>
                          <Text>{item}</Text>
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <ul>
                      {items.map((item) => (
                        <li key={item}>
                          <Text>{item}</Text>
                        </li>
                      ))}
                    </ul>
                  ))}
                {id === "database" && (
                  <p>
                    More in the{" "}
                    <Link {...docsLink("database")} hash={databaseSection}>
                      database guide
                    </Link>
                    .
                  </p>
                )}
              </section>
            ))}
            {notes.length > 0 && (
              <section aria-labelledby="your-choices">
                <h2 id="your-choices">About your choices</h2>
                <ul>
                  {notes.map((note) => (
                    <li key={note}>
                      <Text>{note}</Text>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section aria-labelledby="your-screens">
              <h2 id="your-screens">Build your own screens</h2>
              <p>
                The pages above are only a start. These guides have every step and error, for what
                you chose.
              </p>
              <ul>
                {guides.map(({ key, path }) => (
                  <li key={key}>
                    <Link {...docsLink(key)} search={path === undefined ? {} : { path }}>
                      {flows[key].title}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          </>
        ) : (
          <p>Your files and steps are here as soon as your choices fit together.</p>
        )}
      </div>
    </div>
  )
}
