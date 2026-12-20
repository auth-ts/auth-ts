import { describe, expect, it } from "vitest"
import { TEST_SECRET } from "../helpers/create-test-internals"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import {
  signInAgain,
  signInWithCode,
  startVerifiedAction
} from "../helpers/flows"
import {
  action,
  readSetCookies,
  request,
  sessionIdOf,
  valuesOf
} from "../helpers/request"
import { required } from "../helpers/required"

const REQUEST_ID = /^[a-z2-9]{32}$/
const OLD = "ada@example.com"
const NEW = "ada@lovelace.example"

const lastCode = (server: TestServer) =>
  required(server.sentCodes.at(-1), "code").code

const linesOf = (server: TestServer, requestId: unknown) =>
  server.logCalls.filter((call) => call.data?.requestId === requestId)

const events = (server: TestServer) =>
  server.logCalls
    .filter((call) => call.level === "info")
    .map((call) => call.message)

const dataOf = (server: TestServer, message: string) =>
  required(
    server.logCalls.find((call) => call.message === message),
    message
  ).data

async function fullRun(server: TestServer) {
  const first = await signInWithCode(server, OLD)
  await server.auth.handler(action("start_email_code_signin", { email: OLD }))
  const wrong = lastCode(server) === "AAAAAAAA" ? "BBBBBBBB" : "AAAAAAAA"
  await server.auth.handler(
    action("verify_email_code_signin_email_code", { code: wrong })
  )
  const second = await signInAgain(server, OLD)

  await startVerifiedAction(server, first.token, "start_email_address_update")
  await server.auth.handler(
    action(
      "set_email_address_update_new_email_address",
      { newEmail: NEW },
      { token: first.token }
    )
  )
  const changed = await server.auth.handler(
    action(
      "verify_email_address_update_new_email_address_verification_code",
      { code: lastCode(server) },
      { token: first.token }
    )
  )
  expect(changed.status, "email change").toBe(200)

  await startVerifiedAction(server, first.token, "start_session_revocation")
  const revoked = await server.auth.handler(
    action(
      "confirm_session_revocation",
      { id: sessionIdOf(second.refreshToken) },
      { token: first.token }
    )
  )
  expect(revoked.status, "revoke").toBe(200)

  await startVerifiedAction(server, first.token, "start_account_deletion")
  const deleted = await server.auth.handler(
    action("confirm_account_deletion", {}, { token: first.token })
  )
  expect(deleted.status, "delete").toBe(200)

  return { first, second }
}

describe("request ids", () => {
  it("puts one on every failing response, and on its log lines", async () => {
    const server = await createTestServer({
      rateLimit: { requests: { capacity: 8, refill: "1h" } },
      email: {
        sendCode: () => {
          throw new Error("smtp is down")
        }
      }
    })
    const address = { "cf-connecting-ip": "203.0.113.7" }
    const failing: Array<[number, Request]> = [
      [400, action("start_email_code_signin", {})],
      [
        401,
        action("verify_email_code_signin_email_code", { code: "ABCDEFGH" })
      ],
      [401, action("update_user", { name: "Ada" })],
      [
        403,
        action(
          "start_email_code_signin",
          { email: OLD },
          { headers: { "sec-fetch-site": "cross-site" } }
        )
      ],
      [404, request("GET", "/api/auth/nothing-here")],
      [405, request("GET", "/api/auth/action")],
      [
        415,
        action(
          "start_email_code_signin",
          { email: OLD },
          { headers: { "content-type": "text/plain" } }
        )
      ],
      [500, action("start_email_code_signin", { email: OLD })],
      [429, action("get_access_token")]
    ]

    const seen = new Set<string>()
    for (const [status, incoming] of failing) {
      for (const [name, value] of Object.entries(address)) {
        incoming.headers.set(name, value)
      }
      const response = await server.auth.handler(incoming)
      expect(response.status, incoming.url).toBe(status)
      const { requestId } = (await response.json()) as { requestId: string }

      expect(requestId, incoming.url).toMatch(REQUEST_ID)
      expect(response.headers.has("x-request-id")).toBe(false)
      const lines = linesOf(server, requestId)
      expect(lines.length, incoming.url).toBeGreaterThan(0)
      expect(
        lines.some((line) =>
          ["actionErrorResult", "requestError"].includes(line.message)
        ),
        incoming.url
      ).toBe(true)
      seen.add(requestId)
    }
    expect(seen.size).toBe(failing.length)
  })

  it("uses the platform's id when its header is configured", async () => {
    const server = await createTestServer({ requestIdHeader: "CF-Ray" })

    const named = await server.auth.handler(
      action(
        "update_user",
        { name: "Ada" },
        { headers: { "cf-ray": "8f2a-LHR" } }
      )
    )
    const unnamed = await server.auth.handler(
      action("update_user", { name: "Ada" })
    )

    expect(((await named.json()) as { requestId: string }).requestId).toBe(
      "8f2a-LHR"
    )
    expect(((await unnamed.json()) as { requestId: string }).requestId).toMatch(
      REQUEST_ID
    )
    expect(linesOf(server, "8f2a-LHR").length).toBeGreaterThan(0)
  })

  it.each([
    ["a 128-character id", "a.b:c_d-".repeat(16), true],
    ["a 129-character id", "x".repeat(129), false],
    ["markup", "<script>", false],
    ["a space", "8f2a LHR", false],
    ["a query", "x&error=y", false]
  ])("uses the platform's id only when safe: %s", async (_, value, kept) => {
    const server = await createTestServer({ requestIdHeader: "x-request-id" })

    const response = await server.auth.handler(
      action(
        "update_user",
        { name: "Ada" },
        { headers: { "x-request-id": value } }
      )
    )
    const { requestId } = (await response.json()) as { requestId: string }

    if (kept) expect(requestId).toBe(value)
    else expect(requestId).toMatch(REQUEST_ID)
  })

  it("puts it on a failed provider callback's redirect", async () => {
    const server = await createTestServer({
      baseURL: "https://app.example.com",
      providers: { github: { clientId: "id", clientSecret: "secret" } }
    })

    const response = await server.auth.handler(
      request("GET", "/api/auth/callback/github?code=abc&state=xyz")
    )
    const location = new URL(required(response.headers.get("location"), "to"))
    const requestId = location.searchParams.get("requestId")

    expect(location.searchParams.get("error")).toBe("invalid_state")
    expect(requestId).toMatch(REQUEST_ID)
    expect(dataOf(server, "providerCallbackFailed")).toEqual({
      requestId,
      clientIpAddress: "",
      provider: "github",
      errorCode: "invalid_state"
    })
  })
})

describe("log lines", () => {
  it("carry the request id and the client IP", async () => {
    const server = await createTestServer()

    await server.auth.handler(
      action(
        "start_email_code_signin",
        { email: OLD },
        { headers: { "cf-connecting-ip": "203.0.113.7" } }
      )
    )
    const first = [...server.logCalls]
    await server.auth.handler(
      action("verify_email_code_signin_email_code", { code: lastCode(server) })
    )
    const second = server.logCalls.slice(first.length)

    expect(first.length).toBeGreaterThan(0)
    expect(second.length).toBeGreaterThan(0)
    for (const lines of [first, second]) {
      expect(new Set(lines.map((line) => line.data?.requestId)).size).toBe(1)
      expect(lines[0]?.data?.requestId).toMatch(REQUEST_ID)
    }
    expect(first[0]?.data?.requestId).not.toBe(second[0]?.data?.requestId)
    expect(first.every((l) => l.data?.clientIpAddress === "203.0.113.7")).toBe(
      true
    )
    expect(second.every((line) => line.data?.clientIpAddress === "")).toBe(true)
  })

  it("carry them on an in-process call", async () => {
    const server = await createTestServer()

    await server.auth.sendSignInCode({
      email: OLD,
      headers: new Headers({ "cf-connecting-ip": "203.0.113.7" })
    })

    expect(server.logCalls.length).toBeGreaterThan(0)
    expect(new Set(server.logCalls.map((l) => l.data?.requestId)).size).toBe(1)
    expect(dataOf(server, "signupStarted")).toMatchObject({
      requestId: expect.stringMatching(REQUEST_ID),
      clientIpAddress: "203.0.113.7"
    })
  })

  it("carry them on work that finishes after the response", async () => {
    const deferred: Promise<unknown>[] = []
    const server = await createTestServer({
      waitUntil: (promise) => deferred.push(promise)
    })
    await signInWithCode(server, OLD)
    await signInAgain(server, OLD)
    await Promise.all(deferred)

    const sent = server.logCalls.find(
      (call) => call.data?.emailType === "signedInNotification"
    )
    expect(sent?.data?.requestId).toBe(
      dataOf(server, "emailCodeSigninCompleted")?.requestId
    )
  })

  it("name the request and the error's type, with the thrown text only at debug", async () => {
    const server = await createTestServer({
      email: {
        sendCode: () => {
          throw new Error("smtp refused ada@example.com with password hunter2")
        }
      }
    })

    const response = await server.auth.handler(
      action("start_email_code_signin", { email: OLD })
    )
    const text = await response.text()
    const { requestId } = JSON.parse(text) as { requestId: string }

    expect(response.status).toBe(500)
    expect(text).not.toContain("smtp")
    expect(text).not.toContain("hunter2")
    const line = {
      requestId,
      clientIpAddress: "",
      action: "start_email_code_signin"
    }
    expect(
      server.logCalls.filter((call) => call.message === "requestError")
    ).toEqual([
      {
        level: "error",
        message: "requestError",
        data: { ...line, errorName: "Error" }
      },
      {
        level: "debug",
        message: "requestError",
        data: {
          ...line,
          error: "Error: smtp refused ada@example.com with password hunter2"
        }
      }
    ])
    for (const call of server.logCalls) {
      if (call.level === "debug") continue
      expect(JSON.stringify(call)).not.toContain("hunter2")
      expect(JSON.stringify(call)).not.toContain("smtp")
    }
  })
})

describe("events", () => {
  it("names each step of a sign-up, sign-in, email change, revoke and delete", async () => {
    const server = await createTestServer()
    await fullRun(server)

    const identity = [
      "identityVerificationEmailCodeIssued",
      "requestEmail",
      "identityVerificationEmailCodeVerificationCompleted"
    ]
    expect(events(server)).toEqual([
      "signupStarted",
      "requestEmail",
      "signupEmailVerified",
      "signupCompletedWithoutPasskeyRegistration",
      "emailCodeSigninStarted",
      "requestEmail",
      "emailCodeSigninEmailCodeVerificationFailed",
      "emailCodeSigninStarted",
      "requestEmail",
      "emailCodeSigninCompleted",
      "requestEmail",
      "emailAddressUpdateStarted",
      ...identity,
      "requestEmail",
      "emailAddressUpdateCompleted",
      "requestEmail",
      "sessionRevocationStarted",
      ...identity,
      "sessionRevocationCompleted",
      "accountDeletionStarted",
      ...identity,
      "userDeleted",
      "accountDeletionCompleted"
    ])
  })

  it("tags them with ids and the address, as the flows hold them", async () => {
    const server = await createTestServer()
    const { first, second } = await fullRun(server)
    const userId = first.user.id
    const authSessionId = sessionIdOf(first.refreshToken)
    const id = expect.any(String)
    const line = { requestId: id, clientIpAddress: "" }

    const started = dataOf(server, "signupStarted")
    expect(started).toEqual({ ...line, signupSessionId: id, email: OLD })
    expect(dataOf(server, "signupEmailVerified")).toEqual({
      ...line,
      signupSessionId: started?.signupSessionId,
      email: OLD
    })
    expect(dataOf(server, "signupCompletedWithoutPasskeyRegistration")).toEqual(
      {
        ...line,
        signupSessionId: started?.signupSessionId,
        email: OLD,
        userId,
        authSessionId
      }
    )
    expect(dataOf(server, "emailCodeSigninStarted")).toEqual({
      ...line,
      emailCodeSigninSessionId: id,
      userId,
      email: OLD
    })
    expect(
      dataOf(server, "emailCodeSigninEmailCodeVerificationFailed")
    ).toEqual({ ...line, emailCodeSigninSessionId: id, userId })
    expect(dataOf(server, "emailCodeSigninCompleted")).toEqual({
      ...line,
      emailCodeSigninSessionId: id,
      userId,
      email: OLD,
      authSessionId: sessionIdOf(second.refreshToken)
    })

    const update = dataOf(server, "emailAddressUpdateStarted")
    expect(update).toEqual({
      ...line,
      authSessionId,
      userId,
      emailAddressUpdateSessionId: id,
      identityVerificationSessionId: id
    })
    const checked = {
      ...line,
      authSessionId,
      userId,
      identityVerificationSessionId: update?.identityVerificationSessionId,
      emailAddressUpdateSessionId: update?.emailAddressUpdateSessionId,
      email: OLD
    }
    expect(dataOf(server, "identityVerificationEmailCodeIssued")).toEqual(
      checked
    )
    expect(
      dataOf(server, "identityVerificationEmailCodeVerificationCompleted")
    ).toEqual(checked)
    expect(dataOf(server, "emailAddressUpdateCompleted")).toEqual({
      ...line,
      authSessionId,
      userId,
      emailAddressUpdateSessionId: update?.emailAddressUpdateSessionId,
      email: NEW
    })

    expect(dataOf(server, "sessionRevocationCompleted")).toEqual({
      ...line,
      authSessionId,
      userId,
      sessionRevocationSessionId: dataOf(server, "sessionRevocationStarted")
        ?.sessionRevocationSessionId,
      revokedAuthSessionId: sessionIdOf(second.refreshToken)
    })
    expect(dataOf(server, "accountDeletionCompleted")).toEqual({
      ...line,
      authSessionId,
      userId,
      accountDeletionSessionId: dataOf(server, "accountDeletionStarted")
        ?.accountDeletionSessionId
    })
    expect(
      server.logCalls
        .filter((call) => call.message === "requestEmail")
        .map((call) => [call.data?.email, call.data?.emailType])
    ).toEqual([
      [OLD, "signIn"],
      [OLD, "signIn"],
      [OLD, "signIn"],
      [OLD, "signedInNotification"],
      [OLD, "identity"],
      [NEW, "emailChange"],
      [OLD, "emailChangedNotification"],
      [NEW, "identity"],
      [NEW, "identity"]
    ])
  })

  it("names a failed identity check and a failed new address", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server, OLD)
    const post = (name: string, values?: Record<string, unknown>) =>
      server.auth.handler(action(name, values, { token }))
    const wrong = () =>
      lastCode(server) === "AAAAAAAA" ? "BBBBBBBB" : "AAAAAAAA"

    await post("start_email_address_update")
    await post("issue_identity_verification_email_code")
    await post("verify_identity_verification_email_code", { code: wrong() })
    await post("verify_identity_verification_email_code", {
      code: lastCode(server)
    })
    await post("set_email_address_update_new_email_address", {
      newEmail: NEW
    })
    await post(
      "verify_email_address_update_new_email_address_verification_code",
      { code: wrong() }
    )

    expect(
      dataOf(server, "identityVerificationEmailCodeVerificationFailed")
    ).toMatchObject({ email: OLD })
    expect(
      dataOf(server, "emailAddressUpdateNewEmailAddressVerificationFailed")
    ).toMatchObject({ email: NEW })
  })

  it("stay out of the log at the default level", async () => {
    const server = await createTestServer({ logLevel: "warn" })
    await fullRun(server)

    expect(server.logCalls).toEqual([])
  })
})

describe("secrets", () => {
  it("never reach a log line across a sign-in, email change, revoke and delete", async () => {
    const server = await createTestServer({ guest: true })
    const secrets = new Set<string>([TEST_SECRET])
    const keep = (value: unknown) => {
      if (typeof value !== "string" || value === "") return
      secrets.add(value)
      if (/^[^.]+\.[^.]+$/.test(value))
        secrets.add(value.split(".")[1] ?? value)
    }
    const snapshot = () => {
      for (const table of ["sessions", "verifications"] as const) {
        for (const row of server.db.rows(table)) {
          for (const [column, value] of Object.entries(row)) {
            if (/secret|hash|salt|token/i.test(column)) keep(value)
          }
        }
      }
    }
    const handler = server.auth.handler
    server.auth.handler = async (incoming) => {
      const response = await handler(incoming)
      for (const { value } of readSetCookies(response).values()) {
        if (value.includes(".")) keep(value)
      }
      const body = await valuesOf<object | null>(response.clone()).catch(
        () => null
      )
      for (const [field, value] of Object.entries(body ?? {})) {
        if (/token/i.test(field)) keep(value)
      }
      for (const sent of server.sentCodes) keep(sent.code)
      snapshot()

      return response
    }

    await server.auth.handler(action("sign_in_as_guest"))
    await fullRun(server)

    const logged = server.logCalls.map((call) => JSON.stringify(call))
    expect(logged.length).toBeGreaterThan(40)
    expect(secrets.size).toBeGreaterThan(40)
    for (const secret of secrets) {
      expect(
        logged.filter((line) => line.includes(secret)),
        secret
      ).toEqual([])
    }
  })
})
