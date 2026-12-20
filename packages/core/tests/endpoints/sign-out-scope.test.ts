import { describe, expect, it } from "vitest"
import { createTestServer } from "../helpers/create-test-server"
import { signInAgain, signInWithCode } from "../helpers/flows"
import { action, errorCodeOf, sessionIdOf } from "../helpers/request"

describe("sign-out scope", () => {
  it.each([
    ["global"],
    ["Global"],
    ["everywhere"],
    [""],
    [1],
    [true],
    [null],
    [["global"]]
  ])("refuses a scope of %j on sign_out and revokes nothing", async (scope) => {
    const server = await createTestServer()
    const first = await signInWithCode(server)
    const second = await signInAgain(server, "ada@example.com")

    const response = await server.auth.handler(
      action(
        "sign_out",
        { scope },
        { token: first.token, headers: { "x-auth-transport": "bearer" } }
      )
    )

    expect(response.status).toBe(400)
    expect(await errorCodeOf(response)).toBe("invalid_field")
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
