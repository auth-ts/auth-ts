import { describe, expect, it } from "vitest"
import type { AuthWrite } from "../../src/core/auth-database"
import { beforeWrite } from "../helpers/before-write"
import type { CapturedCode } from "../helpers/create-test-internals"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode, startVerifiedAction } from "../helpers/flows"
import { action, errorCodeOf } from "../helpers/request"
import { required } from "../helpers/required"
import { insertUser } from "../helpers/rows"

const OLD = "ada@example.com"

describe.each([
  {
    flow: "email_address_update",
    set: "set_email_address_update_new_email_address",
    verify: "verify_email_address_update_new_email_address_verification_code",
    kind: "email",
    field: "newEmail",
    value: "ada@lovelace.example",
    taken: "email_address_already_used"
  },
  {
    flow: "phone_number_update",
    set: "set_phone_number_update_new_phone_number",
    verify: "verify_phone_number_update_new_phone_number_verification_code",
    kind: "phoneNumber",
    field: "newPhoneNumber",
    value: "+15550100100",
    taken: "phone_number_taken"
  }
] as const)("$flow losing the race for the new value", (spec) => {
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
    const call = (name: string, values?: Record<string, unknown>) =>
      server.auth.handler(action(name, values, { token }))
    await startVerifiedAction(server, token, `start_${spec.flow}`)
    await call(spec.set, { [spec.field]: spec.value })
    const code = required(
      spec.kind === "email" ? server.sentCodes.at(-1) : texts.at(-1),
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

    const lost = await call(spec.verify, { code })

    expect(lost.status).toBe(409)
    expect(await errorCodeOf(lost)).toBe(spec.taken)
    expect((await call(`cancel_${spec.flow}`)).status).toBe(200)
    expect(server.db.rows("verifications")).toEqual([])
  })
})
