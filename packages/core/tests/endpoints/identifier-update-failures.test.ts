import { describe, expect, it } from "vitest"
import type { MemoryDatabase } from "../../src/lib/memory-database"
import { beforeWrite } from "../helpers/before-write"
import type { CapturedCode } from "../helpers/create-test-internals"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode, startVerifiedAction } from "../helpers/flows"
import { action } from "../helpers/request"
import { required } from "../helpers/required"

type Query = { table: string; where: object; values?: object }
type Step = { method: "update" | "delete"; matches: (query: Query) => boolean }

const where = (query: Query) => query.where as Record<string, unknown>
const clearsCodes: Step = {
  method: "update",
  matches: (query) =>
    query.table === "verifications" && "userId" in where(query)
}
const endsFlows = (action: string): Step => ({
  method: "delete",
  matches: (query) =>
    query.table === "verifications" &&
    (where(query).verifyingAction as { eq?: string } | undefined)?.eq === action
})

describe.each([
  {
    route: "email_address_update",
    set: "set_email_address_update_new_email_address",
    verify: "verify_email_address_update_new_email_address_verification_code",
    kind: "email",
    field: "newEmail",
    value: "ada@lovelace.example",
    steps: {
      "clearing codes sent to the old address": clearsCodes,
      "ending sign-ins to the old address": endsFlows("email_code_signin"),
      "ending password resets": endsFlows("password_reset")
    }
  },
  {
    route: "phone_number_update",
    set: "set_phone_number_update_new_phone_number",
    verify: "verify_phone_number_update_new_phone_number_verification_code",
    kind: "phoneNumber",
    field: "newPhoneNumber",
    value: "+15550100100",
    steps: {
      "ending sign-ins to the old number": endsFlows("phone_code_signin")
    }
  }
] as const)("$route when the database fails once", (spec) => {
  async function settled() {
    const texts: CapturedCode[] = []
    const server = await createTestServer({
      sms: {
        sendCode: ({ phoneNumber, code }) =>
          void texts.push({
            channel: "sms",
            destination: phoneNumber,
            code,
            locale: "en",
            purpose: "phoneChange",
            headers: new Headers()
          })
      }
    })
    const { token, user } = await signInWithCode(server)
    const call = (name: string, values?: Record<string, unknown>) =>
      server.auth.handler(action(name, values, { token }))
    const lastCode = () =>
      required(
        spec.kind === "email" ? server.sentCodes.at(-1) : texts.at(-1),
        "code"
      ).code
    const stored = () =>
      server.db.users().find((row) => row.id === user.id)?.[spec.kind]
    await startVerifiedAction(server, token, `start_${spec.route}`)
    expect((await call(spec.set, { [spec.field]: spec.value })).status).toBe(
      200
    )

    return { server, token, call, lastCode, stored }
  }

  function failOnce(db: MemoryDatabase, steps: Step[]) {
    const pending = [...steps]
    beforeWrite(db, (write) => {
      const [method, query] = Object.entries(write)[0] as [string, Query]
      const next = pending[0]
      if (next?.method === method && next.matches(query)) {
        pending.shift()
        throw new Error("connection reset")
      }
    })
  }

  const writesUser: Step = {
    method: "update",
    matches: (query) =>
      query.table === "users" && spec.kind in (query.values ?? {})
  }
  const steps = Object.entries({
    ...spec.steps,
    "writing the user": writesUser
  })

  it.each(steps)("%s: it can be cancelled and restarted", async (_, step) => {
    const { server, token, call, lastCode, stored } = await settled()
    const before = stored()
    failOnce(server.db, [step])

    expect((await call(spec.verify, { code: lastCode() })).status).toBe(500)
    expect((await call(`cancel_${spec.route}`)).status).toBe(200)
    expect(stored()).toBe(before)
    await startVerifiedAction(server, token, `start_${spec.route}`)
    expect((await call(spec.set, { [spec.field]: spec.value })).status).toBe(
      200
    )
    expect((await call(spec.verify, { code: lastCode() })).status).toBe(200)
    expect(stored()).toBe(spec.value)
  })
})
