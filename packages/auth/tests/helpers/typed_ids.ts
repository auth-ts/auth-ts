import type { IdOption } from "@auth-ts/auth/adapters"
import {
  type AuthDatabase,
  type AuthDatabaseOptions,
  createAuth,
  createAuthDatabase
} from "../../src/index"

// Only compiled, with exactOptionalPropertyTypes on and off, against the source here and the published
// package in declarations.test.ts.
declare const db: Extract<AuthDatabase, { db: unknown }>["db"]
declare const options: AuthDatabaseOptions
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
