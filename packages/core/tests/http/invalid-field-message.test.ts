import { describe, expect, it } from "vitest"
import { getErrorMessage } from "../../src/http/get-error-message"
import { createTestServer } from "../helpers/create-test-server"
import { request } from "../helpers/request"

const invalidField = {
  code: "invalidField",
  message: getErrorMessage("invalidField", undefined, undefined)
}

describe("invalidField message", () => {
  it("is the code's text in-process, whatever was wrong", async () => {
    const context = await createTestServer({
      user: { additionalFields: { plan: "string" } }
    })

    await expect(
      context.auth.sendSignInCode({
        emailAddress: "ada@example.com",
        phoneNumber: "+15550100199"
      })
    ).rejects.toMatchObject(invalidField)
    await expect(context.auth.sendSignInCode({})).rejects.toMatchObject(
      invalidField
    )
    await expect(
      context.auth.signOut({ token: "x", scope: "Global" } as never)
    ).rejects.toMatchObject(invalidField)
  })

  it("is the code's text over HTTP", async () => {
    const context = await createTestServer()

    for (const body of [
      { emailAddress: "ada@example.com", plan: "enterprise" },
      { emailAddress: "ada@example.com", phoneNumber: "+15550100199" },
      []
    ]) {
      const response = await context.auth.handler(
        request("POST", "/api/auth/sign-in/send-code", { body })
      )

      expect(response.status).toBe(400)
      expect(await response.json()).toMatchObject(invalidField)
    }
  })
})
