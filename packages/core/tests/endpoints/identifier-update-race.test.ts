import { describe, expect, it, vi } from "vitest"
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

  const winsFirst = (server: Awaited<ReturnType<typeof settled>>["server"]) => {
    const update = server.db.update.bind(server.db)
    const spy = vi
      .spyOn(server.db, "update")
      .mockImplementation(async (query) => {
        if (query.table === "users" && spec.kind in query.values) {
          spy.mockRestore()
          await insertUser(server.db, { [spec.kind]: spec.value })
        }
        return update(query)
      })
  }

  it("keeps the flow, so the same code completes it once the value is free", async () => {
    const { server, user, call, code } = await settled()
    winsFirst(server)

    const lost = await call("verify", { code })

    expect(lost.status).toBe(409)
    expect(((await lost.json()) as { code: string }).code).toBe(spec.taken)
    expect(server.db.rows("verifications")).toHaveLength(1)

    await server.db.delete({
      table: "users",
      where: { [spec.kind]: { eq: spec.value } }
    })
    const retried = await call("verify", { code })

    expect(retried.status).toBe(200)
    expect(
      server.db.users().find((row) => row.id === user.id)?.[spec.kind]
    ).toBe(spec.value)
    expect(server.db.rows("verifications")).toEqual([])
  })

  it("keeps the flow, so it can be cancelled", async () => {
    const { server, call, code } = await settled()
    winsFirst(server)
    expect((await call("verify", { code })).status).toBe(409)

    expect((await call("cancel")).status).toBe(204)
    expect(server.db.rows("verifications")).toEqual([])
  })

  it("keeps the flow when the write fails for another reason", async () => {
    const { server, user, call, code } = await settled()
    const update = server.db.update.bind(server.db)
    const spy = vi
      .spyOn(server.db, "update")
      .mockImplementation(async (query) => {
        if (query.table === "users" && spec.kind in query.values) {
          spy.mockRestore()
          throw new Error("connection reset")
        }
        return update(query)
      })

    expect((await call("verify", { code })).status).toBe(500)
    expect((await call("verify", { code })).status).toBe(200)
    expect(
      server.db.users().find((row) => row.id === user.id)?.[spec.kind]
    ).toBe(spec.value)
  })
})
