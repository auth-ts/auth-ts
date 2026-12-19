import { describe, expect, it } from "vitest"
import { createTestServer } from "../helpers/create-test-server"
import { signInAgain, signInWithCode } from "../helpers/flows"
import { request, sessionIdOf } from "../helpers/request"

describe("sign-out scope", () => {
  it.each([
    ["Global"],
    ["everywhere"],
    [""],
    [1],
    [true],
    [null],
    [["global"]]
  ])("refuses a scope of %j and revokes nothing", async (scope) => {
    const server = await createTestServer()
    const first = await signInWithCode(server)
    const second = await signInAgain(server, "ada@example.com")

    const response = await server.auth.handler(
      request("POST", "/api/auth/sign-out", {
        token: first.token,
        body: { scope },
        headers: { "x-auth-transport": "bearer" }
      })
    )

    expect(response.status).toBe(400)
    expect(((await response.json()) as { code: string }).code).toBe(
      "invalidField"
    )
    expect(
      server.db
        .sessions()
        .map(({ id }) => id)
        .sort()
    ).toEqual(
      [sessionIdOf(first.refreshToken), sessionIdOf(second.refreshToken)].sort()
    )
  })
})
