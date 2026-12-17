import type { UserType, VerifyingAction } from "@auth-ts/core"
import { sql } from "drizzle-orm"
import type { AnyPgColumn } from "drizzle-orm/pg-core"
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid
} from "drizzle-orm/pg-core"

const timestamps = {
  createdAt: timestamp("createdAt", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true })
    .notNull()
    .defaultNow()
}

export const users = pgTable.withRLS(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    emailAddress: text("emailAddress").unique(),
    phoneNumber: text("phoneNumber").unique(),
    name: text("name"),
    image: text("image"),
    type: text("type").$type<UserType>().notNull().default("user"),
    primaryUserId: uuid("primaryUserId").references(
      (): AnyPgColumn => users.id,
      { onDelete: "cascade" }
    ),
    ...timestamps
  },
  (table) => [
    index().on(table.primaryUserId),
    check("users_type_check", sql`"type" in ('guest', 'user', 'admin')`)
  ]
)

export const sessions = pgTable.withRLS(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    secretHash: text("secretHash").notNull(),
    userAgent: text("userAgent"),
    ipAddress: text("ipAddress"),
    amr: text("amr").array(),
    ...timestamps
  },
  (table) => [
    index().on(table.userId),
    index().on(table.createdAt),
    index().on(table.updatedAt)
  ]
)

export const verifications = pgTable.withRLS(
  "verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    secretHash: text("secretHash"),
    createdAt: timestamps.createdAt,
    userId: uuid("userId").references(() => users.id, { onDelete: "cascade" }),
    sessionId: uuid("sessionId").references(() => sessions.id, {
      onDelete: "cascade"
    }),
    emailCodeHash: text("emailCodeHash"),
    emailCodeSalt: text("emailCodeSalt"),
    identityVerified: boolean("identityVerified").notNull().default(false),
    verifyingAction: text("verifyingAction").$type<VerifyingAction>().notNull(),
    verifyingActionId: uuid("verifyingActionId"),
    emailAddress: text("emailAddress"),
    emailAddressVerified: boolean("emailAddressVerified")
      .notNull()
      .default(false),
    challenge: text("challenge"),
    passkeyVerificationChallenge: text("passkeyVerificationChallenge"),
    passkeyWebauthnCredentialId: text("passkeyWebauthnCredentialId"),
    passkeyCosePublicKey: text("passkeyCosePublicKey"),
    passkeyWebauthnAuthenticatorId: text("passkeyWebauthnAuthenticatorId"),
    passkeyId: uuid("passkeyId"),
    phoneNumber: text("phoneNumber"),
    phoneCodeHash: text("phoneCodeHash"),
    phoneCodeSalt: text("phoneCodeSalt")
  },
  (table) => [
    index().on(table.userId),
    index().on(table.sessionId),
    index().on(table.verifyingActionId),
    index().on(table.passkeyId),
    index().on(table.createdAt)
  ]
)

export const passkeys = pgTable.withRLS(
  "passkeys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    webauthnCredentialId: text("webauthnCredentialId").notNull().unique(),
    webauthnAuthenticatorId: text("webauthnAuthenticatorId").notNull(),
    cosePublicKey: text("cosePublicKey").notNull(),
    name: text("name").notNull(),
    createdAt: timestamps.createdAt
  },
  (table) => [index().on(table.userId)]
)

export const rateLimits = pgTable.withRLS(
  "rateLimits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key").notNull().unique(),
    tokenCount: integer("tokenCount").notNull(),
    lastRefilledAt: timestamp("lastRefilledAt", {
      withTimezone: true
    }).notNull(),
    ...timestamps
  },
  (table) => [index().on(table.updatedAt)]
)

export const identities = pgTable.withRLS(
  "identities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    providerUserId: text("providerUserId").notNull(),
    label: text("label"),
    scope: text("scope"),
    accessToken: text("accessToken"),
    accessTokenExpiresAt: timestamp("accessTokenExpiresAt", {
      withTimezone: true
    }),
    refreshToken: text("refreshToken"),
    refreshTokenExpiresAt: timestamp("refreshTokenExpiresAt", {
      withTimezone: true
    }),
    passwordHash: text("passwordHash"),
    passwordSalt: text("passwordSalt"),
    ...timestamps
  },
  (table) => [
    unique().on(table.provider, table.providerUserId),
    index().on(table.userId)
  ]
)
