import { describe, expect, it, vi } from "vitest"
import type { Passkey } from "../../src/endpoints/user/passkeys"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import { signInAgain, signInWithCode } from "../helpers/flows"
import { readRefreshCookie, readSetCookies, request } from "../helpers/request"
import { required } from "../helpers/required"
import { loseClaim } from "../helpers/rows"
import type { Authenticator } from "../helpers/webauthn"
import {
  AUTHENTICATOR_FLAG,
  createAuthenticator,
  credProtect,
  ORIGIN,
  RP_ID,
  VERIFIED
} from "../helpers/webauthn"

const HOUR = 60 * 60 * 1000
const REGISTER = "/user/passkeys/register"

type Body = Record<string, unknown>

function api(
  server: TestServer,
  path: string,
  options: {
    token?: string
    body?: Body
    method?: string
    bearer?: boolean
  } = {}
) {
  return server.auth.handler(
    request(options.method ?? "POST", `/api/auth${path}`, {
      ...(options.token ? { token: options.token } : {}),
      ...(options.body ? { body: options.body } : {}),
      ...(options.bearer ? { headers: { "x-auth-transport": "bearer" } } : {})
    })
  )
}

const codeOf = async (response: Response) =>
  ((await response.json()) as { code: string }).code

const flows = (server: TestServer) => server.db.rows("verifications")
const passkeys = (server: TestServer) => server.db.rows("passkeys")
const events = (server: TestServer, message: string) =>
  server.logCalls.filter((call) => call.message === message)
const originWarnings = (server: TestServer) =>
  server.logCalls.filter((call) => call.message.startsWith("passkey origin"))

/** Starts an action; returns its passkey challenge. */
async function start(
  server: TestServer,
  token: string,
  path: string,
  body?: Body
) {
  const response = await api(server, path, {
    token,
    ...(body ? { body } : {})
  })
  expect(response.status, `start ${path}`).toBe(200)

  return ((await response.json()) as { passkeyVerificationChallenge: string })
    .passkeyVerificationChallenge
}

async function verifyWithCode(server: TestServer, token: string) {
  await api(server, "/user/verify/send-code", { token })
  const verified = await api(server, "/user/verify", {
    token,
    body: { code: required(server.sentCodes.at(-1), "identity code").code }
  })
  expect(verified.status, "verify identity").toBe(200)
}

async function registerPasskey(
  server: TestServer,
  token: string,
  authenticator: Authenticator,
  passkeyName = "Laptop",
  rpId = RP_ID
) {
  await start(server, token, `${REGISTER}/start`)
  await verifyWithCode(server, token)
  const set = await api(server, `${REGISTER}/set-passkey-webauthn-credential`, {
    token,
    body: {
      webauthnAuthenticatorData: await authenticator.registration({ rpId })
    }
  })
  expect(set.status, "set credential").toBe(200)
  const named = await api(server, `${REGISTER}/set-passkey-name`, {
    token,
    body: { passkeyName }
  })
  expect(named.status, "set name").toBe(200)

  return (await named.json()) as Passkey
}

/** A verified registration holding a credential. */
async function prepareRegistration(
  server: TestServer,
  token: string,
  authenticator: Authenticator
) {
  const started = await api(server, `${REGISTER}/start`, {
    token,
    bearer: true
  })
  const tokens = (await started.json()) as Record<string, string>
  const { identityVerificationSessionToken } = tokens
  await api(server, "/user/verify/send-code", {
    token,
    bearer: true,
    body: { identityVerificationSessionToken }
  })
  await api(server, "/user/verify", {
    token,
    bearer: true,
    body: {
      identityVerificationSessionToken,
      code: required(server.sentCodes.at(-1), "code").code
    }
  })
  const registration = required(
    tokens.passkeyRegistrationSessionToken,
    "registration token"
  )
  const set = await api(server, `${REGISTER}/set-passkey-webauthn-credential`, {
    token,
    bearer: true,
    body: {
      passkeyRegistrationSessionToken: registration,
      webauthnAuthenticatorData: await authenticator.registration()
    }
  })
  expect(set.status).toBe(200)

  return registration
}

const setPasskeyName = (
  server: TestServer,
  token: string,
  registration: string,
  passkeyName: string
) =>
  api(server, `${REGISTER}/set-passkey-name`, {
    token,
    bearer: true,
    body: { passkeyRegistrationSessionToken: registration, passkeyName }
  })

/** Opens once `count` callers wait. */
function barrier(count: number) {
  let waiting = 0
  let release = () => {}
  const open = new Promise<void>((resolve) => {
    release = resolve
  })

  return () => {
    if (++waiting === count) release()
    return open
  }
}

/** A signed-in user holding one registered passkey. */
async function userWithPasskey(emailAddress = "ada@example.com") {
  const server = await createTestServer()
  const signedIn = await signInWithCode(server, emailAddress)
  const authenticator = await createAuthenticator()
  const passkey = await registerPasskey(server, signedIn.token, authenticator)

  return { server, ...signedIn, authenticator, passkey }
}

async function startSignIn(server: TestServer) {
  const response = await api(server, "/sign-in/passkey/start")
  expect(response.status).toBe(200)

  return (await response.json()) as {
    passkeySigninAttemptId: string
    webauthnChallenge: string
  }
}

type AssertionOptions = Parameters<Authenticator["assertion"]>[1]

async function signInWithPasskey(
  server: TestServer,
  authenticator: Authenticator,
  options?: AssertionOptions
) {
  const attempt = await startSignIn(server)

  return api(server, "/sign-in/passkey", {
    body: {
      passkeySigninAttemptId: attempt.passkeySigninAttemptId,
      ...(await authenticator.assertion(attempt.webauthnChallenge, options))
    }
  })
}

describe("registering a passkey", () => {
  it("stores the credential on the registration, then the passkey", async () => {
    const server = await createTestServer()
    const { user, token } = await signInWithCode(server)
    const aaguid = Uint8Array.from(
      atob("6puNZk0BHSE85La0jLV11A=="),
      (character) => character.charCodeAt(0)
    )
    const authenticator = await createAuthenticator(aaguid)

    await start(server, token, `${REGISTER}/start`)
    await verifyWithCode(server, token)
    const set = await api(
      server,
      `${REGISTER}/set-passkey-webauthn-credential`,
      {
        token,
        body: { webauthnAuthenticatorData: await authenticator.registration() }
      }
    )

    expect(set.status).toBe(200)
    expect(await set.json()).toEqual({
      passkeyNameSuggestion: "Google Password Manager"
    })
    expect(passkeys(server)).toEqual([])
    expect(flows(server)).toHaveLength(1)
    expect(flows(server)[0]).toMatchObject({
      verifyingAction: "passkey_registration",
      identityVerified: true,
      passkeyWebauthnCredentialId: authenticator.webauthnCredentialId,
      passkeyCosePublicKey: authenticator.cosePublicKey,
      passkeyWebauthnAuthenticatorId: authenticator.webauthnAuthenticatorId
    })

    const named = await api(server, `${REGISTER}/set-passkey-name`, {
      token,
      body: { passkeyName: "Work laptop" }
    })

    expect(named.status).toBe(200)
    const [stored] = passkeys(server)
    expect(passkeys(server)).toHaveLength(1)
    expect(stored).toMatchObject({
      userId: user.id,
      webauthnCredentialId: authenticator.webauthnCredentialId,
      webauthnAuthenticatorId: authenticator.webauthnAuthenticatorId,
      cosePublicKey: authenticator.cosePublicKey,
      name: "Work laptop"
    })
    expect(stored?.createdAt).toBeInstanceOf(Date)
    expect(stored).not.toHaveProperty("updatedAt")
    expect(await named.json()).toEqual({
      id: stored?.id,
      webauthnCredentialId: authenticator.webauthnCredentialId,
      webauthnAuthenticatorId: authenticator.webauthnAuthenticatorId,
      name: "Work laptop",
      createdAt: stored?.createdAt.toISOString()
    })
    expect(
      readSetCookies(named).get("__Host-auth-ts.passkey-registration")
        ?.attributes
    ).toContain("Max-Age=0")
    expect(flows(server)).toEqual([])

    const [session] = server.db.sessions()
    expect(events(server, "passkeyRegistrationStarted")[0]?.data).toMatchObject(
      { authSessionId: session?.id, userId: user.id }
    )
    expect(
      events(server, "passkeyRegistrationCompleted")[0]?.data
    ).toMatchObject({
      authSessionId: session?.id,
      userId: user.id,
      passkeyId: stored?.id
    })
    expect(server.sentPasskeyChanges).toHaveLength(1)
    expect(server.sentPasskeyChanges[0]).toMatchObject({
      change: "registered",
      emailAddress: "ada@example.com",
      passkeyName: "Work laptop"
    })
  })

  it("lists the user's own passkeys, without their public keys", async () => {
    const { server, token, authenticator, passkey } = await userWithPasskey()
    const grace = await signInWithCode(server, "grace@example.com")
    await registerPasskey(server, grace.token, await createAuthenticator())

    const listed = await api(server, "/user/passkeys", { token, method: "GET" })

    expect(listed.status).toBe(200)
    expect(await listed.json()).toEqual([
      {
        id: passkey.id,
        webauthnCredentialId: authenticator.webauthnCredentialId,
        webauthnAuthenticatorId: authenticator.webauthnAuthenticatorId,
        name: "Laptop",
        createdAt: passkey.createdAt
      }
    ])
    expect(
      (await api(server, "/user/passkeys", { method: "GET" })).status
    ).toBe(401)
  })

  it("hands the tokens back in the body under bearer transport", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const authenticator = await createAuthenticator()

    const started = await api(server, `${REGISTER}/start`, {
      token,
      bearer: true
    })
    const tokens = (await started.json()) as Record<string, string>
    expect(started.headers.getSetCookie()).toEqual([])
    expect(Object.keys(tokens).sort()).toEqual([
      "identityVerificationSessionToken",
      "passkeyRegistrationSessionToken",
      "passkeyVerificationChallenge"
    ])
    const {
      identityVerificationSessionToken,
      passkeyRegistrationSessionToken
    } = tokens
    await api(server, "/user/verify/send-code", {
      token,
      bearer: true,
      body: { identityVerificationSessionToken }
    })
    await api(server, "/user/verify", {
      token,
      bearer: true,
      body: {
        identityVerificationSessionToken,
        code: required(server.sentCodes.at(-1), "code").code
      }
    })

    const set = await api(
      server,
      `${REGISTER}/set-passkey-webauthn-credential`,
      {
        token,
        bearer: true,
        body: {
          passkeyRegistrationSessionToken,
          webauthnAuthenticatorData: await authenticator.registration()
        }
      }
    )
    const named = await api(server, `${REGISTER}/set-passkey-name`, {
      token,
      bearer: true,
      body: { passkeyRegistrationSessionToken, passkeyName: "Phone" }
    })

    expect([set.status, named.status]).toEqual([200, 200])
    expect(passkeys(server)).toHaveLength(1)
  })

  it.each([
    ["another RP ID", { rpId: "evil.example.com" }],
    [
      "no user verification",
      { flags: AUTHENTICATOR_FLAG.UP | AUTHENTICATOR_FLAG.AT }
    ],
    [
      "no user presence",
      { flags: AUTHENTICATOR_FLAG.UV | AUTHENTICATOR_FLAG.AT }
    ],
    ["no attested credential", { flags: VERIFIED }],
    [
      "backed up but not backup eligible",
      { flags: VERIFIED | AUTHENTICATOR_FLAG.AT | AUTHENTICATOR_FLAG.BS }
    ],
    [
      "credProtect below userVerificationRequired",
      { extensions: credProtect(2) }
    ],
    ["bytes after the credential", { trailing: new Uint8Array(2) }]
  ])("refuses authenticator data with %s", async (_, options) => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const authenticator = await createAuthenticator()
    await start(server, token, `${REGISTER}/start`)
    await verifyWithCode(server, token)

    const refused = await api(
      server,
      `${REGISTER}/set-passkey-webauthn-credential`,
      {
        token,
        body: {
          webauthnAuthenticatorData: await authenticator.registration(options)
        }
      }
    )

    expect(refused.status).toBe(400)
    expect(await codeOf(refused)).toBe("invalidWebauthnAuthenticatorData")
    expect(flows(server)[0]?.passkeyWebauthnCredentialId).toBeNull()
  })

  it("accepts credProtect userVerificationRequired", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const authenticator = await createAuthenticator()
    await start(server, token, `${REGISTER}/start`)
    await verifyWithCode(server, token)

    const set = await api(
      server,
      `${REGISTER}/set-passkey-webauthn-credential`,
      {
        token,
        body: {
          webauthnAuthenticatorData: await authenticator.registration({
            extensions: credProtect(3)
          })
        }
      }
    )

    expect(set.status).toBe(200)
    expect(await set.json()).toEqual({ passkeyNameSuggestion: null })
  })

  it("refuses an unsupported algorithm, and a value that is not base64url", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const authenticator = await createAuthenticator()
    await start(server, token, `${REGISTER}/start`)
    await verifyWithCode(server, token)
    const es384 = Uint8Array.from([
      0xa5,
      0x01,
      0x02,
      0x03,
      0x38,
      0x22,
      0x20,
      0x02,
      0x21,
      0x58,
      0x30,
      ...new Uint8Array(48),
      0x22,
      0x58,
      0x30,
      ...new Uint8Array(48)
    ])
    const set = (webauthnAuthenticatorData: unknown) =>
      api(server, `${REGISTER}/set-passkey-webauthn-credential`, {
        token,
        body: { webauthnAuthenticatorData }
      })

    const unsupported = await set(
      await authenticator.registration({ publicKey: es384 })
    )
    expect(unsupported.status).toBe(400)
    expect(await codeOf(unsupported)).toBe("invalidOrUnsupportedPublicKey")

    for (const value of ["not base64url!", "", 7, undefined]) {
      const invalid = await set(value)
      expect(invalid.status).toBe(400)
      expect(await codeOf(invalid)).toBe("invalidField")
    }
    expect(flows(server)[0]?.passkeyWebauthnCredentialId).toBeNull()
  })

  it("sets the credential once, and names it only once set", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const authenticator = await createAuthenticator()
    await start(server, token, `${REGISTER}/start`)
    await verifyWithCode(server, token)
    const set = async () =>
      api(server, `${REGISTER}/set-passkey-webauthn-credential`, {
        token,
        body: { webauthnAuthenticatorData: await authenticator.registration() }
      })

    const early = await api(server, `${REGISTER}/set-passkey-name`, {
      token,
      body: { passkeyName: "Laptop" }
    })
    expect(early.status).toBe(409)
    expect(await codeOf(early)).toBe("webauthnCredentialNotSet")

    const racing = await Promise.all([set(), set(), set()])
    expect(racing.map((response) => response.status).sort()).toEqual([
      200, 409, 409
    ])
    const again = await set()
    expect(again.status).toBe(409)
    expect(await codeOf(again)).toBe("webauthnCredentialAlreadySet")
    expect(passkeys(server)).toEqual([])
  })

  it.each([
    "",
    " Laptop",
    "Laptop ",
    'My "work" key',
    "Schlüssel",
    "tab\tkey",
    "x".repeat(51),
    7,
    undefined
  ])("refuses the name %j", async (passkeyName) => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const authenticator = await createAuthenticator()
    await start(server, token, `${REGISTER}/start`)
    await verifyWithCode(server, token)
    await api(server, `${REGISTER}/set-passkey-webauthn-credential`, {
      token,
      body: { webauthnAuthenticatorData: await authenticator.registration() }
    })

    const refused = await api(server, `${REGISTER}/set-passkey-name`, {
      token,
      body: { passkeyName }
    })

    expect(refused.status).toBe(400)
    expect(await codeOf(refused)).toBe("invalidPasskeyName")
    expect(passkeys(server)).toEqual([])
    expect(flows(server)).toHaveLength(1)
  })

  it.each(["x", "A b", "x".repeat(50), "Ada's key #2 (work) ~!"])(
    "accepts the name %j",
    async (passkeyName) => {
      const server = await createTestServer()
      const { token } = await signInWithCode(server)

      const passkey = await registerPasskey(
        server,
        token,
        await createAuthenticator(),
        passkeyName
      )

      expect(passkey.name).toBe(passkeyName)
    }
  )

  it("registers a credential for one account only", async () => {
    const { server, authenticator } = await userWithPasskey()
    const grace = await signInWithCode(server, "grace@example.com")
    await start(server, grace.token, `${REGISTER}/start`)
    await verifyWithCode(server, grace.token)

    const refused = await api(
      server,
      `${REGISTER}/set-passkey-webauthn-credential`,
      {
        token: grace.token,
        body: { webauthnAuthenticatorData: await authenticator.registration() }
      }
    )

    expect(refused.status).toBe(409)
    expect(await codeOf(refused)).toBe("webauthnCredentialIdAlreadyUsed")
    expect(passkeys(server)).toHaveLength(1)
  })

  it("lets one of two registrations of the same credential complete", async () => {
    const server = await createTestServer()
    const ada = await signInWithCode(server, "ada@example.com")
    const grace = await signInWithCode(server, "grace@example.com")
    const authenticator = await createAuthenticator()
    const prepared: Array<{ token: string; registration: string }> = []
    for (const { token } of [ada, grace]) {
      prepared.push({
        token,
        registration: await prepareRegistration(server, token, authenticator)
      })
    }

    const named = await Promise.all(
      prepared.map(({ token, registration }) =>
        setPasskeyName(server, token, registration, "Shared")
      )
    )

    expect(named.map((response) => response.status).sort()).toEqual([200, 409])
    expect(passkeys(server)).toHaveLength(1)
  })

  it("completes a registration once", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server)
    const authenticator = await createAuthenticator()
    await start(server, token, `${REGISTER}/start`)
    await verifyWithCode(server, token)
    await api(server, `${REGISTER}/set-passkey-webauthn-credential`, {
      token,
      body: { webauthnAuthenticatorData: await authenticator.registration() }
    })

    const named = await Promise.all(
      Array.from({ length: 4 }, () =>
        api(server, `${REGISTER}/set-passkey-name`, {
          token,
          body: { passkeyName: "Laptop" }
        })
      )
    )

    expect(named.filter((response) => response.status === 200)).toHaveLength(1)
    expect(passkeys(server)).toHaveLength(1)
    expect(server.sentPasskeyChanges).toHaveLength(1)
  })

  it("stops at 10 passkeys", async () => {
    const server = await createTestServer()
    const { user, token } = await signInWithCode(server)
    await start(server, token, `${REGISTER}/start`)
    await verifyWithCode(server, token)
    const authenticator = await createAuthenticator()
    await api(server, `${REGISTER}/set-passkey-webauthn-credential`, {
      token,
      body: { webauthnAuthenticatorData: await authenticator.registration() }
    })
    for (let index = 0; index < 10; index++) {
      await server.db.insert({
        table: "passkeys",
        values: {
          userId: user.id,
          webauthnCredentialId: `credential-${index}`,
          webauthnAuthenticatorId: "AAAAAAAAAAAAAAAAAAAAAA",
          cosePublicKey: "key",
          name: `Key ${index}`,
          createdAt: new Date()
        }
      })
    }

    const named = await api(server, `${REGISTER}/set-passkey-name`, {
      token,
      body: { passkeyName: "Eleventh" }
    })
    const started = await api(server, `${REGISTER}/start`, { token })

    for (const response of [named, started]) {
      expect(response.status).toBe(409)
      expect(await codeOf(response)).toBe("passkeyLimitReached")
    }
    expect(passkeys(server)).toHaveLength(10)
  })

  it("keeps 10 passkeys when two registrations complete at once", async () => {
    const server = await createTestServer()
    const first = await signInWithCode(server)
    const second = await signInAgain(server, "ada@example.com")
    const prepared: Array<{ token: string; registration: string }> = []
    for (const { token } of [first, second]) {
      prepared.push({
        token,
        registration: await prepareRegistration(
          server,
          token,
          await createAuthenticator()
        )
      })
    }
    for (let index = 0; index < 9; index++) {
      await server.db.insert({
        table: "passkeys",
        values: {
          userId: first.user.id,
          webauthnCredentialId: `credential-${index}`,
          webauthnAuthenticatorId: "AAAAAAAAAAAAAAAAAAAAAA",
          cosePublicKey: "key",
          name: `Key ${index}`,
          createdAt: new Date(Date.now() - HOUR)
        }
      })
    }
    // Both count 9, then both insert
    const counted = barrier(2)
    const stored = barrier(2)
    const insert = server.db.insert.bind(server.db)
    server.db.insert = async (input) => {
      if (input.table !== "passkeys") return insert(input)
      await counted()
      const row = await insert(input)
      await stored()
      return row
    }

    const named = await Promise.all(
      prepared.map(({ token, registration }, index) =>
        setPasskeyName(server, token, registration, `Racing ${index}`)
      )
    )

    expect(named.map((response) => response.status).sort()).toEqual([200, 409])
    const refused = required(
      named.find((response) => response.status === 409),
      "refused"
    )
    expect(await codeOf(refused)).toBe("passkeyLimitReached")
    expect(passkeys(server)).toHaveLength(10)
    expect(server.sentPasskeyChanges).toHaveLength(1)
    expect(flows(server)).toEqual([])
  })

  it("refuses a guest, who has no way to verify identity", async () => {
    const server = await createTestServer({ guest: true })
    const guest = await server.auth.handler(
      request("POST", "/api/auth/sign-in/guest", { body: {} })
    )
    const { token } = (await guest.json()) as { token: string }

    const started = await api(server, `${REGISTER}/start`, { token })

    expect(started.status).toBe(409)
    expect(await codeOf(started)).toBe("guestCannotReceiveCode")
  })
})

describe("signing in with a passkey", () => {
  it("starts an attempt holding only an id and a challenge", async () => {
    const server = await createTestServer()

    const attempt = await startSignIn(server)

    expect(attempt.webauthnChallenge).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(flows(server)).toHaveLength(1)
    expect(flows(server)[0]).toMatchObject({
      id: attempt.passkeySigninAttemptId,
      verifyingAction: "passkey_signin",
      challenge: attempt.webauthnChallenge,
      secretHash: null,
      userId: null,
      sessionId: null,
      identityVerified: false
    })
    expect(events(server, "passkeySigninStarted")[0]?.data).toMatchObject({
      passkeySigninAttemptId: attempt.passkeySigninAttemptId
    })
  })

  it("signs in the passkey's user and spends the attempt", async () => {
    const { server, user, authenticator, passkey } = await userWithPasskey()
    server.sentNotifications.length = 0

    const response = await signInWithPasskey(server, authenticator)

    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      user: { id: string }
      token: string
    }
    expect(body.user.id).toBe(user.id)
    expect(readRefreshCookie(response)).toBeDefined()
    const session = required(server.db.sessions().at(-1), "session")
    expect(server.db.sessions()).toHaveLength(2)
    expect(session).toMatchObject({ userId: user.id, amr: ["pop"] })
    expect(flows(server)).toEqual([])
    expect(events(server, "passkeySigninCompleted")[0]?.data).toMatchObject({
      passkeyId: passkey.id,
      userId: user.id,
      authSessionId: session.id
    })
    expect(server.sentNotifications).toHaveLength(1)
    expect(server.sentNotifications[0]?.session.amr).toEqual(["pop"])

    const profile = await api(server, "/user", {
      token: body.token,
      body: { name: "Ada" }
    })
    expect(profile.status).toBe(200)
  })

  it("returns the session credential in the body under bearer transport", async () => {
    const { server, authenticator } = await userWithPasskey()
    const attempt = await startSignIn(server)

    const response = await api(server, "/sign-in/passkey", {
      bearer: true,
      body: {
        passkeySigninAttemptId: attempt.passkeySigninAttemptId,
        ...(await authenticator.assertion(attempt.webauthnChallenge))
      }
    })

    expect(response.status).toBe(200)
    expect(response.headers.getSetCookie()).toEqual([])
    expect(await response.json()).toMatchObject({
      sessionToken: expect.any(String),
      token: expect.any(String)
    })
  })

  it.each<[string, AssertionOptions, number, string]>([
    [
      "another origin",
      { origin: "https://evil.example.com" },
      400,
      "invalidWebauthnAuthenticatorData"
    ],
    [
      "another RP ID",
      { rpId: "evil.example.com" },
      400,
      "invalidWebauthnAuthenticatorData"
    ],
    [
      "no user verification",
      { flags: AUTHENTICATOR_FLAG.UP },
      400,
      "invalidWebauthnAuthenticatorData"
    ],
    [
      "no user presence",
      { flags: AUTHENTICATOR_FLAG.UV },
      400,
      "invalidWebauthnAuthenticatorData"
    ],
    [
      "an attested credential flag",
      { flags: VERIFIED | AUTHENTICATOR_FLAG.AT },
      400,
      "invalidWebauthnAuthenticatorData"
    ],
    [
      "backed up but not backup eligible",
      { flags: VERIFIED | AUTHENTICATOR_FLAG.BS },
      400,
      "invalidWebauthnAuthenticatorData"
    ],
    [
      "an extension",
      { extensions: credProtect(3) },
      400,
      "invalidWebauthnAuthenticatorData"
    ],
    [
      "trailing bytes",
      { trailing: new Uint8Array(1) },
      400,
      "invalidWebauthnAuthenticatorData"
    ],
    [
      "a registration's client data",
      { type: "webauthn.create" },
      400,
      "invalidWebauthnAuthenticatorData"
    ],
    [
      "a cross-origin frame",
      { crossOrigin: true },
      400,
      "invalidWebauthnAuthenticatorData"
    ],
    [
      "client data that is not JSON",
      { clientData: "{" },
      400,
      "invalidWebauthnClientDataJSON"
    ],
    [
      "client data of another type",
      { type: "payment.get" },
      400,
      "invalidWebauthnClientDataJSON"
    ],
    [
      "no user verification and client data that is not JSON",
      { flags: AUTHENTICATOR_FLAG.UP, clientData: "{" },
      400,
      "invalidWebauthnAuthenticatorData"
    ],
    [
      "another RP ID and client data that is not JSON",
      { rpId: "evil.example.com", clientData: "{" },
      400,
      "invalidWebauthnAuthenticatorData"
    ],
    [
      "an extension and client data of another type",
      { extensions: credProtect(3), type: "payment.get" },
      400,
      "invalidWebauthnAuthenticatorData"
    ],
    [
      "trailing bytes and client data that is not JSON",
      { trailing: new Uint8Array(1), clientData: "{" },
      400,
      "invalidWebauthnAuthenticatorData"
    ],
    ["a tampered signature", { tamper: true }, 401, "invalidWebauthnSignature"],
    [
      "a signature that is not ASN.1",
      { rawSignature: true },
      401,
      "invalidWebauthnSignature"
    ]
  ])("refuses an assertion with %s", async (_, options, status, code) => {
    const { server, authenticator } = await userWithPasskey()

    const response = await signInWithPasskey(server, authenticator, options)

    expect(response.status).toBe(status)
    expect(await codeOf(response)).toBe(code)
    expect(server.db.sessions()).toHaveLength(1)
    expect(flows(server)).toHaveLength(1)
  })

  it("accepts a backed-up passkey", async () => {
    const { server, authenticator } = await userWithPasskey()

    const response = await signInWithPasskey(server, authenticator, {
      flags: VERIFIED | AUTHENTICATOR_FLAG.BE | AUTHENTICATOR_FLAG.BS,
      signCount: 12
    })

    expect(response.status).toBe(200)
  })

  it("logs a signature that does not verify", async () => {
    const { server, user, authenticator, passkey } = await userWithPasskey()

    await signInWithPasskey(server, authenticator, { tamper: true })

    expect(
      events(server, "passkeySigninSignatureVerificationFailed")[0]?.data
    ).toMatchObject({ passkeyId: passkey.id, userId: user.id })
  })

  it("refuses a challenge the attempt did not issue", async () => {
    const { server, authenticator } = await userWithPasskey()
    const attempt = await startSignIn(server)
    const other = await startSignIn(server)

    const response = await api(server, "/sign-in/passkey", {
      body: {
        passkeySigninAttemptId: attempt.passkeySigninAttemptId,
        ...(await authenticator.assertion(other.webauthnChallenge))
      }
    })

    expect(response.status).toBe(400)
    expect(await codeOf(response)).toBe("invalidWebauthnAuthenticatorData")
    expect(server.db.sessions()).toHaveLength(1)
  })

  it("refuses a replayed assertion", async () => {
    const { server, authenticator } = await userWithPasskey()
    const attempt = await startSignIn(server)
    const body = {
      passkeySigninAttemptId: attempt.passkeySigninAttemptId,
      ...(await authenticator.assertion(attempt.webauthnChallenge))
    }

    const first = await api(server, "/sign-in/passkey", { body })
    const replay = await api(server, "/sign-in/passkey", { body })

    expect(first.status).toBe(200)
    expect(replay.status).toBe(404)
    expect(await codeOf(replay)).toBe("passkeySigninAttemptNotFound")
    expect(server.db.sessions()).toHaveLength(2)
  })

  it("lets exactly one of several concurrent verifies sign in", async () => {
    const { server, authenticator } = await userWithPasskey()
    const attempt = await startSignIn(server)
    const body = {
      passkeySigninAttemptId: attempt.passkeySigninAttemptId,
      ...(await authenticator.assertion(attempt.webauthnChallenge))
    }

    const responses = await Promise.all(
      Array.from({ length: 6 }, () => api(server, "/sign-in/passkey", { body }))
    )

    const statuses = responses.map((response) => response.status)
    expect(statuses.filter((status) => status === 200)).toHaveLength(1)
    expect(
      statuses.filter((status) => status === 404 || status === 409)
    ).toHaveLength(5)
    expect(server.db.sessions()).toHaveLength(2)
    expect(flows(server)).toEqual([])
  })

  it("refuses a credential that is not registered", async () => {
    const { server } = await userWithPasskey()

    const response = await signInWithPasskey(
      server,
      await createAuthenticator()
    )

    expect(response.status).toBe(404)
    expect(await codeOf(response)).toBe("passkeyNotFound")
    expect(server.db.sessions()).toHaveLength(1)
  })

  it("refuses one passkey's signature under another's credential id", async () => {
    const { server, authenticator } = await userWithPasskey()
    const grace = await signInWithCode(server, "grace@example.com")
    const hers = await createAuthenticator()
    await registerPasskey(server, grace.token, hers)
    const attempt = await startSignIn(server)

    const response = await api(server, "/sign-in/passkey", {
      body: {
        passkeySigninAttemptId: attempt.passkeySigninAttemptId,
        ...(await hers.assertion(attempt.webauthnChallenge)),
        webauthnCredentialId: authenticator.webauthnCredentialId
      }
    })

    expect(response.status).toBe(401)
    expect(await codeOf(response)).toBe("invalidWebauthnSignature")
    expect(server.db.sessions()).toHaveLength(2)
  })

  it("expires an attempt after an hour", async () => {
    const { server, authenticator } = await userWithPasskey()
    const attempt = await startSignIn(server)
    const body = {
      passkeySigninAttemptId: attempt.passkeySigninAttemptId,
      ...(await authenticator.assertion(attempt.webauthnChallenge))
    }
    const age = (milliseconds: number) =>
      server.db.update({
        table: "verifications",
        where: { id: { eq: attempt.passkeySigninAttemptId } },
        values: { createdAt: new Date(Date.now() - milliseconds) }
      })

    await age(HOUR)
    const expired = await api(server, "/sign-in/passkey", { body })
    expect(expired.status).toBe(404)
    expect(await codeOf(expired)).toBe("passkeySigninAttemptNotFound")
    const cancelled = await api(server, "/sign-in/passkey/cancel", {
      body: { passkeySigninAttemptId: attempt.passkeySigninAttemptId }
    })
    expect(cancelled.status).toBe(404)

    await age(HOUR - 60_000)
    expect((await api(server, "/sign-in/passkey", { body })).status).toBe(200)
  })

  it("sweeps expired attempts when the next one starts", async () => {
    const server = await createTestServer()
    const stale = await startSignIn(server)
    await server.db.update({
      table: "verifications",
      where: { id: { eq: stale.passkeySigninAttemptId } },
      values: { createdAt: new Date(Date.now() - HOUR - 1000) }
    })

    const fresh = await startSignIn(server)

    expect(flows(server).map((flow) => flow.id)).toEqual([
      fresh.passkeySigninAttemptId
    ])
  })

  it("cancels an attempt, after which its assertion is refused", async () => {
    const { server, authenticator } = await userWithPasskey()
    const attempt = await startSignIn(server)
    const { passkeySigninAttemptId } = attempt

    const cancelled = await api(server, "/sign-in/passkey/cancel", {
      body: { passkeySigninAttemptId }
    })
    const again = await api(server, "/sign-in/passkey/cancel", {
      body: { passkeySigninAttemptId }
    })
    const late = await api(server, "/sign-in/passkey", {
      body: {
        passkeySigninAttemptId,
        ...(await authenticator.assertion(attempt.webauthnChallenge))
      }
    })

    expect(cancelled.status).toBe(204)
    expect(again.status).toBe(404)
    expect(late.status).toBe(404)
    expect(await codeOf(late)).toBe("passkeySigninAttemptNotFound")
    expect(flows(server)).toEqual([])
    expect(server.db.sessions()).toHaveLength(1)
  })

  it("does not take another flow's id for an attempt", async () => {
    const { server, token, authenticator } = await userWithPasskey()
    const challenge = await start(server, token, "/user/delete/start")
    const identityRow = required(
      flows(server).find((flow) => flow.verifyingActionId),
      "identity row"
    )

    const response = await api(server, "/sign-in/passkey", {
      body: {
        passkeySigninAttemptId: identityRow.id,
        ...(await authenticator.assertion(challenge))
      }
    })
    const cancelled = await api(server, "/sign-in/passkey/cancel", {
      body: { passkeySigninAttemptId: identityRow.id }
    })

    expect(response.status).toBe(404)
    expect(cancelled.status).toBe(404)
    expect(flows(server)).toHaveLength(2)
  })

  it("refuses values that are not base64url, and unknown fields", async () => {
    const { server, authenticator } = await userWithPasskey()
    const attempt = await startSignIn(server)
    const assertion = await authenticator.assertion(attempt.webauthnChallenge)
    const { passkeySigninAttemptId } = attempt

    for (const field of [
      "webauthnCredentialId",
      "webauthnAuthenticatorData",
      "webauthnClientDataJSON",
      "webauthnSignature"
    ]) {
      const response = await api(server, "/sign-in/passkey", {
        body: { passkeySigninAttemptId, ...assertion, [field]: "***" }
      })
      expect(response.status, field).toBe(400)
      expect(await codeOf(response), field).toBe("invalidField")
    }
    const extra = await api(server, "/sign-in/passkey", {
      body: { passkeySigninAttemptId, ...assertion, userId: "someone" }
    })
    expect(extra.status).toBe(400)
    expect(server.db.sessions()).toHaveLength(1)
  })

  it("derives the origin from baseURL when one is set", async () => {
    const server = await createTestServer({
      baseURL: "https://app.example.com"
    })
    const { token } = await signInWithCode(server)
    const authenticator = await createAuthenticator()
    await registerPasskey(server, token, authenticator)

    const attempt = await startSignIn(server)
    const response = await server.auth.handler(
      request("POST", "/api/auth/sign-in/passkey", {
        origin: "http://internal.example.net",
        body: {
          passkeySigninAttemptId: attempt.passkeySigninAttemptId,
          ...(await authenticator.assertion(attempt.webauthnChallenge))
        }
      })
    )

    expect(response.status).toBe(200)
  })

  it("works on localhost with nothing configured, without a warning", async () => {
    vi.resetModules()
    const fresh = await import("../helpers/create-test-server")
    const server = await fresh.createTestServer()
    const origin = "http://localhost:3000"
    const local = (path: string, token?: string, body?: Body) =>
      server.auth.handler(
        request("POST", `/api/auth${path}`, {
          origin,
          ...(token ? { token } : {}),
          ...(body ? { body } : {}),
          headers: { "x-auth-transport": "bearer" }
        })
      )
    const { token } = await signInWithCode(server)
    const authenticator = await createAuthenticator()
    const started = await local(`${REGISTER}/start`, token)
    const tokens = (await started.json()) as Record<string, string>
    const {
      identityVerificationSessionToken,
      passkeyRegistrationSessionToken
    } = tokens
    await local("/user/verify/send-code", token, {
      identityVerificationSessionToken
    })
    await local("/user/verify", token, {
      identityVerificationSessionToken,
      code: required(server.sentCodes.at(-1), "code").code
    })
    const set = await local(
      `${REGISTER}/set-passkey-webauthn-credential`,
      token,
      {
        passkeyRegistrationSessionToken,
        webauthnAuthenticatorData: await authenticator.registration({
          rpId: "localhost"
        })
      }
    )
    expect(set.status).toBe(200)
    await local(`${REGISTER}/set-passkey-name`, token, {
      passkeyRegistrationSessionToken,
      passkeyName: "Local"
    })

    const attempt = (await (await local("/sign-in/passkey/start")).json()) as {
      passkeySigninAttemptId: string
      webauthnChallenge: string
    }
    const response = await local("/sign-in/passkey", undefined, {
      passkeySigninAttemptId: attempt.passkeySigninAttemptId,
      ...(await authenticator.assertion(attempt.webauthnChallenge, {
        rpId: "localhost",
        origin
      }))
    })

    expect(response.status).toBe(200)
    expect(originWarnings(server)).toEqual([])
  })
})

describe("an app at another address than the server", () => {
  const API = "https://api.example.com"
  const ANDROID = `android:apk-key-hash:${"A".repeat(43)}`

  async function serverWithPasskey(
    options: Parameters<typeof createTestServer>[0],
    rpId = RP_ID
  ) {
    const server = await createTestServer(options)
    const { token } = await signInWithCode(server)
    const authenticator = await createAuthenticator()
    const set = async () => {
      await start(server, token, `${REGISTER}/start`)
      await verifyWithCode(server, token)
      return api(server, `${REGISTER}/set-passkey-webauthn-credential`, {
        token,
        body: {
          webauthnAuthenticatorData: await authenticator.registration({ rpId })
        }
      })
    }

    return { server, token, authenticator, set }
  }

  async function expectRefused(response: Response) {
    expect(response.status).toBe(400)
    expect(await codeOf(response)).toBe("invalidWebauthnAuthenticatorData")
  }

  it("accepts a front end in trustedOrigins, under the front end's host", async () => {
    const { server, token, authenticator } = await serverWithPasskey({
      baseURL: API,
      trustedOrigins: [ORIGIN]
    })
    await registerPasskey(server, token, authenticator)

    const signedIn = await signInWithPasskey(server, authenticator)
    const challenge = await start(server, token, "/user/delete/start")
    const verified = await api(server, "/user/verify/passkey", {
      token,
      body: await authenticator.assertion(challenge)
    })

    expect(signedIn.status).toBe(200)
    expect(verified.status).toBe(200)
    await expectRefused(
      await signInWithPasskey(server, authenticator, {
        rpId: "api.example.com"
      })
    )
  })

  it("still accepts the server's own origin beside a trusted one", async () => {
    const { server, token, authenticator } = await serverWithPasskey({
      baseURL: API,
      trustedOrigins: [ORIGIN]
    })
    await registerPasskey(
      server,
      token,
      authenticator,
      "Own",
      "api.example.com"
    )

    const response = await signInWithPasskey(server, authenticator, {
      origin: API,
      rpId: "api.example.com"
    })

    expect(response.status).toBe(200)
  })

  it("refuses an origin that is not listed", async () => {
    const unlisted = await serverWithPasskey({ baseURL: API })
    await expectRefused(await unlisted.set())

    const { server, token, authenticator } = await serverWithPasskey({
      baseURL: API
    })
    await registerPasskey(
      server,
      token,
      authenticator,
      "Own",
      "api.example.com"
    )
    await expectRefused(await signInWithPasskey(server, authenticator))
    expect(server.db.sessions()).toHaveLength(1)
  })

  it("refuses a passkey asserted under another RP ID than its own", async () => {
    const { server, token, authenticator } = await serverWithPasskey({
      baseURL: API,
      trustedOrigins: [ORIGIN]
    })
    await registerPasskey(server, token, authenticator)

    await expectRefused(
      await signInWithPasskey(server, authenticator, { origin: API })
    )
    await expectRefused(
      await signInWithPasskey(server, authenticator, {
        rpId: "api.example.com"
      })
    )
    expect(server.db.sessions()).toHaveLength(1)
  })

  it("accepts the fixed RP ID from its own host and its subdomains only", async () => {
    const { server, token, authenticator } = await serverWithPasskey({
      baseURL: API,
      trustedOrigins: [
        ORIGIN,
        "https://example.com",
        "https://app.example.org",
        "https://notexample.com"
      ],
      passkey: { relyingPartyId: "example.com" }
    })
    await registerPasskey(server, token, authenticator, "Fixed", "example.com")
    const from = (origin: string, rpId = "example.com") =>
      signInWithPasskey(server, authenticator, { origin, rpId })

    for (const origin of [ORIGIN, API, "https://example.com"]) {
      expect((await from(origin)).status, origin).toBe(200)
    }
    await expectRefused(await from("https://app.example.org"))
    await expectRefused(await from("https://notexample.com"))
    await expectRefused(await from("https://unlisted.example.com"))
    await expectRefused(await from(ORIGIN, RP_ID))
  })

  it("registers only under the fixed RP ID when one is set", async () => {
    const { set } = await serverWithPasskey({
      baseURL: API,
      trustedOrigins: [ORIGIN],
      passkey: { relyingPartyId: "example.com" }
    })

    await expectRefused(await set())
  })

  it("accepts an Android app only when listed and an RP ID is set", async () => {
    const android = { origin: ANDROID, rpId: "example.com" }
    const listed = await serverWithPasskey({
      trustedOrigins: [ANDROID],
      passkey: { relyingPartyId: "example.com" }
    })
    await registerPasskey(
      listed.server,
      listed.token,
      listed.authenticator,
      "Phone",
      "example.com"
    )
    expect(
      (await signInWithPasskey(listed.server, listed.authenticator, android))
        .status
    ).toBe(200)

    const unlisted = await serverWithPasskey({
      passkey: { relyingPartyId: "example.com" }
    })
    await registerPasskey(
      unlisted.server,
      unlisted.token,
      unlisted.authenticator,
      "Phone",
      "example.com"
    )
    await expectRefused(
      await signInWithPasskey(unlisted.server, unlisted.authenticator, android)
    )

    const noRelyingPartyId = await serverWithPasskey({
      trustedOrigins: [ANDROID]
    })
    await registerPasskey(
      noRelyingPartyId.server,
      noRelyingPartyId.token,
      noRelyingPartyId.authenticator
    )
    for (const rpId of [RP_ID, "example.com"]) {
      await expectRefused(
        await signInWithPasskey(
          noRelyingPartyId.server,
          noRelyingPartyId.authenticator,
          { origin: ANDROID, rpId }
        )
      )
    }
  })

  it("warns once per process when the origin comes from the request", async () => {
    vi.resetModules()
    const fresh = await import("../helpers/create-test-server")
    const signIn = async (options: Parameters<typeof createTestServer>[0]) => {
      const server = await fresh.createTestServer(options)
      const { token } = await signInWithCode(server)
      const authenticator = await createAuthenticator()
      await registerPasskey(server, token, authenticator)
      expect((await signInWithPasskey(server, authenticator)).status).toBe(200)

      return server
    }

    const pinned = await signIn({ baseURL: ORIGIN })
    const listed = await signIn({ baseURL: API, trustedOrigins: [ORIGIN] })
    const first = await signIn({})
    const second = await signIn({})

    expect(originWarnings(pinned)).toEqual([])
    expect(originWarnings(listed)).toEqual([])
    expect(originWarnings(first)).toEqual([
      {
        level: "warn",
        message: "passkey origin taken from the request; set baseURL to pin it",
        data: expect.objectContaining({ origin: ORIGIN })
      }
    ])
    expect(originWarnings(second)).toEqual([])
  })
})

describe("verifying identity with a passkey", () => {
  it("verifies the action its challenge was issued for, once", async () => {
    const { server, user, token, authenticator, passkey } =
      await userWithPasskey()
    const challenge = await start(server, token, "/user/delete/start")
    const assertion = await authenticator.assertion(challenge)

    const verified = await api(server, "/user/verify/passkey", {
      token,
      body: assertion
    })

    expect(verified.status).toBe(200)
    expect(await verified.json()).toEqual({
      verifyingAction: "account_deletion"
    })
    expect(
      readSetCookies(verified).get("__Host-auth-ts.identity-verification")
        ?.attributes
    ).toContain("Max-Age=0")
    expect(flows(server)).toHaveLength(1)
    expect(flows(server)[0]).toMatchObject({
      verifyingAction: "account_deletion",
      identityVerified: true
    })
    expect(
      events(server, "identityVerificationPasskeyVerificationCompleted")[0]
        ?.data
    ).toMatchObject({
      userId: user.id,
      passkeyId: passkey.id,
      accountDeletionSessionId: flows(server)[0]?.id
    })
    expect(server.sentCodes).toHaveLength(2)

    const replay = await api(server, "/user/verify/passkey", {
      token,
      body: assertion
    })
    expect(replay.status).toBe(401)
    expect(await codeOf(replay)).toBe("invalidCode")

    const deleted = await api(server, "/user", { token, method: "DELETE" })
    expect(deleted.status).toBe(204)
    expect(server.db.users()).toEqual([])
    expect(passkeys(server)).toEqual([])
  })

  it("lets exactly one of several concurrent verifies succeed", async () => {
    const { server, token, authenticator } = await userWithPasskey()
    const challenge = await start(server, token, "/user/delete/start")
    const body = await authenticator.assertion(challenge)

    const responses = await Promise.all(
      Array.from({ length: 6 }, () =>
        api(server, "/user/verify/passkey", { token, body })
      )
    )

    const statuses = responses.map((response) => response.status).sort()
    expect(statuses.shift()).toBe(200)
    expect([401, 409]).toEqual(expect.arrayContaining(statuses))
    expect(flows(server)).toHaveLength(1)
    expect(flows(server)[0]?.identityVerified).toBe(true)
  })

  it("refuses another user's passkey", async () => {
    const { server, authenticator } = await userWithPasskey()
    const grace = await signInWithCode(server, "grace@example.com")
    const challenge = await start(server, grace.token, "/user/delete/start")

    const response = await api(server, "/user/verify/passkey", {
      token: grace.token,
      body: await authenticator.assertion(challenge)
    })

    expect(response.status).toBe(403)
    expect(await codeOf(response)).toBe("userMismatch")
    expect(flows(server).every((flow) => !flow.identityVerified)).toBe(true)
    expect(flows(server)).toHaveLength(2)
  })

  it.each<[string, AssertionOptions, number, string]>([
    [
      "another origin",
      { origin: "https://evil.example.com" },
      400,
      "invalidWebauthnAuthenticatorData"
    ],
    [
      "another RP ID",
      { rpId: "evil.example.com" },
      400,
      "invalidWebauthnAuthenticatorData"
    ],
    [
      "no user verification",
      { flags: AUTHENTICATOR_FLAG.UP },
      400,
      "invalidWebauthnAuthenticatorData"
    ],
    [
      "client data that is not JSON",
      { clientData: "[" },
      400,
      "invalidWebauthnClientDataJSON"
    ],
    [
      "no user verification and client data that is not JSON",
      { flags: AUTHENTICATOR_FLAG.UP, clientData: "[" },
      400,
      "invalidWebauthnAuthenticatorData"
    ],
    [
      "another RP ID and client data that is not JSON",
      { rpId: "evil.example.com", clientData: "[" },
      400,
      "invalidWebauthnAuthenticatorData"
    ],
    ["a tampered signature", { tamper: true }, 401, "invalidWebauthnSignature"]
  ])("refuses an assertion with %s", async (_, options, status, code) => {
    const { server, token, authenticator } = await userWithPasskey()
    const challenge = await start(server, token, "/user/delete/start")

    const response = await api(server, "/user/verify/passkey", {
      token,
      body: await authenticator.assertion(challenge, options)
    })

    expect(response.status).toBe(status)
    expect(await codeOf(response)).toBe(code)
    expect(flows(server)).toHaveLength(2)
    expect(flows(server).every((flow) => !flow.identityVerified)).toBe(true)
  })

  it("logs a signature that does not verify", async () => {
    const { server, token, authenticator, passkey } = await userWithPasskey()
    const challenge = await start(server, token, "/user/delete/start")

    await api(server, "/user/verify/passkey", {
      token,
      body: await authenticator.assertion(challenge, { tamper: true })
    })

    expect(
      events(
        server,
        "identityVerificationPasskeyWebauthnSignatureVerificationFailed"
      )[0]?.data
    ).toMatchObject({ passkeyId: passkey.id })
  })

  it("refuses a challenge from a sign-in attempt or another action", async () => {
    const { server, token, authenticator } = await userWithPasskey()
    const earlier = await start(server, token, "/user/update-email/start")
    await start(server, token, "/user/delete/start")
    const attempt = await startSignIn(server)

    for (const challenge of [earlier, attempt.webauthnChallenge]) {
      const response = await api(server, "/user/verify/passkey", {
        token,
        body: await authenticator.assertion(challenge)
      })
      expect(response.status).toBe(400)
      expect(await codeOf(response)).toBe("invalidWebauthnAuthenticatorData")
    }
    expect(flows(server).every((flow) => !flow.identityVerified)).toBe(true)
  })

  it("does not sign in with an identity check's assertion", async () => {
    const { server, token, authenticator } = await userWithPasskey()
    const challenge = await start(server, token, "/user/delete/start")
    const attempt = await startSignIn(server)

    const response = await api(server, "/sign-in/passkey", {
      body: {
        passkeySigninAttemptId: attempt.passkeySigninAttemptId,
        ...(await authenticator.assertion(challenge))
      }
    })

    expect(response.status).toBe(400)
    expect(server.db.sessions()).toHaveLength(1)
  })

  it("refuses an unknown credential, a missing check and a signed-out caller", async () => {
    const { server, token, authenticator } = await userWithPasskey()
    const none = await api(server, "/user/verify/passkey", {
      token,
      body: await authenticator.assertion("AAAA")
    })
    expect(none.status).toBe(401)
    expect(await codeOf(none)).toBe("invalidCode")

    const challenge = await start(server, token, "/user/delete/start")
    const unknown = await api(server, "/user/verify/passkey", {
      token,
      body: await (await createAuthenticator()).assertion(challenge)
    })
    expect(unknown.status).toBe(404)
    expect(await codeOf(unknown)).toBe("passkeyNotFound")

    const signedOut = await api(server, "/user/verify/passkey", {
      body: await authenticator.assertion(challenge)
    })
    expect(signedOut.status).toBe(401)
    expect(await codeOf(signedOut)).toBe("unauthenticated")
  })

  it("binds the check to the session that started it", async () => {
    const { server, token, authenticator } = await userWithPasskey()
    const challenge = await start(server, token, "/user/delete/start")
    const other = await signInAgain(server, "ada@example.com")

    const response = await api(server, "/user/verify/passkey", {
      token: other.token,
      body: await authenticator.assertion(challenge)
    })

    expect(response.status).toBe(403)
    expect(await codeOf(response)).toBe("sessionMismatch")
  })

  it("expires with the identity check", async () => {
    const { server, token, authenticator } = await userWithPasskey()
    const challenge = await start(server, token, "/user/delete/start")
    const identityRow = required(
      flows(server).find((flow) => flow.verifyingActionId),
      "identity row"
    )
    await server.db.update({
      table: "verifications",
      where: { id: { eq: identityRow.id } },
      values: { createdAt: new Date(Date.now() - HOUR) }
    })

    const response = await api(server, "/user/verify/passkey", {
      token,
      body: await authenticator.assertion(challenge)
    })

    expect(response.status).toBe(401)
    expect(await codeOf(response)).toBe("invalidCode")
  })

  it("is cancelled with its action", async () => {
    const { server, token, authenticator } = await userWithPasskey()
    const challenge = await start(server, token, "/user/delete/start")
    const assertion = await authenticator.assertion(challenge)

    const cancelled = await api(server, "/user/verify/cancel", { token })
    const late = await api(server, "/user/verify/passkey", {
      token,
      body: assertion
    })

    expect(cancelled.status).toBe(200)
    expect(late.status).toBe(401)
    expect(flows(server)).toEqual([])
  })

  it("verifies a second passkey registration", async () => {
    const { server, token, authenticator } = await userWithPasskey()
    const second = await createAuthenticator()
    const challenge = await start(server, token, `${REGISTER}/start`)

    const verified = await api(server, "/user/verify/passkey", {
      token,
      body: await authenticator.assertion(challenge)
    })
    const set = await api(
      server,
      `${REGISTER}/set-passkey-webauthn-credential`,
      {
        token,
        body: { webauthnAuthenticatorData: await second.registration() }
      }
    )
    const named = await api(server, `${REGISTER}/set-passkey-name`, {
      token,
      body: { passkeyName: "Phone" }
    })

    expect([verified.status, set.status, named.status]).toEqual([200, 200, 200])
    expect(passkeys(server).map((passkey) => passkey.name)).toEqual([
      "Laptop",
      "Phone"
    ])
    expect((await signInWithPasskey(server, second)).status).toBe(200)
  })
})

describe("deleting a passkey", () => {
  const DELETE = "/user/passkeys/delete"

  it("deletes the passkey the deletion was started for", async () => {
    const { server, user, token, authenticator, passkey } =
      await userWithPasskey()
    const challenge = await start(server, token, `${DELETE}/start`, {
      passkeyId: passkey.id
    })
    expect(flows(server).find((flow) => !flow.verifyingActionId)).toMatchObject(
      {
        verifyingAction: "passkey_deletion",
        passkeyId: passkey.id
      }
    )
    expect(events(server, "passkeyDeletionStarted")[0]?.data).toMatchObject({
      userId: user.id,
      passkeyId: passkey.id
    })

    const early = await api(server, `/user/passkeys/${passkey.id}`, {
      token,
      method: "DELETE"
    })
    expect(early.status).toBe(403)
    expect(await codeOf(early)).toBe("verificationRequired")

    await api(server, "/user/verify/passkey", {
      token,
      body: await authenticator.assertion(challenge)
    })
    const deleted = await api(server, `/user/passkeys/${passkey.id}`, {
      token,
      method: "DELETE"
    })

    expect(deleted.status).toBe(204)
    expect(
      readSetCookies(deleted).get("__Host-auth-ts.passkey-deletion")?.attributes
    ).toContain("Max-Age=0")
    expect(passkeys(server)).toEqual([])
    expect(flows(server)).toEqual([])
    expect(events(server, "passkeyDeletionCompleted")[0]?.data).toMatchObject({
      userId: user.id,
      passkeyId: passkey.id
    })
    expect(server.sentPasskeyChanges.at(-1)).toMatchObject({
      change: "deleted",
      emailAddress: "ada@example.com",
      passkeyName: "Laptop"
    })

    const signIn = await signInWithPasskey(server, authenticator)
    expect(signIn.status).toBe(404)
    expect(await codeOf(signIn)).toBe("passkeyNotFound")
  })

  it("does not start for another user's passkey, or one that does not exist", async () => {
    const { server, passkey } = await userWithPasskey()
    const grace = await signInWithCode(server, "grace@example.com")

    for (const passkeyId of [passkey.id, "missing", 7, undefined]) {
      const response = await api(server, `${DELETE}/start`, {
        token: grace.token,
        body: { passkeyId }
      })
      expect(response.status).toBe(404)
      expect(await codeOf(response)).toBe("passkeyNotFound")
    }
    expect(flows(server)).toEqual([])
    expect(passkeys(server)).toHaveLength(1)
  })

  it("deletes only the passkey named at the start", async () => {
    const { server, token, passkey } = await userWithPasskey()
    const other = await registerPasskey(
      server,
      token,
      await createAuthenticator(),
      "Phone"
    )
    await start(server, token, `${DELETE}/start`, { passkeyId: passkey.id })
    await verifyWithCode(server, token)

    const wrong = await api(server, `/user/passkeys/${other.id}`, {
      token,
      method: "DELETE"
    })

    expect(wrong.status).toBe(404)
    expect(await codeOf(wrong)).toBe("passkeyNotFound")
    expect(passkeys(server)).toHaveLength(2)

    const right = await api(server, `/user/passkeys/${passkey.id}`, {
      token,
      method: "DELETE"
    })
    expect(right.status).toBe(204)
    expect(passkeys(server).map((row) => row.id)).toEqual([other.id])
  })

  it("lets exactly one of several concurrent deletions through", async () => {
    const { server, token, passkey } = await userWithPasskey()
    await start(server, token, `${DELETE}/start`, { passkeyId: passkey.id })
    await verifyWithCode(server, token)

    const responses = await Promise.all(
      Array.from({ length: 4 }, () =>
        api(server, `/user/passkeys/${passkey.id}`, { token, method: "DELETE" })
      )
    )

    const statuses = responses.map((response) => response.status).sort()
    expect(statuses.shift()).toBe(204)
    expect([401, 409]).toEqual(expect.arrayContaining(statuses))
    expect(
      server.sentPasskeyChanges.filter(({ change }) => change === "deleted")
    ).toHaveLength(1)
  })

  it("answers conflict when the deletion is claimed between the read and the claim", async () => {
    const { server, token, passkey } = await userWithPasskey()
    await start(server, token, `${DELETE}/start`, { passkeyId: passkey.id })
    await verifyWithCode(server, token)
    loseClaim(server.db)

    const response = await api(server, `/user/passkeys/${passkey.id}`, {
      token,
      method: "DELETE"
    })

    expect(response.status).toBe(409)
    expect(await codeOf(response)).toBe("conflict")
    expect(passkeys(server)).toHaveLength(1)
  })

  it("takes other pending deletions of the same passkey with it", async () => {
    const { server, token, passkey } = await userWithPasskey()
    const other = await signInAgain(server, "ada@example.com")
    const pending = await api(server, `${DELETE}/start`, {
      token: other.token,
      bearer: true,
      body: { passkeyId: passkey.id }
    })
    const { passkeyDeletionSessionToken } = (await pending.json()) as Record<
      string,
      string
    >
    await start(server, token, `${DELETE}/start`, { passkeyId: passkey.id })
    await verifyWithCode(server, token)

    const deleted = await api(server, `/user/passkeys/${passkey.id}`, {
      token,
      method: "DELETE"
    })

    expect(deleted.status).toBe(204)
    expect(flows(server).filter((flow) => flow.passkeyId)).toEqual([])
    const late = await api(server, `/user/passkeys/${passkey.id}`, {
      token: other.token,
      method: "DELETE",
      bearer: true,
      body: { passkeyDeletionSessionToken }
    })
    expect(late.status).toBe(401)
  })

  it("answers conflict when the passkey is already gone", async () => {
    const { server, token, passkey } = await userWithPasskey()
    await start(server, token, `${DELETE}/start`, { passkeyId: passkey.id })
    await verifyWithCode(server, token)
    await server.db.delete({ table: "passkeys", where: {} })

    const response = await api(server, `/user/passkeys/${passkey.id}`, {
      token,
      method: "DELETE"
    })

    expect(response.status).toBe(409)
    expect(await codeOf(response)).toBe("conflict")
    expect(flows(server)).toEqual([])
  })

  it("cancels: before verification through the identity check, after it directly", async () => {
    const { server, token, passkey } = await userWithPasskey()
    await start(server, token, `${DELETE}/start`, { passkeyId: passkey.id })

    const early = await api(server, `${DELETE}/cancel`, { token })
    expect(early.status).toBe(403)
    const viaIdentity = await api(server, "/user/verify/cancel", { token })
    expect(await viaIdentity.json()).toEqual({
      verifyingAction: "passkey_deletion"
    })
    expect(flows(server)).toEqual([])

    await start(server, token, `${DELETE}/start`, { passkeyId: passkey.id })
    await verifyWithCode(server, token)
    const cancelled = await api(server, `${DELETE}/cancel`, { token })
    expect(cancelled.status).toBe(204)
    expect(flows(server)).toEqual([])

    const late = await api(server, `/user/passkeys/${passkey.id}`, {
      token,
      method: "DELETE"
    })
    expect(late.status).toBe(401)
    expect(passkeys(server)).toHaveLength(1)
  })
})

describe("clean-up without cascade", () => {
  it("takes a deleted user's passkeys and passkey flows, and nobody else's", async () => {
    const { server, token, authenticator, passkey } = await userWithPasskey()
    const grace = await signInWithCode(server, "grace@example.com")
    const hers = await createAuthenticator()
    await registerPasskey(server, grace.token, hers)
    await start(server, grace.token, `${REGISTER}/start`)
    const other = await signInAgain(server, "ada@example.com")
    await api(server, "/user/passkeys/delete/start", {
      token: other.token,
      bearer: true,
      body: { passkeyId: passkey.id }
    })
    await api(server, `${REGISTER}/start`, { token: other.token, bearer: true })
    await start(server, token, "/user/delete/start")
    await verifyWithCode(server, token)

    const deleted = await api(server, "/user", { token, method: "DELETE" })

    expect(deleted.status).toBe(204)
    expect(passkeys(server).map((row) => row.userId)).toEqual([grace.user.id])
    expect(new Set(flows(server).map((flow) => flow.userId))).toEqual(
      new Set([grace.user.id])
    )
    const signIn = await signInWithPasskey(server, authenticator)
    expect(signIn.status).toBe(404)
    expect((await signInWithPasskey(server, hers)).status).toBe(200)
  })

  it("takes a revoked session's passkey flows with it", async () => {
    const { server, token, passkey } = await userWithPasskey()
    const other = await signInAgain(server, "ada@example.com")
    const [first, second] = server.db.sessions()
    for (const [path, body] of [
      [`${REGISTER}/start`, undefined],
      ["/user/passkeys/delete/start", { passkeyId: passkey.id }]
    ] as const) {
      await api(server, path, {
        token: other.token,
        bearer: true,
        ...(body ? { body } : {})
      })
    }
    expect(flows(server)).toHaveLength(4)
    await start(server, token, "/sessions/revoke/start")
    await verifyWithCode(server, token)

    const revoked = await api(server, `/sessions/${second?.id}`, {
      token,
      method: "DELETE"
    })

    expect(revoked.status).toBe(204)
    expect(flows(server)).toEqual([])
    expect(server.db.sessions().map((session) => session.id)).toEqual([
      first?.id
    ])
    expect(passkeys(server)).toHaveLength(1)
  })

  it("takes a signed-out session's passkey flows with it", async () => {
    const { server, token } = await userWithPasskey()
    await start(server, token, `${REGISTER}/start`)
    expect(flows(server)).toHaveLength(2)

    await api(server, "/sign-out", { token, bearer: true, body: {} })

    expect(flows(server)).toEqual([])
  })
})
