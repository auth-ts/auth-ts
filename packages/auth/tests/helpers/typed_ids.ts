import type { DatabaseAdapter, IdOption } from "@auth-ts/auth/adapters"
import { type ActionInput, type ActionInputParameter, createAuthClient } from "../../src/client"
import {
  type AuthDatabase,
  type AuthDatabaseDriver,
  type AuthDatabaseOptions,
  createAuth,
  createAuthDatabase
} from "../../src/index"

// Only compiled, with exactOptionalPropertyTypes on and off, against the source here and the published
// package in declarations.test.ts.
declare const db: Extract<AuthDatabase, { db: unknown }>["db"]
declare const options: AuthDatabaseOptions
declare const driver: AuthDatabaseDriver
declare const oauth: NonNullable<Parameters<typeof createAuth>[0]["oauth"]>

export const everyStrategy = (): void => {
  createAuth({ database: { db }, oauth })
  createAuth({ database: { db, id: "integer" }, oauth })
  createAuth({ database: { db, id: "uuid" }, oauth })
  createAuth({ database: { db, id: () => crypto.randomUUID() }, oauth })
  createAuth({ database: { db, id: (table) => `${table}_${crypto.randomUUID()}` }, oauth })
  createAuth({ database: { db, id: { type: "uuid", generate: () => crypto.randomUUID() } }, oauth })

  createAuth({
    database: {
      db,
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
    },
    oauth
  })

  createAuthDatabase({ ...options, id: "integer" })
}

export const mistakes = (): void => {
  // @ts-expect-error uuid
  createAuth({ database: { db, id: "guid" }, oauth })
  // @ts-expect-error a string
  createAuth({ database: { db, id: () => 1 }, oauth })
  // @ts-expect-error the function comes with it, or it's just "uuid"
  createAuth({ database: { db, id: { type: "uuid" } }, oauth })
  // @ts-expect-error users
  createAuth({ database: { db, id: { users: "integer" } }, oauth })
  // @ts-expect-error the limits have keys of their own
  createAuth({ database: { db, id: { rateLimit: "integer" } }, oauth })
  // @ts-expect-error a table can't have tables
  createAuth({ database: { db, id: { user: { default: "uuid" } } }, oauth })
}

export const shared: IdOption = { default: "uuid" }

const emailAddress = {
  sendSignupEmailAddressVerificationCodeEmail: async (): Promise<void> => {},
  sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: async (): Promise<void> => {},
  sendIdentityVerificationEmailCode: async (): Promise<void> => {}
}

const methods = {
  emailAddress,
  signinCode: { sendSigninEmailCode: async (): Promise<void> => {} },
  passkey: { allowPasskeyOnly: true }
}

declare const sqlite: { all(query: any): any; run(query: any): any; transaction(run: any): any }
declare const postgres: {
  execute(query: any): any
  transaction(run: any, config?: any): Promise<any>
  refreshMaterializedView: unknown
}
declare const flag: boolean
declare const adapter: DatabaseAdapter
declare const anyDatabase: AuthDatabase

const uuids = { type: "uuid", generate: () => crypto.randomUUID() } as const

const signature = {
  webauthnAuthenticatorData: "YQ==",
  webauthnClientDataJSON: "YQ==",
  webauthnSignature: "YQ=="
}

const signin = { passkeySigninAttemptId: "a", webauthnCredentialId: "YQ==", ...signature }
const action = "verify_passkey_signin_webauthn_signature"

// The server answers 400 without the user handle if the database makes the user IDs.
export const requiredUserHandle = async (): Promise<void> => {
  const integers = createAuth({ ...methods, database: { db: sqlite, id: "integer" } })
  const client = createAuthClient<typeof integers>()
  // @ts-expect-error webauthnUserHandle
  await client.sendAction(action, signin)
  await client.sendAction(action, { ...signin, webauthnUserHandle: "YQ==" })
  await client.sendAction(action, { ...signin, webauthnUserHandle: "YQ==", rememberMe: false })
  // @ts-expect-error a string
  await client.sendAction(action, { ...signin, webauthnUserHandle: undefined })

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

  const onlyUsers = createAuth({
    ...methods,
    database: { db: sqlite, id: { default: () => "a", user: "integer" } }
  })

  // @ts-expect-error webauthnUserHandle
  await createAuthClient<typeof onlyUsers>().sendAction(action, signin)

  const byDefault = createAuth({
    ...methods,
    database: { db: sqlite, id: { default: "integer", session: "uuid" } }
  })

  // @ts-expect-error webauthnUserHandle
  await createAuthClient<typeof byDefault>().sendAction(action, signin)
  const native = createAuth({ ...methods, database: { db: postgres, id: "uuid" } })
  // @ts-expect-error webauthnUserHandle
  await createAuthClient<typeof native>().sendAction(action, signin)

  const nativeUsers = createAuth({
    ...methods,
    database: { db: postgres, id: { default: () => "a", user: "uuid" } }
  })

  // @ts-expect-error webauthnUserHandle
  await createAuthClient<typeof nativeUsers>().sendAction(action, signin)
  const ownSQL = createAuthDatabase({ ...options, dialect: "sqlite", id: "integer" })
  const withOwnSQL = createAuth({ ...methods, database: ownSQL })
  // @ts-expect-error webauthnUserHandle
  await createAuthClient<typeof withOwnSQL>().sendAction(action, signin)

  const ownPostgres = createAuthDatabase({
    ...options,
    dialect: "postgresql",
    id: { user: "uuid" }
  })

  const withOwnPostgres = createAuth({ ...methods, database: ownPostgres })
  // @ts-expect-error webauthnUserHandle
  await createAuthClient<typeof withOwnPostgres>().sendAction(action, signin)
}

const send = async (): Promise<void> => {}

// Everything that adds an action or a value to one.
const everything = {
  emailAddress,
  phoneNumber: {
    sendSignupPhoneNumberVerificationCode: send,
    sendPhoneNumberUpdateNewPhoneNumberVerificationCode: send,
    sendIdentityVerificationPhoneCode: send
  },
  username: {},
  password: {
    sendPasswordResetEmailCodeEmail: send,
    sendPasswordResetPhoneCode: send,
    twoFactor: {
      allowRememberDevice: true,
      sendTwoFactorEmailCode: send,
      sendTwoFactorPhoneCode: send,
      totp: { issuer: "a", encryptionKey: "a" }
    }
  },
  passkey: { allowPasskeyOnly: true },
  signinCode: { sendSigninEmailCode: send, sendSigninPhoneCode: send },
  session: { accountSwitching: true },
  applicationActions: ["export_data"],
  oauth
} as const

// Nobody knows what these have before the app runs, and sending it is always fine.
export const unknownUserHandle = async (id: IdOption): Promise<void> => {
  const sometimes = createAuth({
    ...methods,
    database: { db: sqlite, id: flag ? "integer" : "uuid" }
  })

  // @ts-expect-error webauthnUserHandle
  await createAuthClient<typeof sometimes>().sendAction(action, signin)
  const integers = { ...methods, database: { db: sqlite, id: "integer" } } as const
  const uuids = { ...methods, database: { db: sqlite, id: "uuid" } } as const
  const either = createAuth(flag ? integers : uuids)
  // @ts-expect-error webauthnUserHandle
  await createAuthClient<typeof either>().sendAction(action, signin)

  await createAuthClient<typeof either>().sendAction(action, {
    ...signin,
    webauthnUserHandle: "YQ=="
  })

  const { passkey: _, ...withoutPasskeys } = integers
  const onlyWithUUIDs = createAuth(flag ? withoutPasskeys : uuids)
  await createAuthClient<typeof onlyWithUUIDs>().sendAction(action, signin)

  const eitherWithEverything = createAuth(
    flag
      ? { ...everything, database: { db: sqlite, id: "integer" } }
      : { ...everything, database: { db: sqlite } }
  )

  // @ts-expect-error webauthnUserHandle
  await createAuthClient<typeof eitherWithEverything>().sendAction(action, signin)
  const widened = createAuth({ ...methods, database: { db: sqlite, id } })
  // @ts-expect-error webauthnUserHandle
  await createAuthClient<typeof widened>().sendAction(action, signin)
  const custom = createAuth({ ...methods, database: adapter })
  // @ts-expect-error webauthnUserHandle
  await createAuthClient<typeof custom>().sendAction(action, signin)
  const annotated = createAuth({ ...methods, database: anyDatabase })
  const client = createAuthClient<typeof annotated>()
  // @ts-expect-error webauthnUserHandle
  await client.sendAction(action, signin)
  await client.sendAction(action, { ...signin, webauthnUserHandle: "YQ==" })
}

export const optionalUserHandle = async (): Promise<void> => {
  const byDefault = createAuth({ ...methods, database: { db: sqlite } })
  const client = createAuthClient<typeof byDefault>()
  await client.sendAction(action, signin)
  await client.sendAction(action, { ...signin, webauthnUserHandle: "YQ==" })
  // @ts-expect-error a string
  await client.sendAction(action, { ...signin, webauthnUserHandle: 1 })

  const postgresByDefault = createAuth({ ...methods, database: { db: postgres } })
  await createAuthClient<typeof postgresByDefault>().sendAction(action, signin)
  // auth.ts makes these itself.
  const text = createAuth({ ...methods, database: { db: sqlite, id: "uuid" } })
  await createAuthClient<typeof text>().sendAction(action, signin)
  const functions = createAuth({ ...methods, database: { db: postgres, id: (table) => table } })
  await createAuthClient<typeof functions>().sendAction(action, signin)
  const ownUUIDs = createAuth({ ...methods, database: { db: postgres, id: uuids } })
  await createAuthClient<typeof ownUUIDs>().sendAction(action, signin)

  const others = createAuth({
    ...methods,
    database: { db: postgres, id: { default: "integer", user: () => "a" } }
  })

  await createAuthClient<typeof others>().sendAction(action, signin)

  const onlySessions = createAuth({
    ...methods,
    database: { db: postgres, id: { session: "uuid" } }
  })

  await createAuthClient<typeof onlySessions>().sendAction(action, signin)
  const ownSQL = createAuth({ ...methods, database: createAuthDatabase(driver) })
  await createAuthClient<typeof ownSQL>().sendAction(action, signin)

  const ownSQLWithUUIDs = createAuth({
    ...methods,
    database: createAuthDatabase({ ...driver, id: "uuid" })
  })

  await createAuthClient<typeof ownSQLWithUUIDs>().sendAction(action, signin)
  // It accepts what any server could.
  await createAuthClient().sendAction(action, signin)
}

type Start = "start_email_address_update" | "start_passkey_deletion" | "start_account_deletion"

// A function can be generic over the action, whoever makes the IDs.
export const genericStarts = async <A extends Start>(
  action: A,
  values: ActionInput<A>
): Promise<void> => {
  const byDefault = createAuth({ ...everything, database: { db: sqlite } })
  await createAuthClient<typeof byDefault>().sendAction(action, values)
}

export const genericStartsWithIntegers = async (): Promise<void> => {
  const auth = createAuth({ ...everything, database: { db: sqlite, id: "integer" } })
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
