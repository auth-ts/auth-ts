import { expect } from "vitest"
import type { AuthUser } from "../../src/core/auth-database"
import type { TestServer } from "./create-test-server"
import { mintToken, readRefreshCookie, request } from "./request"
import { required } from "./required"

/** Signs in through the code flow. */
export async function signInWithCode(
  server: TestServer,
  emailAddress = "ada@example.com"
) {
  await server.auth.handler(
    request("POST", "/api/auth/sign-in/send-code", { body: { emailAddress } })
  )
  const response = await server.auth.handler(
    request("POST", "/api/auth/sign-in/code", {
      body: { code: required(server.sentCodes.at(-1), "sent code").code }
    })
  )
  const body = (await response.json()) as { user: AuthUser; token: string }

  return {
    response,
    user: body.user,
    token: body.token,
    refreshToken: required(readRefreshCookie(response), "refresh cookie").value
  }
}

/** Another device signed in to the account. */
export async function signInAgain(server: TestServer, emailAddress: string) {
  const { refreshToken, user } = await signInWithCode(server, emailAddress)

  return {
    user,
    refreshToken,
    token: await mintToken(server.auth, refreshToken, user.id)
  }
}

/** Starts an action and verifies identity. */
export async function startVerifiedAction(
  server: TestServer,
  token: string,
  startPath: string
) {
  const started = await server.auth.handler(
    request("POST", `/api/auth${startPath}`, { token })
  )
  expect(started.status, `start ${startPath}`).toBe(200)
  await server.auth.handler(
    request("POST", "/api/auth/user/verify/send-code", { token })
  )
  const verified = await server.auth.handler(
    request("POST", "/api/auth/user/verify", {
      token,
      body: { code: required(server.sentCodes.at(-1), "identity code").code }
    })
  )
  expect(verified.status, "verify identity").toBe(200)

  return verified
}
