import { expect } from "vitest"
import type { AuthUser } from "../../src/core/auth-database"
import type { TestServer } from "./create-test-server"
import {
  action,
  mintToken,
  readRefreshCookie,
  readSetCookies,
  valuesOf
} from "./request"
import { required } from "./required"

export async function signInWithCode(
  server: TestServer,
  email = "ada@example.com"
) {
  await server.auth.handler(action("start_email_code_signin", { email }))
  const response = await server.auth.handler(
    action("verify_email_code_signin_email_code", {
      code: required(server.sentCodes.at(-1), "sent code").code
    })
  )
  const values = await valuesOf<{ user: AuthUser; token: string }>(response)

  return {
    response,
    user: values.user,
    token: values.token,
    refreshToken: required(readRefreshCookie(response), "refresh cookie").value
  }
}

export async function signInAgain(server: TestServer, email: string) {
  const { refreshToken, user } = await signInWithCode(server, email)

  return {
    user,
    refreshToken,
    token: await mintToken(server.auth, refreshToken, user.id)
  }
}

export async function startVerifiedAction(
  server: TestServer,
  token: string,
  start: string,
  origin?: string
) {
  const started = await server.auth.handler(
    action(start, {}, { token, origin })
  )
  expect(started.status, start).toBe(200)
  await server.auth.handler(
    action("issue_identity_verification_email_code", {}, { token, origin })
  )
  const verified = await server.auth.handler(
    action(
      "verify_identity_verification_email_code",
      { code: required(server.sentCodes.at(-1), "identity code").code },
      { token, origin }
    )
  )
  expect(verified.status, "verify identity").toBe(200)

  return started
}

export async function startConnection(
  server: TestServer,
  token: string,
  origin?: string
) {
  const started = await startVerifiedAction(
    server,
    token,
    "start_provider_connection",
    origin
  )

  return Object.fromEntries(
    [...readSetCookies(started)]
      .filter(([name]) => name.endsWith("auth-ts.provider-connection"))
      .map(([name, { value }]) => [name, value])
  )
}
