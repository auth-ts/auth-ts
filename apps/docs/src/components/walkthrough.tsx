import { docsLink } from "~/lib/links"
import { Link, useSearch } from "@tanstack/react-router"
import { useEffect, useState } from "react"
import { ChevronRight, ArrowRight, ArrowUpRight, FileCode } from "@gravity-ui/icons"
import type { ActionName } from "@auth-ts/auth/client"
import actions from "../generated/actions.json"
import { stepLabels, flows, type Flow, type FlowKey } from "../lib/flows"
import { Code } from "./code"
import { messages } from "../lib/messages"

const actionLink = (name: string) => docsLink("reference/action/" + name)

function SourceFiles({ files }: { files: string[] }) {
  const [file, select] = useState(files[0])
  const [sources, set] = useState<Record<string, string>>({})
  const [failed, setFailed] = useState<string>()

  async function open(path: string) {
    select(path)
    setFailed(undefined)
    if (sources[path] !== undefined) return

    try {
      const response = await fetch("/examples/" + path.replaceAll("/", "-") + ".txt")
      if (!response.ok) throw Error()
      const source = await response.text()
      set((old) => ({ ...old, [path]: source }))
    } catch {
      setFailed(path)
    }
  }

  const source = sources[file]

  return (
    <details
      className="examples not-prose"
      onToggle={(e) => {
        if (e.currentTarget.open) void open(file)
      }}
    >
      <summary>
        <FileCode width={18} height={18} />
        Complete example pages <ChevronRight width={16} height={16} />
      </summary>
      <div>
        <p>
          From the TanStack Start example. Copy the route with its imports and styles from the
          linked project.
        </p>
        <select
          aria-label="Example source file"
          value={file}
          onChange={(e) => void open(e.target.value)}
        >
          {files.map((f) => (
            <option key={f} value={f}>
              {f}.tsx
            </option>
          ))}
        </select>
        {source !== undefined ? (
          <Code code={source} title={"src/routes/" + file + ".tsx"} />
        ) : failed === file ? (
          <p className="error" role="alert">
            This file didn’t load.{" "}
            <button type="button" onClick={() => void open(file)}>
              Try again
            </button>
          </p>
        ) : (
          <p role="status">Loading…</p>
        )}
        <a
          href={
            "https://github.com/auth-ts/auth-ts/blob/main/examples/tanstack-start-d1/src/routes/" +
            file +
            ".tsx"
          }
        >
          Open on GitHub <ArrowUpRight width={14} height={14} />
        </a>
      </div>
    </details>
  )
}

const samples: Record<string, string | boolean> = {
  username: "Ada_Lovelace",
  newUsername: "Ada_L",
  passkeyOnly: true,
  recoveryCode: "K7QWM3XPV9RTB2HNJ6DFY8GC",
  emailAddress: "ada@example.com",
  newEmailAddress: "ada@example.org",
  phoneNumber: "+14155550123",
  newPhoneNumber: "+14155550124",
  emailCode: "NK4T82VW",
  phoneCode: "426193",
  totp: "492039",
  verificationCode: "426193",
  password: "••••••••",
  newPassword: "••••••••",
  passkeyName: "Laptop",
  sessionId: "k3v9x2m7q4w8",
  allOtherDevices: true,
  forgetDevice: true,
  operationId: "0b1c9f5e-6d0a-4a53-9a0e-2f5d1c7b8e64",
  provider: "google",
  twoFactorMethod: "totp"
}

// A change and its identity check have an ID each, and so do a password reset and its second step.
function getSample(key: string): string | boolean {
  if (key === "identityVerificationSessionId") return "h7d3w9f2x5k8g4j6"
  if (key === "twoFactorVerificationSessionId") return "c9r4t7m2q8v3y5n6"
  return samples[key] ?? (key.endsWith("SessionId") ? "p6t2n8c5z4r7b3w9" : "example")
}

function Simulation({
  name,
  inputs,
  pending,
  phone,
  remove,
  provider,
  expected,
  startsSecondStep
}: {
  name: ActionName
  inputs: string[]
  pending: string
  phone: boolean
  remove: boolean
  provider: string
  expected: string
  startsSecondStep: boolean
}) {
  const [outcome, select] = useState(expected)
  const checkingName = name === "check_username_availability"
  const taken = checkingName && outcome === "taken"
  const error = taken ? "" : outcome
  const { outputs, errors } = actions[name]

  const values = Object.fromEntries(
    inputs.map((k) => [
      k,
      remove && k.startsWith("new")
        ? null
        : k === "verificationCode" && !phone
          ? // Codes for a new email address have 8 digits, and the ones for an account have letters too.
            "48201573"
          : k === "provider"
            ? provider
            : getSample(k)
    ])
  )

  const returned: Record<string, unknown> = {
    available: !taken,
    verifiedAction: pending,
    totpKey: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
    totpAlgorithm: "SHA1",
    totpKeyURI:
      "otpauth://totp/Example:ada%40example.com?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Example&algorithm=SHA1&digits=6&period=30",
    authorizationURL: "https://provider.example/authorize",
    webauthnCredentialIds: ["example"],
    recoveryCodes: ["K7QWM3XPV9RTB2HNJ6DFY8GC", "…"]
  }

  const requestId = "yx6zrs3p49jefkfnd7ef6gx86hnc6ztc"

  const response = error
    ? {
        ok: false,
        requestId,
        errorCode: error,
        ...(error === "two_factor_required" &&
          startsSecondStep && {
            twoFactorVerificationSessionId: getSample("twoFactorVerificationSessionId")
          })
      }
    : {
        ok: true,
        requestId,
        values: Object.fromEntries(
          outputs.map((output) => {
            const key = output.split(/\??:/)[0]
            return [key, returned[key] ?? getSample(key)]
          })
        )
      }

  return (
    <div className="simulation trace">
      <label>
        Simulated response
        <select value={outcome} onChange={(e) => select(e.target.value)}>
          <option value="">{checkingName ? "Available" : "Success"}</option>
          {checkingName && <option value="taken">Already taken</option>}
          {errors.map((code) => (
            <option key={code}>{code}</option>
          ))}
        </select>
      </label>
      {taken && (
        <p role="status">The check succeeded. Ask for a different username before saving.</p>
      )}
      {error && <p role="status">{messages[error as keyof typeof messages]}</p>}
      <Code
        title="Example exchange · no request sent"
        code={JSON.stringify({ request: { action: name, values }, response }, null, 2)}
      />
    </div>
  )
}

export function Walkthrough({ id }: { id: FlowKey }) {
  const flow: Flow = flows[id]
  const choices = Object.keys(flow.paths)
  const [branch, choose] = useState(choices[0])
  const [step, go] = useState(0)
  const [seen, mark] = useState(false)
  // A link can choose what fits someone's setup. The page was rendered before anyone followed it.
  const { path: linked } = useSearch({ strict: false })

  useEffect(() => {
    if (linked === undefined || !Object.hasOwn(flows[id].paths, linked)) return
    choose(linked)
    go(0)
    mark(false)
  }, [id, linked])

  const path = flow.paths[branch]
  const name = path[step]
  const data = actions[name]
  const phone = branch === "Phone" || id === "sign-up/phone"
  const identifier = flow.identifiers?.[branch] ?? (phone ? "phoneNumber" : "emailAddress")
  const { call, args } = data.calls.find((sample) => sample.id === identifier) || data.calls[0]
  const remove = identifier === "remove"

  const label = (action: ActionName) =>
    remove && action.startsWith("set_") ? "Remove it" : stepLabels[action]

  const pending =
    id === "account/verify"
      ? "account_deletion"
      : id === "account/application-actions"
        ? "application_action"
        : path[0].replace("start_", "").replace("sign_in", "signin")

  const jump = (i: number) => {
    go(i)
    mark(false)
  }

  return (
    <>
      <section className="walk not-prose" aria-label={flow.title}>
        {choices.length > 1 && (
          <div className="choices">
            {choices.map((b) => (
              <button
                key={b}
                aria-pressed={b === branch}
                onClick={() => {
                  choose(b)
                  jump(0)
                }}
              >
                {b}
              </button>
            ))}
          </div>
        )}
        <div className="steps">
          {path.map((a, i) => (
            <button
              key={a}
              aria-current={step === i ? "step" : undefined}
              title={a}
              onClick={() => jump(i)}
            >
              <b>{i + 1}</b>
              <span>{label(a)}</span>
            </button>
          ))}
        </div>
        <div className="detail" aria-live="polite">
          <Link className="act-link" {...actionLink(name)}>
            {name}
            <ArrowRight width={16} height={16} />
          </Link>
          <p>{data.description}</p>
          <Code code={"const result = " + call} />
          <p>
            <strong>Returns </strong>
            <code>
              {data.outputs.length
                ? data.outputs.join(", ")
                : "{ ok: true, requestId: string, values: {} }"}
            </code>
          </p>
          <details key={name}>
            <summary>Possible errors ({data.errors.length})</summary>
            {data.errors.map((e) => (
              <p key={e}>
                <code>{e}</code> {messages[e as keyof typeof messages]}
              </p>
            ))}
          </details>
          {seen && (
            <Simulation
              phone={phone || id === "account/phone"}
              remove={remove}
              provider={branch === "GitHub" ? "github" : "google"}
              name={name}
              inputs={args}
              pending={pending}
              startsSecondStep={data.startsSecondStep}
              expected={
                path[step + 1]?.includes("two_factor_verification") &&
                data.errors.includes("two_factor_required")
                  ? "two_factor_required"
                  : ""
              }
            />
          )}
          <div className="walk-actions">
            <button className="quiet" onClick={() => mark(!seen)}>
              {seen ? "Hide simulation" : "Simulate success"}
            </button>
            {path.length > 1 && (
              <button className="primary" onClick={() => jump((step + 1) % path.length)}>
                {step === path.length - 1 ? "Start over" : "Next · " + label(path[step + 1])}
              </button>
            )}
          </div>
        </div>
      </section>
      {flow.related && (
        <p>
          Related actions{" "}
          {flow.related.map((a, i) => (
            <span key={a}>
              {i > 0 ? ", " : ""}
              <Link {...actionLink(a)}>
                <code>{a}</code>
              </Link>
            </span>
          ))}
        </p>
      )}
      <SourceFiles files={flow.files} />
    </>
  )
}

export function ActionList() {
  const [query, search] = useState("")

  const selected = Object.entries(actions).filter(([key, a]) =>
    [key.replaceAll("_", " "), a.description]
      .join(" ")
      .toLowerCase()
      .includes(query.trim().replaceAll("_", " ").toLowerCase())
  )

  return (
    <div className="directory not-prose">
      <input
        type="search"
        aria-label="Filter actions"
        placeholder="Filter by action or purpose…"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <p aria-live="polite">{selected.length} matching actions</p>
      {selected.map(([key, data]) => (
        <Link key={key} {...actionLink(key)}>
          <strong>{key}</strong>
          <span>{data.description}</span>
        </Link>
      ))}
    </div>
  )
}
