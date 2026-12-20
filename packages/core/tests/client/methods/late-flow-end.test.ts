import { afterEach, describe, expect, it, vi } from "vitest"
import { createAuthClient } from "../../../src/client/core/create-auth-client"
import type { SessionStorage } from "../../../src/client/lib/session-storage"
import { createTestServer } from "../../helpers/create-test-server"
import { required } from "../../helpers/required"
import { createAuthenticator, ORIGIN } from "../../helpers/webauthn"

afterEach(() => {
  vi.restoreAllMocks()
})

const EMAIL = "ada@example.com"
const PASSWORD = "correct horse battery"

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

async function connect() {
  const texts: string[] = []
  const server = await createTestServer({
    password: { verifyPasswordStrength: () => true },
    sms: { sendCode: ({ code }) => void texts.push(code) }
  })
  let held:
    | { action: string; reached: () => void; released: Promise<void> }
    | undefined
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const { action } = JSON.parse(String(init?.body)) as { action: string }
    const response = await server.auth.handler(
      new Request(input as string, init)
    )
    const gate = held
    if (gate && action === gate.action) {
      held = undefined
      gate.reached()
      await gate.released
    }
    return response
  })
  const client = () =>
    createAuthClient({
      baseURL: ORIGIN,
      password: true,
      sessionStorage: memoryStorage(),
      webauthn: {
        get: () => Promise.reject(new Error("Unused.")),
        create: async () => (await createAuthenticator()).registration()
      }
    })
  const emailCode = () => required(server.sentCodes.at(-1), "code").code
  const textCode = () => required(texts.at(-1), "text")
  const signedIn = async () => {
    const signer = client()
    await signer.sendSignInCode({ email: EMAIL })
    if (
      "passwordRequired" in (await signer.signInWithCode({ code: emailCode() }))
    )
      await signer.setSignupPassword({ password: PASSWORD })
    return signer
  }
  const ada = await signedIn()
  const verify = async () => {
    await ada.sendIdentityCode()
    await ada.verifyIdentity({ code: emailCode() })
  }
  const hold = (action: string) => {
    let reached = () => {}
    let release = () => {}
    const arrived = new Promise<void>((resolve) => {
      reached = resolve
    })
    held = {
      action,
      reached,
      released: new Promise<void>((resolve) => {
        release = resolve
      })
    }
    return { arrived, release }
  }

  return { server, client: ada, signedIn, verify, emailCode, textCode, hold }
}

type Context = Awaited<ReturnType<typeof connect>>
type Step = (context: Context) => Promise<unknown>

const registerPasskey: Step = async ({ client, verify }) => {
  await client.startPasskeyRegistration()
  await verify()
  await client.setPasskeyWebauthnCredential({ userName: EMAIL })
  return client.setPasskeyName({ passkeyName: "Phone" })
}

const firstPasskey = async ({ client }: Context) =>
  required((await client.listPasskeys())[0], "passkey").id

const otherSession = async ({ server, signedIn }: Context) => {
  const before = new Set(server.db.sessions().map((session) => session.id))
  await signedIn()
  return required(
    server.db.sessions().find((session) => !before.has(session.id)),
    "session"
  ).id
}

const verified =
  (start: Step): Step =>
  async (context) => {
    await start(context)
    await context.verify()
  }

const kinds = {
  "password update": {
    start: verified(({ client }) => client.startPasswordUpdate()),
    probe: ({ client }: Context) => client.cancelPasswordUpdate()
  },
  "email update": {
    start: verified(({ client }) => client.startEmailUpdate()),
    probe: ({ client }: Context) => client.cancelEmailUpdate()
  },
  "phone update": {
    start: verified(({ client }) => client.startPhoneUpdate()),
    probe: ({ client }: Context) => client.cancelPhoneUpdate()
  },
  "user deletion": {
    start: verified(({ client }) => client.startUserDeletion()),
    probe: ({ client }: Context) => client.cancelUserDeletion()
  },
  "session revocation": {
    start: verified(({ client }) => client.startSessionRevocation()),
    probe: ({ client }: Context) => client.cancelSessionRevocation()
  },
  "passkey registration": {
    start: verified(({ client }) => client.startPasskeyRegistration()),
    probe: ({ client }: Context) => client.cancelPasskeyRegistration()
  },
  "passkey deletion": {
    start: verified(async (context) =>
      context.client.startPasskeyDeletion({
        passkeyId: await firstPasskey(context)
      })
    ),
    probe: ({ client }: Context) => client.cancelPasskeyDeletion()
  },
  "sign-in": {
    start: ({ client }: Context) => client.sendSignInCode({ email: EMAIL }),
    probe: ({ client }: Context) => client.cancelSignIn()
  },
  "password reset": {
    start: ({ client }: Context) => client.startPasswordReset({ email: EMAIL }),
    probe: ({ client }: Context) => client.cancelPasswordReset()
  }
}

const cases: Array<[string, keyof typeof kinds, string, Step, Step?]> = [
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
    async (context) =>
      context.client.revokeSession({ id: await otherSession(context) })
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
    async (context) =>
      context.client.deletePasskey({ id: await firstPasskey(context) })
  ],
  [
    "cancelSignIn",
    "sign-in",
    "cancel_email_code_signin",
    ({ client }) => client.cancelSignIn()
  ],
  [
    "cancelPasswordReset",
    "password reset",
    "cancel_password_reset",
    ({ client }) => client.cancelPasswordReset()
  ]
]

describe.each([
  ["while its response is in flight", true],
  ["after its response arrives", false]
])("a newer flow started %s", (_, late) => {
  it.each(cases)(
    "survives %s ending the %s before it",
    async (_, kind, action, end, prepare) => {
      const context = await connect()
      if (kind === "passkey deletion") {
        await registerPasskey(context)
        await registerPasskey(context)
      }
      await kinds[kind].start(context)
      await prepare?.(context)
      const { arrived, release } = late
        ? context.hold(action)
        : { arrived: Promise.resolve(), release: () => {} }

      const ended = end(context)
      await (late ? arrived : ended)
      await kinds[kind].start(context)
      release()
      await ended

      await expect(kinds[kind].probe(context)).resolves.toBeUndefined()
    }
  )
})
