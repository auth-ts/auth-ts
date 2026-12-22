import { getTableConfig as getPostgresTableConfig, PgTable } from "drizzle-orm/pg-core"
import { getTableConfig as getSQLiteTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core"
import { is } from "drizzle-orm"
import { createJiti } from "jiti"
import { describe, expect, test } from "vitest"
import type { AuthMethod } from "../src/action_definitions"
import type { Dialect } from "../src/database_names"
import { generateDrizzleSchema, generateSQL, type SchemaOptions } from "../src/schema"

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
    signinEmailCode: methods.includes("signinCode") && options.emailAddress !== false,
    signinPhoneCode: methods.includes("signinCode") && options.phoneNumber === true,
    passwordResetEmailCode: methods.includes("password") && options.emailAddress !== false,
    passwordResetPhoneCode: methods.includes("password") && options.phoneNumber === true,
    passkeyOnly: methods.includes("passkey"),
    emailAddress: true,
    phoneNumber: false,
    username: false,
    applicationActions: false,
    rateLimitsInDatabase: true,
    twoFactor: false,
    twoFactorEmailCode: false,
    twoFactorPhoneCode: false,
    twoFactorTOTP: false,
    ...options
  }
}

function getTables(options: SchemaOptions): string[] {
  return [...generateSQL(options).matchAll(/^CREATE TABLE "?(\w+)"? \(/gm)].map(([, name]) => name!)
}

const everyTable = [
  "user",
  "passkey",
  "auth_session",
  "signup_session",
  "email_code_signin_session",
  "passkey_signin_attempt",
  "identity_verification_session",
  "email_address_update_session",
  "passkey_registration_session",
  "passkey_deletion_session",
  "passkey_only_update_session",
  "recovery_code",
  "recovery_code_generation_session",
  "account_recovery_session",
  "auth_session_deletion_session",
  "account_deletion_session",
  "password_update_session",
  "password_reset_session",
  "oauth_account",
  "oauth_signin_session",
  "oauth_account_connection_session",
  "oauth_account_disconnection_session",
  "rate_limit"
]

const passwordTables = ["password_update_session", "password_reset_session"]

const oauthTables = [
  "oauth_account",
  "oauth_signin_session",
  "oauth_account_connection_session",
  "oauth_account_disconnection_session"
]

const passkeyTables = [
  "passkey",
  "passkey_signin_attempt",
  "passkey_registration_session",
  "passkey_deletion_session",
  "passkey_only_update_session",
  "recovery_code",
  "recovery_code_generation_session",
  "account_recovery_session"
]

test.each<[AuthMethod[], string[]]>([
  [["password", "passkey", "signinCode", "oauth"], []],
  [["password", "passkey", "signinCode"], oauthTables],
  [
    ["password"],
    [...passkeyTables, ...oauthTables, "email_code_signin_session", "identity_verification_session"]
  ],
  [["signinCode"], [...passwordTables, ...passkeyTables, ...oauthTables]],
  [
    ["passkey", "signinCode"],
    [...passwordTables, ...oauthTables]
  ],
  [
    ["password", "passkey"],
    ["email_code_signin_session", ...oauthTables]
  ],
  [
    ["password", "oauth"],
    ["email_code_signin_session", ...passkeyTables]
  ]
])("%j has the tables it needs", (methods, missing) => {
  const expected = everyTable.filter((table) => !missing.includes(table))
  expect(getTables(createOptions(methods)).sort()).toEqual(expected.sort())
})

const passkeyOnlyTables = [
  "passkey_only_update_session",
  "recovery_code",
  "recovery_code_generation_session",
  "account_recovery_session"
]

test("ordinary passkeys have no tables for passkey-only accounts", () => {
  expect(getTables(createOptions(undefined, { passkeyOnly: false })).sort()).toEqual(
    everyTable.filter((table) => !passkeyOnlyTables.includes(table)).sort()
  )
})

test("the rate limit table is only there when limits are in the database", () => {
  const tables = getTables(createOptions(undefined, { rateLimitsInDatabase: false }))
  expect(tables).toHaveLength(22)
  expect(tables).not.toContain("rate_limit")
})

test.each<Dialect>(["sqlite", "postgresql"])(
  "nothing about OAuth is in the %s schema without it",
  (dialect) => {
    const options = createOptions(["password", "passkey", "signinCode"], { dialect })
    expect(generateSQL(options)).not.toMatch(/oauth|UNIQUE INDEX/i)
    expect(generateDrizzleSchema(options)).not.toMatch(/oauth|uniqueIndex/i)
  }
)

test("an app without emails has no tables for them", () => {
  const options = createOptions(["passkey", "oauth"], { emailAddress: false })

  const missing = [
    ...passwordTables,
    "signup_session",
    "email_code_signin_session",
    "email_address_update_session"
  ]

  expect(getTables(options).sort()).toEqual(
    everyTable.filter((table) => !missing.includes(table)).sort()
  )
})

test("application actions add one table", () => {
  for (const dialect of ["sqlite", "postgresql"] as const) {
    expect(generateSQL(createOptions(undefined, { dialect }))).not.toMatch(/application|operation/i)
  }

  const options = createOptions(undefined, { applicationActions: true })
  expect(getTables(options).sort()).toEqual([...everyTable, "application_action_session"].sort())

  expect(generateSQL(options)).toContain(`CREATE TABLE application_action_session (
    id TEXT NOT NULL PRIMARY KEY,
    auth_session_id TEXT NOT NULL REFERENCES auth_session(id) ON DELETE CASCADE,
    secret_hash BLOB NOT NULL,
    action TEXT NOT NULL,
    operation_id TEXT NOT NULL,
    identity_verified INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
) STRICT;

CREATE INDEX application_action_session_auth_session_id_index ON application_action_session(auth_session_id);
`)

  const passwordOnly = createOptions(["password"], { applicationActions: true })
  expect(getTables(passwordOnly)).toContain("application_action_session")
  expect(getTables(passwordOnly)).not.toContain("identity_verification_session")

  expect(
    generateDrizzleSchema(
      createOptions(undefined, { applicationActions: true, plural: true, camelCase: true })
    )
  ).toContain('applicationActionSessions = sqliteTable("applicationActionSessions"')
})

test("username adds its columns", () => {
  expect(generateSQL(createOptions())).not.toMatch(/username/i)
  const sql = generateSQL(createOptions(undefined, { username: true }))
  expect(sql).toContain("CREATE TABLE username_update_session (")
  expect(sql).toContain("    username TEXT UNIQUE,\n    display_username TEXT,\n")
  expect(sql).toContain("    started_with_username INTEGER NOT NULL DEFAULT 0,\n")

  expect(
    generateDrizzleSchema(createOptions(undefined, { username: true, camelCase: true }))
  ).toContain('displayUsername: text("displayUsername")')
})

test("phone numbers add their tables and columns", () => {
  expect(generateSQL(createOptions())).not.toMatch(/phone/i)
  const both = createOptions(undefined, { phoneNumber: true })
  const phoneNumberTables = ["phone_code_signin_session", "phone_number_update_session"]
  expect(getTables(both).sort()).toEqual([...everyTable, ...phoneNumberTables].sort())
  expect(generateSQL(both)).toContain("    phone_number TEXT UNIQUE,\n")

  const phoneNumberOnly = createOptions(undefined, { emailAddress: false, phoneNumber: true })
  const emailAddressTables = ["email_code_signin_session", "email_address_update_session"]

  expect(getTables(phoneNumberOnly).sort()).toEqual(
    [...everyTable, ...phoneNumberTables]
      .filter((table) => !emailAddressTables.includes(table))
      .sort()
  )
})

test("a code is only optional when there are two kinds", () => {
  const getColumns = (options: Partial<SchemaOptions>) =>
    /CREATE TABLE password_reset_session \([^;]*?\n\)/
      .exec(generateSQL(createOptions(undefined, options)))![0]
      .match(/(email|phone)_code_hash.*/g)

  expect(getColumns({})).toEqual(["email_code_hash BLOB NOT NULL,"])

  expect(getColumns({ emailAddress: false, phoneNumber: true })).toEqual([
    "phone_code_hash BLOB NOT NULL,"
  ])

  expect(getColumns({ phoneNumber: true })).toEqual([
    "email_code_hash BLOB,",
    "phone_code_hash BLOB,"
  ])
})

describe.each<Dialect>(["sqlite", "postgresql"])("codes in the %s schema", (dialect) => {
  const both = createOptions(undefined, { dialect, phoneNumber: true })

  test.each<[keyof SchemaOptions, string[]]>([
    ["signinEmailCode", ["email_code_signin_session"]],
    ["signinPhoneCode", ["phone_code_signin_session"]],
    ["passwordResetEmailCode", []],
    ["passwordResetPhoneCode", []]
  ])("without %s only leave out what it needs", (sender, missing) => {
    const without = { ...both, [sender]: false }
    expect(getTables(without)).toEqual(getTables(both).filter((name) => !missing.includes(name)))

    const getColumns = (options: SchemaOptions, table: string) =>
      new RegExp(`CREATE TABLE "?${table}"? [^;]*`)
        .exec(generateSQL(options))![0]
        .match(/\b(email|phone)_code_\w+/g)

    expect(getColumns(without, "password_reset_session")).toEqual([
      ...(sender === "passwordResetEmailCode" ? [] : ["email_code_hash", "email_code_salt"]),
      ...(sender === "passwordResetPhoneCode" ? [] : ["phone_code_hash", "phone_code_salt"])
    ])

    for (const table of ["user", "signup_session", "identity_verification_session"]) {
      expect(getColumns(without, table)).toEqual(getColumns(both, table))
    }

    for (const name of [...missing, ...missing.map((table) => `${table}_user_id_index`)]) {
      expect(generateSQL(both)).toContain(name)
      expect(generateSQL(without)).not.toContain(name)
      expect(generateDrizzleSchema(without)).not.toContain(name)
    }
  })

  test("to confirm it's you are only stored for what the app has", () => {
    const getCodes = (options: Partial<SchemaOptions>) =>
      /CREATE TABLE "?identity_verification_session"? [^;]*/
        .exec(generateSQL(createOptions(["oauth"], { dialect, ...options })))![0]
        .match(/\b(email|phone)_code_hash/g) ?? []

    expect(getCodes({})).toEqual(["email_code_hash"])
    expect(getCodes({ emailAddress: false })).toEqual([])
    expect(getCodes({ emailAddress: false, phoneNumber: true })).toEqual(["phone_code_hash"])
    expect(getCodes({ phoneNumber: true })).toEqual(["email_code_hash", "phone_code_hash"])
  })
})

test("a user's email address is unique, but can be missing", () => {
  expect(generateSQL(createOptions())).toContain("    email_address TEXT UNIQUE,\n")
  expect(generateDrizzleSchema(createOptions())).toContain('text("email_address").unique(),')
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
      twoFactorEmailCode: true,
      twoFactorPhoneCode: true,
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
        const { name, columns, indexes, foreignKeys } = is(table, PgTable)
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
              column.getSQLType().toUpperCase(),
              column.notNull && "NOT NULL",
              column.primary && "PRIMARY KEY",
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
              return `${config.name} ${columns.join(", ")}${config.unique ? " UNIQUE" : ""}`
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
          ...sql.matchAll(new RegExp(`CREATE (UNIQUE )?INDEX (\\w+) ON ${name}\\((.*)\\)`, "g"))
        ]
          .map(([, unique, index, columns]) => `${index} ${columns}${unique ? " UNIQUE" : ""}`)
          .sort()
      }
    })

    expect(statements.sort(byName)).toEqual(expected.sort(byName))
  })
})

describe.each<Dialect>(["sqlite", "postgresql"])("passkeys in the %s schema", (dialect) => {
  test("add everything about passkey-only accounts and recovery codes when they are on", () => {
    const options = createOptions(["passkey", "signinCode"], { dialect })
    expect(generateSQL(options).replaceAll('"', "")).toMatch(/ passkey_only \w+ NOT NULL DEFAULT 0/)
    expect(generateDrizzleSchema(options)).toContain('integer("passkey_only").notNull().default(0)')

    const withoutPasskeyOnly = { ...options, passkeyOnly: false }
    expect(generateSQL(withoutPasskeyOnly)).not.toMatch(/passkey_only|recovery/)
    expect(generateDrizzleSchema(withoutPasskeyOnly)).not.toMatch(/passkey_?only|recovery/i)
    expect(getTables(withoutPasskeyOnly)).toContain("passkey_deletion_session")
  })

  test("leave nothing behind in an app that never had them", () => {
    const options = createOptions(["password", "signinCode", "oauth"], {
      dialect,
      username: true,
      phoneNumber: true
    })

    // The challenge is on every identity check.
    const withoutChallenge = (schema: string) =>
      schema
        .replace(/.*passkey_verification_challenge.*/gi, "")
        .replace(/.*passkeyVerificationChallenge.*/g, "")

    expect(withoutChallenge(generateSQL(options))).not.toMatch(/passkey|recovery/i)
    expect(withoutChallenge(generateDrizzleSchema(options))).not.toMatch(/passkey|recovery/i)
    expect(getTables(options)).toContain("username_update_session")
  })
})

describe.each<Dialect>(["sqlite", "postgresql"])(
  "the codes of two-step verification in the %s schema",
  (dialect) => {
    test.each<[string, Partial<SchemaOptions>, string[]]>([
      ["an app", { twoFactorTOTP: true }, []],
      ["emails", { twoFactorEmailCode: true }, ["email_code_hash", "email_code_salt"]],
      [
        "texts",
        { twoFactorPhoneCode: true },
        ["phone_code_hash", "phone_code_salt", "phone_code_created_at"]
      ]
    ])("only has the columns for %s", (_, method, expected) => {
      const options = createOptions(["password"], {
        dialect,
        phoneNumber: true,
        twoFactor: true,
        ...method
      })

      const sql = generateSQL(options).replaceAll('"', "")
      const drizzle = generateDrizzleSchema(options)

      for (const table of ["two_factor_verification_session", "two_factor_registration_session"]) {
        const [definition] = new RegExp(`CREATE TABLE ${table} [^;]*`).exec(sql)!
        const [schema] = new RegExp(`"${table}", {[^]*?\\n}`).exec(drizzle)!

        for (const source of [definition, schema]) {
          expect(source.match(/\b(email|phone)_code_\w+/g) ?? []).toEqual(expected)
        }
      }
    })
  }
)

describe.each<Dialect>(["sqlite", "postgresql"])(
  "two-step verification in the %s schema",
  (dialect) => {
    const methods: AuthMethod[] = ["password", "passkey", "signinCode"]
    const recoveryCodeTables = ["recovery_code", "recovery_code_generation_session"]
    const passkeyOnlyAccountTables = ["passkey_only_update_session", "account_recovery_session"]

    const twoFactorTables = [
      "two_factor_verification_session",
      "two_factor_registration_session",
      "two_factor_deletion_session"
    ]

    const conditionalTables = [
      ...recoveryCodeTables,
      ...passkeyOnlyAccountTables,
      ...twoFactorTables,
      "totp_credential",
      "identity_verification_session"
    ]

    test.each<[string, AuthMethod[], Partial<SchemaOptions>, string[]]>([
      ["neither", ["password"], {}, []],
      ["passkeys", methods, {}, ["identity_verification_session"]],
      [
        "passkey-only accounts",
        methods,
        { passkeyOnly: true },
        [...recoveryCodeTables, ...passkeyOnlyAccountTables, "identity_verification_session"]
      ],
      [
        "email and text codes",
        ["password"],
        { twoFactor: true },
        [...recoveryCodeTables, ...twoFactorTables, "identity_verification_session"]
      ],
      [
        "authenticator apps",
        ["password"],
        { twoFactor: true, twoFactorTOTP: true },
        [
          ...recoveryCodeTables,
          ...twoFactorTables,
          "totp_credential",
          "identity_verification_session"
        ]
      ],
      [
        "authenticator apps and passkeys",
        methods,
        { twoFactor: true, twoFactorTOTP: true },
        [
          ...recoveryCodeTables,
          ...twoFactorTables,
          "totp_credential",
          "identity_verification_session"
        ]
      ],
      [
        "everything",
        methods,
        { passkeyOnly: true, twoFactor: true, twoFactorTOTP: true },
        conditionalTables
      ]
    ])("%s", (_, authMethods, features, expected) => {
      const options = createOptions(authMethods, { dialect, passkeyOnly: false, ...features })

      expect(
        getTables(options)
          .filter((table) => conditionalTables.includes(table))
          .sort()
      ).toEqual([...expected].sort())

      const columns = {
        two_factor_method: options.twoFactor,
        two_factor_verified: options.twoFactor,
        user_password_verified: options.twoFactor,
        encrypted_totp_key: options.twoFactorTOTP,
        passkey_only: options.passkeyOnly
      }

      for (const [column, needed] of Object.entries(columns)) {
        const pattern = new RegExp(`\\b${column}\\b`)
        expect(pattern.test(generateSQL(options)), column).toBe(needed)
        expect(pattern.test(generateDrizzleSchema(options)), column).toBe(needed)
      }

      if (!options.twoFactor) {
        expect(generateSQL(options)).not.toMatch(/two_factor|totp|user_password_verified/i)
      }
    })
  }
)
