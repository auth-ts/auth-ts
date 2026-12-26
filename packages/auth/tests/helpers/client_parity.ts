import { expect } from "vitest"
import type { ActionName } from "../../src/client"
import type { Auth } from "../../src/index"
import { actions } from "./actions"
import { type Browser, origin } from "./app"
import { DocumentDatabase } from "./document_database"
import { createProviderServer } from "./provider"
import { createParityAuths } from "./typed_parity"

interface Call {
  action: ActionName
  values: Record<string, unknown>
}

const identifiers = [
  { emailAddress: "user@example.com" },
  { phoneNumber: "+14155550123" },
  { username: "ada" }
]

// These take any identifier that the app is set up for.
const identifierActions: ActionName[] = ["start_signup", "sign_in", "start_password_reset"]

// Valid values for every action.
async function getCalls(): Promise<Call[]> {
  const calls: Call[] = []

  const browser = {
    cookies: new Map(),
    run: async (action: ActionName, values: Call["values"]) => {
      calls.push({ action, values })
      return "ok"
    }
  } as unknown as Browser

  for (const { run } of actions) {
    await run(browser)
  }

  return calls.flatMap(({ action, values: { emailAddress, ...values } }) => {
    if (identifierActions.includes(action)) {
      return identifiers.map((identifier) => ({ action, values: { ...values, ...identifier } }))
    }

    return [{ action, values: emailAddress === undefined ? values : { ...values, emailAddress } }]
  })
}

// The endpoint answers 400 when an action is turned off, or when it can't use the identifier.
async function isAcceptedBy(auth: Auth, call: Call): Promise<boolean> {
  const { status } = await auth.handleRequest({
    request: new Request(`${origin}/api/auth/action`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" },
      body: JSON.stringify(call)
    })
  })

  expect([200, 400], call.action).toContain(status)
  return status === 200
}

/** The calls to add to typed_parity.ts, which only compile if the types agree with every server. */
export async function createParityCalls(): Promise<string> {
  const calls = await getCalls()
  const { config } = createProviderServer()

  // Conditional setups are different in each.
  const servers = [true, false].map((flag) =>
    createParityAuths(new DocumentDatabase(), config, flag)
  )

  const isAccepted = async (name: string, call: Call) =>
    (await Promise.all(servers.map((auths) => isAcceptedBy(auths[name]!, call)))).includes(true)

  const lines: string[] = []

  // Otherwise a value could be the reason for an error below, instead of the action.
  for (const call of calls) {
    const isUsernameSignup = call.action === "start_signup" && "username" in call.values
    expect(await isAccepted("everything", call), call.action).toBe(!isUsernameSignup)
  }

  for (const name of Object.keys(servers[0]!)) {
    lines.push(`export const ${name}Calls = async (): Promise<void> => {`)
    lines.push(`  const client = createAuthClient<Auths["${name}"]>()`)

    for (const call of calls) {
      if (!(await isAccepted(name, call))) {
        lines.push(`  // @ts-expect-error the server refuses ${call.action} with ${name}`)
      }

      lines.push(`  await client.sendAction("${call.action}", ${JSON.stringify(call.values)})`)
    }

    lines.push("}")
  }

  return lines.join("\n")
}
