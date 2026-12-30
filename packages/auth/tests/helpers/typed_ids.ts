import type { DatabaseAdapter, IdOption } from "@auth-ts/auth/adapters"
import { drizzleAdapter } from "@auth-ts/auth/adapters/drizzle"
import { sqlAdapter, type SQLDriver } from "@auth-ts/auth/adapters/sql"
import { type ActionInput, type ActionInputParameter, createAuthClient } from "../../src/client"
import { createAuth } from "../../src/index"

// Only compiled, with exactOptionalPropertyTypes on and off, against the source here and the published
// package in declarations.test.ts.
declare const driver: SQLDriver
declare const oauth: NonNullable<Parameters<typeof createAuth>[0]["oauth"]>

export const everyStrategy = (): void => {
  createAuth({ database: drizzleAdapter(sqlite), oauth })
  createAuth({ database: drizzleAdapter(sqlite, { id: "integer" }), oauth })
  createAuth({ database: drizzleAdapter(sqlite, { id: "uuid" }), oauth })
  createAuth({ database: drizzleAdapter(sqlite, { id: () => crypto.randomUUID() }), oauth })

  createAuth({
    database: drizzleAdapter(sqlite, { id: (table) => `${table}_${crypto.randomUUID()}` }),
    oauth
  })

  createAuth({
    database: drizzleAdapter(sqlite, { id: { type: "uuid", generate: () => crypto.randomUUID() } }),
    oauth
  })

  createAuth({
    database: drizzleAdapter(sqlite, {
      plural: true,
      id: {
        default: "uuid",
        user: "integer",
        session: () => crypto.randomUUID(),
        verification: { type: "uuid", generate: (table) => table },
        passkey: "uuid",
        oauthAccount: "integer",
        twoFactor: "integer",
        recoveryCode: "integer"
      }
    }),
    oauth
  })

  sqlAdapter(driver, { dialect: "sqlite", id: "integer" })
}

export const mistakes = (): void => {
  // @ts-expect-error uuid
  createAuth({ database: drizzleAdapter(sqlite, { id: "guid" }), oauth })
  // @ts-expect-error a string
  createAuth({ database: drizzleAdapter(sqlite, { id: () => 1 }), oauth })
  // @ts-expect-error the function comes with it, or it's just "uuid"
  createAuth({ database: drizzleAdapter(sqlite, { id: { type: "uuid" } }), oauth })
  // @ts-expect-error users
  createAuth({ database: drizzleAdapter(sqlite, { id: { users: "integer" } }), oauth })
  // @ts-expect-error the limits have keys of their own
  createAuth({ database: drizzleAdapter(sqlite, { id: { rateLimit: "integer" } }), oauth })
  // @ts-expect-error a table can't have tables
  createAuth({ database: drizzleAdapter(sqlite, { id: { user: { default: "uuid" } } }), oauth })
}

export const shared: IdOption = { default: "uuid" }

const emailAddress = {
  sendCode: async (): Promise<void> => {}
}

const methods = {
  emailAddress,
  signinCode: { emailAddress: true },
  passkey: { allowPasskeyOnly: true }
}

declare const sqlite: { all(query: any): any; run(query: any): any; transaction(run: any): any }
declare const postgres: {
  execute(query: any): any
  transaction(run: any, config?: any): Promise<any>
  refreshMaterializedView: unknown
}
declare const adapter: DatabaseAdapter

const signature = {
  webauthnAuthenticatorData: "YQ==",
  webauthnClientDataJSON: "YQ==",
  webauthnSignature: "YQ=="
}

const signin = { passkeySigninAttemptId: "a", webauthnCredentialId: "YQ==", ...signature }
const action = "verify_passkey_signin_webauthn_signature"

// The server answers 400 without the user handle, whoever makes the user IDs.
export const requiredUserHandle = async (id: IdOption): Promise<void> => {
  const integers = createAuth({ ...methods, database: drizzleAdapter(sqlite, { id: "integer" }) })
  const client = createAuthClient<typeof integers>()
  // @ts-expect-error webauthnUserHandle
  await client.sendAction(action, signin)
  await client.sendAction(action, { ...signin, webauthnUserHandle: "YQ==" })
  await client.sendAction(action, { ...signin, webauthnUserHandle: "YQ==", rememberMe: false })
  // @ts-expect-error a string
  await client.sendAction(action, { ...signin, webauthnUserHandle: undefined })
  // @ts-expect-error a string
  await client.sendAction(action, { ...signin, webauthnUserHandle: 1 })

  // Security keys can leave it out here, because the page asked for certain passkeys.
  await client.sendAction("verify_identity_verification_passkey_webauthn_signature", {
    identityVerificationSessionId: "a",
    webauthnCredentialId: "YQ==",
    ...signature
  })

  await client.sendAction("verify_account_recovery_passkey_webauthn_signature", {
    accountRecoverySessionId: "a",
    ...signature
  })

  const byDefault = createAuth({ ...methods, database: drizzleAdapter(sqlite) })
  // @ts-expect-error webauthnUserHandle
  await createAuthClient<typeof byDefault>().sendAction(action, signin)
  const native = createAuth({ ...methods, database: drizzleAdapter(postgres, { id: "uuid" }) })
  // @ts-expect-error webauthnUserHandle
  await createAuthClient<typeof native>().sendAction(action, signin)
  const ownSQL = createAuth({ ...methods, database: sqlAdapter(driver, { dialect: "sqlite" }) })
  // @ts-expect-error webauthnUserHandle
  await createAuthClient<typeof ownSQL>().sendAction(action, signin)
  const widened = createAuth({ ...methods, database: drizzleAdapter(sqlite, { id }) })
  // @ts-expect-error webauthnUserHandle
  await createAuthClient<typeof widened>().sendAction(action, signin)
  const custom = createAuth({ ...methods, database: adapter })
  // @ts-expect-error webauthnUserHandle
  await createAuthClient<typeof custom>().sendAction(action, signin)
  // @ts-expect-error webauthnUserHandle
  await createAuthClient().sendAction(action, signin)
  await createAuthClient().sendAction(action, { ...signin, webauthnUserHandle: "YQ==" })
}

const send = async (): Promise<void> => {}

// Everything that adds an action or a value to one.
const everything = {
  emailAddress,
  phoneNumber: {
    sendCode: send
  },
  username: {},
  password: {
    reset: { emailAddress: true, phoneNumber: true },
    twoFactor: {
      allowRememberDevice: true,
      emailAddress: true,
      phoneNumber: true,
      totp: { issuer: "a", encryptionKey: "a" }
    }
  },
  passkey: { allowPasskeyOnly: true },
  signinCode: { emailAddress: true, phoneNumber: true },
  session: { accountSwitching: true },
  applicationActions: ["export_data"],
  oauth
} as const

type Start = "start_email_address_update" | "start_passkey_deletion" | "start_account_deletion"

// A function can be generic over the action, whoever makes the IDs.
export const genericStarts = async <A extends Start>(
  action: A,
  values: ActionInput<A>
): Promise<void> => {
  const byDefault = createAuth({ ...everything, database: drizzleAdapter(sqlite) })
  await createAuthClient<typeof byDefault>().sendAction(action, values)
}

export const genericStartsWithIntegers = async (): Promise<void> => {
  const auth = createAuth({ ...everything, database: drizzleAdapter(sqlite, { id: "integer" }) })
  const client = createAuthClient<typeof auth>()

  const start = async <A extends Start>(
    action: A,
    ...values: ActionInputParameter<A, typeof auth>
  ): Promise<void> => {
    await client.sendAction(action, ...values)
  }

  await start("start_account_deletion")
  await start("start_passkey_deletion", { passkeyId: "a" })
  // @ts-expect-error passkeyId
  await start("start_passkey_deletion")
}
