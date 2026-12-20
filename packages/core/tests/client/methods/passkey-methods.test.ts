import { afterEach, describe, expect, it, vi } from "vitest"
import { createAuthClient } from "../../../src/client/core/create-auth-client"
import { AuthError } from "../../../src/client/lib/auth-error"
import type { SessionStorage } from "../../../src/client/lib/session-storage"
import type {
  WebauthnAdapter,
  WebauthnCreateOptions,
  WebauthnGetOptions
} from "../../../src/client/lib/webauthn"
import {
  base64urlToBytes,
  bytesToBase64url
} from "../../../src/shared/base64url"
import { createTestServer } from "../../helpers/create-test-server"
import { required } from "../../helpers/required"
import { createAuthenticator, ORIGIN } from "../../helpers/webauthn"
import { fakeAccessToken, fakeAuthServer } from "../helpers/fake-auth-server"

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function memoryStorage(): SessionStorage {
  const items = new Map<string, string>()

  return {
    getItem: async (key) => items.get(key) ?? null,
    setItem: async (key, value) => {
      items.set(key, value)
    },
    removeItem: async (key) => {
      items.delete(key)
    }
  }
}

async function nativeClient(
  options: Parameters<typeof createTestServer>[0] = {},
  passkey?: { relyingPartyId: string }
) {
  const server = await createTestServer(options)
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) =>
    server.auth.handler(new Request(input as string, init))
  )
  const authenticator = await createAuthenticator()
  const gets: WebauthnGetOptions[] = []
  const creates: WebauthnCreateOptions[] = []
  const webauthn: WebauthnAdapter = {
    get: (options) => {
      gets.push(options)
      return authenticator.assertion(options.challenge)
    },
    create: (options) => {
      creates.push(options)
      return authenticator.registration()
    }
  }
  const client = createAuthClient({
    baseURL: ORIGIN,
    sessionStorage: memoryStorage(),
    webauthn,
    ...(passkey ? { passkey } : {})
  })
  const lastCode = () => required(server.sentCodes.at(-1), "code").code
  await client.sendSignInCode({ email: "ada@example.com" })
  const { user } = await client.signInWithCode({ code: lastCode() })

  return {
    server,
    client,
    user,
    authenticator,
    webauthn,
    gets,
    creates,
    lastCode
  }
}

describe("passkeys against the real server, through a native adapter", () => {
  it("registers, signs in, verifies identity and deletes", async () => {
    const { server, client, user, authenticator, gets, creates, lastCode } =
      await nativeClient()

    await client.startPasskeyRegistration()
    await client.sendIdentityCode()
    await client.verifyIdentity({ code: lastCode() })
    const suggestion = await client.setPasskeyWebauthnCredential({
      userName: "ada@example.com",
      relyingPartyName: "Example"
    })
    const passkey = await client.setPasskeyName({ passkeyName: "Phone" })

    expect(suggestion).toEqual({ passkeyNameSuggestion: null })
    expect(creates).toHaveLength(1)
    expect(creates[0]).toMatchObject({
      userId: user.id,
      userName: "ada@example.com",
      relyingPartyName: "Example",
      excludeCredentialIds: []
    })
    expect(passkey).toMatchObject({
      name: "Phone",
      webauthnCredentialId: authenticator.webauthnCredentialId
    })
    expect(passkey.createdAt).toBeInstanceOf(Date)
    expect(passkey.updatedAt).toBeInstanceOf(Date)
    expect(await client.listPasskeys()).toEqual([passkey])

    await client.signOut()
    expect(await client.getToken()).toBeNull()
    const signedIn = await client.signInWithPasskey()

    expect(signedIn.user.id).toBe(user.id)
    expect(gets[0]?.allowCredentialIds).toBeUndefined()
    expect(gets[0]?.mediation).toBeUndefined()
    expect(server.db.sessions().at(-1)?.amr).toEqual(["pop"])
    expect(await client.getToken()).toBe(signedIn.token)

    await client.startPasskeyDeletion({ passkeyId: passkey.id })
    const verified = await client.verifyIdentityWithPasskey()
    await client.deletePasskey({ id: passkey.id })

    expect(verified).toEqual({ verifyingAction: "passkey_deletion" })
    expect(gets[1]?.allowCredentialIds).toEqual([
      authenticator.webauthnCredentialId
    ])
    expect(await client.listPasskeys()).toEqual([])
    expect(server.db.rows("verifications")).toEqual([])
    await expect(client.signInWithPasskey()).rejects.toMatchObject({
      errorCode: "passkey_not_found"
    })
  })

  it("excludes the passkeys the user already has when creating one", async () => {
    const { client, authenticator, creates, lastCode } = await nativeClient()
    for (const passkeyName of ["First", "Second"]) {
      await client.startPasskeyRegistration()
      await client.sendIdentityCode()
      await client.verifyIdentity({ code: lastCode() })
      const set = client.setPasskeyWebauthnCredential({ userName: "ada" })
      if (passkeyName === "First") {
        await set
        await client.setPasskeyName({ passkeyName })
      } else {
        await expect(set).rejects.toMatchObject({
          errorCode: "webauthn_credential_id_already_used"
        })
        await client.cancelPasskeyRegistration()
      }
    }

    expect(creates[1]?.excludeCredentialIds).toEqual([
      authenticator.webauthnCredentialId
    ])
  })

  it("cancels a sign-in attempt and a verified deletion", async () => {
    const { server, client, lastCode } = await nativeClient()
    await client.startPasskeySignIn()
    expect(server.db.rows("verifications")).toHaveLength(1)

    await client.cancelPasskeySignIn()

    expect(server.db.rows("verifications")).toEqual([])
    const sent = vi.mocked(globalThis.fetch).mock.calls.length
    await expect(client.cancelPasskeySignIn()).resolves.toBeUndefined()
    expect(vi.mocked(globalThis.fetch).mock.calls).toHaveLength(sent)

    await client.startPasskeyRegistration()
    await client.sendIdentityCode()
    await client.verifyIdentity({ code: lastCode() })
    await client.setPasskeyWebauthnCredential({ userName: "ada" })
    const passkey = await client.setPasskeyName({ passkeyName: "Phone" })
    await client.startPasskeyDeletion({ passkeyId: passkey.id })
    await client.verifyIdentityWithPasskey()
    await client.cancelPasskeyDeletion()

    expect(server.db.rows("verifications")).toEqual([])
    expect(await client.listPasskeys()).toHaveLength(1)
  })

  it("needs a started action, and a passkey, to verify identity", async () => {
    const { client } = await nativeClient()

    await expect(client.verifyIdentityWithPasskey()).rejects.toMatchObject({
      errorCode: "invalid_identity_verification_session_token"
    })

    await client.startUserDeletion()
    const refused = client.verifyIdentityWithPasskey()
    await expect(refused).rejects.toBeInstanceOf(AuthError)
    await expect(refused).rejects.toMatchObject({
      errorCode: "passkey_not_found"
    })
  })
})

describe("a native adapter that ignores the abort signal", () => {
  it.each<
    [
      string,
      (
        client: ReturnType<typeof createAuthClient>,
        abort: AbortController
      ) => unknown
    ]
  >([
    ["the caller's signal", (_, abort) => abort.abort()],
    ["cancelPasskeySignIn", (client) => client.cancelPasskeySignIn()],
    [
      "a newer sign-in",
      (client) => {
        void client.signInWithPasskey().catch(() => undefined)
      }
    ]
  ])("does not sign in after %s aborts the prompt", async (_, cancel) => {
    const { server, client, webauthn, lastCode } = await nativeClient()
    await client.startPasskeyRegistration()
    await client.sendIdentityCode()
    await client.verifyIdentity({ code: lastCode() })
    await client.setPasskeyWebauthnCredential({ userName: "ada@example.com" })
    await client.setPasskeyName({ passkeyName: "Phone" })
    await client.signOut()
    const sessions = server.db.sessions().length
    const answer = webauthn.get
    let release: (() => void) | undefined
    webauthn.get = (options) => {
      webauthn.get = () => new Promise(() => {})
      return new Promise((resolve) => {
        release = () => resolve(answer(options))
      })
    }
    const abort = new AbortController()

    const signIn = client.signInWithPasskey({ signal: abort.signal })
    await vi.waitFor(() => expect(release).toBeDefined())
    await cancel(client, abort)
    release?.()

    await expect(signIn).rejects.toMatchObject({ name: "AbortError" })
    expect(server.db.sessions()).toHaveLength(sessions)
    expect(await client.getToken()).toBeNull()
  })
})

describe("passkey state on a native client", () => {
  it("hands the adapter the configured RP ID for every ceremony", async () => {
    const { client, gets, creates, lastCode } = await nativeClient(
      {},
      { relyingPartyId: "example.com" }
    )

    await client.startPasskeyRegistration()
    await client.sendIdentityCode()
    await client.verifyIdentity({ code: lastCode() })
    await client.setPasskeyWebauthnCredential({ userName: "ada" })
    await client.setPasskeyName({ passkeyName: "Phone" })
    await client.startUserDeletion()
    await client.verifyIdentityWithPasskey()
    await client.signOut()
    await client.signInWithPasskey()

    expect(creates.map((options) => options.relyingPartyId)).toEqual([
      "example.com"
    ])
    expect(gets.map((options) => options.relyingPartyId)).toEqual([
      "example.com",
      "example.com"
    ])
  })

  it("leaves the RP ID to the adapter when none is configured", async () => {
    const { client, gets } = await nativeClient()
    await client.signInWithPasskey().catch(() => {})

    expect(gets).toHaveLength(1)
    expect(gets[0]).not.toHaveProperty("relyingPartyId")
  })

  it("forgets the identity challenge on sign-out", async () => {
    const { client, gets } = await nativeClient()
    await client.startUserDeletion()

    await client.signOut()

    await expect(client.verifyIdentityWithPasskey()).rejects.toMatchObject({
      errorCode: "invalid_identity_verification_session_token"
    })
    expect(gets).toEqual([])
  })

  it.each<
    [
      string,
      (
        client: ReturnType<typeof createAuthClient>,
        lastCode: () => string
      ) => unknown
    ]
  >([
    [
      "a code passes the check",
      async (client, lastCode) => {
        await client.sendIdentityCode()
        await client.verifyIdentity({ code: lastCode() })
      }
    ],
    ["the check is cancelled", (client) => client.cancelIdentityVerification()]
  ])("forgets the identity challenge once %s", async (_, end) => {
    const { client, gets, lastCode } = await nativeClient()
    await client.startPasskeyRegistration()
    await client.sendIdentityCode()
    await client.verifyIdentity({ code: lastCode() })
    await client.setPasskeyWebauthnCredential({ userName: "ada" })
    await client.setPasskeyName({ passkeyName: "Phone" })
    await client.startUserDeletion()

    await end(client, lastCode)

    await expect(client.verifyIdentityWithPasskey()).rejects.toMatchObject({
      errorCode: "invalid_identity_verification_session_token"
    })
    expect(gets).toEqual([])
  })

  it("forgets the identity challenge on a switch to another account", async () => {
    const { client, user, gets, lastCode } = await nativeClient({
      multiUser: true
    })
    await client.sendSignInCode({ email: "grace@example.com" })
    await client.signInWithCode({ code: lastCode() })
    await client.startUserDeletion()

    await client.switchUser({ userId: user.id })

    await expect(client.verifyIdentityWithPasskey()).rejects.toMatchObject({
      errorCode: "invalid_identity_verification_session_token"
    })
    expect(gets).toEqual([])
  })
})

describe.each([
  ["while the older response is in flight", true],
  ["after the older response arrives", false]
])("an identity check that ends %s", (_, late) => {
  it.each<
    [
      string,
      string,
      string,
      (
        client: ReturnType<typeof createAuthClient>,
        lastCode: () => string
      ) => Promise<unknown>,
      (client: ReturnType<typeof createAuthClient>) => Promise<unknown>
    ]
  >([
    [
      "a code check",
      "verify_identity_verification_email_code",
      "email_address_update",
      async (client, lastCode) => {
        await client.sendIdentityCode()
        await client.verifyIdentity({ code: lastCode() })
      },
      (client) => client.startEmailUpdate()
    ],
    [
      "a cancel",
      "cancel_identity_verification",
      "email_address_update",
      (client) => client.cancelIdentityVerification(),
      (client) => client.startEmailUpdate()
    ],
    [
      "a cancel",
      "cancel_identity_verification",
      "account_deletion",
      (client) => client.cancelIdentityVerification(),
      (client) => client.startUserDeletion()
    ]
  ])("%s (%s) keeps a newer %s", async (_, name, action, end, newer) => {
    const { server, client, gets, lastCode } = await nativeClient()
    await client.startPasskeyRegistration()
    await client.sendIdentityCode()
    await client.verifyIdentity({ code: lastCode() })
    await client.setPasskeyWebauthnCredential({ userName: "ada" })
    await client.setPasskeyName({ passkeyName: "Phone" })
    await client.startUserDeletion()
    let handled = () => {}
    const reached = new Promise<void>((resolve) => {
      handled = resolve
    })
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      const response = await server.auth.handler(
        new Request(input as string, init)
      )
      const sent = JSON.parse(String(init?.body)) as { action: string }
      if (late && sent.action === name) {
        handled()
        await gate
      }
      return response
    })

    const ended = end(client, lastCode)
    await (late ? reached : ended)
    await newer(client)
    release()
    await ended

    expect(await client.verifyIdentityWithPasskey()).toEqual({
      verifyingAction: action
    })
    expect(gets).toHaveLength(1)
    if (action === "account_deletion") await client.deleteUser()
    else await client.setNewEmail({ newEmail: "new@example.com" })
  })
})

const buffer = (text: string) => new TextEncoder().encode(text).buffer

function browserCredentials() {
  const get = vi.fn(async (_options: CredentialRequestOptions) => ({
    rawId: buffer("credential"),
    response: {
      authenticatorData: buffer("authenticator data"),
      clientDataJSON: buffer("{}"),
      signature: buffer("signature")
    }
  }))
  const create = vi.fn(async (_options: CredentialCreationOptions) => ({
    response: { getAuthenticatorData: () => buffer("new credential") }
  }))
  vi.stubGlobal("navigator", { credentials: { get, create } })
  vi.stubGlobal("PublicKeyCredential", {
    isConditionalMediationAvailable: async () => true
  })

  return { get, create }
}

const encoded = (text: string) =>
  bytesToBase64url(new TextEncoder().encode(text))
const challenge = bytesToBase64url(Uint8Array.from([1, 2, 3, 4]))
const user = { id: "user-1", email: "ada@example.com", type: "user" }
const stored = {
  id: "passkey-1",
  webauthnCredentialId: encoded("old credential"),
  webauthnAuthenticatorId: "AAAAAAAAAAAAAAAAAAAAAA",
  name: "Laptop",
  createdAt: "2026-01-02T03:04:05.000Z",
  updatedAt: "2026-01-02T03:04:05.000Z"
}

const pending = (options: CredentialRequestOptions) =>
  new Promise<never>((_, reject) => {
    options.signal?.addEventListener("abort", () =>
      reject(new DOMException("Aborted", "AbortError"))
    )
  })

const MINUTE = 60 * 1000

function signInStubs(server: ReturnType<typeof fakeAuthServer>) {
  let attempts = 0
  server.on("start_passkey_signin", () => ({
    body: {
      passkeySigninAttemptId: `attempt-${++attempts}`,
      webauthnChallenge: challenge
    }
  }))
  server.on("verify_passkey_signin_webauthn_signature", {
    body: { user },
    token: fakeAccessToken()
  })
}

describe("passkeys in a browser", () => {
  it("asks for any passkey with user verification, and sends what it signed", async () => {
    const server = fakeAuthServer()
    signInStubs(server)
    const { get } = browserCredentials()
    const client = createAuthClient()

    const result = await client.signInWithPasskey()

    expect(result.user.id).toBe("user-1")
    const [options] = required(get.mock.calls[0], "get call")
    expect(options.publicKey).toEqual({
      challenge: Uint8Array.from([1, 2, 3, 4]),
      userVerification: "required",
      timeout: 300_000
    })
    expect(options.mediation).toBeUndefined()
    expect(options.signal).toBeInstanceOf(AbortSignal)
    expect(server.requests.at(-1)?.values).toEqual({
      passkeySigninAttemptId: "attempt-1",
      webauthnCredentialId: encoded("credential"),
      webauthnAuthenticatorData: encoded("authenticator data"),
      webauthnClientDataJSON: encoded("{}"),
      webauthnSignature: encoded("signature")
    })
    server.restore()
  })

  it("offers passkeys in autofill, without a timeout", async () => {
    const server = fakeAuthServer()
    signInStubs(server)
    const { get } = browserCredentials()

    await createAuthClient().signInWithPasskey({ mediation: "conditional" })

    const [options] = required(get.mock.calls[0], "get call")
    expect(options.mediation).toBe("conditional")
    expect(options.publicKey).toEqual({
      challenge: Uint8Array.from([1, 2, 3, 4]),
      userVerification: "required"
    })
    server.restore()
  })

  it("refuses autofill where the browser has none", async () => {
    const server = fakeAuthServer()
    signInStubs(server)
    const { get } = browserCredentials()
    vi.stubGlobal("PublicKeyCredential", {
      isConditionalMediationAvailable: async () => false
    })

    await expect(
      createAuthClient().signInWithPasskey({ mediation: "conditional" })
    ).rejects.toMatchObject({ name: "NotSupportedError" })
    expect(get).not.toHaveBeenCalled()
    server.restore()
  })

  it("reuses a started attempt, and replaces one 50 minutes old", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const server = fakeAuthServer()
    signInStubs(server)
    const { get } = browserCredentials()
    get.mockRejectedValueOnce(new DOMException("Cancelled", "NotAllowedError"))
    const client = createAuthClient()
    const starts = () =>
      server.requests.filter(
        (request) => request.action === "start_passkey_signin"
      ).length

    await client.startPasskeySignIn()
    await expect(client.signInWithPasskey()).rejects.toMatchObject({
      name: "NotAllowedError"
    })
    expect(starts()).toBe(1)

    vi.advanceTimersByTime(50 * 60 * 1000)
    await client.signInWithPasskey()

    expect(starts()).toBe(2)
    expect(server.requests.at(-1)?.values).toMatchObject({
      passkeySigninAttemptId: "attempt-2"
    })
    server.restore()
  })

  it("aborts an autofill prompt when its attempt expires, not an hour after the prompt", async () => {
    vi.useFakeTimers()
    const server = fakeAuthServer()
    signInStubs(server)
    const { get } = browserCredentials()
    get.mockImplementationOnce(pending)
    const client = createAuthClient()
    await client.startPasskeySignIn()
    await vi.advanceTimersByTimeAsync(40 * MINUTE)

    let outcome: string | undefined
    const prompt = client
      .signInWithPasskey({ mediation: "conditional" })
      .catch((error: Error) => {
        outcome = error.name
      })
    await vi.advanceTimersByTimeAsync(20 * MINUTE - 1000)
    expect(get).toHaveBeenCalledOnce()
    expect(outcome).toBeUndefined()

    await vi.advanceTimersByTimeAsync(1000)
    await prompt

    expect(outcome).toBe("AbortError")
    expect(
      server.requests.filter(
        (request) => request.action === "start_passkey_signin"
      )
    ).toHaveLength(1)
    server.restore()
  })

  it("names the configured RP ID to the browser", async () => {
    const server = fakeAuthServer()
    signInStubs(server)
    server.on("get_webauthn_credential_ids", {
      body: { webauthnCredentialIds: [] }
    })
    server.on("set_passkey_registration_passkey_webauthn_credential", {
      body: { passkeyNameSuggestion: null }
    })
    const { get, create } = browserCredentials()
    const client = createAuthClient({
      passkey: { relyingPartyId: "example.com" }
    })

    await client.signInWithPasskey()
    await client.setPasskeyWebauthnCredential({ userName: "ada@example.com" })

    const [request] = required(get.mock.calls[0], "get call")
    const [creation] = required(create.mock.calls[0], "create call")
    expect(request.publicKey?.rpId).toBe("example.com")
    expect(creation.publicKey?.rp).toEqual({
      name: "example.com",
      id: "example.com"
    })
    server.restore()
  })

  it.each<[string, (client: ReturnType<typeof createAuthClient>) => unknown]>([
    ["sign-out", (client) => client.signOut()],
    ["another sign-in", (client) => client.signInWithCode({ code: "123456" })],
    ["a switch of user", (client) => client.switchUser({ userId: "user-2" })],
    ["deleting the user", (client) => client.deleteUser()]
  ])("forgets the identity challenge on %s", async (_, change) => {
    const server = fakeAuthServer()
    server.on("verify_email_code_signin_email_code", {
      body: { user },
      token: fakeAccessToken()
    })
    server.on("start_account_deletion", {
      body: { passkeyVerificationChallenge: challenge }
    })
    server.on("sign_out", {})
    server.on("switch_user", {
      body: { user: { ...user, id: "user-2" } },
      token: fakeAccessToken({ userId: "user-2" })
    })
    server.on("confirm_account_deletion", {})
    server.on("get_webauthn_credential_ids", {
      body: { webauthnCredentialIds: [stored.webauthnCredentialId] }
    })
    const { get } = browserCredentials()
    const client = createAuthClient()
    await client.signInWithCode({ code: "123456" })
    await client.startUserDeletion()

    await change(client)

    await expect(client.verifyIdentityWithPasskey()).rejects.toMatchObject({
      errorCode: "invalid_identity_verification_session_token"
    })
    expect(get).not.toHaveBeenCalled()
    server.restore()
  })

  it("aborts a pending prompt when another starts, or on the caller's signal", async () => {
    const server = fakeAuthServer()
    signInStubs(server)
    const { get } = browserCredentials()
    get.mockImplementationOnce(pending)
    get.mockImplementationOnce(pending)
    const client = createAuthClient()
    const controller = new AbortController()

    const autofill = client.signInWithPasskey({ mediation: "conditional" })
    const settled = autofill.catch((error: Error) => error.name)
    await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(1))
    const withSignal = client.signInWithPasskey({ signal: controller.signal })
    expect(await settled).toBe("AbortError")
    await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(2))
    controller.abort()

    await expect(withSignal).rejects.toMatchObject({ name: "AbortError" })
    server.restore()
  })

  it("aborts a pending sign-in prompt on cancel", async () => {
    const server = fakeAuthServer()
    signInStubs(server)
    server.on("cancel_passkey_signin", {})
    const { get } = browserCredentials()
    get.mockImplementationOnce(pending)
    const client = createAuthClient()

    const signIn = client.signInWithPasskey()
    await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(1))
    await client.cancelPasskeySignIn()

    await expect(signIn).rejects.toBeDefined()
    const [options] = required(get.mock.calls[0], "get call")
    expect(options.signal?.aborted).toBe(true)
    server.restore()
  })

  it.each([
    ["no sign-in attempt", false],
    ["a started sign-in attempt", true]
  ])(
    "leaves a registration prompt alone on cancel, with %s",
    async (_, started) => {
      const server = fakeAuthServer()
      signInStubs(server)
      server.on("verify_email_code_signin_email_code", {
        body: { user },
        token: fakeAccessToken()
      })
      server.on("cancel_passkey_signin", {})
      server.on("get_webauthn_credential_ids", {
        body: { webauthnCredentialIds: [stored.webauthnCredentialId] }
      })
      const { create } = browserCredentials()
      create.mockImplementationOnce(pending)
      const client = createAuthClient()
      await client.signInWithCode({ code: "123456" })
      if (started) await client.startPasskeySignIn()

      void client
        .setPasskeyWebauthnCredential({ userName: "ada@example.com" })
        .catch(() => undefined)
      await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(1))
      await client.cancelPasskeySignIn()

      const [options] = required(create.mock.calls[0], "create call")
      expect(options.signal?.aborted).toBe(false)
      server.restore()
    }
  )

  it("leaves a pending prompt alone when a call arrives already aborted", async () => {
    const server = fakeAuthServer()
    signInStubs(server)
    const { get } = browserCredentials()
    get.mockImplementationOnce(pending)
    const client = createAuthClient()
    const open = new AbortController()
    const autofill = client.signInWithPasskey({
      mediation: "conditional",
      signal: open.signal
    })
    await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(1))

    await expect(
      client.signInWithPasskey({
        mediation: "conditional",
        signal: AbortSignal.abort()
      })
    ).rejects.toMatchObject({ name: "AbortError" })

    const [options] = required(get.mock.calls[0], "get call")
    expect(get).toHaveBeenCalledTimes(1)
    expect(options.signal?.aborted).toBe(false)
    open.abort()
    await expect(autofill).rejects.toMatchObject({ name: "AbortError" })
    server.restore()
  })

  it("opens no prompt for a call aborted while its attempt was starting", async () => {
    const server = fakeAuthServer()
    signInStubs(server)
    const { get } = browserCredentials()
    get.mockImplementationOnce(pending)
    const client = createAuthClient()
    const unmounted = new AbortController()
    const mounted = new AbortController()

    const first = client
      .signInWithPasskey({ mediation: "conditional", signal: unmounted.signal })
      .catch((error: Error) => error.name)
    unmounted.abort()
    const second = client.signInWithPasskey({
      mediation: "conditional",
      signal: mounted.signal
    })

    expect(await first).toBe("AbortError")
    await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(1))
    const [options] = required(get.mock.calls[0], "get call")
    expect(options.signal?.aborted).toBe(false)
    mounted.abort()
    await expect(second).rejects.toMatchObject({ name: "AbortError" })
    expect(get).toHaveBeenCalledTimes(1)
    server.restore()
  })

  it("creates a discoverable, user-verified credential and sends its authenticator data", async () => {
    const server = fakeAuthServer()
    server.on("verify_email_code_signin_email_code", {
      body: { user },
      token: fakeAccessToken()
    })
    server.on("get_webauthn_credential_ids", {
      body: { webauthnCredentialIds: [stored.webauthnCredentialId] }
    })
    server.on("set_passkey_registration_passkey_webauthn_credential", {
      body: { passkeyNameSuggestion: "Chrome on Mac" }
    })
    const { create } = browserCredentials()
    const client = createAuthClient()
    await client.signInWithCode({ code: "123456" })

    const suggestion = await client.setPasskeyWebauthnCredential({
      userName: "ada@example.com"
    })

    expect(suggestion).toEqual({ passkeyNameSuggestion: "Chrome on Mac" })
    const [options] = required(create.mock.calls[0], "create call")
    const { hostname } = new URL(window.location.href)
    expect(options.publicKey).toEqual({
      challenge: new Uint8Array(0),
      rp: { name: hostname, id: hostname },
      user: {
        id: new TextEncoder().encode("user-1"),
        name: "ada@example.com",
        displayName: "ada@example.com"
      },
      pubKeyCredParams: [
        { type: "public-key", alg: -8 },
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 }
      ],
      excludeCredentials: [
        {
          id: base64urlToBytes(stored.webauthnCredentialId),
          type: "public-key"
        }
      ],
      authenticatorSelection: {
        residentKey: "required",
        requireResidentKey: true,
        userVerification: "required"
      },
      attestation: "none",
      extensions: {
        credentialProtectionPolicy: "userVerificationRequired",
        enforceCredentialProtectionPolicy: false
      }
    })
    expect(server.requests.at(-1)?.values).toEqual({
      webauthnAuthenticatorData: encoded("new credential")
    })
    server.restore()
  })

  it("verifies identity with one of the user's own passkeys", async () => {
    const server = fakeAuthServer()
    server.on("verify_email_code_signin_email_code", {
      body: { user },
      token: fakeAccessToken()
    })
    server.on("start_account_deletion", {
      body: { passkeyVerificationChallenge: challenge }
    })
    server.on("get_webauthn_credential_ids", {
      body: { webauthnCredentialIds: [stored.webauthnCredentialId] }
    })
    server.on("verify_identity_verification_passkey_webauthn_signature", {
      body: { verifyingAction: "account_deletion" }
    })
    const { get } = browserCredentials()
    const client = createAuthClient()
    await client.signInWithCode({ code: "123456" })
    await client.startUserDeletion()

    const result = await client.verifyIdentityWithPasskey()

    expect(result).toEqual({ verifyingAction: "account_deletion" })
    const [options] = required(get.mock.calls[0], "get call")
    expect(options.publicKey).toEqual({
      challenge: Uint8Array.from([1, 2, 3, 4]),
      userVerification: "required",
      timeout: 300_000,
      allowCredentials: [
        {
          id: base64urlToBytes(stored.webauthnCredentialId),
          type: "public-key"
        }
      ]
    })
    expect(server.requests.at(-1)?.values).toMatchObject({
      webauthnCredentialId: encoded("credential")
    })
    await expect(client.verifyIdentityWithPasskey()).rejects.toMatchObject({
      errorCode: "invalid_identity_verification_session_token"
    })
    server.restore()
  })

  it("says what is missing where there is no navigator.credentials", async () => {
    const server = fakeAuthServer()
    signInStubs(server)
    vi.stubGlobal("navigator", {})

    await expect(createAuthClient().signInWithPasskey()).rejects.toThrow(
      /pass `webauthn` to createAuthClient/
    )
    server.restore()
  })
})
