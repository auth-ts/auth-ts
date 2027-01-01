import type { AuthMethod } from "./action_definitions"
import {
  type SQLNames,
  type Dialect,
  quoteName,
  renameColumn,
  renameTable,
  toCamelCase
} from "./database_names"
import { singletonVerificationActions } from "./database_adapter"
import {
  defaultIds,
  hasDerivedCodeIds,
  hasWebauthnUserHandles,
  type IdColumn,
  type IdColumns,
  type IdStorage,
  type IdTable
} from "./ids"

interface Column {
  name: string
  type: "TEXT" | "BLOB" | "INTEGER" | "BIGINT" | "BOOLEAN" | "TIME"
  notNull?: boolean
  primaryKey?: boolean
  references?: string
  default?: boolean
  isNeeded?: (options: SchemaOptions) => boolean
}

interface Index {
  name: string
  columns: string[]
  unique?: boolean
  whereNotNull?: string
  whereIn?: { column: string; values: readonly string[] }
  isNeeded?: (options: SchemaOptions) => boolean
}

interface Table {
  name: string
  isNeeded?: (options: SchemaOptions) => boolean
  columns: Column[]
  // A unique column gets a unique index. SQLite can't add or drop a column that is unique by itself,
  // so drizzle-kit would make a new table and drop the old one. That deletes every row that refers to
  // it, such as the sessions and passkeys of every user.
  indexes?: Index[]
}

export interface SchemaOptions extends SQLNames {
  dialect: Dialect
  /** Random strings by default. */
  ids?: IdColumns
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
    // None on expires_at. Every renewal would have to update it, and only the nightly cleanup uses it.
    indexes: [{ name: "session_user_id_index", columns: ["user_id"] }]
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
      { name: "updated_at", type: "TIME", notNull: true },
      { name: "expires_at", type: "TIME", notNull: true },
      { name: "identity_verified", type: "BOOLEAN", notNull: true, default: false },
      { name: "identifier", type: "TEXT" },
      { name: "code_hash", type: "BLOB", isNeeded: hasCode },
      { name: "code_salt", type: "BLOB", isNeeded: hasCode },
      { name: "passkey_verification_challenge", type: "BLOB", isNeeded: hasPasskey },
      { name: "webauthn_credential_id", type: "BLOB", isNeeded: hasPasskey },
      { name: "webauthn_authenticator_id", type: "BLOB", isNeeded: hasPasskey },
      { name: "cose_public_key", type: "BLOB", isNeeded: hasPasskey },
      { name: "backup_eligible", type: "BOOLEAN", isNeeded: hasPasskey },
      { name: "sign_count", type: "BIGINT", isNeeded: hasPasskey },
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
      },
      // By default, their IDs already make sure of it.
      {
        name: "verification_target_id_action_index",
        columns: ["target_id", "action"],
        unique: true,
        whereIn: { column: "action", values: singletonVerificationActions },
        isNeeded: ({ ids = defaultIds }) => !hasDerivedCodeIds(ids)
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
      { name: "backup_eligible", type: "BOOLEAN", notNull: true },
      // Up to 32 bits without a sign, which is more than an INTEGER of Postgres.
      { name: "sign_count", type: "BIGINT", notNull: true },
      {
        name: "webauthn_user_handle",
        type: "TEXT",
        isNeeded: ({ ids = defaultIds }) => hasWebauthnUserHandles(ids)
      },
      { name: "name", type: "TEXT", notNull: true },
      { name: "created_at", type: "TIME", notNull: true }
    ],
    indexes: [
      { name: "passkey_user_id_index", columns: ["user_id"] },
      {
        name: "passkey_webauthn_credential_id_index",
        columns: ["webauthn_credential_id"],
        unique: true
      },
      // The credential ID isn't signed. With the same key under two IDs, a signature of one passkey
      // would also work for the other.
      { name: "passkey_cose_public_key_index", columns: ["cose_public_key"], unique: true }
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
      { name: "created_at", type: "TIME", notNull: true },
      { name: "updated_at", type: "TIME", notNull: true }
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
      // Unix milliseconds. Not a date, because requests add to it.
      { name: "reset_at", type: "BIGINT", notNull: true }
    ]
  }
]

/** Null for a column that isn't the ID of a record. */
export function getIdTable(table: string, column: Column): IdTable | null {
  const owner = column.primaryKey === true ? table : column.references
  return owner === undefined || owner === "rate_limit" ? null : (toCamelCase(owner) as IdTable)
}

interface NeededColumn extends Column {
  // How the ID is stored and made, unless it's another value.
  id: IdColumn | null
}

interface NeededTable extends Table {
  columns: NeededColumn[]
}

function getTables(options: SchemaOptions): NeededTable[] {
  const { ids = defaultIds } = options

  return tables
    .filter(({ isNeeded }) => isNeeded === undefined || isNeeded(options))
    .map(({ name, columns, indexes }) => {
      const getId = (column: Column): IdColumn | null => {
        const table = getIdTable(name, column)
        return table === null ? null : ids[table]
      }

      const neededColumns = columns.filter(
        ({ isNeeded }) => isNeeded === undefined || isNeeded(options)
      )

      const neededIndexes = (indexes ?? []).filter(
        (index) =>
          index.columns.every((column) => neededColumns.some(({ name }) => name === column)) &&
          (index.isNeeded === undefined || index.isNeeded(options))
      )

      return {
        name: renameTable(name, options),
        columns: neededColumns.map((column) => ({
          ...column,
          id: getId(column),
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
          }),
          ...(index.whereIn !== undefined && {
            whereIn: { ...index.whereIn, column: renameColumn(index.whereIn.column, options) }
          })
        }))
      }
    })
}

const sqlColumnTypes: Record<Dialect, Record<Column["type"], string>> = {
  // Dates are Unix milliseconds on SQLite.
  sqlite: {
    TEXT: "TEXT",
    BLOB: "BLOB",
    INTEGER: "INTEGER",
    BIGINT: "INTEGER",
    BOOLEAN: "INTEGER",
    TIME: "INTEGER"
  },
  postgresql: {
    TEXT: "TEXT",
    BLOB: "BYTEA",
    INTEGER: "INTEGER",
    BIGINT: "BIGINT",
    BOOLEAN: "BOOLEAN",
    TIME: "TIMESTAMPTZ(3)"
  }
}

const sqlIdTypes: Record<Dialect, Record<IdStorage, string>> = {
  sqlite: { text: "TEXT", integer: "INTEGER", uuid: "TEXT" },
  postgresql: { text: "TEXT", integer: "BIGINT", uuid: "UUID" }
}

// AUTOINCREMENT never uses the ID of a deleted record again. An old token or link could mean another
// one otherwise.
const generatedIds: Record<
  Dialect,
  Partial<Record<IdStorage, { sql: string; drizzle: string }>>
> = {
  sqlite: {
    integer: { sql: "PRIMARY KEY AUTOINCREMENT", drizzle: ".primaryKey({ autoIncrement: true })" }
  },
  postgresql: {
    integer: {
      sql: "GENERATED ALWAYS AS IDENTITY PRIMARY KEY",
      drizzle: ".primaryKey().generatedAlwaysAsIdentity()"
    },
    uuid: {
      sql: "PRIMARY KEY DEFAULT gen_random_uuid()",
      drizzle: ".primaryKey().defaultRandom()"
    }
  }
}

function getGeneratedId({ id, primaryKey }: NeededColumn, dialect: Dialect) {
  return primaryKey === true && id !== null && id.generate === null
    ? generatedIds[dialect][id.storage]
    : undefined
}

export function getIndexCondition(
  { whereNotNull, whereIn }: Index,
  getColumn: (name: string) => string
): string | null {
  if (whereNotNull !== undefined) {
    return `${getColumn(whereNotNull)} IS NOT NULL`
  }

  return whereIn === undefined
    ? null
    : `${getColumn(whereIn.column)} IN (${whereIn.values.map((value) => `'${value}'`).join(", ")})`
}

export function generateSQL(options: SchemaOptions): string {
  const { dialect } = options
  const quote = (name: string): string => quoteName(name, dialect)

  return getTables(options)
    .flatMap(({ name, columns, indexes = [] }) => [
      `CREATE TABLE ${quote(name)} (\n${columns
        .map((column) =>
          [
            `    ${quote(column.name)} ${column.id === null ? sqlColumnTypes[dialect][column.type] : sqlIdTypes[dialect][column.id.storage]}`,
            column.notNull && "NOT NULL",
            column.primaryKey && (getGeneratedId(column, dialect)?.sql ?? "PRIMARY KEY"),
            column.references && `REFERENCES ${quote(column.references)}(id) ON DELETE CASCADE`,
            column.default !== undefined && `DEFAULT ${column.default}`
          ]
            .filter(Boolean)
            .join(" ")
        )
        .join(",\n")}\n)${dialect === "sqlite" ? " STRICT" : ""};\n`,
      ...indexes.map((index) => {
        const condition = getIndexCondition(index, quote)
        return `CREATE ${index.unique === true ? "UNIQUE " : ""}INDEX ${quote(index.name)} ON ${quote(name)}(${index.columns.map(quote).join(", ")})${condition === null ? "" : ` WHERE ${condition}`};\n`
      })
    ])
    .join("\n")
}

const drizzleDialects: Record<
  Dialect,
  {
    imports: string[]
    module: string
    helpers: string
    table: string
    primaryKey: "column" | "table"
    columns: Record<Column["type"], (name: string) => string>
    ids: Record<Exclude<IdStorage, "text">, (name: string) => string>
  }
> = {
  sqlite: {
    imports: ["blob", "index", "integer", "primaryKey", "sqliteTable", "text", "uniqueIndex"],
    module: "drizzle-orm/sqlite-core",
    helpers: "",
    table: "sqliteTable",
    // drizzle-kit 1.0 leaves NOT NULL out for a primary key on the column, and SQLite then allows
    // any number of rows without one.
    primaryKey: "table",
    columns: {
      TEXT: (name) => `text("${name}")`,
      BLOB: (name) => `blob("${name}", { mode: "buffer" })`,
      INTEGER: (name) => `integer("${name}")`,
      BIGINT: (name) => `integer("${name}")`,
      BOOLEAN: (name) => `integer("${name}", { mode: "boolean" })`,
      TIME: (name) => `integer("${name}", { mode: "timestamp_ms" })`
    },
    ids: {
      integer: (name) => `integer("${name}")`,
      uuid: (name) => `text("${name}")`
    }
  },
  postgresql: {
    imports: [
      "bigint",
      "boolean",
      "customType",
      "index",
      "integer",
      "pgTable",
      "text",
      "timestamp",
      "uniqueIndex",
      "uuid"
    ],
    module: "drizzle-orm/pg-core",
    helpers: `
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
      BIGINT: (name) => `bigint("${name}", { mode: "number" })`,
      BOOLEAN: (name) => `boolean("${name}")`,
      TIME: (name) => `timestamp("${name}", { withTimezone: true, precision: 3, mode: "date" })`
    },
    ids: {
      integer: (name) => `bigint("${name}", { mode: "bigint" })`,
      uuid: (name) => `uuid("${name}")`
    }
  }
}

export function generateDrizzleSchema(options: SchemaOptions): string {
  const drizzle = drizzleDialects[options.dialect]

  const tables = getTables(options)

  const compileType = ({ name, type, id }: NeededColumn): string =>
    id === null || id.storage === "text"
      ? drizzle.columns[type](name)
      : drizzle.ids[id.storage](name)

  const statements = tables.map(({ name, columns, indexes = [] }) => {
    const columnLines = columns.map((column) =>
      [
        `  ${toCamelCase(column.name)}: ${compileType(column)}`,
        column.notNull && ".notNull()",
        column.primaryKey &&
          (getGeneratedId(column, options.dialect)?.drizzle ??
            (drizzle.primaryKey === "column" && ".primaryKey()")),
        column.references &&
          `.references(() => ${toCamelCase(column.references)}.id, { onDelete: "cascade" })`,
        column.default !== undefined && `.default(${column.default})`
      ]
        .filter(Boolean)
        .join("")
    )

    const primaryKeyLines =
      drizzle.primaryKey === "table"
        ? columns
            .filter((column) => column.primaryKey && !getGeneratedId(column, options.dialect))
            .map((column) => `  primaryKey({ columns: [table.${toCamelCase(column.name)}] })`)
        : []

    const indexLines = indexes.map((index) => {
      const getColumn = (column: string) => `table.${toCamelCase(column)}`

      const condition =
        index.whereNotNull === undefined
          ? // drizzle-kit would write the values of inArray as parameters.
            `sql\`${getIndexCondition(index, (column) => `\${${getColumn(column)}}`)}\``
          : `isNotNull(${getColumn(index.whereNotNull)})`

      const hasCondition = index.whereNotNull !== undefined || index.whereIn !== undefined
      return `  ${index.unique === true ? "uniqueIndex" : "index"}("${index.name}").on(${index.columns.map(getColumn).join(", ")})${hasCondition ? `.where(${condition})` : ""}`
    })

    const tableLines = [...primaryKeyLines, ...indexLines]
    const extra = tableLines.length === 0 ? "" : `, (table) => [\n${tableLines.join(",\n")}\n]`
    return `export const ${toCamelCase(name)} = ${drizzle.table}("${name}", {\n${columnLines.join(",\n")}\n}${extra})\n`
  })

  const body = `${drizzle.helpers}\n${statements.join("\n")}`

  // An app's TypeScript or linter can refuse an unused import. Calls of a column's method don't count.
  const compileImport = (names: string[], module: string) => {
    const used = names.filter((name) => new RegExp(`(?<![.\\w])${name}[(<\`]`).test(body))
    return `import { ${used.join(", ")} } from "${module}"\n`
  }

  return `${compileImport(["isNotNull", "sql"], "drizzle-orm")}${compileImport(drizzle.imports, drizzle.module)}${body}`
}
