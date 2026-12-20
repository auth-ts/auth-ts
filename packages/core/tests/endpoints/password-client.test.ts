import { afterEach, describe, expect, it, vi } from "vitest"
import { createAuthClient } from "../../src/client/core/create-auth-client"
import type { SessionStorage } from "../../src/client/lib/session-storage"
import { createTestServer } from "../helpers/create-test-server"
import { readSetCookies } from "../helpers/request"
import { required } from "../helpers/required"
import { ORIGIN } from "../helpers/webauthn"

afterEach(() => {
  vi.restoreAllMocks()
})

const EMAIL = "ada@example.com"
const PASSWORD = "correct horse battery"
const NEW_PASSWORD = "staple battery horse"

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

async function connect(native: boolean, password = true) {
  const server = await createTestServer({
    password: { verifyPasswordStrength: () => true }
  })
  const jar = new Map<string, string>()
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    if (native) return server.auth.handler(new Request(input as string, init))

    const headers = new Headers(init?.headers)
    headers.set("sec-fetch-site", "same-origin")
    headers.set(
      "cookie",
      [...jar].map(([name, value]) => `${name}=${value}`).join("; ")
    )
    const response = await server.auth.handler(
      new Request(input as string, { ...init, headers })
    )
    for (const [name, { value }] of readSetCookies(response)) {
      if (value === "") jar.delete(name)
      else jar.set(name, encodeURIComponent(value))
    }

    return response
  })
  const client = () =>
    createAuthClient({
      baseURL: ORIGIN,
      password,
      ...(native ? { sessionStorage: memoryStorage() } : {})
    })
  const lastCode = () => required(server.sentCodes.at(-1), "code").code

  return { server, client, lastCode }
}

describe.each([
  ["native", true],
  ["browser", false]
])("password methods on a %s client", (_, native) => {
  it("signs up with a password, then signs in with it", async () => {
    const { server, client, lastCode } = await connect(native)
    const first = client()

    await first.sendSignInCode({ email: EMAIL })
    const verified = await first.signInWithCode({ code: lastCode() })
    expect(verified).toEqual({ passwordRequired: true })
    expect(await first.getToken()).toBeNull()

    const created = await first.setSignupPassword({ password: PASSWORD })
    expect(created.user.email).toBe(EMAIL)
    expect(await first.getToken()).toBe(created.token)

    const second = client()
    await expect(
      second.signInWithPassword({ email: EMAIL, password: NEW_PASSWORD })
    ).rejects.toMatchObject({ errorCode: "incorrect_password", status: 401 })
    await expect(
      second.signInWithPassword({
        email: "nobody@example.com",
        password: PASSWORD
      })
    ).rejects.toMatchObject({ errorCode: "user_not_found", status: 404 })
    const signedIn = await second.signInWithPassword({
      email: EMAIL,
      password: PASSWORD
    })
    expect(signedIn.user.id).toBe(created.user.id)
    expect(await second.getToken()).toBe(signedIn.token)
    expect(server.db.sessions()).toHaveLength(native ? 2 : 1)
  })

  it("signs up with a username, signs in with it and changes it", async () => {
    const { client, lastCode } = await connect(native)
    const first = client()
    await first.sendSignInCode({ email: EMAIL })
    await first.signInWithCode({ code: lastCode() })
    const created = await first.setSignupPassword({
      password: PASSWORD,
      username: "Ada"
    })
    expect(created.user).toMatchObject({
      username: "ada",
      displayUsername: "Ada"
    })

    const signedIn = await client().signInWithPassword({
      username: "ADA",
      password: PASSWORD
    })
    expect(signedIn.user.id).toBe(created.user.id)

    const recased = await first.updateUser({ displayUsername: "aDa" })
    expect(recased.displayUsername).toBe("aDa")

    await first.startUsernameUpdate()
    expect(
      await first.verifyIdentityWithPassword({ password: PASSWORD })
    ).toEqual({ verifyingAction: "username_update" })
    const changed = await first.setNewUsername({ newUsername: "Grace" })
    expect(changed).toMatchObject({
      username: "grace",
      displayUsername: "Grace"
    })
    expect(changed.updatedAt).toBeInstanceOf(Date)
    await expect(
      first.setNewUsername({ newUsername: null })
    ).rejects.toMatchObject({
      errorCode: "invalid_username_update_session_token"
    })
  })

  it("resets a forgotten password and signs in", async () => {
    const { client, lastCode } = await connect(native)
    const first = client()
    await first.sendSignInCode({ email: EMAIL })
    await first.signInWithCode({ code: lastCode() })
    await first.setSignupPassword({ password: PASSWORD })

    const second = client()
    await expect(
      second.startPasswordReset({ email: "nobody@example.com" })
    ).rejects.toMatchObject({ errorCode: "user_not_found", status: 404 })
    await second.startPasswordReset({ email: EMAIL })
    await second.cancelPasswordReset()
    await expect(
      second.verifyPasswordReset({ code: lastCode() })
    ).rejects.toMatchObject({
      errorCode: "invalid_password_reset_session_token"
    })

    await second.startPasswordReset({ email: EMAIL })
    await second.verifyPasswordReset({ code: lastCode() })
    await expect(
      second.setPasswordResetNewPassword({ newPassword: "short" })
    ).rejects.toMatchObject({ errorCode: "invalid_password", status: 400 })
    const reset = await second.setPasswordResetNewPassword({
      newPassword: NEW_PASSWORD
    })

    expect(await second.getToken()).toBe(reset.token)
    await expect(
      client().signInWithPassword({ email: EMAIL, password: PASSWORD })
    ).rejects.toMatchObject({ errorCode: "incorrect_password" })
  })

  it("updates the password after verifying with the current one", async () => {
    const { client, lastCode } = await connect(native)
    const first = client()
    await first.sendSignInCode({ email: EMAIL })
    await first.signInWithCode({ code: lastCode() })
    await first.setSignupPassword({ password: PASSWORD })

    await first.startPasswordUpdate()
    await expect(
      first.verifyIdentityWithPassword({ password: NEW_PASSWORD })
    ).rejects.toMatchObject({ errorCode: "incorrect_password" })
    expect(
      await first.verifyIdentityWithPassword({ password: PASSWORD })
    ).toEqual({ verifyingAction: "password_update" })
    await first.cancelPasswordUpdate()
    await expect(
      first.setPasswordUpdateNewPassword({ newPassword: NEW_PASSWORD })
    ).rejects.toMatchObject({
      errorCode: "invalid_password_update_session_token"
    })

    await first.startPasswordUpdate()
    await first.verifyIdentityWithPassword({ password: PASSWORD })
    await first.setPasswordUpdateNewPassword({ newPassword: NEW_PASSWORD })

    const signedIn = await client().signInWithPassword({
      email: EMAIL,
      password: NEW_PASSWORD
    })
    expect(signedIn.user.email).toBe(EMAIL)
  })

  it("still signs a known address in by code", async () => {
    const { client, lastCode } = await connect(native)
    const first = client()
    await first.sendSignInCode({ email: EMAIL })
    await first.signInWithCode({ code: lastCode() })
    const created = await first.setSignupPassword({ password: PASSWORD })

    const second = client()
    await second.sendSignInCode({ email: EMAIL })
    const signedIn = await second.signInWithCode({ code: lastCode() })

    expect(signedIn).toMatchObject({ user: { id: created.user.id } })
  })

  it("fails loudly when the client was created without the option", async () => {
    const { server, client, lastCode } = await connect(native, false)
    const first = client()

    await first.sendSignInCode({ email: EMAIL })
    await expect(first.signInWithCode({ code: lastCode() })).rejects.toThrow(
      /pass `password: true` to createAuthClient/
    )
    expect(await first.getToken()).toBeNull()
    expect(server.db.users()).toHaveLength(0)
  })
})
