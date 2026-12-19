import type { UserType, VerifyingAction } from "@auth-ts/core"
import { sql } from "drizzle-orm"
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core"
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex
} from "drizzle-orm/sqlite-core"

const id = () =>
  text("id").primaryKey().default(sql`(lower(hex(randomblob(16))))`)

// Same text as Date.toISOString()
const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`

export const users = sqliteTable(
  "users",
  {
    id: id(),
    emailAddress: text("emailAddress").unique(),
    phoneNumber: text("phoneNumber").unique(),
    name: text("name"),
    image: text("image"),
    type: text("type").$type<UserType>().notNull().default("user"),
    primaryUserId: text("primaryUserId").references(
      (): AnySQLiteColumn => users.id,
      { onDelete: "cascade" }
    ),
    createdAt: text("createdAt").notNull().default(now),
    updatedAt: text("updatedAt")
      .notNull()
      .default(now)
      .$onUpdate(() => new Date().toISOString())
  },
  (table) => [
    index("usersPrimaryUserIdIndex").on(table.primaryUserId),
    check("usersTypeCheck", sql`"type" in ('guest', 'user', 'admin')`)
  ]
)

export const sessions = sqliteTable(
  "sessions",
  {
    id: id(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    secretHash: text("secretHash").notNull(),
    userAgent: text("userAgent"),
    ipAddress: text("ipAddress"),
    amr: text("amr", { mode: "json" }).$type<string[]>(),
    createdAt: text("createdAt").notNull().default(now),
    updatedAt: text("updatedAt").notNull().default(now)
  },
  (table) => [
    index("sessionsUserIdIndex").on(table.userId),
    index("sessionsCreatedAtIndex").on(table.createdAt),
    index("sessionsUpdatedAtIndex").on(table.updatedAt)
  ]
)

export const verifications = sqliteTable(
  "verifications",
  {
    id: id(),
    secretHash: text("secretHash"),
    createdAt: text("createdAt").notNull().default(now),
    userId: text("userId").references(() => users.id, { onDelete: "cascade" }),
    sessionId: text("sessionId").references(() => sessions.id, {
      onDelete: "cascade"
    }),
    emailCodeHash: text("emailCodeHash"),
    emailCodeSalt: text("emailCodeSalt"),
    identityVerified: integer("identityVerified", { mode: "boolean" })
      .notNull()
      .default(false),
    verifyingAction: text("verifyingAction").$type<VerifyingAction>().notNull(),
    verifyingActionId: text("verifyingActionId"),
    emailAddress: text("emailAddress"),
    emailAddressVerified: integer("emailAddressVerified", { mode: "boolean" })
      .notNull()
      .default(false),
    challenge: text("challenge"),
    passkeyVerificationChallenge: text("passkeyVerificationChallenge"),
    passkeyWebauthnCredentialId: text("passkeyWebauthnCredentialId"),
    passkeyCosePublicKey: text("passkeyCosePublicKey"),
    passkeyWebauthnAuthenticatorId: text("passkeyWebauthnAuthenticatorId"),
    passkeyId: text("passkeyId"),
    phoneNumber: text("phoneNumber"),
    phoneCodeHash: text("phoneCodeHash"),
    phoneCodeSalt: text("phoneCodeSalt")
  },
  (table) => [
    index("verificationsUserIdIndex").on(table.userId),
    index("verificationsSessionIdIndex").on(table.sessionId),
    index("verificationsVerifyingActionIdIndex").on(table.verifyingActionId),
    index("verificationsPasskeyIdIndex").on(table.passkeyId),
    index("verificationsCreatedAtIndex").on(table.createdAt)
  ]
)

export const passkeys = sqliteTable(
  "passkeys",
  {
    id: id(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    webauthnCredentialId: text("webauthnCredentialId").notNull().unique(),
    webauthnAuthenticatorId: text("webauthnAuthenticatorId").notNull(),
    cosePublicKey: text("cosePublicKey").notNull(),
    name: text("name").notNull(),
    createdAt: text("createdAt").notNull().default(now)
  },
  (table) => [index("passkeysUserIdIndex").on(table.userId)]
)

export const rateLimits = sqliteTable(
  "rateLimits",
  {
    id: id(),
    key: text("key").notNull().unique(),
    tokenCount: integer("tokenCount").notNull(),
    lastRefilledAt: text("lastRefilledAt").notNull(),
    createdAt: text("createdAt").notNull().default(now),
    updatedAt: text("updatedAt").notNull().default(now)
  },
  (table) => [index("rateLimitsUpdatedAtIndex").on(table.updatedAt)]
)

export const identities = sqliteTable(
  "identities",
  {
    id: id(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    providerUserId: text("providerUserId").notNull(),
    label: text("label"),
    scope: text("scope"),
    accessToken: text("accessToken"),
    accessTokenExpiresAt: text("accessTokenExpiresAt"),
    refreshToken: text("refreshToken"),
    refreshTokenExpiresAt: text("refreshTokenExpiresAt"),
    passwordHash: text("passwordHash"),
    passwordSalt: text("passwordSalt"),
    createdAt: text("createdAt").notNull().default(now),
    updatedAt: text("updatedAt").notNull().default(now)
  },
  (table) => [
    index("identitiesUserIdIndex").on(table.userId),
    uniqueIndex("identitiesProviderUserIndex").on(
      table.provider,
      table.providerUserId
    )
  ]
)

export const todos = sqliteTable(
  "todos",
  {
    id: id(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    completed: integer("completed", { mode: "boolean" })
      .notNull()
      .default(false),
    createdAt: text("createdAt").notNull().default(now),
    updatedAt: text("updatedAt")
      .notNull()
      .default(now)
      .$onUpdate(() => new Date().toISOString())
  },
  (table) => [index("todosUserIdIndex").on(table.userId)]
)
