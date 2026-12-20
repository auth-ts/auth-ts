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
  const signedIn = async (email: string) => {
    const signer = tab()
    await signer.sendSignInCode({ email })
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
    flow: "password_update",
    start: verified(({ client }) => client.startPasswordUpdate()),
    probe: ({ client }: Context) => client.cancelPasswordUpdate()
  },
  "email update": {
    cookie: "email-update",
    flow: "email_address_update",
    start: verified(({ client }) => client.startEmailUpdate()),
    probe: ({ client }: Context) => client.cancelEmailUpdate()
  },
  "phone update": {
    cookie: "phone-number-update",
    flow: "phone_number_update",
    start: verified(({ client }) => client.startPhoneUpdate()),
    probe: ({ client }: Context) => client.cancelPhoneUpdate()
  },
  "identity check": {
    cookie: "identity-verification",
    flow: "identity_verification",
    start: ({ client }: Context) => client.startEmailUpdate(),
    probe: ({ verify }: Context) => verify()
  },
  "user deletion": {
    cookie: "account-deletion",
    flow: "account_deletion",
    start: verified(({ client }) => client.startUserDeletion()),
    probe: ({ client }: Context) => client.cancelUserDeletion()
  },
  "session revocation": {
    cookie: "session-revocation",
    flow: "session_revocation",
    start: verified(({ client }) => client.startSessionRevocation()),
    probe: ({ client }: Context) => client.cancelSessionRevocation()
  },
  "passkey registration": {
    cookie: "passkey-registration",
    flow: "passkey_registration",
    start: verified(({ client }) => client.startPasskeyRegistration()),
    probe: ({ client }: Context) => client.cancelPasskeyRegistration()
  },
  "passkey deletion": {
    cookie: "passkey-deletion",
    flow: "passkey_deletion",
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
    flow: "email_code_signin",
    start: ({ client }: Context) => client.sendSignInCode({ email: EMAIL }),
    probe: ({ client }: Context) => client.cancelSignIn()
  },
  signup: {
    cookie: "sign-in",
    flow: "email_code_signin",
    start: ({ client }: Context) =>
      client.sendSignInCode({ email: "new@example.com" }),
    probe: ({ client }: Context) => client.cancelSignIn()
  },
  "password reset": {
    cookie: "password-reset",
    flow: "password_reset",
    start: ({ client }: Context) => client.startPasswordReset({ email: EMAIL }),
    probe: ({ client }: Context) => client.cancelPasswordReset()
  }
}

type Kind = keyof typeof kinds

const cases: Array<[string, Kind, string, Step, Step?]> = [
  [
    "cancelPasswordUpdate",
    "password update",
    "cancel_password_update",
    ({ client }) => client.cancelPasswordUpdate()
  ],
  [
    "setPasswordUpdateNewPassword",
    "password update",
    "set_password_update_new_password",
    ({ client }) =>
      client.setPasswordUpdateNewPassword({
        newPassword: "staple battery horse"
      })
  ],
  [
    "cancelEmailUpdate",
    "email update",
    "cancel_email_address_update",
    ({ client }) => client.cancelEmailUpdate()
  ],
  [
    "verifyEmailUpdate",
    "email update",
    "verify_email_address_update_new_email_address_verification_code",
    ({ client, emailCode }) => client.verifyEmailUpdate({ code: emailCode() }),
    ({ client }) => client.setNewEmail({ newEmail: "new@example.com" })
  ],
  [
    "cancelPhoneUpdate",
    "phone update",
    "cancel_phone_number_update",
    ({ client }) => client.cancelPhoneUpdate()
  ],
  [
    "verifyPhoneUpdate",
    "phone update",
    "verify_phone_number_update_new_phone_number_verification_code",
    ({ client, textCode }) => client.verifyPhoneUpdate({ code: textCode() }),
    ({ client }) => client.setNewPhoneNumber({ newPhoneNumber: "+15550100100" })
  ],
  [
    "cancelIdentityVerification",
    "identity check",
    "cancel_identity_verification",
    ({ client }) => client.cancelIdentityVerification()
  ],
  [
    "verifyIdentity",
    "identity check",
    "verify_identity_verification_email_code",
    ({ client, emailCode }) => client.verifyIdentity({ code: emailCode() }),
    ({ client }) => client.sendIdentityCode()
  ],
  [
    "cancelUserDeletion",
    "user deletion",
    "cancel_account_deletion",
    ({ client }) => client.cancelUserDeletion()
  ],
  [
    "cancelSessionRevocation",
    "session revocation",
    "cancel_session_revocation",
    ({ client }) => client.cancelSessionRevocation()
  ],
  [
    "revokeSession",
    "session revocation",
    "confirm_session_revocation",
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
    "cancel_passkey_registration",
    ({ client }) => client.cancelPasskeyRegistration()
  ],
  [
    "setPasskeyName",
    "passkey registration",
    "set_passkey_registration_passkey_name",
    ({ client }) => client.setPasskeyName({ passkeyName: "Laptop" }),
    ({ client }) => client.setPasskeyWebauthnCredential({ userName: EMAIL })
  ],
  [
    "cancelPasskeyDeletion",
    "passkey deletion",
    "cancel_passkey_deletion",
    ({ client }) => client.cancelPasskeyDeletion()
  ],
  [
    "deletePasskey",
    "passkey deletion",
    "confirm_passkey_deletion",
    ({ client, target }) => client.deletePasskey({ id: target })
  ],
  [
    "cancelSignIn",
    "sign-in",
    "cancel_email_code_signin",
    ({ client }) => client.cancelSignIn()
  ],
  [
    "signInWithCode",
    "sign-in",
    "verify_email_code_signin_email_code",
    ({ client, emailCode }) => client.signInWithCode({ code: emailCode() })
  ],
  [
    "setSignupPassword",
    "signup",
    "set_signup_password",
    ({ client }) => client.setSignupPassword({ password: PASSWORD }),
    ({ client, emailCode }) => client.signInWithCode({ code: emailCode() })
  ],
  [
    "cancelPasswordReset",
    "password reset",
    "cancel_password_reset",
    ({ client }) => client.cancelPasswordReset()
  ],
  [
    "setPasswordResetNewPassword",
    "password reset",
    "set_password_reset_new_password",
    ({ client }) =>
      client.setPasswordResetNewPassword({
        newPassword: "staple battery horse"
      }),
    ({ client, emailCode }) => client.verifyPasswordReset({ code: emailCode() })
  ]
]

describe.each([
  ["while its response is in flight", true],
  ["after its response arrives", false]
])("a browser flow started %s", (_, late) => {
  it.each(cases)(
    "keeps its cookie when %s ends the %s before it",
    async (_, kind, action, end, prepare) => {
      const context = await connect()
      await kinds[kind].start(context)
      await prepare?.(context)
      const held = late ? context.browser.hold(action) : null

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
    const held = late ? context.browser.hold("confirm_account_deletion") : null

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
  async (_, kind, _action, end, prepare) => {
    const context = await connect()
    await kinds[kind].start(context)
    await prepare?.(context)
    await end(context)
    const handler = vi.spyOn(context.browser.server, "rawHandler")

    await expect(kinds[kind].probe(context)).rejects.toMatchObject({
      errorCode: `invalid_${kinds[kind].flow}_session_token`
    })
    expect(handler.mock.calls.at(-1)?.[0].headers.get("cookie")).toContain(
      `__Host-auth-ts.${kinds[kind].cookie}=`
    )
  }
)
