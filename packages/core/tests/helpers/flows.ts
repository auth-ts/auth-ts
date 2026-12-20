import { expect } from "vitest"
import type { AuthUser } from "../../src/core/auth-database"
import type { TestServer } from "./create-test-server"
import {
  mintToken,
  readRefreshCookie,
  readSetCookies,
  request
} from "./request"
import { required } from "./required"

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

export async function signInAgain(server: TestServer, emailAddress: string) {
  const { refreshToken, user } = await signInWithCode(server, emailAddress)

  return {
    user,
    refreshToken,
    token: await mintToken(server.auth, refreshToken, user.id)
  }
}

export async function startVerifiedAction(
  server: TestServer,
  token: string,
  startPath: string,
  origin?: string
) {
  const started = await server.auth.handler(
    request("POST", `/api/auth${startPath}`, { token, origin })
  )
  expect(started.status, `start ${startPath}`).toBe(200)
  await server.auth.handler(
    request("POST", "/api/auth/user/verify/send-code", { token, origin })
  )
  const verified = await server.auth.handler(
    request("POST", "/api/auth/user/verify", {
      token,
      origin,
      body: { code: required(server.sentCodes.at(-1), "identity code").code }
    })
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
    "/identities/connect/start",
    origin
  )

  return Object.fromEntries(
    [...readSetCookies(started)]
      .filter(([name]) => name.endsWith("auth-ts.provider-connection"))
      .map(([name, { value }]) => [name, value])
  )
}
