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
  type: "TEXT" | "BLOB" | "INTEGER" | "BOOLEAN" | "TIME"
  notNull?: boolean
  primaryKey?: boolean
  references?: string
  default?: boolean
  isNeeded?: (options: SchemaOptions) => boolean
}

interface Table {
  name: string
  isNeeded?: (options: SchemaOptions) => boolean
  columns: Column[]
  // A unique column gets a unique index. SQLite can't add or drop a column that is unique by itself,
  // so drizzle-kit would make a new table and drop the old one. That deletes every row that refers to
  // it, such as the sessions and passkeys of every user.
  indexes?: { name: string; columns: string[]; unique?: boolean; whereNotNull?: string }[]
}

export interface SchemaOptions extends AuthDatabaseNames {
  dialect: Dialect
  authMethods: Record<AuthMethod, boolean>
  passkeyOnly: boolean
  twoFactor: boolean
  twoFactorTOTP: boolean
  emailAddress: boolean
  phoneNumber: boolean
  username: boolean
  ipCountry: boolean
  rateLimitsInDatabase: boolean
}

const hasPassword = ({ authMethods }: SchemaOptions): boolean => authMethods.password
const hasPasskey = ({ authMethods }: SchemaOptions): boolean => authMethods.passkey
const hasOAuth = ({ authMethods }: SchemaOptions): boolean => authMethods.oauth

const hasRecoveryCode = ({ passkeyOnly, twoFactor }: SchemaOptions): boolean =>
  passkeyOnly || twoFactor

const hasCode = ({ emailAddress, phoneNumber }: SchemaOptions): boolean =>
  emailAddress || phoneNumber

export const tables: Table[] = [
  {
    name: "user",
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      {
        name: "email_address",
        type: "TEXT",
        // Providers have email addresses too.
        isNeeded: ({ emailAddress, authMethods }) => emailAddress || authMethods.oauth
      },
      { name: "phone_number", type: "TEXT", isNeeded: ({ phoneNumber }) => phoneNumber },
      { name: "username", type: "TEXT", isNeeded: ({ username }) => username },
      { name: "display_username", type: "TEXT", isNeeded: ({ username }) => username },
      { name: "name", type: "TEXT" },
      { name: "picture", type: "TEXT" },
      { name: "password_hash", type: "BLOB", isNeeded: hasPassword },
      { name: "password_salt", type: "BLOB", isNeeded: hasPassword },
      {
        name: "two_factor_enabled",
        type: "BOOLEAN",
        notNull: true,
        default: false,
        isNeeded: ({ twoFactor }) => twoFactor
      },
      {
        name: "passkey_only",
        type: "BOOLEAN",
        notNull: true,
        default: false,
        isNeeded: ({ passkeyOnly }) => passkeyOnly
      },
      { name: "created_at", type: "TIME", notNull: true },
      { name: "updated_at", type: "TIME", notNull: true }
    ],
    indexes: [
      { name: "user_email_address_index", columns: ["email_address"], unique: true },
      { name: "user_phone_number_index", columns: ["phone_number"], unique: true },
      { name: "user_username_index", columns: ["username"], unique: true }
    ]
  },
  {
    name: "session",
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "user_id", type: "TEXT", notNull: true, references: "user" },
      { name: "secret_hash", type: "BLOB", notNull: true },
      { name: "created_at", type: "TIME", notNull: true },
      { name: "updated_at", type: "TIME", notNull: true },
      { name: "expires_at", type: "TIME", notNull: true },
      { name: "ip_address", type: "TEXT" },
      { name: "ip_country", type: "TEXT", isNeeded: ({ ipCountry }) => ipCountry },
      { name: "user_agent", type: "TEXT" }
    ],
    indexes: [
      { name: "session_user_id_index", columns: ["user_id"] },
      { name: "session_expires_at_index", columns: ["expires_at"] }
    ]
  },
  // Temporary records: pending operations and remembered devices. See verification.ts for the actions.
  {
    name: "verification",
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "action", type: "TEXT", notNull: true },
      // What it refers to depends on the action, so it can't be a foreign key.
      { name: "target_id", type: "TEXT" },
      { name: "user_id", type: "TEXT", references: "user" },
      { name: "session_id", type: "TEXT", references: "session" },
      { name: "secret_hash", type: "BLOB" },
      { name: "created_at", type: "TIME", notNull: true },
      { name: "expires_at", type: "TIME", notNull: true },
      { name: "identity_verified", type: "BOOLEAN", notNull: true, default: false },
      { name: "identifier", type: "TEXT" },
      { name: "code_hash", type: "BLOB", isNeeded: hasCode },
      { name: "code_salt", type: "BLOB", isNeeded: hasCode },
      { name: "passkey_verification_challenge", type: "BLOB", isNeeded: hasPasskey },
      { name: "webauthn_credential_id", type: "BLOB", isNeeded: hasPasskey },
      { name: "webauthn_authenticator_id", type: "BLOB", isNeeded: hasPasskey },
      { name: "cose_public_key", type: "BLOB", isNeeded: hasPasskey },
      { name: "totp_key", type: "BLOB", isNeeded: ({ twoFactorTOTP }) => twoFactorTOTP },
      { name: "state", type: "TEXT", isNeeded: hasOAuth },
      { name: "code_verifier", type: "TEXT", isNeeded: hasOAuth },
      { name: "redirect_url", type: "TEXT", isNeeded: hasOAuth },
      { name: "error_url", type: "TEXT", isNeeded: hasOAuth }
    ],
    indexes: [
      // Many rows have no target, user or session. With them in an index, SQLite's statistics can
      // make it scan the table instead.
      {
        name: "verification_target_id_index",
        columns: ["target_id"],
        whereNotNull: "target_id"
      },
      { name: "verification_user_id_index", columns: ["user_id"], whereNotNull: "user_id" },
      {
        name: "verification_session_id_index",
        columns: ["session_id"],
        whereNotNull: "session_id"
      }
    ]
  },
  {
    name: "passkey",
    isNeeded: hasPasskey,
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "user_id", type: "TEXT", notNull: true, references: "user" },
      { name: "webauthn_credential_id", type: "BLOB", notNull: true },
      { name: "webauthn_authenticator_id", type: "BLOB", notNull: true },
      { name: "cose_public_key", type: "BLOB", notNull: true },
      { name: "name", type: "TEXT", notNull: true },
      { name: "created_at", type: "TIME", notNull: true }
    ],
    indexes: [
      { name: "passkey_user_id_index", columns: ["user_id"] },
      {
        name: "passkey_webauthn_credential_id_index",
        columns: ["webauthn_credential_id"],
        unique: true
      }
    ]
  },
  {
    name: "oauth_account",
    isNeeded: hasOAuth,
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
    name: "two_factor",
    isNeeded: ({ twoFactor }) => twoFactor,
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "user_id", type: "TEXT", notNull: true, references: "user" },
      { name: "method", type: "TEXT", notNull: true },
      // Only authenticator apps have these. Codes go to the contact details of the user.
      { name: "key", type: "BLOB", isNeeded: ({ twoFactorTOTP }) => twoFactorTOTP },
      {
        name: "last_used_time_step",
        type: "INTEGER",
        isNeeded: ({ twoFactorTOTP }) => twoFactorTOTP
      },
      { name: "created_at", type: "TIME", notNull: true }
    ],
    indexes: [
      { name: "two_factor_user_id_method_index", columns: ["user_id", "method"], unique: true }
    ]
  },
  {
    name: "recovery_code",
    isNeeded: hasRecoveryCode,
    columns: [
      { name: "id", type: "TEXT", notNull: true, primaryKey: true },
      { name: "user_id", type: "TEXT", notNull: true, references: "user" },
      { name: "code_hash", type: "BLOB", notNull: true },
      { name: "created_at", type: "TIME", notNull: true }
    ],
    indexes: [
      { name: "recovery_code_user_id_index", columns: ["user_id"] },
      { name: "recovery_code_code_hash_index", columns: ["code_hash"], unique: true }
    ]
  },
  {
    name: "rate_limit",
    isNeeded: ({ rateLimitsInDatabase }) => rateLimitsInDatabase,
    columns: [
      { name: "key", type: "TEXT", notNull: true, primaryKey: true },
      { name: "count", type: "INTEGER", notNull: true },
      // In milliseconds, unlike the other times.
      { name: "reset_at", type: "TIME", notNull: true }
    ]
  }
]

function getTables(options: SchemaOptions): Table[] {
  return tables
    .filter(({ isNeeded }) => isNeeded === undefined || isNeeded(options))
    .map(({ name, columns, indexes }) => {
      const neededColumns = columns.filter(
        ({ isNeeded }) => isNeeded === undefined || isNeeded(options)
      )

      const neededIndexes = (indexes ?? []).filter((index) =>
        index.columns.every((column) => neededColumns.some(({ name }) => name === column))
      )

      return {
        name: renameTable(name, options),
        columns: neededColumns.map((column) => ({
          ...column,
          name: renameColumn(column.name, options),
          ...(column.references !== undefined && {
            references: renameTable(column.references, options)
          })
        })),
        indexes: neededIndexes.map((index) => ({
          name: renameColumn(
            index.name.replace(name, renameTable(name, { ...options, camelCase: false })),
            options
          ),
          columns: index.columns.map((column) => renameColumn(column, options)),
          unique: index.unique,
          ...(index.whereNotNull !== undefined && {
            whereNotNull: renameColumn(index.whereNotNull, options)
          })
        }))
      }
    })
}

const sqlColumnTypes: Record<Dialect, Record<Column["type"], string>> = {
  sqlite: { TEXT: "TEXT", BLOB: "BLOB", INTEGER: "INTEGER", BOOLEAN: "INTEGER", TIME: "INTEGER" },
  postgresql: {
    TEXT: "TEXT",
    BLOB: "BYTEA",
    INTEGER: "INTEGER",
    BOOLEAN: "BOOLEAN",
    TIME: "BIGINT"
  }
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
            column.references && `REFERENCES ${quote(column.references)}(id) ON DELETE CASCADE`,
            column.default !== undefined &&
              `DEFAULT ${dialect === "sqlite" ? Number(column.default) : column.default}`
          ]
            .filter(Boolean)
            .join(" ")
        )
        .join(",\n")}\n)${dialect === "sqlite" ? " STRICT" : ""};\n`,
      ...indexes.map(
        (index) =>
          `CREATE ${index.unique === true ? "UNIQUE " : ""}INDEX ${quote(index.name)} ON ${quote(name)}(${index.columns.map(quote).join(", ")})${index.whereNotNull === undefined ? "" : ` WHERE ${quote(index.whereNotNull)} IS NOT NULL`};\n`
      )
    ])
    .join("\n")
}

const drizzleDialects: Record<
  Dialect,
  {
    header: (names: string[]) => string
    table: string
    primaryKey: "column" | "table"
    columns: Record<Column["type"], (name: string) => string>
    default: (value: boolean) => string
  }
> = {
  sqlite: {
    header: (names) =>
      `import { ${["blob", "index", "integer", "primaryKey", "sqliteTable", "text", ...names].join(", ")} } from "drizzle-orm/sqlite-core"\n`,
    table: "sqliteTable",
    // drizzle-kit 1.0 leaves NOT NULL out for a primary key on the column, and SQLite then allows
    // any number of rows without one.
    primaryKey: "table",
    columns: {
      TEXT: (name) => `text("${name}")`,
      BLOB: (name) => `blob("${name}", { mode: "buffer" })`,
      INTEGER: (name) => `integer("${name}")`,
      BOOLEAN: (name) => `integer("${name}", { mode: "boolean" })`,
      TIME: (name) => `integer("${name}")`
    },
    // drizzle-kit writes `false` as DEFAULT false. That differs from the DEFAULT 0 of existing tables,
    // so it would create them again and drop the old ones.
    default: (value) => `${Number(value)} as never`
  },
  postgresql: {
    header: (names) =>
      `import { ${["bigint", "boolean", "customType", "index", "integer", "pgTable", "text", ...names].join(", ")} } from "drizzle-orm/pg-core"

const bytea = customType<{ data: Uint8Array }>({
  dataType: () => "bytea"
})
`,
    table: "pgTable",
    primaryKey: "column",
    columns: {
      TEXT: (name) => `text("${name}")`,
      BLOB: (name) => `bytea("${name}")`,
      INTEGER: (name) => `integer("${name}")`,
      BOOLEAN: (name) => `boolean("${name}")`,
      TIME: (name) => `bigint("${name}", { mode: "number" })`
    },
    default: String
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
        column.primaryKey && drizzle.primaryKey === "column" && ".primaryKey()",
        column.references &&
          `.references(() => ${toCamelCase(column.references)}.id, { onDelete: "cascade" })`,
        column.default !== undefined && `.default(${drizzle.default(column.default)})`
      ]
        .filter(Boolean)
        .join("")
    )

    const primaryKeyLines =
      drizzle.primaryKey === "table"
        ? columns
            .filter((column) => column.primaryKey)
            .map((column) => `  primaryKey({ columns: [table.${toCamelCase(column.name)}] })`)
        : []

    const indexLines = indexes.map(
      (index) =>
        `  ${index.unique === true ? "uniqueIndex" : "index"}("${index.name}").on(${index.columns.map((column) => `table.${toCamelCase(column)}`).join(", ")})${index.whereNotNull === undefined ? "" : `.where(isNotNull(table.${toCamelCase(index.whereNotNull)}))`}`
    )

    const tableLines = [...primaryKeyLines, ...indexLines]
    const extra = tableLines.length === 0 ? "" : `, (table) => [\n${tableLines.join(",\n")}\n]`
    return `export const ${toCamelCase(name)} = ${drizzle.table}("${name}", {\n${columnLines.join(",\n")}\n}${extra})\n`
  })

  return `import { isNotNull } from "drizzle-orm"
${drizzle.header(hasUniqueIndex ? ["uniqueIndex"] : [])}\n${statements.join("\n")}`
}
