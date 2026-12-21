import type { AuthMethod } from "./action_definitions"
import {
  type AuthDatabaseNames,
  type Dialect,
  quoteName,
  renameColumn,
  renameTable,
  toCamelCase
} from "./database_names"

interface Column {
  name: string
  type: "TEXT" | "BLOB" | "INTEGER" | "TIME"
  notNull?: boolean
  primaryKey?: boolean
  unique?: boolean
  references?: string
  default?: number
  authMethod?: AuthMethod
}

interface Table {
  name: string
  authMethods?: AuthMethod[]
  columns: Column[]
  indexes?: { name: string; column: string }[]
}

export interface SchemaOptions extends AuthDatabaseNames {
  dialect: Dialect
  authMethods: Record<AuthMethod, boolean>
  rateLimitsInDatabase: boolean
}

const tables: Table[] = [
  {
    name: "user",
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "email_address", type: "TEXT", notNull: true, unique: true },
      { name: "password_hash", type: "BLOB", authMethod: "password" },
      { name: "password_salt", type: "BLOB", authMethod: "password" },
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
    indexes: [{ name: "passkey_user_id_index", column: "user_id" }]
  },
  {
    name: "auth_session",
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "user_id", type: "TEXT", notNull: true, references: "user" },
      { name: "secret_hash", type: "BLOB", notNull: true },
      { name: "created_at", type: "TIME", notNull: true },
      { name: "expires_at", type: "TIME", notNull: true }
    ],
    indexes: [
      { name: "auth_session_user_id_index", column: "user_id" },
      { name: "auth_session_expires_at_index", column: "expires_at" }
    ]
  },
  {
    name: "signup_session",
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "secret_hash", type: "BLOB", notNull: true },
      { name: "target_user_id", type: "TEXT", notNull: true },
      { name: "email_address", type: "TEXT", notNull: true },
      { name: "email_address_verification_code", type: "TEXT", notNull: true },
      { name: "email_address_verified", type: "INTEGER", notNull: true, default: 0 },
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
    authMethods: ["emailCode"],
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "user_id", type: "TEXT", notNull: true, references: "user" },
      { name: "secret_hash", type: "BLOB", notNull: true },
      { name: "email_code_hash", type: "BLOB", notNull: true },
      { name: "email_code_salt", type: "BLOB", notNull: true },
      { name: "created_at", type: "TIME", notNull: true }
    ],
    indexes: [{ name: "email_code_signin_session_user_id_index", column: "user_id" }]
  },
  {
    name: "identity_verification_session",
    authMethods: ["passkey", "emailCode"],
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "auth_session_id", type: "TEXT", notNull: true, references: "auth_session" },
      { name: "secret_hash", type: "BLOB", notNull: true },
      { name: "verifying_action", type: "TEXT", notNull: true },
      { name: "verifying_action_id", type: "TEXT", notNull: true },
      { name: "passkey_verification_challenge", type: "BLOB", notNull: true },
      { name: "email_code_hash", type: "BLOB" },
      { name: "email_code_salt", type: "BLOB" },
      { name: "created_at", type: "TIME", notNull: true }
    ],
    indexes: [
      { name: "identity_verification_session_auth_session_id", column: "auth_session_id" },
      {
        name: "identity_verification_session_verifying_action_id_index",
        column: "verifying_action_id"
      }
    ]
  },
  {
    name: "email_address_update_session",
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "auth_session_id", type: "TEXT", notNull: true, references: "auth_session" },
      { name: "secret_hash", type: "BLOB", notNull: true },
      { name: "identity_verified", type: "INTEGER", notNull: true, default: 0 },
      { name: "new_email_address", type: "TEXT" },
      { name: "new_email_address_verification_code", type: "TEXT" },
      { name: "created_at", type: "TIME", notNull: true }
    ],
    indexes: [
      { name: "email_address_update_session_auth_session_id_index", column: "auth_session_id" }
    ]
  },
  {
    name: "passkey_registration_session",
    authMethods: ["passkey"],
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "auth_session_id", type: "TEXT", notNull: true, references: "auth_session" },
      { name: "secret_hash", type: "BLOB", notNull: true },
      { name: "identity_verified", type: "INTEGER", notNull: true, default: 0 },
      { name: "passkey_webauthn_credential_id", type: "BLOB" },
      { name: "passkey_cose_public_key", type: "BLOB" },
      { name: "passkey_webauthn_authenticator_id", type: "BLOB" },
      { name: "created_at", type: "TIME", notNull: true }
    ],
    indexes: [
      { name: "passkey_registration_session_auth_session_id_index", column: "auth_session_id" }
    ]
  },
  {
    name: "passkey_deletion_session",
    authMethods: ["passkey"],
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "auth_session_id", type: "TEXT", notNull: true, references: "auth_session" },
      { name: "secret_hash", type: "BLOB", notNull: true },
      { name: "passkey_id", type: "TEXT", notNull: true, references: "passkey" },
      { name: "identity_verified", type: "INTEGER", notNull: true, default: 0 },
      { name: "created_at", type: "TIME", notNull: true }
    ],
    indexes: [{ name: "passkey_deletion_session_auth_session_id_index", column: "auth_session_id" }]
  },
  {
    name: "account_deletion_session",
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "auth_session_id", type: "TEXT", notNull: true, references: "auth_session" },
      { name: "secret_hash", type: "BLOB", notNull: true },
      { name: "identity_verified", type: "INTEGER", notNull: true, default: 0 },
      { name: "created_at", type: "TIME", notNull: true }
    ],
    indexes: [{ name: "account_deletion_session_auth_session_id_index", column: "auth_session_id" }]
  },
  {
    name: "password_update_session",
    authMethods: ["password"],
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "auth_session_id", type: "TEXT", notNull: true, references: "auth_session" },
      { name: "secret_hash", type: "BLOB", notNull: true },
      { name: "user_identity_verified", type: "INTEGER", notNull: true, default: 0 },
      { name: "created_at", type: "TIME", notNull: true }
    ],
    indexes: [{ name: "password_update_session_auth_session_id_index", column: "auth_session_id" }]
  },
  {
    name: "password_reset_session",
    authMethods: ["password"],
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "user_id", type: "TEXT", notNull: true, references: "user" },
      { name: "secret_hash", type: "BLOB", notNull: true },
      { name: "email_code_hash", type: "BLOB", notNull: true },
      { name: "email_code_salt", type: "BLOB", notNull: true },
      { name: "user_identity_verified", type: "INTEGER", notNull: true, default: 0 },
      { name: "created_at", type: "TIME", notNull: true }
    ],
    indexes: [{ name: "password_reset_session_user_id_index", column: "user_id" }]
  },
  {
    name: "rate_limit",
    columns: [
      { name: "key", type: "TEXT", notNull: true, primaryKey: true },
      { name: "token_count", type: "INTEGER", notNull: true },
      { name: "last_refilled_at", type: "TIME", notNull: true }
    ]
  }
]

function getTables(options: SchemaOptions): Table[] {
  return tables
    .filter(
      ({ name, authMethods }) =>
        (name !== "rate_limit" || options.rateLimitsInDatabase) &&
        (authMethods === undefined ||
          authMethods.some((authMethod) => options.authMethods[authMethod]))
    )
    .map(({ name, columns, indexes = [] }) => ({
      name: renameTable(name, options),
      columns: columns
        .filter(({ authMethod }) => authMethod === undefined || options.authMethods[authMethod])
        .map((column) => ({
          ...column,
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
        column: renameColumn(index.column, options)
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
        (index) => `CREATE INDEX ${quote(index.name)} ON ${quote(name)}(${quote(index.column)});\n`
      )
    ])
    .join("\n")
}

const drizzleDialects: Record<
  Dialect,
  { header: string; table: string; columns: Record<Column["type"], (name: string) => string> }
> = {
  sqlite: {
    header: `import { blob, index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core"\n`,
    table: "sqliteTable",
    columns: {
      TEXT: (name) => `text("${name}")`,
      BLOB: (name) => `blob("${name}", { mode: "buffer" })`,
      INTEGER: (name) => `integer("${name}")`,
      TIME: (name) => `integer("${name}")`
    }
  },
  postgresql: {
    header: `import { bigint, customType, index, integer, pgTable, text } from "drizzle-orm/pg-core"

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

  const statements = getTables(options).map(({ name, columns, indexes = [] }) => {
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
      (index) => `  index("${index.name}").on(table.${toCamelCase(index.column)})`
    )

    const extra = indexLines.length === 0 ? "" : `, (table) => [\n${indexLines.join(",\n")}\n]`
    return `export const ${toCamelCase(name)} = ${drizzle.table}("${name}", {\n${columnLines.join(",\n")}\n}${extra})\n`
  })

  return `${drizzle.header}\n${statements.join("\n")}`
}
