import { afterEach, describe, expect, test } from "vitest"
import { type DatabaseAdapter, inserted, parent } from "../src/adapters"
import type { IdOption } from "../src/ids"
import { createTestApp, getUserId, signInWithOAuth, type TestApp } from "./helpers/app"
import { createD1Database } from "./helpers/d1"
import {
  type CreateTestDatabase,
  createDrizzleD1Database,
  createDrizzleNodeSQLiteDatabase,
  createDrizzleSQLiteProxyDatabase,
  createDrizzleStableSQLiteProxyDatabase,
  createSQLiteDatabase,
  type SchemaConfig,
  type TestDatabase
} from "./helpers/databases"

// A step finds the record that the one before it inserted by its primary key, whatever other columns an
// app adds to the tables.

const databases: Record<string, CreateTestDatabase> = {
  "node:sqlite": createSQLiteDatabase,
  "local D1": createD1Database,
  "Drizzle 1.0 on node:sqlite": createDrizzleNodeSQLiteDatabase,
  "Drizzle 1.0 on the SQLite proxy": createDrizzleSQLiteProxyDatabase,
  "Drizzle 0.45 on the SQLite proxy": createDrizzleStableSQLiteProxyDatabase,
  "Drizzle on D1": createDrizzleD1Database
}

const ids: Record<string, IdOption> = {
  "integer IDs": "integer",
  "integer IDs only for users": { user: "integer" },
  "integer IDs for users and accounts": { user: "integer", oauthAccount: "integer" },
  "integer IDs for users, UUIDs for others": { user: "integer", default: "uuid" }
}

const columnNames = [[], ["rowId"], ["_rowid_"], ["oid"], ["rowid", "_ROWID_", "OID"]]
const tables = ["user", "oauth_account", "session"]

let app: TestApp | null = null
let database: TestDatabase | null = null

afterEach(async () => {
  await (app?.database ?? database)?.close()
  app = null
  database = null
})

// SQLite only accepts these names in a new table.
async function addColumns({ query }: TestDatabase, names: string[], { plural }: SchemaConfig) {
  if (names.length < 1) {
    return
  }

  for (const table of tables) {
    const stored = plural === true ? `${table}s` : table

    // In capitals, because these aren't names to convert.
    const created = await query(
      `SELECT sql FROM SQLITE_SCHEMA WHERE lower(replace(TBL_NAME, '_', '')) = '${stored.replace("_", "")}' AND sql IS NOT NULL ORDER BY type DESC`
    )

    expect(created[0]!.sql).toMatch(/^CREATE TABLE/)
    await query(`DROP TABLE ${table}`)
    const columns = names.map((name) => `"${name}" INTEGER`).join(", ")

    for (const [index, { sql }] of created.entries()) {
      await query(index === 0 ? (sql as string).replace("(", `(${columns}, `) : (sql as string))
    }
  }
}

describe.each(Object.entries(databases))("on %s", (name, createDatabase) => {
  // Drizzle on node:sqlite can't return a last ID that is too large for a number.
  const lastId = name === "Drizzle 1.0 on node:sqlite" ? 50n : 2n ** 53n

  const cases = Object.entries(ids).flatMap(([strategy, id]) =>
    columnNames.map((columns) => ({ strategy, id, columns }))
  )

  test.each([
    ...cases.map((item) => ({ ...item, names: {} })),
    {
      strategy: "integer IDs",
      id: "integer" as const,
      columns: ["rowId"],
      names: { plural: true }
    },
    {
      strategy: "integer IDs only for users",
      id: { user: "integer" as const },
      columns: ["rowId"],
      names: { camelCase: true }
    }
  ])(
    "a sign-up belongs to the new user, with $strategy, columns $columns and names $names",
    async ({ id, columns, names }) => {
      app = await createTestApp({
        methods: ["oauth"],
        emailAddress: false,
        rateLimit: false,
        id,
        createDatabase: async (config) => {
          const named = { ...config, ...names }
          const opened = await createDatabase(named)
          await addColumns(opened, columns, named)
          return opened
        }
      })

      const { query } = app.database
      const keys = columns.map((column) => `"${column}", `).join("")

      // Earlier records, with every number that the next ones could have.
      const numbers = (next: bigint) => columns.map(() => `${next}, `).join("")

      for (const index of [0n, 1n]) {
        const userId = lastId - 1n + index
        const next = userId + 2n

        await query(
          `INSERT INTO user (${keys}id, created_at, updated_at) VALUES (${numbers(next)}${userId}, 0, 0)`
        )

        for (const rowid of ["1", "2", "3", "4"].map((value) => BigInt(value) + index * 4n)) {
          await query(
            `INSERT INTO oauth_account (${keys}id, user_id, provider, provider_user_id, label, access_token, created_at, updated_at) VALUES (${numbers(rowid + 8n)}${rowid}, ${userId}, 'earlier', '${rowid}', 'a', 'a', 0, 0)`
          )

          await query(
            `INSERT INTO session (${keys}id, user_id, secret_hash, created_at, updated_at, expires_at) VALUES (${numbers(rowid + 8n)}${rowid}, ${userId}, X'0${rowid}', 0, 0, 0)`
          )
        }
      }

      const readOwners = async (condition: string) => {
        const [accounts, sessions] = [
          await query(
            `SELECT CAST(user_id AS TEXT) AS owner FROM oauth_account WHERE provider ${condition} 'earlier' ORDER BY created_at, provider_user_id`
          ),
          await query(
            `SELECT CAST(user_id AS TEXT) AS owner FROM session WHERE expires_at ${condition} 0 ORDER BY user_id, id`
          )
        ]

        return [accounts, sessions].map((rows) => rows.map(({ owner }) => owner))
      }

      const earlier = await readOwners("=")
      const userIds: string[] = []

      for (const providerUserId of ["1", "2"]) {
        const browser = app.openBrowser()

        const result = await signInWithOAuth(app, browser, {
          id: providerUserId,
          emailAddress: null
        })

        expect(result).toBe("ok")
        const userId = await getUserId(app, browser)
        userIds.push(userId)

        expect(await app.auth.getUserOAuthAccounts(userId)).toMatchObject([
          { userId, providerUserId }
        ])

        expect(await app.auth.getUserSessions(userId)).toHaveLength(1)

        // The same account finds the same user again.
        const other = app.openBrowser()

        expect(await signInWithOAuth(app, other, { id: providerUserId, emailAddress: null })).toBe(
          "ok"
        )

        expect(await getUserId(app, other)).toBe(userId)
      }

      expect(userIds).toEqual([String(lastId + 1n), String(lastId + 2n)])
      expect(await app.database.count("user")).toBe(4)
      expect(await readOwners("=")).toEqual(earlier)

      expect((await readOwners("<>")).map((owners) => owners.toSorted())).toEqual([
        userIds,
        userIds.flatMap((userId) => [userId, userId])
      ])
    }
  )

  const times = { createdAt: new Date(1), updatedAt: new Date(1) }

  const schema: SchemaConfig = {
    authMethods: { password: false, passkey: false, signinCode: false, oauth: true },
    passkeyOnly: false,
    twoFactor: false,
    twoFactorTOTP: false,
    emailAddress: false,
    phoneNumber: false,
    username: false,
    ipCountry: false,
    rateLimitsInDatabase: false
  }

  async function open(id: IdOption, columns: string[]): Promise<DatabaseAdapter> {
    const config = { ...schema, id }
    database = await createDatabase(config)
    await addColumns(database, columns, config)
    return database.database
  }

  const account = {
    provider: "acme",
    providerUserId: "1",
    label: "a",
    accessToken: "a",
    ...times
  }

  test.each(columnNames)(
    "a user that isn't inserted undoes everything, with columns %j",
    async (...columns) => {
      const adapter = await open("integer", columns)
      const keys = columns.map((column) => `"${column}", `).join("")

      for (const userId of [1, 2, 3]) {
        await database!.query(
          `INSERT INTO user (${keys}id, created_at, updated_at) VALUES (${columns.map(() => "3, ").join("")}${userId}, 0, 0)`
        )
      }

      await expect(
        adapter.transaction([
          { insert: "user", from: { table: "user", where: { id: "99" } }, values: times },
          { insert: "oauthAccount", values: { ...account, userId: inserted("user", "id") } }
        ])
      ).rejects.toThrow()

      await expect(
        adapter.transaction([
          { insert: "user", values: times },
          { insert: "oauthAccount", values: { ...account, userId: inserted("user", "id") } },
          // Another account isn't the one right before it.
          {
            insert: "session",
            values: {
              ...times,
              userId: inserted("oauthAccount", "userId", { providerUserId: "2" }),
              secretHash: new Uint8Array(1),
              expiresAt: new Date(1)
            }
          }
        ])
      ).rejects.toThrow()

      expect(await database!.count("user")).toBe(3)
      expect(await database!.count("oauth_account")).toBe(0)
      expect(await database!.count("session")).toBe(0)
    }
  )

  test.each(columnNames)(
    "finds a text ID from a value or the parent, with columns %j",
    async (...columns) => {
      const adapter = await open({ default: () => "unused" }, columns)
      const expiresAt = new Date(1)

      await adapter.insert("verification", {
        values: { id: "source", action: "signup", targetId: "second", ...times, expiresAt }
      })

      for (const [index, id] of ["first", parent("targetId")].entries()) {
        await adapter.transaction([
          {
            insert: "user",
            from: { table: "verification", where: { id: "source", action: "signup" } },
            values: { id, ...times }
          },
          {
            insert: "oauthAccount",
            values: {
              ...account,
              id: `account${index}`,
              providerUserId: String(index),
              userId: inserted("user", "id")
            }
          }
        ])
      }

      expect(
        await adapter.findMany("oauthAccount", {
          where: {},
          select: ["userId"],
          orderBy: [["id", "asc"]]
        })
      ).toEqual([{ userId: "first" }, { userId: "second" }])
    }
  )

  test("refuses an ID that only the step before could read", async () => {
    const adapter = await open({ user: "integer" }, [])

    await expect(
      adapter.transaction([
        { insert: "user", values: times },
        {
          insert: "oauthAccount",
          values: { ...account, id: inserted("user", "id"), userId: inserted("user", "id") }
        },
        {
          insert: "session",
          values: {
            id: "session",
            ...times,
            userId: inserted("oauthAccount", "userId"),
            secretHash: new Uint8Array(1),
            expiresAt: new Date(1)
          }
        }
      ])
    ).rejects.toThrow("has it as the ID")

    expect(await database!.count("user")).toBe(0)
  })
})
