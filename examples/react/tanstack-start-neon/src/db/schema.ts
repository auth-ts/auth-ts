import type { UserType, VerifyingAction } from "@auth-ts/core"
import { sql } from "drizzle-orm"
import { authenticatedRole } from "drizzle-orm/neon"
import type { AnyPgColumn } from "drizzle-orm/pg-core"
import {
  boolean,
  check,
  index,
  integer,
  pgPolicy,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid
} from "drizzle-orm/pg-core"

const authUuid = (userIdColumn: AnyPgColumn) =>
  sql`(select cast(auth.user_id() as uuid) = ${userIdColumn})`

export const users = pgTable.withRLS(
  "users",
  {
    id: uuid("id").primaryKey().default(sql`uuidv7()`),
    emailAddress: text("emailAddress").unique(),
    phoneNumber: text("phoneNumber").unique(),
    name: text("name"),
    image: text("image"),
    type: text("type").$type<UserType>().notNull().default("user"),
    primaryUserId: uuid("primaryUserId").references(
      (): AnyPgColumn => users.id,
      {
        onDelete: "cascade"
      }
    ),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date().toISOString())
  },
  (table) => [
    index("usersPrimaryUserIdIndex").on(table.primaryUserId),
    pgPolicy("selectOwnUser", {
      for: "select",
      to: authenticatedRole,
      using: authUuid(table.id)
    }),
    pgPolicy("updateOwnUser", {
      for: "update",
      to: authenticatedRole,
      using: authUuid(table.id),
      withCheck: authUuid(table.id)
    }),
    check("usersTypeCheck", sql`"type" in ('guest', 'user', 'admin')`)
  ]
)

export const sessions = pgTable.withRLS(
  "sessions",
  {
    id: uuid("id").primaryKey().default(sql`uuidv7()`),
    userId: uuid("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    secretHash: text("secretHash").notNull(),
    userAgent: text("userAgent"),
    ipAddress: text("ipAddress"),
    amr: text("amr").array(),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date().toISOString())
  },
  (table) => [
    index("sessionsUserIdIndex").on(table.userId),
    index("sessionsCreatedAtIndex").on(table.createdAt),
    index("sessionsUpdatedAtIndex").on(table.updatedAt),
    pgPolicy("selectOwnSessions", {
      for: "select",
      to: authenticatedRole,
      using: authUuid(table.userId)
    })
  ]
)

export const verifications = pgTable.withRLS(
  "verifications",
  {
    id: uuid("id").primaryKey().default(sql`uuidv7()`),
    secretHash: text("secretHash"),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow(),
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
    index("verificationsUserIdIndex").on(table.userId),
    index("verificationsSessionIdIndex").on(table.sessionId),
    index("verificationsVerifyingActionIdIndex").on(table.verifyingActionId),
    index("verificationsPasskeyIdIndex").on(table.passkeyId),
    index("verificationsCreatedAtIndex").on(table.createdAt)
  ]
)

export const passkeys = pgTable.withRLS(
  "passkeys",
  {
    id: uuid("id").primaryKey().default(sql`uuidv7()`),
    userId: uuid("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    webauthnCredentialId: text("webauthnCredentialId").notNull().unique(),
    webauthnAuthenticatorId: text("webauthnAuthenticatorId").notNull(),
    cosePublicKey: text("cosePublicKey").notNull(),
    name: text("name").notNull(),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow()
  },
  (table) => [
    index("passkeysUserIdIndex").on(table.userId),
    pgPolicy("selectOwnPasskeys", {
      for: "select",
      to: authenticatedRole,
      using: authUuid(table.userId)
    })
  ]
)

// No policy: key holds emails and IPs
export const rateLimits = pgTable.withRLS(
  "rateLimits",
  {
    id: uuid("id").primaryKey().default(sql`uuidv7()`),
    key: text("key").notNull().unique(),
    tokenCount: integer("tokenCount").notNull(),
    lastRefilledAt: timestamp("lastRefilledAt", {
      withTimezone: true,
      mode: "string"
    }).notNull(),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date().toISOString())
  },
  (table) => [index("rateLimitsUpdatedAtIndex").on(table.updatedAt)]
)

export const identities = pgTable.withRLS(
  "identities",
  {
    id: uuid("id").primaryKey().default(sql`uuidv7()`),
    userId: uuid("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    providerUserId: text("providerUserId").notNull(),
    label: text("label"),
    scope: text("scope"),
    accessToken: text("accessToken"),
    accessTokenExpiresAt: timestamp("accessTokenExpiresAt", {
      withTimezone: true,
      mode: "string"
    }),
    refreshToken: text("refreshToken"),
    refreshTokenExpiresAt: timestamp("refreshTokenExpiresAt", {
      withTimezone: true,
      mode: "string"
    }),
    passwordHash: text("passwordHash"),
    passwordSalt: text("passwordSalt"),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date().toISOString())
  },
  (table) => [
    index("identitiesUserIdIndex").on(table.userId),
    uniqueIndex("identitiesProviderUserIndex").on(
      table.provider,
      table.providerUserId
    ),
    pgPolicy("selectOwnIdentities", {
      for: "select",
      to: authenticatedRole,
      using: authUuid(table.userId)
    }),
    pgPolicy("deleteOwnIdentities", {
      for: "delete",
      to: authenticatedRole,
      using: sql`${authUuid(table.userId)} and ${table.provider} <> 'password'`
    })
  ]
)

export const todos = pgTable.withRLS(
  "todos",
  {
    id: uuid("id").primaryKey().default(sql`uuidv7()`),
    userId: uuid("userId")
      .notNull()
      // drizzle-kit drops a default's trailing cast
      .default(sql`auth.uid()`)
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    completed: boolean("completed").notNull().default(false),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date().toISOString())
  },
  (table) => [
    index("todosUserIdIndex").on(table.userId),
    pgPolicy("manageOwnTodos", {
      for: "all",
      to: authenticatedRole,
      using: authUuid(table.userId),
      withCheck: authUuid(table.userId)
    })
  ]
)
