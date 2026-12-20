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
    | { route: string; reached: () => void; released: Promise<void> }
    | undefined
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input as string, init)
    const route = `${request.method} ${new URL(request.url).pathname}`
    const response = await server.auth.handler(request)
    const gate = held
    if (gate && route.startsWith(gate.route)) {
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
    await signer.sendSignInCode({ emailAddress: EMAIL })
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
  const hold = (route: string) => {
    let reached = () => {}
    let release = () => {}
    const arrived = new Promise<void>((resolve) => {
      reached = resolve
    })
    held = {
      route: `${route.split(" ")[0]} /api/auth${route.split(" ")[1]}`,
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
    start: ({ client }: Context) =>
      client.sendSignInCode({ emailAddress: EMAIL }),
    probe: ({ client }: Context) => client.cancelSignIn()
  },
  "password reset": {
    start: ({ client }: Context) =>
      client.startPasswordReset({ emailAddress: EMAIL }),
    probe: ({ client }: Context) => client.cancelPasswordReset()
  }
}

const cases: Array<[string, keyof typeof kinds, string, Step, Step?]> = [
  [
    "cancelPasswordUpdate",
    "password update",
    "POST /user/update-password/cancel",
    ({ client }) => client.cancelPasswordUpdate()
  ],
  [
    "setPasswordUpdateNewPassword",
    "password update",
    "POST /user/update-password/set-new-password",
    ({ client }) =>
      client.setPasswordUpdateNewPassword({
        newPassword: "staple battery horse"
      })
  ],
  [
    "cancelEmailUpdate",
    "email update",
    "POST /user/update-email/cancel",
    ({ client }) => client.cancelEmailUpdate()
  ],
  [
    "verifyEmailUpdate",
    "email update",
    "POST /user/update-email/verify",
    ({ client, emailCode }) => client.verifyEmailUpdate({ code: emailCode() }),
    ({ client }) =>
      client.setNewEmailAddress({ newEmailAddress: "new@example.com" })
  ],
  [
    "cancelPhoneUpdate",
    "phone update",
    "POST /user/update-phone/cancel",
    ({ client }) => client.cancelPhoneUpdate()
  ],
  [
    "verifyPhoneUpdate",
    "phone update",
    "POST /user/update-phone/verify",
    ({ client, textCode }) => client.verifyPhoneUpdate({ code: textCode() }),
    ({ client }) => client.setNewPhoneNumber({ newPhoneNumber: "+15550100100" })
  ],
  [
    "cancelUserDeletion",
    "user deletion",
    "POST /user/delete/cancel",
    ({ client }) => client.cancelUserDeletion()
  ],
  [
    "cancelSessionRevocation",
    "session revocation",
    "POST /sessions/revoke/cancel",
    ({ client }) => client.cancelSessionRevocation()
  ],
  [
    "revokeSession",
    "session revocation",
    "DELETE /sessions/",
    async (context) =>
      context.client.revokeSession({ id: await otherSession(context) })
  ],
  [
    "cancelPasskeyRegistration",
    "passkey registration",
    "POST /user/passkeys/register/cancel",
    ({ client }) => client.cancelPasskeyRegistration()
  ],
  [
    "setPasskeyName",
    "passkey registration",
    "POST /user/passkeys/register/set-passkey-name",
    ({ client }) => client.setPasskeyName({ passkeyName: "Laptop" }),
    ({ client }) => client.setPasskeyWebauthnCredential({ userName: EMAIL })
  ],
  [
    "cancelPasskeyDeletion",
    "passkey deletion",
    "POST /user/passkeys/delete/cancel",
    ({ client }) => client.cancelPasskeyDeletion()
  ],
  [
    "deletePasskey",
    "passkey deletion",
    "DELETE /user/passkeys/",
    async (context) =>
      context.client.deletePasskey({ id: await firstPasskey(context) })
  ],
  [
    "cancelSignIn",
    "sign-in",
    "POST /sign-in/cancel",
    ({ client }) => client.cancelSignIn()
  ],
  [
    "cancelPasswordReset",
    "password reset",
    "POST /reset-password/cancel",
    ({ client }) => client.cancelPasswordReset()
  ]
]

describe.each([
  ["while its response is in flight", true],
  ["after its response arrives", false]
])("a newer flow started %s", (_, late) => {
  it.each(cases)(
    "survives %s ending the %s before it",
    async (_, kind, route, end, prepare) => {
      const context = await connect()
      if (kind === "passkey deletion") {
        await registerPasskey(context)
        await registerPasskey(context)
      }
      await kinds[kind].start(context)
      await prepare?.(context)
      const { arrived, release } = late
        ? context.hold(route)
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
