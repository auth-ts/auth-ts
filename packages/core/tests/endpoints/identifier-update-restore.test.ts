import { describe, expect, it } from "vitest"
import { beforeWrite } from "../helpers/before-write"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode, startVerifiedAction } from "../helpers/flows"
import { request } from "../helpers/request"
import { required } from "../helpers/required"

const named = (name: string) =>
  Object.assign(new Error("database down"), { name })

describe("a failed email change whose restore also fails", () => {
  it("answers and logs the original error, and logs the restore failure", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server, "ada@example.com")
    await startVerifiedAction(server, token, "/user/update-email/start")
    const step = (path: string, body?: Record<string, unknown>) =>
      server.auth.handler(
        request("POST", `/api/auth/user/update-email/${path}`, { token, body })
      )
    await step("set-new-email-address", {
      newEmailAddress: "ada@lovelace.example"
    })
    const code = required(server.sentCodes.at(-1), "code").code
    beforeWrite(server.db, (write) => {
      if (!("update" in write)) return
      if (write.update.table === "users") throw named("UserWriteError")
      if (
        write.update.table === "verifications" &&
        write.update.values.identityVerified === true
      ) {
        throw named("RestoreError")
      }
    })

    const response = await step("verify", { code })

    expect(response.status).toBe(500)
    expect(
      server.logCalls.filter((call) => call.level === "error")
    ).toMatchObject([
      {
        message: expect.stringMatching(/ restore failed$/),
        data: { errorName: "RestoreError" }
      },
      { message: "requestError", data: { errorName: "UserWriteError" } }
    ])
  })
})
