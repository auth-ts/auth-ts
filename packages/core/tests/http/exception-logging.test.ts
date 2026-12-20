import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthOptions } from "../../src/core/auth-options"
import type { MemoryDatabase } from "../../src/lib/memory-database"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import {
  action,
  readSetCookies,
  request,
  STATE_COOKIE,
  valuesOf
} from "../helpers/request"
import { required } from "../helpers/required"
import { decodeState } from "../helpers/state-cookie"
import { stubGitHub } from "../helpers/stub-provider-network"

const SECRET = "hunter2"
const EMAIL = "ada@example.com"
const CONNECTION = `postgres://auth:${SECRET}@db.internal:5432/auth`
const GITHUB = {
  baseURL: "https://app.example.com",
  providers: { github: { clientId: "client-id", clientSecret: "secret" } }
}

afterEach(() => {
  vi.restoreAllMocks()
})

const post = (server: TestServer, name: string, values: object = {}) =>
  server.auth.handler(action(name, values))

function driverError() {
  const error = new Error(`connect ECONNREFUSED ${CONNECTION}`, {
    cause: new Error(`password authentication failed: ${SECRET}`)
  })
  error.name = "PostgresError"

  return error
}

function failingWrites(table: string, database = createMemoryDatabase()) {
  const state = { down: true }
  const wrapped: MemoryDatabase = {
    ...database,
    insert: (input) =>
      state.down && input.table === table
        ? Promise.reject(driverError())
        : database.insert(input),
    update: (input) =>
      state.down && input.table === table
        ? Promise.reject(driverError())
        : database.update(input)
  }

  return { database: wrapped, state }
}

async function githubCallback(server: TestServer) {
  const started = await post(server, "start_provider_signin", {
    provider: "github"
  })
  const stateCookie = required(
    readSetCookies(started).get(STATE_COOKIE),
    "state cookie"
  ).value

  return server.auth.handler(
    request(
      "GET",
      `/api/auth/callback/github?code=abc&state=${decodeState(stateCookie).state}`,
      { cookies: { [STATE_COOKIE]: stateCookie } }
    )
  )
}

interface Failure {
  server: TestServer
  message: string
  data: Record<string, unknown>
}

const failures: Array<
  [string, (options: Partial<AuthOptions>) => Promise<Failure>]
> = [
  [
    "an email sender",
    async (options) => {
      const server = await createTestServer({
        ...options,
        email: {
          sendCode: () => {
            throw new Error(`smtp refused ${EMAIL} with password ${SECRET}`)
          }
        }
      })
      const response = await post(server, "start_email_code_signin", {
        email: EMAIL
      })
      expect(response.status).toBe(500)
      expect(await response.text()).not.toContain(SECRET)

      return {
        server,
        message: "requestError",
        data: { action: "start_email_code_signin", errorName: "Error" }
      }
    }
  ],
  [
    "a sender that rejects with a string",
    async (options) => {
      const server = await createTestServer({
        ...options,
        email: { sendCode: () => Promise.reject(`api key ${SECRET} refused`) }
      })
      const response = await post(server, "start_email_code_signin", {
        email: EMAIL
      })
      expect(response.status).toBe(500)

      return {
        server,
        message: "requestError",
        data: { action: "start_email_code_signin", errorName: "string" }
      }
    }
  ],
  [
    "a database driver",
    async (options) => {
      const server = await createTestServer({
        ...options,
        ...failingWrites("verifications")
      })
      const response = await post(server, "start_email_code_signin", {
        email: EMAIL
      })
      expect(response.status).toBe(500)
      expect(await response.text()).not.toContain(SECRET)

      return {
        server,
        message: "requestError",
        data: { action: "start_email_code_signin", errorName: "PostgresError" }
      }
    }
  ],
  [
    "a deferred task",
    async (options) => {
      const codes: string[] = []
      const server = await createTestServer({
        ...options,
        email: {
          sendCode: ({ code }) => {
            codes.push(code)
          },
          sendSignedInNotification: () => {
            throw new Error(`smtp refused the password ${SECRET}`)
          }
        }
      })
      for (const expected of [200, 200]) {
        await post(server, "start_email_code_signin", { email: EMAIL })
        const response = await post(
          server,
          "verify_email_code_signin_email_code",
          {
            code: codes.at(-1)
          }
        )
        expect(response.status).toBe(expected)
      }

      return {
        server,
        message: "signed-in notification failed",
        data: { errorName: "Error" }
      }
    }
  ],
  [
    "a provider request",
    async (options) => {
      const server = await createTestServer({ ...options, ...GITHUB })
      vi.spyOn(globalThis, "fetch").mockRejectedValue(
        new TypeError(`fetch failed with client_secret=${SECRET}`)
      )
      const response = await githubCallback(server)
      expect(response.headers.get("location")).toContain("provider_unavailable")
      expect(response.headers.get("location")).not.toContain(SECRET)

      return {
        server,
        message: "oauth provider request failed",
        data: { provider: "github", errorName: "TypeError" }
      }
    }
  ],
  [
    "a provider callback",
    async (options) => {
      const server = await createTestServer({
        ...options,
        ...GITHUB,
        ...failingWrites("users")
      })
      stubGitHub({
        id: 1,
        emails: [{ email: EMAIL, primary: true, verified: true }]
      })
      const response = await githubCallback(server)
      expect(response.status).toBe(500)
      expect(await response.text()).not.toContain(SECRET)

      return {
        server,
        message: "oauth callback failed",
        data: { errorName: "PostgresError" }
      }
    }
  ],
  [
    "a password rehash",
    async (options) => {
      const { database, state } = failingWrites("identities")
      const password = { verifyPasswordStrength: () => true }
      state.down = false
      const codes: string[] = []
      const weak = await createTestServer({
        ...options,
        database,
        password,
        email: {
          sendCode: ({ code }) => {
            codes.push(code)
          }
        }
      })
      await post(weak, "start_email_code_signin", { email: EMAIL })
      await post(weak, "verify_email_code_signin_email_code", {
        code: codes.at(-1)
      })
      const created = await post(weak, "set_signup_password", {
        password: "correct horse battery"
      })
      expect(created.status).toBe(200)
      const { user } = await valuesOf<{ user: { id: string } }>(created)

      const server = await createTestServer({
        ...options,
        database,
        password,
        hash: { cost: 13 }
      })
      state.down = true
      const response = await post(server, "sign_in", {
        email: EMAIL,
        password: "correct horse battery"
      })
      expect(response.status).toBe(200)

      return {
        server,
        message: "password rehash failed",
        data: { userId: user.id, errorName: "PostgresError" }
      }
    }
  ]
]

describe("an exception thrown by", () => {
  it.each(failures)(
    "%s is logged by type, with its text only at debug",
    async (_name, fail) => {
      const { server, message, data } = await fail({})
      const lines = server.logCalls.filter((call) => call.message === message)
      const holding = server.logCalls.filter((call) =>
        JSON.stringify(call).includes(SECRET)
      )

      expect(lines.map((line) => line.level)).toEqual(["error", "debug"])
      expect(lines[0]?.data).toEqual({
        requestId: expect.any(String),
        clientIpAddress: "",
        ...data
      })
      expect(holding).toEqual([lines[1]])
      expect(Object.keys(lines[1]?.data ?? {})).toEqual(
        Object.keys(lines[0]?.data ?? {}).map((key) =>
          key === "errorName" ? "error" : key
        )
      )
    }
  )

  it.each(
    failures.flatMap(([name, fail]) =>
      (["error", "warn", "info"] as const).map(
        (logLevel) => [name, logLevel, fail] as const
      )
    )
  )(
    "%s never hands its text to a logger at %s",
    async (_name, logLevel, fail) => {
      const received: unknown[][] = []
      const { message } = await fail({
        logLevel,
        logger: (...line) => received.push(line)
      })

      expect(received.map((line) => line[1])).toContain(message)
      expect(JSON.stringify(received)).not.toContain(SECRET)
    }
  )
})
