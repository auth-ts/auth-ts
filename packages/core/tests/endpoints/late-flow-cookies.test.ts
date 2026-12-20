import { afterEach, describe, expect, it, vi } from "vitest"
import { createAuthClient } from "../../src/client/core/create-auth-client"
import { APP_ORIGIN, openBrowser } from "../helpers/browser"
import { signInWithCode } from "../helpers/flows"
import { required } from "../helpers/required"
import { createAuthenticator } from "../helpers/webauthn"

afterEach(() => {
  vi.restoreAllMocks()
})

const EMAIL = "ada@example.com"
const PASSWORD = "correct horse battery"

async function connect() {
  const texts: string[] = []
  const browser = await openBrowser({
    multiUser: true,
    password: { verifyPasswordStrength: () => true },
    sms: { sendCode: ({ code }) => void texts.push(code) }
  })
  const tab = () =>
    createAuthClient({
      baseURL: APP_ORIGIN,
      password: true,
      webauthn: {
        get: () => Promise.reject(new Error("Unused.")),
        create: async () => (await createAuthenticator()).registration()
      }
    })
  const emailCode = () => required(browser.server.sentCodes.at(-1), "code").code
  const textCode = () => required(texts.at(-1), "text")
  const signedIn = async (emailAddress: string) => {
    const signer = tab()
    await signer.sendSignInCode({ emailAddress })
    if (
      "passwordRequired" in (await signer.signInWithCode({ code: emailCode() }))
    )
      await signer.setSignupPassword({ password: PASSWORD })
    return signer
  }
  const client = await signedIn(EMAIL)
  const verify = async (verifier = client) => {
    await verifier.sendIdentityCode()
    await verifier.verifyIdentity({ code: emailCode() })
  }

  return { browser, client, signedIn, verify, emailCode, textCode, target: "" }
}

type Context = Awaited<ReturnType<typeof connect>>
type Step = (context: Context) => Promise<unknown>

const registerPasskey: Step = async ({ client, verify }) => {
  await client.startPasskeyRegistration()
  await verify()
  await client.setPasskeyWebauthnCredential({ userName: EMAIL })
  return client.setPasskeyName({ passkeyName: "Phone" })
}

const verified =
  (start: Step): Step =>
  async (context) => {
    await start(context)
    await context.verify()
  }

const kinds = {
  "password update": {
    cookie: "password-update",
    start: verified(({ client }) => client.startPasswordUpdate()),
    probe: ({ client }: Context) => client.cancelPasswordUpdate()
  },
  "email update": {
    cookie: "email-address-update",
    start: verified(({ client }) => client.startEmailUpdate()),
    probe: ({ client }: Context) => client.cancelEmailUpdate()
  },
  "phone update": {
    cookie: "phone-number-update",
    start: verified(({ client }) => client.startPhoneUpdate()),
    probe: ({ client }: Context) => client.cancelPhoneUpdate()
  },
  "identity check": {
    cookie: "identity-verification",
    start: ({ client }: Context) => client.startEmailUpdate(),
    probe: ({ verify }: Context) => verify()
  },
  "user deletion": {
    cookie: "account-deletion",
    start: verified(({ client }) => client.startUserDeletion()),
    probe: ({ client }: Context) => client.cancelUserDeletion()
  },
  "session revocation": {
    cookie: "session-revocation",
    start: verified(({ client }) => client.startSessionRevocation()),
    probe: ({ client }: Context) => client.cancelSessionRevocation()
  },
  "passkey registration": {
    cookie: "passkey-registration",
    start: verified(({ client }) => client.startPasskeyRegistration()),
    probe: ({ client }: Context) => client.cancelPasskeyRegistration()
  },
  "passkey deletion": {
    cookie: "passkey-deletion",
    start: verified(async (context) => {
      await registerPasskey(context)
      const passkeys = await context.client.listPasskeys()
      context.target = required(passkeys[0], "passkey").id
      return context.client.startPasskeyDeletion({ passkeyId: context.target })
    }),
    probe: ({ client }: Context) => client.cancelPasskeyDeletion()
  },
  "sign-in": {
    cookie: "sign-in",
    start: ({ client }: Context) =>
      client.sendSignInCode({ emailAddress: EMAIL }),
    probe: ({ client }: Context) => client.cancelSignIn()
  },
  signup: {
    cookie: "sign-in",
    start: ({ client }: Context) =>
      client.sendSignInCode({ emailAddress: "new@example.com" }),
    probe: ({ client }: Context) => client.cancelSignIn()
  },
  "password reset": {
    cookie: "password-reset",
    start: ({ client }: Context) =>
      client.startPasswordReset({ emailAddress: EMAIL }),
    probe: ({ client }: Context) => client.cancelPasswordReset()
  }
}

type Kind = keyof typeof kinds

const cases: Array<[string, Kind, string, Step, Step?]> = [
  [
    "cancelPasswordUpdate",
    "password update",
    "/user/update-password/cancel",
    ({ client }) => client.cancelPasswordUpdate()
  ],
  [
    "setPasswordUpdateNewPassword",
    "password update",
    "/user/update-password/set-new-password",
    ({ client }) =>
      client.setPasswordUpdateNewPassword({
        newPassword: "staple battery horse"
      })
  ],
  [
    "cancelEmailUpdate",
    "email update",
    "/user/update-email/cancel",
    ({ client }) => client.cancelEmailUpdate()
  ],
  [
    "verifyEmailUpdate",
    "email update",
    "/user/update-email/verify",
    ({ client, emailCode }) => client.verifyEmailUpdate({ code: emailCode() }),
    ({ client }) =>
      client.setNewEmailAddress({ newEmailAddress: "new@example.com" })
  ],
  [
    "cancelPhoneUpdate",
    "phone update",
    "/user/update-phone/cancel",
    ({ client }) => client.cancelPhoneUpdate()
  ],
  [
    "verifyPhoneUpdate",
    "phone update",
    "/user/update-phone/verify",
    ({ client, textCode }) => client.verifyPhoneUpdate({ code: textCode() }),
    ({ client }) => client.setNewPhoneNumber({ newPhoneNumber: "+15550100100" })
  ],
  [
    "cancelIdentityVerification",
    "identity check",
    "/user/verify/cancel",
    ({ client }) => client.cancelIdentityVerification()
  ],
  [
    "verifyIdentity",
    "identity check",
    "/user/verify",
    ({ client, emailCode }) => client.verifyIdentity({ code: emailCode() }),
    ({ client }) => client.sendIdentityCode()
  ],
  [
    "cancelUserDeletion",
    "user deletion",
    "/user/delete/cancel",
    ({ client }) => client.cancelUserDeletion()
  ],
  [
    "cancelSessionRevocation",
    "session revocation",
    "/sessions/revoke/cancel",
    ({ client }) => client.cancelSessionRevocation()
  ],
  [
    "revokeSession",
    "session revocation",
    "/sessions/",
    ({ client, target }) => client.revokeSession({ id: target }),
    async (context) => {
      const { server } = context.browser
      const before = new Set(server.db.sessions().map(({ id }) => id))
      await signInWithCode(server, EMAIL)
      context.target = required(
        server.db.sessions().find(({ id }) => !before.has(id)),
        "session"
      ).id
    }
  ],
  [
    "cancelPasskeyRegistration",
    "passkey registration",
    "/user/passkeys/register/cancel",
    ({ client }) => client.cancelPasskeyRegistration()
  ],
  [
    "setPasskeyName",
    "passkey registration",
    "/user/passkeys/register/set-passkey-name",
    ({ client }) => client.setPasskeyName({ passkeyName: "Laptop" }),
    ({ client }) => client.setPasskeyWebauthnCredential({ userName: EMAIL })
  ],
  [
    "cancelPasskeyDeletion",
    "passkey deletion",
    "/user/passkeys/delete/cancel",
    ({ client }) => client.cancelPasskeyDeletion()
  ],
  [
    "deletePasskey",
    "passkey deletion",
    "/user/passkeys/",
    ({ client, target }) => client.deletePasskey({ id: target })
  ],
  [
    "cancelSignIn",
    "sign-in",
    "/sign-in/cancel",
    ({ client }) => client.cancelSignIn()
  ],
  [
    "signInWithCode",
    "sign-in",
    "/sign-in/code",
    ({ client, emailCode }) => client.signInWithCode({ code: emailCode() })
  ],
  [
    "setSignupPassword",
    "signup",
    "/sign-in/set-password",
    ({ client }) => client.setSignupPassword({ password: PASSWORD }),
    ({ client, emailCode }) => client.signInWithCode({ code: emailCode() })
  ],
  [
    "cancelPasswordReset",
    "password reset",
    "/reset-password/cancel",
    ({ client }) => client.cancelPasswordReset()
  ],
  [
    "setPasswordResetNewPassword",
    "password reset",
    "/reset-password/set-new-password",
    ({ client }) =>
      client.setPasswordResetNewPassword({
        newPassword: "staple battery horse"
      }),
    ({ client, emailCode }) => client.verifyPasswordReset({ code: emailCode() })
  ]
]

const holdPath = (path: string, { target }: Context) =>
  path.endsWith("/") ? `${path}${encodeURIComponent(target)}` : path

describe.each([
  ["while its response is in flight", true],
  ["after its response arrives", false]
])("a browser flow started %s", (_, late) => {
  it.each(cases)(
    "keeps its cookie when %s ends the %s before it",
    async (_, kind, path, end, prepare) => {
      const context = await connect()
      await kinds[kind].start(context)
      await prepare?.(context)
      const held = late ? context.browser.hold(holdPath(path, context)) : null

      const ended = end(context)
      await (held ? held.answered() : ended)
      await kinds[kind].start(context)
      held?.release()
      await ended

      await kinds[kind].probe(context)
    }
  )

  it("keeps another user's deletion when deleteUser ends one", async () => {
    const context = await connect()
    await kinds["user deletion"].start(context)
    const held = late ? context.browser.hold("/user") : null

    const ended = context.client.deleteUser()
    await (held ? held.answered() : ended)
    const grace = await context.signedIn("grace@example.com")
    await grace.startUserDeletion()
    await context.verify(grace)
    held?.release()
    await ended

    await grace.cancelUserDeletion()
  })
})

it.each(cases)(
  "treats the cookie %s leaves on the %s like no cookie",
  async (_, kind, _path, end, prepare) => {
    const context = await connect()
    await kinds[kind].start(context)
    await prepare?.(context)
    await end(context)
    const handler = vi.spyOn(context.browser.server, "rawHandler")

    await expect(kinds[kind].probe(context)).rejects.toMatchObject({
      code: "invalidCode"
    })
    expect(handler.mock.calls.at(-1)?.[0].headers.get("cookie")).toContain(
      `__Host-auth-ts.${kinds[kind].cookie}=`
    )
  }
)
