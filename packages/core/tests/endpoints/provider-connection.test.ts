import { afterEach, describe, expect, it, vi } from "vitest"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode, startConnection } from "../helpers/flows"
import {
  readSetCookies,
  refreshCookieFor,
  request,
  STATE_COOKIE
} from "../helpers/request"
import { required } from "../helpers/required"
import { decodeState, forgeState } from "../helpers/state-cookie"
import { stubGitHub } from "../helpers/stub-provider-network"

const OAUTH_OPTIONS = {
  baseURL: "https://app.example.com",
  providers: {
    github: { clientId: "client-id", clientSecret: "client-secret" }
  }
}

const ATTACKER_GITHUB = 6666

afterEach(() => {
  vi.restoreAllMocks()
})

const codeOf = async (response: Response) =>
  ((await response.json()) as { code: string }).code

const errorOf = (response: Response) =>
  new URL(
    required(response.headers.get("location"), "location"),
    "https://app.example.com"
  ).searchParams.get("error")

const connectionRows = (server: TestServer) =>
  server.db
    .rows("verifications")
    .filter((row) => row.verifyingAction === "provider_connection")

function connect(server: TestServer, token: string) {
  return server.auth.handler(
    request("POST", "/api/auth/identities/connect/github", { token })
  )
}

function finish(
  server: TestServer,
  refreshToken: string,
  stateCookie: string,
  cookies: Record<string, string> = {}
) {
  stubGitHub({
    id: ATTACKER_GITHUB,
    emails: [{ email: "mallory@example.com", primary: true, verified: true }]
  })

  return server.auth.handler(
    request(
      "GET",
      `/api/auth/callback/github?code=abc&state=${decodeState(stateCookie).state}`,
      {
        cookies: {
          ...refreshCookieFor(refreshToken),
          ...cookies,
          [STATE_COOKIE]: stateCookie
        }
      }
    )
  )
}

const stateOf = (response: Response) =>
  required(readSetCookies(response).get(STATE_COOKIE), "state").value

describe("connecting a provider", () => {
  it("links once identity is verified, and spends the connection", async () => {
    const server = await createTestServer(OAUTH_OPTIONS)
    const { user, token, refreshToken } = await signInWithCode(server)
    await startConnection(server, token)

    const started = await connect(server, token)
    const response = await finish(server, refreshToken, stateOf(started))

    expect(response.headers.get("location")).toBe("/")
    expect(server.db.rows("identities")).toMatchObject([
      { userId: user.id, provider: "github" }
    ])
    expect(connectionRows(server)).toEqual([])
    expect(await codeOf(await connect(server, token))).toBe("invalidCode")
  })

  it("refuses to start the provider flow before identity is verified", async () => {
    const server = await createTestServer(OAUTH_OPTIONS)
    const { token } = await signInWithCode(server)

    const unstarted = await connect(server, token)
    expect(unstarted.status).toBe(401)
    expect(await codeOf(unstarted)).toBe("invalidCode")

    await server.auth.handler(
      request("POST", "/api/auth/identities/connect/start", { token })
    )
    const unverified = await connect(server, token)
    expect(unverified.status).toBe(403)
    expect(await codeOf(unverified)).toBe("verificationRequired")
    expect(readSetCookies(unverified).get(STATE_COOKIE)).toBeUndefined()
  })

  it("refuses a guest, who signs in with the provider instead", async () => {
    const server = await createTestServer({ ...OAUTH_OPTIONS, guest: true })
    const guest = await server.auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )
    const { token } = (await guest.json()) as { token: string }

    const response = await server.auth.handler(
      request("POST", "/api/auth/identities/connect/start", { token })
    )

    expect(response.status).toBe(409)
    expect(await codeOf(response)).toBe("guestCannotReceiveCode")
  })

  it("cannot use a connection verified in another session", async () => {
    const server = await createTestServer(OAUTH_OPTIONS)
    const first = await signInWithCode(server)
    const connection = await startConnection(server, first.token)
    const started = await connect(server, first.token)
    const second = await signInWithCode(server)

    const response = await finish(
      server,
      second.refreshToken,
      stateOf(started),
      connection
    )

    expect(errorOf(response)).toBe("sessionMismatch")
    expect(server.db.rows("identities")).toEqual([])
    expect(connectionRows(server)).toHaveLength(1)
  })
})

describe("a stolen session", () => {
  it("cannot connect the attacker's provider and use it to delete the account", async () => {
    const server = await createTestServer(OAUTH_OPTIONS)
    const victim = await signInWithCode(server, "ada@example.com")

    await server.auth.handler(
      request("POST", "/api/auth/identities/connect/start", {
        token: victim.token
      })
    )
    const refused = await connect(server, victim.token)
    expect(await codeOf(refused)).toBe("verificationRequired")

    const forged = forgeState({
      ...decodeState(
        stateOf(
          await server.auth.handler(
            request("POST", "/api/auth/sign-in/provider/github")
          )
        )
      ),
      intent: "connect",
      userId: victim.user.id,
      verificationId: connectionRows(server)[0]?.id
    })
    const linked = await finish(server, victim.refreshToken, forged)
    expect(errorOf(linked)).toBe("verificationRequired")
    expect(server.db.rows("identities")).toEqual([])

    await server.auth.handler(
      request("POST", "/api/auth/user/delete/start", { token: victim.token })
    )
    const verify = await server.auth.handler(
      request("POST", "/api/auth/user/verify/provider/github", {
        token: victim.token
      })
    )
    expect(await codeOf(verify)).toBe("providerNotLinked")
    const deleted = await server.auth.handler(
      request("DELETE", "/api/auth/user", { token: victim.token })
    )
    expect(await codeOf(deleted)).toBe("verificationRequired")
    expect(server.db.users()).toHaveLength(1)
  })
})
