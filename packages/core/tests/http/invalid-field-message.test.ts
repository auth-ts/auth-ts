import { describe, expect, it } from "vitest"
import { getErrorMessage } from "../../src/http/get-error-message"
import { createTestServer } from "../helpers/create-test-server"
import { action } from "../helpers/request"

describe("invalid_field", () => {
  it("carries the code's text in-process, whatever was wrong", async () => {
    const context = await createTestServer({
      user: { additionalFields: { plan: "string" } }
    })
    const invalidField = {
      errorCode: "invalid_field",
      message: getErrorMessage("invalid_field", undefined, undefined)
    }

    await expect(
      context.auth.sendSignInCode({
        email: "ada@example.com",
        phoneNumber: "+15550100199"
      })
    ).rejects.toMatchObject(invalidField)
    await expect(context.auth.sendSignInCode({})).rejects.toMatchObject(
      invalidField
    )
  })

  it("answers the code alone over HTTP", async () => {
    const context = await createTestServer()

    for (const values of [
      { email: "ada@example.com", plan: "enterprise" },
      { email: "ada@example.com", phoneNumber: "+15550100199" },
      []
    ]) {
      const response = await context.auth.handler(
        action("start_email_code_signin", values)
      )

      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({
        requestId: expect.any(String),
        errorCode: "invalid_field"
      })
    }
  })
})
