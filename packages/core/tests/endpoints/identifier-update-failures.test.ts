import { describe, expect, it, vi } from "vitest"
import type { MemoryDatabase } from "../../src/lib/memory-database"
import type { CapturedCode } from "../helpers/create-test-internals"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode, startVerifiedAction } from "../helpers/flows"
import { request } from "../helpers/request"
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
    route: "update-email",
    set: "set-new-email-address",
    kind: "emailAddress",
    field: "newEmailAddress",
    value: "ada@lovelace.example",
    steps: {
      "clearing codes sent to the old address": clearsCodes,
      "ending sign-ins to the old address": endsFlows("email_code_signin"),
      "ending password resets": endsFlows("password_reset")
    }
  },
  {
    route: "update-phone",
    set: "set-new-phone-number",
    kind: "phoneNumber",
    field: "newPhoneNumber",
    value: "+15550100100",
    steps: {
      "clearing codes sent to the old number": clearsCodes,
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
    const call = (path: string, body?: Record<string, unknown>) =>
      server.auth.handler(
        request("POST", `/api/auth/user/${spec.route}/${path}`, { token, body })
      )
    const lastCode = () =>
      required(
        spec.kind === "emailAddress" ? server.sentCodes.at(-1) : texts.at(-1),
        "code"
      ).code
    const stored = () =>
      server.db.users().find((row) => row.id === user.id)?.[spec.kind]
    await startVerifiedAction(server, token, `/user/${spec.route}/start`)
    expect((await call(spec.set, { [spec.field]: spec.value })).status).toBe(
      204
    )

    return { server, token, call, lastCode, stored }
  }

  function failOnce(db: MemoryDatabase, steps: Step[]) {
    const pending = [...steps]
    for (const method of ["update", "delete"] as const) {
      const original = db[method].bind(db)
      vi.spyOn(db, method).mockImplementation(async (query: Query) => {
        const next = pending[0]
        if (next?.method === method && next.matches(query)) {
          pending.shift()
          throw new Error("connection reset")
        }
        return original(query as never)
      })
    }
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

  it.each(steps)("%s: a resent code completes it", async (_, step) => {
    const { server, call, lastCode, stored } = await settled()
    const before = stored()
    failOnce(server.db, [step])

    expect((await call("verify", { code: lastCode() })).status).toBe(500)
    expect(stored()).toBe(before)
    expect((await call("send-code")).status).toBe(204)
    expect((await call("verify", { code: lastCode() })).status).toBe(200)
    expect(stored()).toBe(spec.value)
    expect(server.db.rows("verifications")).toEqual([])
  })

  it.each(steps)("%s: the same code completes it", async (_, step) => {
    const { server, call, lastCode, stored } = await settled()
    const code = lastCode()
    failOnce(server.db, [step])

    expect((await call("verify", { code })).status).toBe(500)
    expect((await call("verify", { code })).status).toBe(200)
    expect(stored()).toBe(spec.value)
  })

  it.each(steps)("%s: it can be cancelled and restarted", async (_, step) => {
    const { server, token, call, lastCode, stored } = await settled()
    const before = stored()
    failOnce(server.db, [step])

    expect((await call("verify", { code: lastCode() })).status).toBe(500)
    expect((await call("cancel")).status).toBe(204)
    expect(stored()).toBe(before)
    await startVerifiedAction(server, token, `/user/${spec.route}/start`)
    expect((await call(spec.set, { [spec.field]: spec.value })).status).toBe(
      204
    )
    expect((await call("verify", { code: lastCode() })).status).toBe(200)
    expect(stored()).toBe(spec.value)
  })

  it("can be cancelled when putting the flow back fails too", async () => {
    const { server, token, call, lastCode, stored } = await settled()
    const before = stored()
    failOnce(server.db, [
      writesUser,
      {
        method: "update",
        matches: (query) =>
          query.table === "verifications" &&
          "identityVerified" in (query.values ?? {})
      }
    ])

    expect((await call("verify", { code: lastCode() })).status).toBe(500)
    expect((await call("verify", { code: lastCode() })).status).toBe(403)
    expect((await call("cancel")).status).toBe(204)
    expect(stored()).toBe(before)
    expect(server.db.rows("verifications")).toEqual([])
    await startVerifiedAction(server, token, `/user/${spec.route}/start`)
    await call(spec.set, { [spec.field]: spec.value })
    expect((await call("verify", { code: lastCode() })).status).toBe(200)
    expect(stored()).toBe(spec.value)
  })
})
