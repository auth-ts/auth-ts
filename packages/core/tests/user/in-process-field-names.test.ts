import { expect, it } from "vitest"
import type { AdditionalFieldsSchema } from "../../src/core/auth-database"
import { AuthConfigError } from "../../src/http/auth-config-error"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode } from "../helpers/flows"
import { request } from "../helpers/request"

it.each(["requestURL", "headers", "token"])(
  "refuses %s as an additional field when the config is built",
  async (field) => {
    const build = createTestServer({
      user: {
        additionalFields: { [field]: "string" } as AdditionalFieldsSchema
      }
    })

    await expect(build).rejects.toThrow(AuthConfigError)
    await expect(build).rejects.toThrow(/core owns that field/)
  }
)

it("refuses requestURL in an HTTP profile update instead of dropping it", async () => {
  const server = await createTestServer()
  const { token } = await signInWithCode(server)

  const response = await server.auth.handler(
    request("POST", "/api/auth/user", {
      token,
      body: { name: "Ada", requestURL: "https://example.com/profile" }
    })
  )

  expect(response.status).toBe(400)
  expect(server.db.users()[0]?.name).not.toBe("Ada")
})
