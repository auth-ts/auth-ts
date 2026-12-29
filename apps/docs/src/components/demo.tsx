import { useState } from "react"
import { ArrowRight, Check, Envelope, ArrowRotateLeft, Smartphone } from "@gravity-ui/icons"
import { createAuthClient } from "@auth-ts/auth/client"
import { Code } from "./code"

const sessionId = "p6t2n8c5z4r7b3w9"
const requestId = "h4k9d2m7x5q8v3j6"

export function Demo() {
  const [sms, channel] = useState(false)
  const [step, go] = useState(0)
  const [value, change] = useState("")
  const [error, report] = useState("")
  const [trace, show] = useState("")
  const target = sms ? "+14155550123" : "ada@example.com"
  const pin = sms ? "426193" : "NK4T82VW"
  const start = sms ? "start_phone_code_signin" : "start_email_code_signin"
  const verify = sms ? "verify_phone_code_signin_phone_code" : "verify_email_code_signin_email_code"
  const action = step === 0 ? start : step === 1 ? verify : "sign_out"

  const input =
    step === 0 ? (sms ? "phoneNumber" : "emailAddress") : sms ? "phoneCode" : "emailCode"

  const idKey = sms ? "phoneCodeSigninSessionId" : "emailCodeSigninSessionId"

  const call =
    "await authClient.sendAction(" +
    (step === 2
      ? '"sign_out")'
      : '\n  "' +
        action +
        '",\n  { ' +
        (step === 1 ? idKey + ", " : "") +
        input +
        ': "' +
        (step === 0 ? target : value || pin) +
        '" }\n)')

  function reset(phone: boolean) {
    channel(phone)
    go(0)
    change("")
    report("")
    show("")
  }

  async function run() {
    // The real client serializes requests. Nothing leaves the page.
    const client = createAuthClient({
      fetch: async (_, init) => {
        if (typeof init.body !== "string") throw Error("Expected JSON")
        const payload = JSON.parse(init.body)
        const ok = step !== 1 || payload.values[input] === pin

        const response = ok
          ? { ok, requestId, values: step === 0 ? { [idKey]: sessionId } : {} }
          : { ok, requestId, errorCode: sms ? "incorrect_phone_code" : "incorrect_email_code" }

        show(JSON.stringify({ request: payload, response }, null, 2))
        return Response.json(response)
      }
    })

    const result =
      step === 0
        ? sms
          ? await client.sendAction("start_phone_code_signin", { phoneNumber: target })
          : await client.sendAction("start_email_code_signin", { emailAddress: target })
        : step === 1
          ? sms
            ? await client.sendAction("verify_phone_code_signin_phone_code", {
                phoneCodeSigninSessionId: sessionId,
                phoneCode: value
              })
            : await client.sendAction("verify_email_code_signin_email_code", {
                emailCodeSigninSessionId: sessionId,
                emailCode: value
              })
          : await client.sendAction("sign_out")

    if (!result.ok) {
      report("Incorrect code. Use the demo code above.")
      return
    }

    report("")
    change("")
    go((step + 1) % 3)
  }

  const Icon = step === 2 ? Check : sms ? Smartphone : Envelope
  return (
    <div className="showcase">
      <div className="demo">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void run()
          }}
        >
          <div className="demo-head">
            <div className="demo-icon">
              <Icon width={22} height={22} />
            </div>
            {step === 0 ? (
              <div className="choices">
                <button type="button" aria-pressed={!sms} onClick={() => reset(false)}>
                  Email
                </button>
                <button type="button" aria-pressed={sms} onClick={() => reset(true)}>
                  SMS
                </button>
              </div>
            ) : (
              <button className="quiet" type="button" onClick={() => reset(sms)}>
                <ArrowRotateLeft width={14} height={14} />
                Restart
              </button>
            )}
          </div>
          <div aria-live="polite">
            <h2>{["Sign in", "Enter your code", "You’re signed in"][step]}</h2>
            {step === 0 ? (
              <p>Try a {sms ? "text message" : "passwordless email"} sign-in.</p>
            ) : step === 1 ? (
              <p>
                Demo code{" "}
                <button className="fill" type="button" onClick={() => change(pin)}>
                  {pin} · Fill in
                </button>
              </p>
            ) : (
              <p>{target} · Demo session</p>
            )}
          </div>
          {step === 0 ? (
            <div className="demo-target">{target}</div>
          ) : step === 1 ? (
            <input
              autoFocus
              key="pin"
              placeholder={sms ? "6-digit code" : "8-character code"}
              aria-label="Demo code"
              autoComplete="off"
              value={value}
              maxLength={pin.length}
              onChange={(e) => change(e.target.value.replace(/[^a-z0-9]/gi, "").toUpperCase())}
            />
          ) : null}
          {error && (
            <div className="demo-error" role="alert">
              {error}
            </div>
          )}
          <button className="primary" type="submit">
            {["Send demo code", "Verify code", "Sign out"][step]}
            <ArrowRight width={15} height={15} />
          </button>
        </form>
        <div className="demo-code">
          <Code code={call} />
          {trace && (
            <details>
              <summary>Last request and response</summary>
              <Code code={trace} />
            </details>
          )}
        </div>
      </div>
      <small>Interactive demo · No messages sent</small>
    </div>
  )
}
