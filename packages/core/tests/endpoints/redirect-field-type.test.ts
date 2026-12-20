import { describe, expect, it } from "vitest"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode, startConnection } from "../helpers/flows"
import { readSetCookies, request, STATE_COOKIE } from "../helpers/request"

const OAUTH_OPTIONS = {
  baseURL: "https://app.example.com",
  providers: {
    github: { clientId: "client-id", clientSecret: "client-secret" }
  }
}

const NOT_STRINGS: Array<[unknown]> = [[1], [true], [{}], [["/todos"]], [null]]

describe("redirect field type", () => {
  for (const field of ["redirect", "errorRedirect"]) {
    it.each(NOT_STRINGS)(
      `refuses a ${field} of %j on provider sign-in`,
      async (value) => {
        const { auth } = await createTestServer(OAUTH_OPTIONS)

        const response = await auth.handler(
          request("POST", "/api/auth/sign-in/provider/github", {
            body: { [field]: value }
          })
        )

        expect(response.status).toBe(400)
        expect(((await response.json()) as { code: string }).code).toBe(
          "invalidField"
        )
        expect(readSetCookies(response).get(STATE_COOKIE)).toBeUndefined()
      }
    )

    it.each(NOT_STRINGS)(
      `refuses a ${field} of %j on identity connect`,
      async (value) => {
        const server = await createTestServer(OAUTH_OPTIONS)
        const { token } = await signInWithCode(server)
        await startConnection(server, token)

        const response = await server.auth.handler(
          request("POST", "/api/auth/identities/connect/github", {
            token,
            body: { [field]: value }
          })
        )

        expect(response.status).toBe(400)
        expect(((await response.json()) as { code: string }).code).toBe(
          "invalidField"
        )
      }
    )
  }
})
