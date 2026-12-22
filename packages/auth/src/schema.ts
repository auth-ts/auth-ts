import type { AuthMethod } from "./action_definitions"
import {
  type AuthDatabaseNames,
  type Dialect,
  quoteName,
  renameColumn,
  renameTable,
  toCamelCase
} from "./database_names"

type Identifier = "emailAddress" | "phoneNumber" | "username"

type Feature =
  | "signinEmailCode"
  | "signinPhoneCode"
  | "passwordResetEmailCode"
  | "passwordResetPhoneCode"
  | "passkeyOnly"
  | "twoFactor"
  | "twoFactorEmailCode"
  | "twoFactorPhoneCode"
  | "twoFactorTOTP"

interface Column {
  name: string
  type: "TEXT" | "BLOB" | "INTEGER" | "TIME"
  notNull?: boolean
  primaryKey?: boolean
  unique?: boolean
  references?: string
  default?: number
  authMethod?: AuthMethod
  features?: Feature[]
  // Null for people who use the other one, when both are on.
  identifier?: Identifier
}

interface Table {
  name: string
  authMethods?: AuthMethod[]
  features?: Feature[]
  identifiers?: Identifier[]
  columns: Column[]
  indexes?: { name: string; columns: string[]; unique?: boolean }[]
}

export interface SchemaOptions extends AuthDatabaseNames {
  dialect: Dialect
  authMethods: Record<AuthMethod, boolean>
  signinEmailCode: boolean
  signinPhoneCode: boolean
  passwordResetEmailCode: boolean
  passwordResetPhoneCode: boolean
  passkeyOnly: boolean
  twoFactor: boolean
  twoFactorEmailCode: boolean
  twoFactorPhoneCode: boolean
  twoFactorTOTP: boolean
  emailAddress: boolean
  phoneNumber: boolean
  username: boolean
  applicationActions: boolean
  rateLimitsInDatabase: boolean
}

// The session of a change that a signed-in user has to verify their identity for.
// The position of identity_verified differs, so each table has its own.
function actionSessionTable({ name, columns, indexes = [], ...table }: Table): Table {
  return {
    ...table,
    name,
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "auth_session_id", type: "TEXT", notNull: true, references: "auth_session" },
      { name: "secret_hash", type: "BLOB", notNull: true },
      ...columns,
      { name: "created_at", type: "TIME", notNull: true }
    ],
    indexes: [{ name: `${name}_auth_session_id_index`, columns: ["auth_session_id"] }, ...indexes]
  }
}

const tables: Table[] = [
  {
    name: "user",
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "email_address", type: "TEXT", unique: true },
      { name: "phone_number", type: "TEXT", unique: true, identifier: "phoneNumber" },
      { name: "username", type: "TEXT", unique: true, identifier: "username" },
      { name: "display_username", type: "TEXT", identifier: "username" },
      { name: "name", type: "TEXT" },
      { name: "image", type: "TEXT" },
      { name: "password_hash", type: "BLOB", authMethod: "password" },
      { name: "password_salt", type: "BLOB", authMethod: "password" },
      { name: "two_factor_method", type: "TEXT", features: ["twoFactor"] },
      {
        name: "passkey_only",
        type: "INTEGER",
        notNull: true,
        default: 0,
        features: ["passkeyOnly"]
      },
      { name: "created_at", type: "TIME", notNull: true }
    ]
  },
  {
    name: "passkey",
    authMethods: ["passkey"],
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "user_id", type: "TEXT", notNull: true, references: "user" },
      { name: "webauthn_credential_id", type: "BLOB", notNull: true, unique: true },
      { name: "webauthn_authenticator_id", type: "BLOB", notNull: true },
      { name: "cose_public_key", type: "BLOB", notNull: true },
      { name: "name", type: "TEXT", notNull: true },
      { name: "created_at", type: "TIME", notNull: true }
    ],
    indexes: [{ name: "passkey_user_id_index", columns: ["user_id"] }]
  },
  {
    name: "auth_session",
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "user_id", type: "TEXT", notNull: true, references: "user" },
      { name: "secret_hash", type: "BLOB", notNull: true },
      { name: "created_at", type: "TIME", notNull: true },
      { name: "updated_at", type: "TIME", notNull: true },
      { name: "expires_at", type: "TIME", notNull: true },
      { name: "ip_address", type: "TEXT" },
      { name: "ip_country", type: "TEXT" },
      { name: "user_agent", type: "TEXT" }
    ],
    indexes: [
      { name: "auth_session_user_id_index", columns: ["user_id"] },
      { name: "auth_session_expires_at_index", columns: ["expires_at"] }
    ]
  },
  {
    name: "signup_session",
    identifiers: ["emailAddress", "phoneNumber"],
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "secret_hash", type: "BLOB", notNull: true },
      { name: "target_user_id", type: "TEXT", notNull: true },
      { name: "email_address", type: "TEXT", notNull: true, identifier: "emailAddress" },
      {
        name: "email_address_verification_code",
        type: "TEXT",
        notNull: true,
        identifier: "emailAddress"
      },
      {
        name: "email_address_verified",
        type: "INTEGER",
        notNull: true,
        default: 0,
        identifier: "emailAddress"
      },
      { name: "phone_number", type: "TEXT", notNull: true, identifier: "phoneNumber" },
      {
        name: "phone_number_verification_code",
        type: "TEXT",
        notNull: true,
        identifier: "phoneNumber"
      },
      {
        name: "phone_number_verification_code_created_at",
        type: "TIME",
        notNull: true,
        identifier: "phoneNumber"
      },
      {
        name: "phone_number_verified",
        type: "INTEGER",
        notNull: true,
        default: 0,
        identifier: "phoneNumber"
      },
      { name: "passkey_webauthn_credential_id", type: "BLOB", authMethod: "passkey" },
      { name: "passkey_cose_public_key", type: "BLOB", authMethod: "passkey" },
      { name: "passkey_webauthn_authenticator_id", type: "BLOB", authMethod: "passkey" },
      { name: "created_at", type: "TIME", notNull: true }
    ]
  },
  {
    name: "passkey_signin_attempt",
    authMethods: ["passkey"],
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "challenge", type: "BLOB", notNull: true },
      { name: "created_at", type: "TIME", notNull: true }
    ]
  },
  {
    name: "email_code_signin_session",
    features: ["signinEmailCode"],
    identifiers: ["emailAddress"],
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "user_id", type: "TEXT", notNull: true, references: "user" },
      { name: "secret_hash", type: "BLOB", notNull: true },
      { name: "email_code_hash", type: "BLOB", notNull: true },
      { name: "email_code_salt", type: "BLOB", notNull: true },
      { name: "created_at", type: "TIME", notNull: true }
    ],
    indexes: [{ name: "email_code_signin_session_user_id_index", columns: ["user_id"] }]
  },
  {
    name: "phone_code_signin_session",
    features: ["signinPhoneCode"],
    identifiers: ["phoneNumber"],
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "user_id", type: "TEXT", notNull: true, references: "user" },
      { name: "secret_hash", type: "BLOB", notNull: true },
      { name: "phone_code_hash", type: "BLOB", notNull: true },
      { name: "phone_code_salt", type: "BLOB", notNull: true },
      { name: "created_at", type: "TIME", notNull: true }
    ],
    indexes: [{ name: "phone_code_signin_session_user_id_index", columns: ["user_id"] }]
  },
  {
    name: "identity_verification_session",
    authMethods: ["passkey", "signinCode", "oauth"],
    features: ["twoFactor"],
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "auth_session_id", type: "TEXT", notNull: true, references: "auth_session" },
      { name: "secret_hash", type: "BLOB", notNull: true },
      { name: "verifying_action", type: "TEXT", notNull: true },
      { name: "verifying_action_id", type: "TEXT", notNull: true },
      { name: "passkey_verification_challenge", type: "BLOB", notNull: true },
      {
        name: "user_password_verified",
        type: "INTEGER",
        notNull: true,
        default: 0,
        features: ["twoFactor"]
      },
      { name: "email_code_hash", type: "BLOB", identifier: "emailAddress" },
      { name: "email_code_salt", type: "BLOB", identifier: "emailAddress" },
      { name: "phone_code_hash", type: "BLOB", identifier: "phoneNumber" },
      { name: "phone_code_salt", type: "BLOB", identifier: "phoneNumber" },
      { name: "phone_code_created_at", type: "TIME", identifier: "phoneNumber" },
      { name: "oauth_provider", type: "TEXT", authMethod: "oauth" },
      { name: "oauth_state", type: "TEXT", authMethod: "oauth" },
      { name: "oauth_code_verifier", type: "TEXT", authMethod: "oauth" },
      { name: "oauth_redirect_url", type: "TEXT", authMethod: "oauth" },
      { name: "oauth_error_url", type: "TEXT", authMethod: "oauth" },
      { name: "oauth_started_at", type: "TIME", authMethod: "oauth" },
      { name: "created_at", type: "TIME", notNull: true }
    ],
    indexes: [
      { name: "identity_verification_session_auth_session_id_index", columns: ["auth_session_id"] },
      {
        name: "identity_verification_session_verifying_action_id_index",
        columns: ["verifying_action_id"]
      }
    ]
  },
  actionSessionTable({
    name: "email_address_update_session",
    identifiers: ["emailAddress"],
    columns: [
      { name: "identity_verified", type: "INTEGER", notNull: true, default: 0 },
      { name: "new_email_address", type: "TEXT" },
      { name: "new_email_address_verification_code", type: "TEXT" }
    ]
  }),
  actionSessionTable({
    name: "phone_number_update_session",
    identifiers: ["phoneNumber"],
    columns: [
      { name: "identity_verified", type: "INTEGER", notNull: true, default: 0 },
      { name: "new_phone_number", type: "TEXT" },
      { name: "new_phone_number_verification_code", type: "TEXT" },
      { name: "new_phone_number_verification_code_created_at", type: "TIME" }
    ]
  }),
  actionSessionTable({
    name: "username_update_session",
    identifiers: ["username"],
    columns: [{ name: "identity_verified", type: "INTEGER", notNull: true, default: 0 }]
  }),
  actionSessionTable({
    name: "passkey_registration_session",
    authMethods: ["passkey"],
    columns: [
      { name: "identity_verified", type: "INTEGER", notNull: true, default: 0 },
      { name: "passkey_webauthn_credential_id", type: "BLOB" },
      { name: "passkey_cose_public_key", type: "BLOB" },
      { name: "passkey_webauthn_authenticator_id", type: "BLOB" }
    ]
  }),
  actionSessionTable({
    name: "passkey_deletion_session",
    authMethods: ["passkey"],
    columns: [
      { name: "passkey_id", type: "TEXT", notNull: true, references: "passkey" },
      { name: "identity_verified", type: "INTEGER", notNull: true, default: 0 }
    ]
  }),
  actionSessionTable({
    name: "passkey_only_update_session",
    features: ["passkeyOnly"],
    columns: [
      { name: "passkey_only", type: "INTEGER", notNull: true },
      { name: "identity_verified", type: "INTEGER", notNull: true, default: 0 }
    ]
  }),
  {
    name: "recovery_code",
    features: ["passkeyOnly", "twoFactor"],
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "user_id", type: "TEXT", notNull: true, references: "user" },
      { name: "code_hash", type: "BLOB", notNull: true, unique: true },
      { name: "created_at", type: "TIME", notNull: true }
    ],
    indexes: [{ name: "recovery_code_user_id_index", columns: ["user_id"] }]
  },
  actionSessionTable({
    name: "recovery_code_generation_session",
    features: ["passkeyOnly", "twoFactor"],
    columns: [{ name: "identity_verified", type: "INTEGER", notNull: true, default: 0 }]
  }),
  {
    name: "account_recovery_session",
    features: ["passkeyOnly"],
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "user_id", type: "TEXT", notNull: true, references: "user" },
      { name: "secret_hash", type: "BLOB", notNull: true },
      { name: "passkey_verification_challenge", type: "BLOB", notNull: true },
      { name: "passkey_webauthn_credential_id", type: "BLOB" },
      { name: "passkey_cose_public_key", type: "BLOB" },
      { name: "passkey_webauthn_authenticator_id", type: "BLOB" },
      { name: "passkey_verified", type: "INTEGER", notNull: true, default: 0 },
      { name: "created_at", type: "TIME", notNull: true }
    ],
    indexes: [{ name: "account_recovery_session_user_id_index", columns: ["user_id"] }]
  },
  actionSessionTable({
    name: "auth_session_deletion_session",
    columns: [
      { name: "target_auth_session_id", type: "TEXT", references: "auth_session" },
      { name: "all_other_devices", type: "INTEGER", notNull: true, default: 0 },
      { name: "identity_verified", type: "INTEGER", notNull: true, default: 0 }
    ],
    indexes: [
      {
        name: "auth_session_deletion_session_target_auth_session_id_index",
        columns: ["target_auth_session_id"]
      }
    ]
  }),
  actionSessionTable({
    name: "application_action_session",
    columns: [
      { name: "action", type: "TEXT", notNull: true },
      { name: "operation_id", type: "TEXT", notNull: true },
      { name: "identity_verified", type: "INTEGER", notNull: true, default: 0 }
    ]
  }),
  actionSessionTable({
    name: "account_deletion_session",
    columns: [{ name: "identity_verified", type: "INTEGER", notNull: true, default: 0 }]
  }),
  actionSessionTable({
    name: "password_update_session",
    authMethods: ["password"],
    columns: [
      { name: "identity_verified", type: "INTEGER", notNull: true, default: 0 },
      { name: "initial_password", type: "INTEGER", notNull: true, default: 0 }
    ]
  }),
  {
    name: "password_reset_session",
    authMethods: ["password"],
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "user_id", type: "TEXT", notNull: true, references: "user" },
      { name: "secret_hash", type: "BLOB", notNull: true },
      {
        name: "email_code_hash",
        type: "BLOB",
        notNull: true,
        identifier: "emailAddress",
        features: ["passwordResetEmailCode"]
      },
      {
        name: "email_code_salt",
        type: "BLOB",
        notNull: true,
        identifier: "emailAddress",
        features: ["passwordResetEmailCode"]
      },
      {
        name: "phone_code_hash",
        type: "BLOB",
        notNull: true,
        identifier: "phoneNumber",
        features: ["passwordResetPhoneCode"]
      },
      {
        name: "phone_code_salt",
        type: "BLOB",
        notNull: true,
        identifier: "phoneNumber",
        features: ["passwordResetPhoneCode"]
      },
      {
        name: "started_with_username",
        type: "INTEGER",
        notNull: true,
        default: 0,
        identifier: "username"
      },
      { name: "identity_verified", type: "INTEGER", notNull: true, default: 0 },
      {
        name: "two_factor_verified",
        type: "INTEGER",
        notNull: true,
        default: 0,
        features: ["twoFactor"]
      },
      { name: "created_at", type: "TIME", notNull: true }
    ],
    indexes: [{ name: "password_reset_session_user_id_index", columns: ["user_id"] }]
  },
  {
    name: "totp_credential",
    features: ["twoFactorTOTP"],
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "user_id", type: "TEXT", notNull: true, unique: true, references: "user" },
      { name: "encrypted_key", type: "BLOB", notNull: true },
      { name: "last_used_time_step", type: "INTEGER", notNull: true },
      { name: "created_at", type: "TIME", notNull: true }
    ]
  },
  {
    name: "two_factor_verification_session",
    features: ["twoFactor"],
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "user_id", type: "TEXT", notNull: true, references: "user" },
      { name: "secret_hash", type: "BLOB", notNull: true },
      { name: "verifying_action", type: "TEXT", notNull: true },
      { name: "password_reset_session_id", type: "TEXT", references: "password_reset_session" },
      { name: "email_code_hash", type: "BLOB", features: ["twoFactorEmailCode"] },
      { name: "email_code_salt", type: "BLOB", features: ["twoFactorEmailCode"] },
      { name: "phone_code_hash", type: "BLOB", features: ["twoFactorPhoneCode"] },
      { name: "phone_code_salt", type: "BLOB", features: ["twoFactorPhoneCode"] },
      { name: "phone_code_created_at", type: "TIME", features: ["twoFactorPhoneCode"] },
      { name: "created_at", type: "TIME", notNull: true }
    ],
    indexes: [
      { name: "two_factor_verification_session_user_id_index", columns: ["user_id"] },
      {
        name: "two_factor_verification_session_password_reset_session_id_index",
        columns: ["password_reset_session_id"]
      }
    ]
  },
  actionSessionTable({
    name: "two_factor_registration_session",
    features: ["twoFactor"],
    columns: [
      { name: "identity_verified", type: "INTEGER", notNull: true, default: 0 },
      { name: "encrypted_totp_key", type: "BLOB", features: ["twoFactorTOTP"] },
      { name: "email_code_hash", type: "BLOB", features: ["twoFactorEmailCode"] },
      { name: "email_code_salt", type: "BLOB", features: ["twoFactorEmailCode"] },
      { name: "phone_code_hash", type: "BLOB", features: ["twoFactorPhoneCode"] },
      { name: "phone_code_salt", type: "BLOB", features: ["twoFactorPhoneCode"] },
      { name: "phone_code_created_at", type: "TIME", features: ["twoFactorPhoneCode"] }
    ]
  }),
  actionSessionTable({
    name: "two_factor_deletion_session",
    features: ["twoFactor"],
    columns: [{ name: "identity_verified", type: "INTEGER", notNull: true, default: 0 }]
  }),
  {
    name: "oauth_account",
    authMethods: ["oauth"],
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "user_id", type: "TEXT", notNull: true, references: "user" },
      { name: "provider", type: "TEXT", notNull: true },
      { name: "provider_user_id", type: "TEXT", notNull: true },
      { name: "label", type: "TEXT", notNull: true },
      { name: "access_token", type: "TEXT", notNull: true },
      { name: "refresh_token", type: "TEXT" },
      { name: "access_token_expires_at", type: "TIME" },
      { name: "refresh_lock_expires_at", type: "TIME" },
      { name: "created_at", type: "TIME", notNull: true }
    ],
    indexes: [
      { name: "oauth_account_user_id_index", columns: ["user_id"] },
      {
        name: "oauth_account_provider_provider_user_id_index",
        columns: ["provider", "provider_user_id"],
        unique: true
      }
    ]
  },
  {
    name: "oauth_signin_session",
    authMethods: ["oauth"],
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "secret_hash", type: "BLOB", notNull: true },
      { name: "provider", type: "TEXT", notNull: true },
      { name: "state", type: "TEXT" },
      { name: "code_verifier", type: "TEXT" },
      { name: "redirect_url", type: "TEXT", notNull: true },
      { name: "error_url", type: "TEXT", notNull: true },
      { name: "created_at", type: "TIME", notNull: true }
    ]
  },
  actionSessionTable({
    name: "oauth_account_connection_session",
    authMethods: ["oauth"],
    columns: [
      { name: "provider", type: "TEXT", notNull: true },
      { name: "identity_verified", type: "INTEGER", notNull: true, default: 0 },
      { name: "state", type: "TEXT" },
      { name: "code_verifier", type: "TEXT" },
      { name: "redirect_url", type: "TEXT", notNull: true },
      { name: "error_url", type: "TEXT", notNull: true }
    ]
  }),
  actionSessionTable({
    name: "oauth_account_disconnection_session",
    authMethods: ["oauth"],
    columns: [
      { name: "oauth_account_id", type: "TEXT", notNull: true, references: "oauth_account" },
      { name: "identity_verified", type: "INTEGER", notNull: true, default: 0 }
    ]
  }),
  {
    name: "rate_limit",
    columns: [
      { name: "key", type: "TEXT", notNull: true, primaryKey: true },
      { name: "token_count", type: "INTEGER", notNull: true },
      { name: "last_refilled_at", type: "TIME", notNull: true }
    ]
  }
]

// Needs one of the methods or features, if it lists any.
function isNeeded(
  options: SchemaOptions,
  authMethods: AuthMethod[] = [],
  features: Feature[] = []
): boolean {
  return (
    (authMethods.length === 0 && features.length === 0) ||
    authMethods.some((authMethod) => options.authMethods[authMethod]) ||
    features.some((feature) => options[feature])
  )
}

function getTables(options: SchemaOptions): Table[] {
  return tables
    .filter(
      ({ name, authMethods, features, identifiers }) =>
        (name !== "rate_limit" || options.rateLimitsInDatabase) &&
        isNeeded(options, authMethods, features) &&
        (name !== "application_action_session" || options.applicationActions) &&
        (identifiers === undefined || identifiers.some((identifier) => options[identifier]))
    )
    .map(({ name, columns, indexes = [] }) => ({
      name: renameTable(name, options),
      columns: columns
        .filter(
          ({ authMethod, features, identifier }) =>
            isNeeded(options, authMethod === undefined ? [] : [authMethod], features) &&
            (identifier === undefined || options[identifier])
        )
        .map((column) => ({
          ...column,
          notNull:
            column.notNull === true &&
            (column.identifier === undefined ||
              column.default !== undefined ||
              !options.emailAddress ||
              !options.phoneNumber),
          name: renameColumn(column.name, options),
          ...(column.references !== undefined && {
            references: renameTable(column.references, options)
          })
        })),
      indexes: indexes.map((index) => ({
        name: renameColumn(
          index.name.replace(name, renameTable(name, { ...options, camelCase: false })),
          options
        ),
        columns: index.columns.map((column) => renameColumn(column, options)),
        unique: index.unique
      }))
    }))
}

const sqlColumnTypes: Record<Dialect, Record<Column["type"], string>> = {
  sqlite: { TEXT: "TEXT", BLOB: "BLOB", INTEGER: "INTEGER", TIME: "INTEGER" },
  postgresql: { TEXT: "TEXT", BLOB: "BYTEA", INTEGER: "INTEGER", TIME: "BIGINT" }
}

export function generateSQL(options: SchemaOptions): string {
  const { dialect } = options
  const quote = (name: string): string => quoteName(name, dialect)

  return getTables(options)
    .flatMap(({ name, columns, indexes = [] }) => [
      `CREATE TABLE ${quote(name)} (\n${columns
        .map((column) =>
          [
            `    ${quote(column.name)} ${sqlColumnTypes[dialect][column.type]}`,
            column.notNull && "NOT NULL",
            column.primaryKey && "PRIMARY KEY",
            column.unique && "UNIQUE",
            column.references && `REFERENCES ${quote(column.references)}(id) ON DELETE CASCADE`,
            column.default !== undefined && `DEFAULT ${column.default}`
          ]
            .filter(Boolean)
            .join(" ")
        )
        .join(",\n")}\n)${dialect === "sqlite" ? " STRICT" : ""};\n`,
      ...indexes.map(
        (index) =>
          `CREATE ${index.unique === true ? "UNIQUE " : ""}INDEX ${quote(index.name)} ON ${quote(name)}(${index.columns.map(quote).join(", ")});\n`
      )
    ])
    .join("\n")
}

const drizzleDialects: Record<
  Dialect,
  {
    header: (names: string[]) => string
    table: string
    columns: Record<Column["type"], (name: string) => string>
  }
> = {
  sqlite: {
    header: (names) =>
      `import { ${["blob", "index", "integer", "sqliteTable", "text", ...names].join(", ")} } from "drizzle-orm/sqlite-core"\n`,
    table: "sqliteTable",
    columns: {
      TEXT: (name) => `text("${name}")`,
      BLOB: (name) => `blob("${name}", { mode: "buffer" })`,
      INTEGER: (name) => `integer("${name}")`,
      TIME: (name) => `integer("${name}")`
    }
  },
  postgresql: {
    header: (names) =>
      `import { ${["bigint", "customType", "index", "integer", "pgTable", "text", ...names].join(", ")} } from "drizzle-orm/pg-core"

const bytea = customType<{ data: Uint8Array }>({
  dataType: () => "bytea"
})
`,
    table: "pgTable",
    columns: {
      TEXT: (name) => `text("${name}")`,
      BLOB: (name) => `bytea("${name}")`,
      INTEGER: (name) => `integer("${name}")`,
      TIME: (name) => `bigint("${name}", { mode: "number" })`
    }
  }
}

export function generateDrizzleSchema(options: SchemaOptions): string {
  const drizzle = drizzleDialects[options.dialect]

  const tables = getTables(options)
  const hasUniqueIndex = tables.some(({ indexes }) => indexes?.some(({ unique }) => unique))

  const statements = tables.map(({ name, columns, indexes = [] }) => {
    const columnLines = columns.map((column) =>
      [
        `  ${toCamelCase(column.name)}: ${drizzle.columns[column.type](column.name)}`,
        column.notNull && ".notNull()",
        column.primaryKey && ".primaryKey()",
        column.unique && ".unique()",
        column.references &&
          `.references(() => ${toCamelCase(column.references)}.id, { onDelete: "cascade" })`,
        column.default !== undefined && `.default(${column.default})`
      ]
        .filter(Boolean)
        .join("")
    )

    const indexLines = indexes.map(
      (index) =>
        `  ${index.unique === true ? "uniqueIndex" : "index"}("${index.name}").on(${index.columns.map((column) => `table.${toCamelCase(column)}`).join(", ")})`
    )

    const extra = indexLines.length === 0 ? "" : `, (table) => [\n${indexLines.join(",\n")}\n]`
    return `export const ${toCamelCase(name)} = ${drizzle.table}("${name}", {\n${columnLines.join(",\n")}\n}${extra})\n`
  })

  return `${drizzle.header(hasUniqueIndex ? ["uniqueIndex"] : [])}\n${statements.join("\n")}`
}
