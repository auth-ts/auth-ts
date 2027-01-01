import { getTableConfig as getPostgresTableConfig, PgTable } from "drizzle-orm/pg-core"
import { getTableConfig as getSQLiteTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core"
import { Column, is } from "drizzle-orm"
import { createJiti } from "jiti"
import { describe, expect, test } from "vitest"
import type { AuthMethod } from "../src/action_definitions"
import type { DatabaseRecords, TableName } from "../src/database_adapter"
import { type Dialect, toCamelCase } from "../src/database_names"
import { generateDrizzleSchema, generateSQL, type SchemaOptions, tables } from "../src/schema"

function createOptions(
  methods: AuthMethod[] = ["password", "passkey", "signinCode", "oauth"],
  options: Partial<SchemaOptions> = {}
): SchemaOptions {
  return {
    dialect: "sqlite",
    authMethods: {
      password: methods.includes("password"),
      passkey: methods.includes("passkey"),
      signinCode: methods.includes("signinCode"),
      oauth: methods.includes("oauth")
    },
    passkeyOnly: methods.includes("passkey"),
    emailAddress: true,
    phoneNumber: false,
    username: false,
    ipCountry: false,
    rateLimitsInDatabase: true,
    twoFactor: false,
    twoFactorTOTP: false,
    ...options
  }
}

function getTables(options: SchemaOptions): string[] {
  return [...generateSQL(options).matchAll(/^CREATE TABLE "?(\w+)"? \(/gm)].map(([, name]) => name!)
}

function getColumns(options: SchemaOptions, table = "verification"): string[] {
  const [, body] = new RegExp(`CREATE TABLE ${table} \\(\\n([^;]*?)\\n\\)`).exec(
    generateSQL(options).replaceAll('"', "")
  )!

  return body!.split("\n").map((line) => line.trim().split(" ")[0]!)
}

const everyFeature: Partial<SchemaOptions> = {
  phoneNumber: true,
  username: true,
  ipCountry: true,
  twoFactor: true,
  twoFactorTOTP: true
}

test("everything takes eight tables", () => {
  const options = createOptions(undefined, everyFeature)

  expect(getTables(options)).toEqual([
    "user",
    "session",
    "verification",
    "passkey",
    "oauth_account",
    "two_factor",
    "recovery_code",
    "rate_limit"
  ])

  const columns = getTables(options).flatMap((table) => getColumns(options, table))
  expect(columns).toHaveLength(79)
})

test("a user takes up to 13 columns", () => {
  expect(getColumns(createOptions(undefined, everyFeature), "user")).toEqual([
    "id",
    "email_address",
    "phone_number",
    "username",
    "display_username",
    "name",
    "picture",
    "password_hash",
    "password_salt",
    "two_factor_enabled",
    "passkey_only",
    "created_at",
    "updated_at"
  ])

  const smallest = createOptions(["signinCode"], { emailAddress: false, phoneNumber: true })

  expect(getColumns(smallest, "user")).toEqual([
    "id",
    "phone_number",
    "name",
    "picture",
    "created_at",
    "updated_at"
  ])
})

test.each<[Dialect, string]>([
  ["sqlite", "INTEGER"],
  ["postgresql", "TIMESTAMPTZ(3)"]
])("a user's timestamps are always there and stored the same in %s", (dialect, type) => {
  const sql = generateSQL(createOptions(["password"], { dialect })).replaceAll('"', "")
  const [user] = sql.split(";")

  expect(user).toContain(`    created_at ${type} NOT NULL,\n    updated_at ${type} NOT NULL\n`)

  expect(sql).not.toMatch(/INDEX user\w*updated_at/)
})

const alwaysNeeded = [
  "id",
  "action",
  "target_id",
  "user_id",
  "session_id",
  "secret_hash",
  "created_at",
  "updated_at",
  "expires_at",
  "identity_verified",
  "identifier"
]

const codeColumns = ["code_hash", "code_salt"]

const passkeyColumns = [
  "webauthn_credential_id",
  "webauthn_authenticator_id",
  "cose_public_key",
  "backup_eligible",
  "sign_count"
]

const oauthColumns = ["state", "code_verifier", "redirect_url", "error_url"]

test("the verification table has every column with everything on", () => {
  expect(getColumns(createOptions(undefined, everyFeature))).toEqual([
    ...alwaysNeeded,
    ...codeColumns,
    "passkey_verification_challenge",
    ...passkeyColumns,
    "totp_key",
    ...oauthColumns
  ])
})

const passkeyTables = ["passkey", "recovery_code"]

test.each<[AuthMethod[], string[], string[]]>([
  [
    ["password", "passkey", "signinCode", "oauth"],
    [...passkeyTables, "oauth_account"],
    ["passkey_verification_challenge", ...passkeyColumns, ...oauthColumns]
  ],
  [
    ["password", "passkey", "signinCode"],
    passkeyTables,
    ["passkey_verification_challenge", ...passkeyColumns]
  ],
  [["password"], [], []],
  [["signinCode"], [], []],
  [["passkey", "signinCode"], passkeyTables, ["passkey_verification_challenge", ...passkeyColumns]],
  [["password", "passkey"], passkeyTables, ["passkey_verification_challenge", ...passkeyColumns]],
  [["password", "oauth"], ["oauth_account"], oauthColumns]
])("%j has the tables and columns it needs", (methods, tables, columns) => {
  const options = createOptions(methods)

  expect(getTables(options).sort()).toEqual(
    ["user", "session", "verification", "rate_limit", ...tables].sort()
  )

  expect(getColumns(options)).toEqual([...alwaysNeeded, ...codeColumns, ...columns])
})

test("ordinary passkeys have no table for recovery codes", () => {
  expect(getTables(createOptions(undefined, { passkeyOnly: false }))).toEqual([
    "user",
    "session",
    "verification",
    "passkey",
    "oauth_account",
    "rate_limit"
  ])
})

test("the rate limit table is only there when limits are in the database", () => {
  const options = createOptions(["password"], { rateLimitsInDatabase: false })
  expect(getTables(options)).toEqual(["user", "session", "verification"])
})

test.each<Dialect>(["sqlite", "postgresql"])(
  "nothing about OAuth is in the %s schema without it",
  (dialect) => {
    const options = createOptions(["password", "passkey", "signinCode"], { dialect })
    const oauth = /oauth|provider|"state"|\bstate\b|code_?verifier|redirect_?url|error_?url/i
    expect(generateSQL(options)).not.toMatch(oauth)
    expect(generateDrizzleSchema(options)).not.toMatch(oauth)
  }
)

test("codes are hashed wherever there is an email address or phone number", () => {
  const getCodes = (methods: AuthMethod[], options: Partial<SchemaOptions>) =>
    getColumns(createOptions(methods, options)).filter((column) => column.includes("code"))

  const oauthOnly = { emailAddress: false, phoneNumber: false }
  expect(getCodes(["oauth"], oauthOnly)).toEqual(["code_verifier"])
  expect(getCodes(["passkey", "oauth"], oauthOnly)).toEqual(["code_verifier"])

  for (const methods of [["password"], ["signinCode"], ["password", "passkey"]] as AuthMethod[][]) {
    expect(getCodes(methods, {})).toEqual(codeColumns)
    expect(getCodes(methods, { emailAddress: false, phoneNumber: true })).toEqual(codeColumns)
    expect(getCodes(methods, { phoneNumber: true })).toEqual(codeColumns)
  }
})

test("username and phone number only add columns to the user", () => {
  const without = createOptions()
  expect(generateSQL(without)).not.toMatch(/username|phone/i)

  const both = createOptions(undefined, { username: true, phoneNumber: true })
  expect(getTables(both)).toEqual(getTables(without))
  expect(getColumns(both)).toEqual(getColumns(without))
  const sql = generateSQL(both)
  expect(sql).toContain("    phone_number TEXT,\n")
  expect(sql).toContain("    username TEXT,\n    display_username TEXT,\n")
  expect(sql).toContain("CREATE UNIQUE INDEX user_phone_number_index ON user(phone_number);")
  expect(sql).toContain("CREATE UNIQUE INDEX user_username_index ON user(username);")

  expect(
    generateDrizzleSchema(createOptions(undefined, { username: true, camelCase: true }))
  ).toContain('displayUsername: text("displayUsername")')
})

describe.each<Dialect>(["sqlite", "postgresql"])("verifications in the %s schema", (dialect) => {
  test("end with their user and session", () => {
    const sql = generateSQL(createOptions(["password"], { dialect })).replaceAll('"', "")
    expect(sql).toMatch(/ user_id TEXT REFERENCES user\w*\(id\) ON DELETE CASCADE/)
    expect(sql).toMatch(/ session_id TEXT REFERENCES session\w*\(id\) ON DELETE CASCADE/)
    expect(sql).toMatch(/ target_id TEXT,/)

    expect(sql).toContain(
      dialect === "sqlite"
        ? " identity_verified INTEGER NOT NULL DEFAULT false"
        : " identity_verified BOOLEAN NOT NULL DEFAULT false"
    )

    for (const column of ["target_id", "user_id", "session_id"]) {
      expect(sql).toContain(
        `CREATE INDEX verification_${column}_index ON verification(${column}) WHERE ${column} IS NOT NULL;`
      )
    }
  })
})

test("names can be plural and in camel case", () => {
  const schema = generateDrizzleSchema(createOptions(undefined, { plural: true, camelCase: true }))
  expect(schema).toContain('verifications = sqliteTable("verifications"')
  expect(schema).toContain('sessions = sqliteTable("sessions"')
  expect(schema).toContain('identityVerified: integer("identityVerified", { mode: "boolean" })')

  for (const [index, column] of [
    ["verificationsTargetIdIndex", "targetId"],
    ["verificationsUserIdIndex", "userId"],
    ["verificationsSessionIdIndex", "sessionId"]
  ]) {
    expect(schema).toContain(
      `index("${index}").on(table.${column}).where(isNotNull(table.${column}))`
    )
  }
})

test("a user's email address is unique, but can be missing", () => {
  const sql = generateSQL(createOptions())
  expect(sql).toContain("    email_address TEXT,\n")
  expect(sql).toContain("CREATE UNIQUE INDEX user_email_address_index ON user(email_address);")

  expect(generateDrizzleSchema(createOptions())).toContain(
    'uniqueIndex("user_email_address_index").on(table.emailAddress)'
  )
})

// Every renewal would have to update an index on a date.
test.each<Dialect>(["sqlite", "postgresql"])(
  "a session only has an index on its user on %s",
  (dialect) => {
    const options = createOptions(undefined, { ...everyFeature, dialect })
    const sql = generateSQL(options).replaceAll('"', "")

    expect(sql.match(/^CREATE .*INDEX .* ON session\(.*$/gm)).toEqual([
      "CREATE INDEX session_user_id_index ON session(user_id);"
    ])
  }
)

// Other tables refer to these two. If SQLite has to create one again, it deletes everything that
// does, and it has to for any column that is unique, or that is added to a table with rows and is
// required without a default.
test("a user and a session can get new columns without losing anything", () => {
  const getDefinitions = (table: string) =>
    new RegExp(`CREATE TABLE ${table} \\(\\n([^;]*?)\\n\\)`)
      .exec(generateSQL(createOptions(undefined, everyFeature)))![1]!
      .split(",\n")
      .map((line) => line.trim())

  const getRequired = (table: string) =>
    getDefinitions(table)
      .filter((line) => line.includes("NOT NULL") && !line.includes("DEFAULT"))
      .map((line) => line.split(" ")[0])

  // drizzle-kit 1.0 can't migrate a unique column that an older version made either.
  for (const table of getTables(createOptions(undefined, everyFeature))) {
    expect(getDefinitions(table).filter((line) => line.includes("UNIQUE"))).toEqual([])
  }

  // Don't add to these. A new column has to be optional or have a default. See CONTRIBUTING.md.
  expect(getRequired("user")).toEqual(["id", "created_at", "updated_at"])

  expect(getRequired("session")).toEqual([
    "id",
    "user_id",
    "secret_hash",
    "created_at",
    "updated_at",
    "expires_at"
  ])

  // Everyone who is already there gets the default, so it can't be unique.
  const uniqueColumns = [
    ...generateSQL(createOptions(undefined, everyFeature)).matchAll(
      /UNIQUE INDEX \w+ ON (\w+)\((.*)\)/g
    )
  ].flatMap(([, table, columns]) =>
    columns!.split(", ").map((column) => ({ table: table!, column }))
  )

  expect(uniqueColumns).toContainEqual({ table: "user", column: "username" })

  for (const { table, column } of uniqueColumns) {
    const definition = getDefinitions(table).find((line) => line.startsWith(`${column} `))
    expect(definition).not.toContain("DEFAULT")
  }

  // SQLite can't drop a column with a foreign key either, so an option can't add one to them.
  const getReferences = (table: string) =>
    getDefinitions(table)
      .filter((line) => line.includes("REFERENCES"))
      .map((line) => line.split(" ")[0])

  expect(getReferences("user")).toEqual([])
  expect(getReferences("session")).toEqual(["user_id"])
})

const cases = (["sqlite", "postgresql"] as Dialect[]).flatMap((dialect) =>
  [false, true].flatMap((plural) =>
    [false, true].map((camelCase) => ({ dialect, plural, camelCase }))
  )
)

describe.each(cases)("$dialect, plural: $plural, camelCase: $camelCase", (names) => {
  test("the Drizzle schema describes the same tables as the SQL", async () => {
    const options = createOptions(undefined, {
      phoneNumber: true,
      twoFactor: true,
      twoFactorTOTP: true,
      ...names
    })

    const schema = (await createJiti(import.meta.url, { fsCache: false }).evalModule(
      generateDrizzleSchema(options),
      { filename: `${import.meta.dirname}/auth-schema.ts`, async: true }
    )) as Record<string, unknown>

    const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : 1)

    const statements = Object.values(schema)
      .filter((table) => is(table, SQLiteTable) || is(table, PgTable))
      .map((table) => {
        const { name, columns, indexes, foreignKeys, primaryKeys } = is(table, PgTable)
          ? getPostgresTableConfig(table)
          : getSQLiteTableConfig(table as SQLiteTable)

        return {
          name,
          columns: columns.map((column) => {
            const foreignKey = foreignKeys.find((key) =>
              key.reference().columns.some(({ name }) => name === column.name)
            )

            return [
              column.name,
              // The two versions of Drizzle put a space in it or not.
              column
                .getSQLType()
                .toUpperCase()
                .replace(/^TIMESTAMP ?\(3\) WITH TIME ZONE$/, "TIMESTAMPTZ(3)"),
              column.notNull && "NOT NULL",
              (column.primary ||
                primaryKeys.some(({ columns }) =>
                  columns.some(({ name }) => name === column.name)
                )) &&
                "PRIMARY KEY",
              column.isUnique && "UNIQUE",
              foreignKey && `REFERENCES ON DELETE ${foreignKey.onDelete?.toUpperCase()}`,
              column.default !== undefined && `DEFAULT ${String(column.default)}`
            ]
              .filter(Boolean)
              .join(" ")
          }),
          indexes: indexes
            .map(({ config }) => {
              const columns = config.columns.map((column) => (column as { name: string }).name)

              const [notNullColumn] =
                config.where?.queryChunks.filter((chunk) => is(chunk, Column)) ?? []

              return `${config.name} ${columns.join(", ")}${config.unique ? " UNIQUE" : ""}${notNullColumn === undefined ? "" : ` WHERE ${notNullColumn.name} IS NOT NULL`}`
            })
            .sort()
        }
      })

    const expected = getTables(options).map((name) => {
      const sql = generateSQL(options).replaceAll('"', "")
      const [, body] = new RegExp(`CREATE TABLE ${name} \\(\\n([^;]*?)\\n\\)`).exec(sql)!

      return {
        name,
        columns: body!
          .split(",\n")
          .map((line) => line.trim().replace(/REFERENCES \w+\(id\)/, "REFERENCES")),
        indexes: [
          ...sql.matchAll(
            new RegExp(`CREATE (UNIQUE )?INDEX (\\w+) ON ${name}\\((.*)\\)( WHERE .*)?;`, "g")
          )
        ]
          .map(
            ([, unique, index, columns, where = ""]) =>
              `${index} ${columns}${unique ? " UNIQUE" : ""}${where}`
          )
          .sort()
      }
    })

    expect(statements.sort(byName)).toEqual(expected.sort(byName))
  })
})

describe.each<Dialect>(["sqlite", "postgresql"])("passkeys in the %s schema", (dialect) => {
  test("add everything about passkey-only accounts and recovery codes when they are on", () => {
    const options = createOptions(["passkey", "signinCode"], { dialect })

    expect(generateSQL(options).replaceAll('"', "")).toContain(
      dialect === "sqlite"
        ? " passkey_only INTEGER NOT NULL DEFAULT false"
        : " passkey_only BOOLEAN NOT NULL DEFAULT false"
    )

    expect(generateDrizzleSchema(options)).toContain(
      dialect === "sqlite"
        ? 'integer("passkey_only", { mode: "boolean" }).notNull().default(false)'
        : 'boolean("passkey_only").notNull().default(false)'
    )

    const withoutPasskeyOnly = { ...options, passkeyOnly: false }
    expect(generateSQL(withoutPasskeyOnly)).not.toMatch(/passkey_only|recovery/)
    expect(generateDrizzleSchema(withoutPasskeyOnly)).not.toMatch(/passkey_?only|recovery/i)
    expect(getTables(withoutPasskeyOnly)).toContain("passkey")
  })

  test("leave nothing behind in an app that never had them", () => {
    const options = createOptions(["password", "signinCode", "oauth"], {
      dialect,
      username: true,
      phoneNumber: true
    })

    const passkey = /passkey|challenge|recovery|webauthn|cose_?public_?key/i
    expect(generateSQL(options)).not.toMatch(passkey)
    expect(generateDrizzleSchema(options)).not.toMatch(passkey)
  })
})

describe.each<Dialect>(["sqlite", "postgresql"])(
  "two-step verification in the %s schema",
  (dialect) => {
    const methods: AuthMethod[] = ["password", "passkey", "signinCode"]

    test.each<[string, AuthMethod[], Partial<SchemaOptions>, string[]]>([
      ["neither", ["password"], {}, []],
      ["passkeys", methods, {}, []],
      ["passkey-only accounts", methods, { passkeyOnly: true }, ["recovery_code"]],
      ["email and text codes", ["password"], { twoFactor: true }, ["two_factor", "recovery_code"]],
      [
        "authenticator apps",
        ["password"],
        { twoFactor: true, twoFactorTOTP: true },
        ["two_factor", "recovery_code"]
      ],
      [
        "everything",
        methods,
        { passkeyOnly: true, twoFactor: true, twoFactorTOTP: true },
        ["two_factor", "recovery_code"]
      ]
    ])("%s", (_, authMethods, features, expected) => {
      const options = createOptions(authMethods, { dialect, passkeyOnly: false, ...features })

      expect(
        getTables(options).filter((table) => ["two_factor", "recovery_code"].includes(table))
      ).toEqual(expected)

      const columns = {
        two_factor_enabled: options.twoFactor,
        last_used_time_step: options.twoFactorTOTP,
        totp_key: options.twoFactorTOTP,
        passkey_only: options.passkeyOnly,
        passkey_verification_challenge: options.authMethods.passkey
      }

      for (const [column, needed] of Object.entries(columns)) {
        const pattern = new RegExp(`\\b${column}\\b`)
        expect(pattern.test(generateSQL(options)), column).toBe(needed)
        expect(pattern.test(generateDrizzleSchema(options)), column).toBe(needed)
      }

      if (!options.twoFactor) {
        expect(generateSQL(options)).not.toMatch(/two_factor|totp/i)
        return
      }

      expect(getColumns(options, "two_factor")).toEqual([
        "id",
        "user_id",
        "method",
        ...(options.twoFactorTOTP ? ["key", "last_used_time_step"] : []),
        "created_at"
      ])
    })
  }
)

type ColumnType<V> = null extends V
  ? `${ColumnType<NonNullable<V>>} NULL`
  : V extends string
    ? "TEXT"
    : V extends number
      ? "INTEGER"
      : V extends boolean
        ? "BOOLEAN"
        : V extends Date
          ? "TIME"
          : "BLOB"

// TypeScript checks that these are the fields of the records.
const fields: {
  [K in TableName]: { [F in keyof DatabaseRecords[K]]: ColumnType<DatabaseRecords[K][F]> }
} = {
  user: {
    id: "TEXT",
    emailAddress: "TEXT NULL",
    phoneNumber: "TEXT NULL",
    username: "TEXT NULL",
    displayUsername: "TEXT NULL",
    name: "TEXT NULL",
    picture: "TEXT NULL",
    passwordHash: "BLOB NULL",
    passwordSalt: "BLOB NULL",
    twoFactorEnabled: "BOOLEAN",
    passkeyOnly: "BOOLEAN",
    createdAt: "TIME",
    updatedAt: "TIME"
  },
  session: {
    id: "TEXT",
    userId: "TEXT",
    secretHash: "BLOB",
    createdAt: "TIME",
    updatedAt: "TIME",
    expiresAt: "TIME",
    ipAddress: "TEXT NULL",
    ipCountry: "TEXT NULL",
    userAgent: "TEXT NULL"
  },
  verification: {
    id: "TEXT",
    action: "TEXT",
    targetId: "TEXT NULL",
    userId: "TEXT NULL",
    sessionId: "TEXT NULL",
    secretHash: "BLOB NULL",
    createdAt: "TIME",
    updatedAt: "TIME",
    expiresAt: "TIME",
    identityVerified: "BOOLEAN",
    identifier: "TEXT NULL",
    codeHash: "BLOB NULL",
    codeSalt: "BLOB NULL",
    passkeyVerificationChallenge: "BLOB NULL",
    webauthnCredentialId: "BLOB NULL",
    webauthnAuthenticatorId: "BLOB NULL",
    cosePublicKey: "BLOB NULL",
    backupEligible: "BOOLEAN NULL",
    signCount: "INTEGER NULL",
    totpKey: "BLOB NULL",
    state: "TEXT NULL",
    codeVerifier: "TEXT NULL",
    redirectUrl: "TEXT NULL",
    errorUrl: "TEXT NULL"
  },
  passkey: {
    id: "TEXT",
    userId: "TEXT",
    webauthnCredentialId: "BLOB",
    webauthnAuthenticatorId: "BLOB",
    cosePublicKey: "BLOB",
    backupEligible: "BOOLEAN",
    signCount: "INTEGER",
    webauthnUserHandle: "TEXT NULL",
    name: "TEXT",
    createdAt: "TIME"
  },
  oauthAccount: {
    id: "TEXT",
    userId: "TEXT",
    provider: "TEXT",
    providerUserId: "TEXT",
    label: "TEXT",
    accessToken: "TEXT",
    refreshToken: "TEXT NULL",
    accessTokenExpiresAt: "TIME NULL",
    refreshLockExpiresAt: "TIME NULL",
    createdAt: "TIME",
    updatedAt: "TIME"
  },
  twoFactor: {
    id: "TEXT",
    userId: "TEXT",
    method: "TEXT",
    key: "BLOB NULL",
    lastUsedTimeStep: "INTEGER NULL",
    createdAt: "TIME"
  },
  recoveryCode: {
    id: "TEXT",
    userId: "TEXT",
    codeHash: "BLOB",
    createdAt: "TIME"
  },
  rateLimit: {
    key: "TEXT",
    count: "INTEGER",
    resetAt: "INTEGER"
  }
}

test("the records have the fields of the tables", () => {
  expect(
    Object.fromEntries(
      tables.map(({ name, columns }) => [
        toCamelCase(name),
        Object.fromEntries(
          columns.map((column) => [
            toCamelCase(column.name),
            `${column.type === "BIGINT" ? "INTEGER" : column.type}${column.notNull === true ? "" : " NULL"}`
          ])
        )
      ])
    )
  ).toEqual(fields)
})

test("counts of requests are small numbers, and their times are in milliseconds", () => {
  expect(generateSQL(createOptions())).toContain(
    "count INTEGER NOT NULL,\n    reset_at INTEGER NOT NULL"
  )

  expect(generateSQL(createOptions(undefined, { dialect: "postgresql" }))).toContain(
    '"count" INTEGER NOT NULL,\n    "reset_at" BIGINT NOT NULL'
  )
})
