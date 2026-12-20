import { describe, expect, it } from "vitest"
import type { AuthWrite } from "../../src/core/auth-database"
import { beforeWrite } from "../helpers/before-write"
import type { CapturedCode } from "../helpers/create-test-internals"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode, startVerifiedAction } from "../helpers/flows"
import { request } from "../helpers/request"
import { required } from "../helpers/required"
import { insertUser } from "../helpers/rows"

const OLD = "ada@example.com"

describe.each([
  {
    route: "update-email",
    set: "set-new-email-address",
    kind: "emailAddress",
    field: "newEmailAddress",
    value: "ada@lovelace.example",
    taken: "emailTaken"
  },
  {
    route: "update-phone",
    set: "set-new-phone-number",
    kind: "phoneNumber",
    field: "newPhoneNumber",
    value: "+15550100100",
    taken: "phoneNumberTaken"
  }
] as const)("$route losing the race for the new value", (spec) => {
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
    const { token, user } = await signInWithCode(server, OLD)
    const call = (path: string, body?: Record<string, unknown>) =>
      server.auth.handler(
        request("POST", `/api/auth/user/${spec.route}/${path}`, { token, body })
      )
    await startVerifiedAction(server, token, `/user/${spec.route}/start`)
    await call(spec.set, { [spec.field]: spec.value })
    const code = required(
      spec.kind === "emailAddress" ? server.sentCodes.at(-1) : texts.at(-1),
      "code"
    ).code

    return { server, user, call, code }
  }

  const movesUser = (write: AuthWrite) =>
    "update" in write &&
    write.update.table === "users" &&
    spec.kind in write.update.values

  const winsFirst = (server: Awaited<ReturnType<typeof settled>>["server"]) => {
    const restore = beforeWrite(server.db, async (write) => {
      if (movesUser(write)) {
        restore()
        await insertUser(server.db, { [spec.kind]: spec.value })
      }
    })
  }

  it("answers taken, and the update can be cancelled", async () => {
    const { server, call, code } = await settled()
    winsFirst(server)

    const lost = await call("verify", { code })

    expect(lost.status).toBe(409)
    expect(((await lost.json()) as { code: string }).code).toBe(spec.taken)
    expect((await call("cancel")).status).toBe(204)
    expect(server.db.rows("verifications")).toEqual([])
  })
})
