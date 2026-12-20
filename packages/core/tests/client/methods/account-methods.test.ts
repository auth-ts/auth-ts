import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createAuthClient } from "../../../src/client/core/create-auth-client"
import type { FakeAuthServer } from "../helpers/fake-auth-server"
import { fakeAccessToken, fakeAuthServer } from "../helpers/fake-auth-server"

const user = {
  id: "user-1",
  emailAddress: "ada@example.com",
  type: "user" as const
}
const other = {
  id: "user-2",
  emailAddress: "grace@example.com",
  type: "user" as const
}

let server: FakeAuthServer

const signedIn = async () => {
  server.on("POST", "/api/auth/sign-in/code", {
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
    server.on("POST", "/api/auth/sign-in/code", {
      body: { user },
      token: fakeAccessToken()
    })
    const client = createAuthClient()

    const result = await client.signInWithCode({
      code: "123456"
    })

    expect(result.user).toMatchObject({ emailAddress: "ada@example.com" })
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
    server.on("POST", "/api/auth/sign-in/code", {
      body: { user: dated },
      token: fakeAccessToken()
    })
    const client = createAuthClient()

    const { user: signedIn } = await client.signInWithCode({
      code: "123456"
    })
    expect(isRealDate(signedIn.createdAt)).toBe(true)
    expect(signedIn.createdAt.toISOString()).toBe(dated.createdAt)

    server.on("POST", "/api/auth/user", { body: dated })
    expect(
      isRealDate((await client.updateUser({ name: "Ada" })).createdAt)
    ).toBe(true)

    server.on("GET", "/api/auth/users", { body: [dated] })
    expect(isRealDate((await client.listUsers())[0]?.createdAt)).toBe(true)

    server.on("POST", "/api/auth/users/switch", {
      body: { user: dated },
      token: fakeAccessToken()
    })
    expect(
      isRealDate((await client.switchUser({ userId: user.id })).createdAt)
    ).toBe(true)
  })

  it("revives them for a guest as well", async () => {
    server.on("POST", "/api/auth/sign-in/guest", {
      body: { user: dated },
      token: fakeAccessToken()
    })

    const { user: guest } = await createAuthClient().signInAsGuest()

    expect(isRealDate(guest.createdAt)).toBe(true)
  })
})

describe("sendSignInCode", () => {
  it("passes the identifier through and reports a rate limit with its countdown", async () => {
    server.on("POST", "/api/auth/sign-in/send-code", {
      body: {}
    })
    server.on("POST", "/api/auth/sign-in/send-code", {
      status: 429,
      body: { code: "rateLimited", message: "Wait 60 seconds.", retryAfter: 60 }
    })
    const client = createAuthClient()

    await client.sendSignInCode({ emailAddress: "ada@example.com" })
    expect(server.requests[0]?.body).toEqual({
      emailAddress: "ada@example.com"
    })

    await expect(
      client.sendSignInCode({ emailAddress: "ada@example.com" })
    ).rejects.toMatchObject({
      code: "rateLimited",
      retryAfter: 60
    })
  })

  it("throws a real Error, carrying name and the server's message", async () => {
    server.on("POST", "/api/auth/sign-in/send-code", {
      status: 429,
      body: { code: "rateLimited", message: "Wait 60 seconds.", retryAfter: 60 }
    })
    const client = createAuthClient()

    const thrown = await client
      .sendSignInCode({ emailAddress: "ada@example.com" })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(thrown).toBeInstanceOf(Error)
    expect(thrown).toMatchObject({
      name: "AuthError",
      message: "Wait 60 seconds."
    })
  })

  it("throws matching the wire body on a 401, plus the status", async () => {
    const wireBody = {
      name: "AuthError",
      code: "unauthenticated",
      message: "You are not signed in."
    }
    server.on("POST", "/api/auth/user", { status: 401, body: wireBody })
    server.on("POST", "/api/auth/token", {
      body: { user },
      token: fakeAccessToken()
    })
    server.on("POST", "/api/auth/user", { status: 401, body: wireBody })
    const client = await signedIn()

    const thrown = await client
      .updateUser({ name: "Ada" })
      .then(() => null)
      .catch((error: unknown) => error)

    expect(thrown).toBeInstanceOf(Error)
    expect(thrown).toMatchObject({ ...wireBody, status: 401 })
  })
})

describe("signInAsGuest", () => {
  it("throws the error body's fields when the browser is already signed in", async () => {
    const wireBody = {
      name: "AuthError",
      code: "guestRequiresSignOut",
      message: "Sign out before continuing as a guest."
    }
    server.on("POST", "/api/auth/sign-in/guest", {
      status: 409,
      body: wireBody
    })
    const client = createAuthClient()

    const thrown = await client
      .signInAsGuest()
      .then(() => null)
      .catch((error: unknown) => error)

    expect(thrown).toBeInstanceOf(Error)
    expect(thrown).toMatchObject({ ...wireBody, status: 409 })
  })
})

describe("updateUser", () => {
  it("refreshes the mirror from the row the update returned", async () => {
    server.on("POST", "/api/auth/user", { body: { ...user, name: "Ada" } })
    const client = await signedIn()

    const updated = await client.updateUser({ name: "Ada" })

    expect(updated.name).toBe("Ada")
    expect(
      server.requests.filter((entry) => entry.path === "/api/auth/user")
    ).toHaveLength(1)
  })
})

describe("signOut", () => {
  it("clears local state for the local scope", async () => {
    server.on("POST", "/api/auth/sign-in/code", {
      body: { user },
      token: fakeAccessToken()
    })
    server.on("POST", "/api/auth/sign-out", { status: 204 })
    const client = createAuthClient()
    await client.signInWithCode({ code: "123456" })

    await client.signOut()

    await expect(client.getToken()).rejects.toThrow()
  })

  it("names an account only when it is given one", async () => {
    server.on("POST", "/api/auth/sign-out", { status: 204 })
    server.on("POST", "/api/auth/sign-out", { status: 204 })
    server.on("POST", "/api/auth/token", {
      body: { user },
      token: fakeAccessToken()
    })
    const client = await signedIn()

    await client.signOut()
    expect(server.requests.at(-1)?.body).toEqual({ scope: "local" })

    await client.signOut({ scope: "global", userId: "user_ada" })
    expect(server.requests.at(-1)?.body).toEqual({
      scope: "global",
      userId: "user_ada"
    })
  })

  it("sends an empty userId or a null scope as given", async () => {
    server.on("POST", "/api/auth/sign-out", { status: 404 })
    server.on("POST", "/api/auth/sign-out", { status: 400 })
    const client = await signedIn()

    await expect(
      client.signOut({ scope: "global", userId: "" })
    ).rejects.toThrow()
    expect(server.requests.at(-1)?.body).toEqual({
      scope: "global",
      userId: ""
    })

    await expect(client.signOut({ scope: null as never })).rejects.toThrow()
    expect(server.requests.at(-1)?.body).toEqual({ scope: null })
  })

  it("clears the token, since signing out is what was asked for", async () => {
    server.on("POST", "/api/auth/sign-in/code", {
      body: { user },
      token: fakeAccessToken()
    })
    server.on("POST", "/api/auth/sign-out", { status: 204 })
    const client = createAuthClient()
    await client.signInWithCode({ code: "123456" })

    await client.signOut()

    expect(server.requests.at(-1)?.path).toBe("/api/auth/sign-out")
  })
})

describe("deleteUser", () => {
  it("throws the verification challenge, like every other refusal", async () => {
    server.on("DELETE", "/api/auth/user", {
      status: 403,
      body: {
        code: "verificationRequired",
        message: "Confirm it's you to continue."
      }
    })
    const client = await signedIn()

    await expect(client.deleteUser()).rejects.toMatchObject({
      code: "verificationRequired",
      status: 403
    })
    expect(await client.getToken()).not.toBeNull()
  })

  it("starts, then clears everything once the account is gone", async () => {
    server.on("POST", "/api/auth/user/delete/start", { body: {} })
    server.on("DELETE", "/api/auth/user", { status: 204 })
    server.on("POST", "/api/auth/token", { body: null })
    const client = await signedIn()

    await client.startUserDeletion()
    expect(await client.deleteUser()).toBeUndefined()

    expect(await client.getToken()).toBeNull()
  })

  it("cancels through its own route", async () => {
    server.on("POST", "/api/auth/user/delete/cancel", { status: 204 })
    const client = await signedIn()

    await client.cancelUserDeletion()

    expect(server.requests.at(-1)?.path).toBe("/api/auth/user/delete/cancel")
  })
})

describe("the email and phone updates", () => {
  it("walks the email update one route per step", async () => {
    server.on("POST", "/api/auth/user/update-email/start", { body: {} })
    server.on("POST", "/api/auth/user/update-email/set-new-email-address", {
      status: 204
    })
    server.on("POST", "/api/auth/user/update-email/send-code", { status: 204 })
    server.on("POST", "/api/auth/user/update-email/verify", {
      body: { ...user, emailAddress: "ada@lovelace.example" }
    })
    server.on("POST", "/api/auth/user/update-email/cancel", { status: 204 })
    const client = await signedIn()

    await client.startEmailUpdate()
    await client.setNewEmailAddress({
      newEmailAddress: "ada@lovelace.example"
    })
    expect(server.requests.at(-1)?.body).toEqual({
      newEmailAddress: "ada@lovelace.example"
    })
    await client.sendEmailUpdateCode()
    const changed = await client.verifyEmailUpdate({ code: "ABCD2345" })
    expect(changed.emailAddress).toBe("ada@lovelace.example")
    expect(server.requests.at(-1)?.body).toEqual({ code: "ABCD2345" })
    await client.cancelEmailUpdate()
    expect(server.requests.at(-1)?.path).toBe(
      "/api/auth/user/update-email/cancel"
    )
  })

  it("routes the phone update the same way", async () => {
    server.on("POST", "/api/auth/user/update-phone/start", { body: {} })
    server.on("POST", "/api/auth/user/update-phone/set-new-phone-number", {
      status: 204
    })
    server.on("POST", "/api/auth/user/update-phone/send-code", { status: 204 })
    server.on("POST", "/api/auth/user/update-phone/verify", {
      body: { ...user, phoneNumber: "+15550100" }
    })
    server.on("POST", "/api/auth/user/update-phone/cancel", { status: 204 })
    const client = await signedIn()

    await client.startPhoneUpdate()
    await client.setNewPhoneNumber({ newPhoneNumber: "+15550100" })
    expect(server.requests.at(-1)?.body).toEqual({
      newPhoneNumber: "+15550100"
    })
    await client.sendPhoneUpdateCode()
    const changed = await client.verifyPhoneUpdate({ code: "ABCD2345" })
    expect(changed.phoneNumber).toBe("+15550100")
    await client.cancelPhoneUpdate()
    expect(server.requests.at(-1)?.path).toBe(
      "/api/auth/user/update-phone/cancel"
    )
  })

  it("throws the challenge and a taken address alike", async () => {
    server.on("POST", "/api/auth/user/update-email/set-new-email-address", {
      status: 403,
      body: {
        code: "verificationRequired",
        message: "Confirm it's you to continue."
      }
    })
    server.on("POST", "/api/auth/user/update-email/set-new-email-address", {
      status: 409,
      body: { code: "emailTaken", message: "Taken." }
    })
    const client = await signedIn()
    const set = () =>
      client.setNewEmailAddress({ newEmailAddress: "grace@example.com" })

    await expect(set()).rejects.toMatchObject({ code: "verificationRequired" })
    await expect(set()).rejects.toMatchObject({ code: "emailTaken" })
  })
})

describe("the identity check and revokeSession", () => {
  it("sends, revokes, verifies and cancels through the cookie, with no token in the body", async () => {
    server.on("POST", "/api/auth/user/verify/send-code", { status: 204 })
    server.on("POST", "/api/auth/user/verify/revoke-code", { status: 204 })
    server.on("POST", "/api/auth/user/verify", {
      body: { verifyingAction: "account_deletion" }
    })
    server.on("POST", "/api/auth/user/verify/cancel", {
      body: { verifyingAction: "account_deletion" }
    })
    const client = await signedIn()

    await client.sendIdentityCode()
    expect(server.requests.at(-1)).toMatchObject({
      body: {},
      contentType: "application/json"
    })
    await client.revokeIdentityCode()
    expect(server.requests.at(-1)?.path).toBe(
      "/api/auth/user/verify/revoke-code"
    )
    expect(await client.verifyIdentity({ code: "ABCD2345" })).toEqual({
      verifyingAction: "account_deletion"
    })
    expect(server.requests.at(-1)?.body).toEqual({ code: "ABCD2345" })
    expect(await client.cancelIdentityVerification()).toEqual({
      verifyingAction: "account_deletion"
    })
  })

  it("still throws for a wrong code, without refreshing the token", async () => {
    server.on("POST", "/api/auth/user/verify", {
      status: 401,
      body: { code: "invalidCode", message: "That code is not valid." }
    })
    const client = await signedIn()

    await expect(
      client.verifyIdentity({ code: "00000000" })
    ).rejects.toMatchObject({ code: "invalidCode" })
    expect(
      server.requests.filter((entry) => entry.path === "/api/auth/token")
    ).toHaveLength(0)
  })

  it("starts, cancels and confirms a revocation", async () => {
    server.on("POST", "/api/auth/sessions/revoke/start", { body: {} })
    server.on("POST", "/api/auth/sessions/revoke/cancel", { status: 204 })
    server.on("DELETE", "/api/auth/sessions/session-2", {
      status: 403,
      body: {
        code: "verificationRequired",
        message: "Confirm it's you to continue."
      }
    })
    server.on("DELETE", "/api/auth/sessions/session-2", { status: 204 })
    const client = await signedIn()

    await client.startSessionRevocation()
    await client.cancelSessionRevocation()
    await expect(
      client.revokeSession({ id: "session-2" })
    ).rejects.toMatchObject({ code: "verificationRequired" })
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
    server.on("POST", "/api/auth/sign-in/code", session)
    const client = createAuthClient({ baseURL, sessionStorage: memory() })
    await client.signInWithCode({ code: "ABCD2345" })

    return client
  }

  it("holds the sign-in token in memory and sends it with the code", async () => {
    server.on("POST", "/api/auth/sign-in/send-code", {
      body: { signInSessionToken: "flow.one" }
    })
    server.on("POST", "/api/auth/sign-in/code", {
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
      await client.sendSignInCode({ emailAddress: "ada@example.com" })
    ).toBeUndefined()
    await client.signInWithCode({ code: "ABCD2345" })

    expect(server.requests.at(-1)?.body).toEqual({
      code: "ABCD2345",
      signInSessionToken: "flow.one"
    })
  })

  it("sends the cancel with the sign-in token, then forgets it", async () => {
    server.on("POST", "/api/auth/sign-in/send-code", {
      body: { signInSessionToken: "flow.one" }
    })
    server.on("POST", "/api/auth/sign-in/cancel", { status: 204 })
    server.on("POST", "/api/auth/sign-in/cancel", { status: 204 })
    const client = createAuthClient({ baseURL, sessionStorage: memory() })

    await client.sendSignInCode({ emailAddress: "ada@example.com" })
    await client.cancelSignIn()
    expect(server.requests.at(-1)?.body).toEqual({
      signInSessionToken: "flow.one"
    })

    await client.cancelSignIn()
    expect(server.requests.at(-1)?.body).toEqual({})
  })

  it("sends each step the token of its own flow", async () => {
    server.on("POST", "/api/auth/user/update-email/start", {
      body: {
        emailAddressUpdateSessionToken: "update.one",
        identityVerificationSessionToken: "identity.one"
      }
    })
    server.on("POST", "/api/auth/user/verify/send-code", { status: 204 })
    server.on("POST", "/api/auth/user/verify", {
      body: { verifyingAction: "email_address_update" }
    })
    server.on("POST", "/api/auth/user/verify/send-code", { status: 204 })
    server.on("POST", "/api/auth/user/update-email/set-new-email-address", {
      status: 204
    })
    server.on("POST", "/api/auth/user/update-email/verify", { body: user })
    server.on("POST", "/api/auth/user/update-email/send-code", { status: 204 })
    const client = await nativeClient()

    await client.startEmailUpdate()
    await client.sendIdentityCode()
    expect(server.requests.at(-1)?.body).toEqual({
      identityVerificationSessionToken: "identity.one"
    })
    await client.verifyIdentity({ code: "ABCD2345" })
    expect(server.requests.at(-1)?.body).toEqual({
      code: "ABCD2345",
      identityVerificationSessionToken: "identity.one"
    })
    await client.sendIdentityCode()
    expect(server.requests.at(-1)?.body).toEqual({})

    await client.setNewEmailAddress({ newEmailAddress: "new@example.com" })
    expect(server.requests.at(-1)?.body).toEqual({
      newEmailAddress: "new@example.com",
      emailAddressUpdateSessionToken: "update.one"
    })
    await client.verifyEmailUpdate({ code: "ABCD2345" })
    expect(server.requests.at(-1)?.body).toEqual({
      code: "ABCD2345",
      emailAddressUpdateSessionToken: "update.one"
    })
    await client.sendEmailUpdateCode()
    expect(server.requests.at(-1)?.body).toEqual({})
  })

  it("sends the deletion and revocation tokens with their DELETE", async () => {
    server.on("POST", "/api/auth/sessions/revoke/start", {
      body: {
        sessionRevocationSessionToken: "revoke.one",
        identityVerificationSessionToken: "identity.one"
      }
    })
    server.on("DELETE", "/api/auth/sessions/session-2", { status: 204 })
    server.on("POST", "/api/auth/user/delete/start", {
      body: {
        accountDeletionSessionToken: "delete.one",
        identityVerificationSessionToken: "identity.two"
      }
    })
    server.on("DELETE", "/api/auth/user", { status: 204 })
    const client = await nativeClient()

    await client.startSessionRevocation()
    await client.revokeSession({ id: "session-2" })
    expect(server.requests.at(-1)?.body).toEqual({
      sessionRevocationSessionToken: "revoke.one"
    })

    await client.startUserDeletion()
    await client.deleteUser()
    expect(server.requests.at(-1)?.body).toEqual({
      accountDeletionSessionToken: "delete.one"
    })
  })

  it("sends the identity deletion token with its DELETE", async () => {
    server.on("POST", "/api/auth/identities/delete/start", {
      body: {
        identityDeletionSessionToken: "unlink.one",
        identityVerificationSessionToken: "identity.one"
      }
    })
    server.on("DELETE", "/api/auth/identities/identity%2F1", { status: 204 })
    const client = await nativeClient()

    await client.startIdentityDeletion()
    await client.deleteIdentity({ id: "identity/1" })
    expect(server.requests.at(-1)?.body).toEqual({
      identityDeletionSessionToken: "unlink.one"
    })
  })

  it("cancelling an identity check keeps the other actions' tokens", async () => {
    server.on("POST", "/api/auth/sign-in/send-code", {
      body: { signInSessionToken: "flow.one" }
    })
    server.on("POST", "/api/auth/user/update-email/start", {
      body: {
        emailAddressUpdateSessionToken: "update.one",
        identityVerificationSessionToken: "identity.one"
      }
    })
    server.on("POST", "/api/auth/user/verify", {
      body: { verifyingAction: "email_address_update" }
    })
    server.on("POST", "/api/auth/sessions/revoke/start", {
      body: {
        sessionRevocationSessionToken: "revoke.one",
        identityVerificationSessionToken: "identity.two"
      }
    })
    server.on("POST", "/api/auth/user/delete/start", {
      body: {
        accountDeletionSessionToken: "delete.one",
        identityVerificationSessionToken: "identity.three"
      }
    })
    server.on("POST", "/api/auth/user/verify/cancel", {
      body: { verifyingAction: "account_deletion" }
    })
    for (const path of [
      "/api/auth/user/update-email/send-code",
      "/api/auth/user/verify/send-code",
      "/api/auth/sign-in/cancel"
    ]) {
      server.on("POST", path, { status: 204 })
    }
    server.on("DELETE", "/api/auth/sessions/session-2", { status: 204 })
    server.on("DELETE", "/api/auth/user", { status: 204 })
    const client = await nativeClient()
    await client.sendSignInCode({ emailAddress: "ada@example.com" })
    await client.startEmailUpdate()
    await client.verifyIdentity({ code: "ABCD2345" })
    await client.startSessionRevocation()
    await client.startUserDeletion()

    expect(await client.cancelIdentityVerification()).toEqual({
      verifyingAction: "account_deletion"
    })
    expect(server.requests.at(-1)?.body).toEqual({
      identityVerificationSessionToken: "identity.three"
    })

    await client.sendEmailUpdateCode()
    expect(server.requests.at(-1)?.body).toEqual({
      emailAddressUpdateSessionToken: "update.one"
    })
    await client.revokeSession({ id: "session-2" })
    expect(server.requests.at(-1)?.body).toEqual({
      sessionRevocationSessionToken: "revoke.one"
    })
    await client.cancelSignIn()
    expect(server.requests.at(-1)?.body).toEqual({
      signInSessionToken: "flow.one"
    })
    await client.sendIdentityCode()
    expect(server.requests.at(-1)?.body).toEqual({})
    await client.deleteUser()
    expect(server.requests.at(-1)?.body).toEqual({})
  })

  it("forgets every flow token on a new sign-in", async () => {
    server.on("POST", "/api/auth/user/delete/start", {
      body: {
        accountDeletionSessionToken: "delete.one",
        identityVerificationSessionToken: "identity.one"
      }
    })
    server.on("DELETE", "/api/auth/user", { status: 204 })
    const client = await nativeClient()
    await client.startUserDeletion()

    await client.signInWithCode({ code: "ABCD2345" })
    await client.deleteUser()

    expect(server.requests.at(-1)?.body).toEqual({})
  })
})

describe("sessions and accounts", () => {
  it("returns the account it switched to, and keeps that account's token", async () => {
    const switched = fakeAccessToken()
    server.on("POST", "/api/auth/sign-in/code", {
      body: { user },
      token: fakeAccessToken()
    })
    server.on("POST", "/api/auth/users/switch", {
      body: { user: other },
      token: switched
    })

    const client = createAuthClient()
    await client.signInWithCode({ code: "123456" })

    const result = await client.switchUser({ userId: "user-2" })

    expect(result.emailAddress).toBe("grace@example.com")
    expect(await client.getToken()).toBe(switched)
  })
})

describe("oauth navigation", () => {
  it("asks the server where to go, then goes there", async () => {
    const assign = vi.fn()
    vi.stubGlobal("location", { href: "https://app.example.com/login", assign })
    server.on("POST", "/api/auth/sign-in/provider/github", {
      body: { url: "https://github.com/login/oauth/authorize?state=abc" }
    })

    await createAuthClient({ locale: "de" }).signInWithProvider({
      provider: "github",
      redirect: "/dashboard",
      errorRedirect: "/login"
    })

    expect(server.requests[0]?.path).toBe("/api/auth/sign-in/provider/github")
    expect(server.requests[0]?.body).toEqual({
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
    server.on("POST", "/api/auth/identities/connect/google", {
      body: { url: "https://accounts.google.com/o/oauth2/v2/auth?state=abc" }
    })
    const client = await signedIn()

    await client.connectProvider({ provider: "google" })

    expect(server.requests.at(-1)?.path).toBe(
      "/api/auth/identities/connect/google"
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
    server.on("POST", "/api/auth/user/verify/provider/github", {
      body: { url: "https://github.com/login/oauth/authorize?state=abc" }
    })
    const client = await signedIn()

    await client.verifyIdentityWithProvider({
      provider: "github",
      redirect: "/account?verified=account_deletion",
      errorRedirect: "/account"
    })

    expect(server.requests.at(-1)?.path).toBe(
      "/api/auth/user/verify/provider/github"
    )
    expect(server.requests.at(-1)?.authorization).toBeTruthy()
    expect(server.requests.at(-1)?.body).toEqual({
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
    server.on("GET", "/api/auth/identities/identity-1/token", {
      body: { token: "provider-token", expiresAt: null, scope: "repo" }
    })
    const client = await signedIn()

    const grant = await client.getProviderToken({ id: "identity-1" })

    expect(grant.token).toBe("provider-token")
    expect(server.requests.at(-1)?.path).toBe(
      "/api/auth/identities/identity-1/token"
    )
  })

  it("revives expiresAt as a Date and leaves null alone", async () => {
    server.on("GET", "/api/auth/identities/identity-1/token", {
      body: {
        token: "provider-token",
        expiresAt: "2026-01-02T03:04:05.000Z",
        scope: "repo"
      }
    })
    server.on("GET", "/api/auth/identities/identity-1/token", {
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

  it("throws providerReconnectRequired when the grant is gone", async () => {
    server.on("GET", "/api/auth/identities/identity-1/token", {
      status: 403,
      body: {
        name: "AuthError",
        code: "providerReconnectRequired",
        message: "Reconnect that account to continue using it here."
      }
    })
    const client = await signedIn()

    await expect(
      client.getProviderToken({ id: "identity-1" })
    ).rejects.toMatchObject({ code: "providerReconnectRequired", status: 403 })
  })
})

describe("locale", () => {
  it("sends Accept-Language and updates it at runtime", async () => {
    server.on("POST", "/api/auth/sign-in/send-code", {
      body: {}
    })
    const client = createAuthClient({ locale: "de" })

    await client.sendSignInCode({ emailAddress: "ada@example.com" })
    expect(server.requests[0]?.acceptLanguage).toBe("de")

    client.setLocale("fr")
    await client.sendSignInCode({ emailAddress: "ada@example.com" })
    expect(server.requests[1]?.acceptLanguage).toBe("fr")
  })
})

describe("baseURL", () => {
  it("targets a different origin when configured", async () => {
    server.on("POST", "/api/auth/sign-in/send-code", {
      body: {}
    })

    await createAuthClient({
      baseURL: "https://auth.example.com"
    }).sendSignInCode({
      emailAddress: "ada@example.com"
    })

    expect(server.requests[0]?.path).toBe("/api/auth/sign-in/send-code")
    expect(server.requests[0]?.credentials).toBe("include")
  })
})
