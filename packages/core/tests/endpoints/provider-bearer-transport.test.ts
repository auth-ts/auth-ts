import { describe, expect, it } from "vitest"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode } from "../helpers/flows"
import { action, errorCodeOf } from "../helpers/request"

const OAUTH_OPTIONS = {
  baseURL: "https://app.example.com",
  providers: {
    github: { clientId: "client-id", clientSecret: "client-secret" }
  }
}

const bearer = { "x-auth-transport": "bearer" }

describe("provider flows under bearer transport", () => {
  it("refuses provider sign-in, which needs the state cookie", async () => {
    const { auth } = await createTestServer(OAUTH_OPTIONS)

    const response = await auth.handler(
      action(
        "start_provider_signin",
        { provider: "github" },
        { headers: bearer }
      )
    )

    expect(response.status).toBe(400)
    expect(await errorCodeOf(response)).toBe("invalid_field")
  })

  it("refuses provider connect, which needs the state cookie", async () => {
    const server = await createTestServer(OAUTH_OPTIONS)
    const { token } = await signInWithCode(server)

    const response = await server.auth.handler(
      action(
        "start_provider_connection_provider_signin",
        { provider: "github" },
        { token, headers: bearer }
      )
    )

    expect(response.status).toBe(400)
    expect(await errorCodeOf(response)).toBe("invalid_field")
  })

  it("refuses an in-process start that asks for bearer transport", async () => {
    const { auth } = await createTestServer(OAUTH_OPTIONS)

    await expect(
      auth.signInWithProvider({
        provider: "github",
        headers: new Headers(bearer)
      })
    ).rejects.toMatchObject({ errorCode: "invalid_field" })
  })
})
