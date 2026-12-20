import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createAuthClient } from "../../../src/client/core/create-auth-client"
import { builtInErrorMessages } from "../../../src/shared/error-messages"
import type { FakeAuthServer } from "../helpers/fake-auth-server"
import { fakeAccessToken, fakeAuthServer } from "../helpers/fake-auth-server"

const user = {
  id: "user-1",
  email: "ada@example.com",
  type: "user" as const
}
const other = {
  id: "user-2",
  email: "grace@example.com",
  type: "user" as const
}

let server: FakeAuthServer

const signedIn = async () => {
  server.on("verify_email_code_signin_email_code", {
    body: { user },
    token: fakeAccessToken()
  })
  const client = createAuthClient()
  await client.signInWithCode({ code: "123456" })

  return client
}

beforeEach(() => {
  server = fakeAuthServer()
})

afterEach(() => {
  server.restore()
  vi.unstubAllGlobals()
})

describe("signInWithCode", () => {
  it("primes the token and user without a second round-trip", async () => {
    server.on("verify_email_code_signin_email_code", {
      body: { user },
      token: fakeAccessToken()
    })
    const client = createAuthClient()

    const result = await client.signInWithCode({
      code: "123456"
    })

    expect(result.user).toMatchObject({ email: "ada@example.com" })
    expect(server.requests).toHaveLength(1)
  })
})

describe("timestamps on the wire", () => {
  const dated = {
    ...user,
    createdAt: "2026-01-02T03:04:05.000Z",
    updatedAt: "2026-01-02T03:04:05.000Z"
  }
  const isRealDate = (value: unknown) =>
    value instanceof Date && !Number.isNaN(value.getTime())

  it("revives them on every method that answers with a user", async () => {
    server.on("verify_email_code_signin_email_code", {
      body: { user: dated },
      token: fakeAccessToken()
    })
    const client = createAuthClient()

    const { user: signedIn } = await client.signInWithCode({
      code: "123456"
    })
    expect(isRealDate(signedIn.createdAt)).toBe(true)
    expect(signedIn.createdAt.toISOString()).toBe(dated.createdAt)

    server.on("update_user", { body: dated })
    expect(
      isRealDate((await client.updateUser({ name: "Ada" })).createdAt)
    ).toBe(true)

    server.on("get_users", { body: [dated] })
    expect(isRealDate((await client.listUsers())[0]?.createdAt)).toBe(true)

    server.on("switch_user", {
      body: { user: dated },
      token: fakeAccessToken()
    })
    expect(
      isRealDate((await client.switchUser({ userId: user.id })).createdAt)
    ).toBe(true)
  })

  it("revives them for a guest as well", async () => {
    server.on("sign_in_as_guest", {
      body: { user: dated },
      token: fakeAccessToken()
    })

    const { user: guest } = await createAuthClient().signInAsGuest()

    expect(isRealDate(guest.createdAt)).toBe(true)
  })
})

describe("sendSignInCode", () => {
  it("passes the identifier through and reports a rate limit with its countdown", async () => {
    server.on("start_email_code_signin", {
      body: {}
    })
    server.on("start_email_code_signin", {
      status: 429,
      body: { requestId: "r", errorCode: "rate_limited", retryAfter: 60 }
    })
    const client = createAuthClient()

    await client.sendSignInCode({ email: "ada@example.com" })
    expect(server.requests[0]?.values).toEqual({
      email: "ada@example.com"
    })

    await expect(
      client.sendSignInCode({ email: "ada@example.com" })
    ).rejects.toMatchObject({
      errorCode: "rate_limited",
      retryAfter: 60
    })
  })

  it("throws a real Error, carrying name and the built-in message", async () => {
    server.on("start_email_code_signin", {
      status: 429,
      body: { requestId: "r", errorCode: "rate_limited", retryAfter: 60 }
    })
    const client = createAuthClient()

    const thrown = await client
      .sendSignInCode({ email: "ada@example.com" })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(thrown).toBeInstanceOf(Error)
    expect(thrown).toMatchObject({
      name: "AuthError",
      message: "Too many attempts. Please try again in 60 seconds."
    })
  })

  it("throws matching the wire body on a 401, plus the status", async () => {
    const wireBody = {
      requestId: "r",
      errorCode: "invalid_auth_session_token"
    }
    server.on("update_user", { status: 401, body: wireBody })
    server.on("get_access_token", {
      body: { user },
      token: fakeAccessToken()
    })
    server.on("update_user", { status: 401, body: wireBody })
    const client = await signedIn()

    const thrown = await client
      .updateUser({ name: "Ada" })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(thrown).toBeInstanceOf(Error)
    expect(thrown).toMatchObject({
      ...wireBody,
      name: "AuthError",
      message: builtInErrorMessages.invalid_auth_session_token,
      status: 401
    })
  })
})

describe("signInAsGuest", () => {
  it("throws the error body's fields when the browser is already signed in", async () => {
    const wireBody = { requestId: "r", errorCode: "guest_requires_sign_out" }
    server.on("sign_in_as_guest", {
      status: 409,
      body: wireBody
    })
    const client = createAuthClient()

    const thrown = await client
      .signInAsGuest()
      .then(() => null)
      .catch((error: unknown) => error)

    expect(thrown).toBeInstanceOf(Error)
    expect(thrown).toMatchObject({
      ...wireBody,
      name: "AuthError",
      message: builtInErrorMessages.guest_requires_sign_out,
      status: 409
    })
  })
})

describe("updateUser", () => {
  it("refreshes the mirror from the row the update returned", async () => {
    server.on("update_user", { body: { ...user, name: "Ada" } })
    const client = await signedIn()

    const updated = await client.updateUser({ name: "Ada" })

    expect(updated.name).toBe("Ada")
    expect(
      server.requests.filter((entry) => entry.action === "update_user")
    ).toHaveLength(1)
  })
})

describe("signOut", () => {
  it("clears local state for the local scope", async () => {
    server.on("verify_email_code_signin_email_code", {
      body: { user },
      token: fakeAccessToken()
    })
    server.on("sign_out", {})
    const client = createAuthClient()
    await client.signInWithCode({ code: "123456" })

    await client.signOut()

    await expect(client.getToken()).rejects.toThrow()
  })

  it("names an account only when it is given one", async () => {
    server.on("sign_out", {})
    server.on("sign_out_all_devices", {})
    server.on("get_access_token", {
      body: { user },
      token: fakeAccessToken()
    })
    const client = await signedIn()

    await client.signOut()
    expect(server.requests.at(-1)).toMatchObject({
      action: "sign_out",
      values: {}
    })

    await client.signOut({ scope: "global", userId: "user_ada" })
    expect(server.requests.at(-1)).toMatchObject({
      action: "sign_out_all_devices",
      values: { userId: "user_ada" }
    })
  })

  it("sends an empty userId as given", async () => {
    server.on("sign_out_all_devices", {
      status: 404,
      body: { requestId: "r", errorCode: "not_found" }
    })
    const client = await signedIn()

    await expect(
      client.signOut({ scope: "global", userId: "" })
    ).rejects.toMatchObject({ errorCode: "not_found" })
    expect(server.requests.at(-1)).toMatchObject({
      action: "sign_out_all_devices",
      values: { userId: "" }
    })
  })

  it("clears the token, since signing out is what was asked for", async () => {
    server.on("verify_email_code_signin_email_code", {
      body: { user },
      token: fakeAccessToken()
    })
    server.on("sign_out", {})
    const client = createAuthClient()
    await client.signInWithCode({ code: "123456" })

    await client.signOut()

    expect(server.requests.at(-1)?.action).toBe("sign_out")
  })
})

describe("deleteUser", () => {
  it("throws the verification challenge, like every other refusal", async () => {
    server.on("confirm_account_deletion", {
      status: 403,
      body: { requestId: "r", errorCode: "identity_not_verified" }
    })
    const client = await signedIn()

    await expect(client.deleteUser()).rejects.toMatchObject({
      errorCode: "identity_not_verified",
      status: 403
    })
    expect(await client.getToken()).not.toBeNull()
  })

  it("starts, then clears everything once the account is gone", async () => {
    server.on("start_account_deletion", { body: {} })
    server.on("confirm_account_deletion", {})
    server.on("get_access_token", { body: null })
    const client = await signedIn()

    await client.startUserDeletion()
    expect(await client.deleteUser()).toBeUndefined()

    expect(await client.getToken()).toBeNull()
  })

  it("cancels through its own route", async () => {
    server.on("cancel_account_deletion", {})
    const client = await signedIn()

    await client.cancelUserDeletion()

    expect(server.requests.at(-1)?.action).toBe("cancel_account_deletion")
  })
})

describe("the email and phone updates", () => {
  it("walks the email update one route per step", async () => {
    server.on("start_email_address_update", { body: {} })
    server.on("set_email_address_update_new_email_address", {})
    server.on(
      "send_email_address_update_new_email_address_verification_code",
      {}
    )
    server.on(
      "verify_email_address_update_new_email_address_verification_code",
      {
        body: { ...user, email: "ada@lovelace.example" }
      }
    )
    server.on("cancel_email_address_update", {})
    const client = await signedIn()

    await client.startEmailUpdate()
    await client.setNewEmail({
      newEmail: "ada@lovelace.example"
    })
    expect(server.requests.at(-1)?.values).toEqual({
      newEmail: "ada@lovelace.example"
    })
    await client.sendEmailUpdateCode()
    const changed = await client.verifyEmailUpdate({ code: "ABCD2345" })
    expect(changed.email).toBe("ada@lovelace.example")
    expect(server.requests.at(-1)?.values).toEqual({ code: "ABCD2345" })
    await client.cancelEmailUpdate()
    expect(server.requests.at(-1)?.action).toBe("cancel_email_address_update")
  })

  it("routes the phone update the same way", async () => {
    server.on("start_phone_number_update", { body: {} })
    server.on("set_phone_number_update_new_phone_number", {})
    server.on("send_phone_number_update_new_phone_number_verification_code", {})
    server.on("verify_phone_number_update_new_phone_number_verification_code", {
      body: { ...user, phoneNumber: "+15550100" }
    })
    server.on("cancel_phone_number_update", {})
    const client = await signedIn()

    await client.startPhoneUpdate()
    await client.setNewPhoneNumber({ newPhoneNumber: "+15550100" })
    expect(server.requests.at(-1)?.values).toEqual({
      newPhoneNumber: "+15550100"
    })
    await client.sendPhoneUpdateCode()
    const changed = await client.verifyPhoneUpdate({ code: "ABCD2345" })
    expect(changed.phoneNumber).toBe("+15550100")
    await client.cancelPhoneUpdate()
    expect(server.requests.at(-1)?.action).toBe("cancel_phone_number_update")
  })

  it("throws the challenge and a taken address alike", async () => {
    server.on("set_email_address_update_new_email_address", {
      status: 403,
      body: { requestId: "r", errorCode: "identity_not_verified" }
    })
    server.on("set_email_address_update_new_email_address", {
      status: 409,
      body: { requestId: "r", errorCode: "email_address_already_used" }
    })
    const client = await signedIn()
    const set = () => client.setNewEmail({ newEmail: "grace@example.com" })

    await expect(set()).rejects.toMatchObject({
      errorCode: "identity_not_verified"
    })
    await expect(set()).rejects.toMatchObject({
      errorCode: "email_address_already_used"
    })
  })
})

describe("the identity check and revokeSession", () => {
  it("sends, revokes, verifies and cancels through the cookie, with no token in the body", async () => {
    server.on("issue_identity_verification_email_code", {})
    server.on("revoke_identity_verification_email_code", {})
    server.on("verify_identity_verification_email_code", {
      body: { verifyingAction: "account_deletion" }
    })
    server.on("cancel_identity_verification", {
      body: { verifyingAction: "account_deletion" }
    })
    const client = await signedIn()

    await client.sendIdentityCode()
    expect(server.requests.at(-1)).toMatchObject({
      body: {},
      contentType: "application/json"
    })
    await client.revokeIdentityCode()
    expect(server.requests.at(-1)?.action).toBe(
      "revoke_identity_verification_email_code"
    )
    expect(await client.verifyIdentity({ code: "ABCD2345" })).toEqual({
      verifyingAction: "account_deletion"
    })
    expect(server.requests.at(-1)?.values).toEqual({ code: "ABCD2345" })
    expect(await client.cancelIdentityVerification()).toEqual({
      verifyingAction: "account_deletion"
    })
  })

  it("still throws for a wrong code, without refreshing the token", async () => {
    server.on("verify_identity_verification_email_code", {
      status: 401,
      body: { requestId: "r", errorCode: "incorrect_email_code" }
    })
    const client = await signedIn()

    await expect(
      client.verifyIdentity({ code: "00000000" })
    ).rejects.toMatchObject({ errorCode: "incorrect_email_code" })
    expect(
      server.requests.filter((entry) => entry.action === "get_access_token")
    ).toHaveLength(0)
  })

  it("starts, cancels and confirms a revocation", async () => {
    server.on("start_session_revocation", { body: {} })
    server.on("cancel_session_revocation", {})
    server.on("confirm_session_revocation", {
      status: 403,
      body: { requestId: "r", errorCode: "identity_not_verified" }
    })
    server.on("confirm_session_revocation", {})
    const client = await signedIn()

    await client.startSessionRevocation()
    await client.cancelSessionRevocation()
    await expect(
      client.revokeSession({ id: "session-2" })
    ).rejects.toMatchObject({ errorCode: "identity_not_verified" })
    expect(await client.revokeSession({ id: "session-2" })).toBeUndefined()
  })
})

describe("flow tokens under bearer transport", () => {
  const baseURL = "https://auth.example.com"
  const memory = () => {
    const items = new Map<string, string>()
    return {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key)
    }
  }

  const nativeClient = async () => {
    const session = {
      body: {
        user,
        sessionToken: `session-1.${btoa("s".repeat(32))}`,
        multiUser: false
      },
      token: fakeAccessToken()
    }
    server.on("verify_email_code_signin_email_code", session)
    const client = createAuthClient({ baseURL, sessionStorage: memory() })
    await client.signInWithCode({ code: "ABCD2345" })

    return client
  }

  it("holds the sign-in token in memory and sends it with the code", async () => {
    server.on("start_email_code_signin", {
      body: { signInSessionToken: "flow.one" }
    })
    server.on("verify_email_code_signin_email_code", {
      body: {
        user,
        sessionToken: `session-1.${btoa("s".repeat(32))}`,
        multiUser: false
      },
      token: fakeAccessToken()
    })
    const storage = memory()
    const client = createAuthClient({ baseURL, sessionStorage: storage })

    expect(
      await client.sendSignInCode({ email: "ada@example.com" })
    ).toBeUndefined()
    await client.signInWithCode({ code: "ABCD2345" })

    expect(server.requests.at(-1)?.values).toEqual({
      code: "ABCD2345",
      signInSessionToken: "flow.one"
    })
  })

  it("sends the cancel with the sign-in token, then forgets it", async () => {
    server.on("start_email_code_signin", {
      body: { signInSessionToken: "flow.one" }
    })
    server.on("cancel_email_code_signin", {})
    server.on("cancel_email_code_signin", {})
    const client = createAuthClient({ baseURL, sessionStorage: memory() })

    await client.sendSignInCode({ email: "ada@example.com" })
    await client.cancelSignIn()
    expect(server.requests.at(-1)?.values).toEqual({
      signInSessionToken: "flow.one"
    })

    await client.cancelSignIn()
    expect(server.requests.at(-1)?.values).toEqual({})
  })

  it("sends each step the token of its own flow", async () => {
    server.on("start_email_address_update", {
      body: {
        emailUpdateSessionToken: "update.one",
        identityVerificationSessionToken: "identity.one"
      }
    })
    server.on("issue_identity_verification_email_code", {})
    server.on("verify_identity_verification_email_code", {
      body: { verifyingAction: "email_address_update" }
    })
    server.on("issue_identity_verification_email_code", {})
    server.on("set_email_address_update_new_email_address", {})
    server.on(
      "verify_email_address_update_new_email_address_verification_code",
      { body: user }
    )
    server.on(
      "send_email_address_update_new_email_address_verification_code",
      {}
    )
    const client = await nativeClient()

    await client.startEmailUpdate()
    await client.sendIdentityCode()
    expect(server.requests.at(-1)?.values).toEqual({
      identityVerificationSessionToken: "identity.one"
    })
    await client.verifyIdentity({ code: "ABCD2345" })
    expect(server.requests.at(-1)?.values).toEqual({
      code: "ABCD2345",
      identityVerificationSessionToken: "identity.one"
    })
    await client.sendIdentityCode()
    expect(server.requests.at(-1)?.values).toEqual({})

    await client.setNewEmail({ newEmail: "new@example.com" })
    expect(server.requests.at(-1)?.values).toEqual({
      newEmail: "new@example.com",
      emailUpdateSessionToken: "update.one"
    })
    await client.verifyEmailUpdate({ code: "ABCD2345" })
    expect(server.requests.at(-1)?.values).toEqual({
      code: "ABCD2345",
      emailUpdateSessionToken: "update.one"
    })
    await client.sendEmailUpdateCode()
    expect(server.requests.at(-1)?.values).toEqual({})
  })

  it("sends the deletion and revocation tokens with their DELETE", async () => {
    server.on("start_session_revocation", {
      body: {
        sessionRevocationSessionToken: "revoke.one",
        identityVerificationSessionToken: "identity.one"
      }
    })
    server.on("confirm_session_revocation", {})
    server.on("start_account_deletion", {
      body: {
        accountDeletionSessionToken: "delete.one",
        identityVerificationSessionToken: "identity.two"
      }
    })
    server.on("confirm_account_deletion", {})
    const client = await nativeClient()

    await client.startSessionRevocation()
    await client.revokeSession({ id: "session-2" })
    expect(server.requests.at(-1)?.values).toEqual({
      id: "session-2",
      sessionRevocationSessionToken: "revoke.one"
    })

    await client.startUserDeletion()
    await client.deleteUser()
    expect(server.requests.at(-1)?.values).toEqual({
      accountDeletionSessionToken: "delete.one"
    })
  })

  it("sends the identity deletion token with its DELETE", async () => {
    server.on("start_identity_deletion", {
      body: {
        identityDeletionSessionToken: "unlink.one",
        identityVerificationSessionToken: "identity.one"
      }
    })
    server.on("confirm_identity_deletion", {})
    const client = await nativeClient()

    await client.startIdentityDeletion()
    await client.deleteIdentity({ id: "identity/1" })
    expect(server.requests.at(-1)?.values).toEqual({
      id: "identity/1",
      identityDeletionSessionToken: "unlink.one"
    })
  })

  it("cancelling an identity check keeps the other actions' tokens", async () => {
    server.on("start_email_code_signin", {
      body: { signInSessionToken: "flow.one" }
    })
    server.on("start_email_address_update", {
      body: {
        emailUpdateSessionToken: "update.one",
        identityVerificationSessionToken: "identity.one"
      }
    })
    server.on("verify_identity_verification_email_code", {
      body: { verifyingAction: "email_address_update" }
    })
    server.on("start_session_revocation", {
      body: {
        sessionRevocationSessionToken: "revoke.one",
        identityVerificationSessionToken: "identity.two"
      }
    })
    server.on("start_account_deletion", {
      body: {
        accountDeletionSessionToken: "delete.one",
        identityVerificationSessionToken: "identity.three"
      }
    })
    server.on("cancel_identity_verification", {
      body: { verifyingAction: "account_deletion" }
    })
    for (const name of [
      "send_email_address_update_new_email_address_verification_code",
      "issue_identity_verification_email_code",
      "cancel_email_code_signin"
    ]) {
      server.on(name, {})
    }
    server.on("confirm_session_revocation", {})
    server.on("confirm_account_deletion", {})
    const client = await nativeClient()
    await client.sendSignInCode({ email: "ada@example.com" })
    await client.startEmailUpdate()
    await client.verifyIdentity({ code: "ABCD2345" })
    await client.startSessionRevocation()
    await client.startUserDeletion()

    expect(await client.cancelIdentityVerification()).toEqual({
      verifyingAction: "account_deletion"
    })
    expect(server.requests.at(-1)?.values).toEqual({
      identityVerificationSessionToken: "identity.three"
    })

    await client.sendEmailUpdateCode()
    expect(server.requests.at(-1)?.values).toEqual({
      emailUpdateSessionToken: "update.one"
    })
    await client.revokeSession({ id: "session-2" })
    expect(server.requests.at(-1)?.values).toEqual({
      id: "session-2",
      sessionRevocationSessionToken: "revoke.one"
    })
    await client.cancelSignIn()
    expect(server.requests.at(-1)?.values).toEqual({
      signInSessionToken: "flow.one"
    })
    await client.sendIdentityCode()
    expect(server.requests.at(-1)?.values).toEqual({})
    await client.deleteUser()
    expect(server.requests.at(-1)?.values).toEqual({})
  })

  it("forgets every flow token on a new sign-in", async () => {
    server.on("start_account_deletion", {
      body: {
        accountDeletionSessionToken: "delete.one",
        identityVerificationSessionToken: "identity.one"
      }
    })
    server.on("confirm_account_deletion", {})
    const client = await nativeClient()
    await client.startUserDeletion()

    await client.signInWithCode({ code: "ABCD2345" })
    await client.deleteUser()

    expect(server.requests.at(-1)?.values).toEqual({})
  })
})

describe("sessions and accounts", () => {
  it("returns the account it switched to, and keeps that account's token", async () => {
    const switched = fakeAccessToken()
    server.on("verify_email_code_signin_email_code", {
      body: { user },
      token: fakeAccessToken()
    })
    server.on("switch_user", {
      body: { user: other },
      token: switched
    })

    const client = createAuthClient()
    await client.signInWithCode({ code: "123456" })

    const result = await client.switchUser({ userId: "user-2" })

    expect(result.email).toBe("grace@example.com")
    expect(await client.getToken()).toBe(switched)
  })
})

describe("oauth navigation", () => {
  it("asks the server where to go, then goes there", async () => {
    const assign = vi.fn()
    vi.stubGlobal("location", { href: "https://app.example.com/login", assign })
    server.on("start_provider_signin", {
      body: { url: "https://github.com/login/oauth/authorize?state=abc" }
    })

    await createAuthClient({ locale: "de" }).signInWithProvider({
      provider: "github",
      redirect: "/dashboard",
      errorRedirect: "/login"
    })

    expect(server.requests[0]?.action).toBe("start_provider_signin")
    expect(server.requests[0]?.values).toEqual({
      provider: "github",
      redirect: "/dashboard",
      errorRedirect: "/login"
    })
    expect(server.requests[0]?.acceptLanguage).toBe("de")
    expect(assign).toHaveBeenCalledWith(
      "https://github.com/login/oauth/authorize?state=abc"
    )
  })

  it("sends connectProvider with the access token, since it is an ordinary request", async () => {
    const assign = vi.fn()
    vi.stubGlobal("location", {
      href: "https://app.example.com/account",
      assign
    })
    server.on("start_provider_connection_provider_signin", {
      body: { url: "https://accounts.google.com/o/oauth2/v2/auth?state=abc" }
    })
    const client = await signedIn()

    await client.connectProvider({ provider: "google" })

    expect(server.requests.at(-1)?.action).toBe(
      "start_provider_connection_provider_signin"
    )
    expect(server.requests.at(-1)?.authorization).toBeTruthy()
    expect(assign).toHaveBeenCalledWith(
      "https://accounts.google.com/o/oauth2/v2/auth?state=abc"
    )
  })

  it("sends verifyIdentityWithProvider with the access token and both redirects", async () => {
    const assign = vi.fn()
    vi.stubGlobal("location", {
      href: "https://app.example.com/account",
      assign
    })
    server.on("start_identity_verification_provider_signin", {
      body: { url: "https://github.com/login/oauth/authorize?state=abc" }
    })
    const client = await signedIn()

    await client.verifyIdentityWithProvider({
      provider: "github",
      redirect: "/account?verified=account_deletion",
      errorRedirect: "/account"
    })

    expect(server.requests.at(-1)?.action).toBe(
      "start_identity_verification_provider_signin"
    )
    expect(server.requests.at(-1)?.authorization).toBeTruthy()
    expect(server.requests.at(-1)?.values).toEqual({
      provider: "github",
      redirect: "/account?verified=account_deletion",
      errorRedirect: "/account"
    })
    expect(assign).toHaveBeenCalledWith(
      "https://github.com/login/oauth/authorize?state=abc"
    )
  })
})

describe("connected accounts", () => {
  it("addresses the token by identity id, not by provider", async () => {
    server.on("get_provider_access_token", {
      body: { token: "provider-token", expiresAt: null, scope: "repo" }
    })
    const client = await signedIn()

    const grant = await client.getProviderToken({ id: "identity-1" })

    expect(grant.token).toBe("provider-token")
    expect(server.requests.at(-1)?.action).toBe("get_provider_access_token")
  })

  it("revives expiresAt as a Date and leaves null alone", async () => {
    server.on("get_provider_access_token", {
      body: {
        token: "provider-token",
        expiresAt: "2026-01-02T03:04:05.000Z",
        scope: "repo"
      }
    })
    server.on("get_provider_access_token", {
      body: { token: "provider-token", expiresAt: null, scope: "repo" }
    })
    const client = await signedIn()

    const dated = await client.getProviderToken({ id: "identity-1" })
    expect(dated.expiresAt).toBeInstanceOf(Date)
    expect(dated.expiresAt?.getTime()).toBe(
      Date.parse("2026-01-02T03:04:05.000Z")
    )

    const undated = await client.getProviderToken({ id: "identity-1" })
    expect(undated.expiresAt).toBeNull()
  })

  it("throws provider_reconnect_required when the grant is gone", async () => {
    server.on("get_provider_access_token", {
      status: 403,
      body: { requestId: "r", errorCode: "provider_reconnect_required" }
    })
    const client = await signedIn()

    await expect(
      client.getProviderToken({ id: "identity-1" })
    ).rejects.toMatchObject({
      errorCode: "provider_reconnect_required",
      status: 403
    })
  })
})

describe("locale", () => {
  it("sends Accept-Language and updates it at runtime", async () => {
    server.on("start_email_code_signin", {
      body: {}
    })
    const client = createAuthClient({ locale: "de" })

    await client.sendSignInCode({ email: "ada@example.com" })
    expect(server.requests[0]?.acceptLanguage).toBe("de")

    client.setLocale("fr")
    await client.sendSignInCode({ email: "ada@example.com" })
    expect(server.requests[1]?.acceptLanguage).toBe("fr")
  })
})

describe("baseURL", () => {
  it("targets a different origin when configured", async () => {
    server.on("start_email_code_signin", {
      body: {}
    })

    await createAuthClient({
      baseURL: "https://auth.example.com"
    }).sendSignInCode({
      email: "ada@example.com"
    })

    expect(server.requests[0]?.url).toBe(
      "https://auth.example.com/api/auth/action"
    )
    expect(server.requests[0]?.action).toBe("start_email_code_signin")
    expect(server.requests[0]?.credentials).toBe("include")
  })
})
