import { createRequire } from "node:module"
import { DatabaseSync } from "node:sqlite"
import { describe, expect, test } from "vitest"
import { sqlAdapter } from "../src/adapters/sql"
import type { Dialect } from "../src/database_names"
import type { SQLStatement } from "../src/database_statements"
import {
  createTestApp,
  getUserId,
  openCallback,
  signInWithOAuth,
  startOAuthSignin,
  type TestApp
} from "./helpers/app"
import { type D1Database, keepStatements, openD1 } from "./helpers/d1"
import { createSchemaSQL, createTestDatabase, toSQLDate } from "./helpers/databases"
import { openPostgres } from "./helpers/postgres"

// A user that a provider sends without an email address, with an ID that the database makes. Nothing
// but the statement before it knows that ID, so this runs the library's own SQL on real databases.
//
// It uses a local Cloudflare D1. To use a hosted one, see "Testing generated IDs on a hosted D1" in
// CONTRIBUTING.md.

interface Engine {
  dialect: Dialect
  run(statements: SQLStatement[]): Promise<unknown[][][]>
  query(statement: string): Promise<Record<string, unknown>[]>
  close(): Promise<void>
  // Which server ran the last transaction, and what each statement cost. Only Cloudflare D1 says that.
  getMeta?: () => unknown[]
}

const { AUTH_D1_CONFIG: hostedConfig, AUTH_D1_WRANGLER: wrangler } = process.env

function createD1Engine(database: D1Database, close: () => Promise<void>): Engine {
  const d1 = keepStatements(database)
  let meta: unknown[] = []

  return {
    dialect: "sqlite",
    async run(statements) {
      const results = await d1.batch<Record<string, unknown>>(
        statements.map(({ statement, params }) => d1.prepare(statement).bind(...params))
      )

      expect(results).toHaveLength(statements.length)

      if (statements.length > 1) {
        meta = results.map((result) => result.meta)
      }

      return results.map((result) => result.results.map((row) => Object.values(row)))
    },
    query: async (statement) =>
      (await d1.prepare(statement).bind().all<Record<string, unknown>>()).results,
    close,
    getMeta: () => meta
  }
}

async function openHostedD1(): Promise<Engine> {
  const { getPlatformProxy } = createRequire(import.meta.url)(wrangler ?? "wrangler")

  const { env, dispose } = await getPlatformProxy({
    configPath: hostedConfig,
    remoteBindings: true,
    persist: false
  })

  const engine = createD1Engine(env.DB, async () => {
    // Only what this created, because it stops below when there was anything else.
    for (const { name } of (await getTables()).toReversed()) {
      await engine.query(`DROP TABLE "${String(name)}"`)
    }

    await dispose()
  })

  const getTables = () =>
    engine.query(
      "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY rowid"
    )

  if ((await getTables()).length > 0) {
    await dispose()
    throw new Error("The hosted database has to be empty.")
  }

  return engine
}

const engines: Record<string, () => Promise<Engine>> = {
  ...(hostedConfig === undefined
    ? {
        "a local Cloudflare D1": async () => {
          const { databases, close } = await openD1(1)
          return createD1Engine(databases[0]!, close)
        }
      }
    : { "a hosted Cloudflare D1": openHostedD1 }),
  SQLite: async () => {
    const client = new DatabaseSync(":memory:")

    return {
      dialect: "sqlite",
      async run(statements) {
        client.exec("BEGIN")

        try {
          const results = statements.map(({ statement, params }) => {
            const prepared = client.prepare(statement)
            prepared.setReturnArrays(true)
            return prepared.all(...(params as string[])) as unknown as unknown[][]
          })

          client.exec("COMMIT")
          return results
        } catch (error) {
          client.exec("ROLLBACK")
          throw error
        }
      },
      query: async (statement) => client.prepare(statement).all(),
      close: async () => client.close()
    }
  },
  Postgres: async () => {
    const { client, close } = await openPostgres()

    return {
      dialect: "postgresql",
      run: (statements) =>
        client.transaction(async (transaction) => {
          const results: unknown[][][] = []

          for (const { statement, params } of statements) {
            const { rows } = await transaction.query<unknown[]>(statement, params, {
              rowMode: "array"
            })

            results.push(rows)
          }

          return results
        }),
      query: async (statement) => (await client.query<Record<string, unknown>>(statement)).rows,
      close
    }
  }
}

// On Postgres, a step that the next one reads always returns a row.
const getInsertedRows = (rows: unknown[][]) => rows.filter(([id]) => id !== null)

const lastSafeInteger = 9007199254740992n

type Intercept = (
  statements: SQLStatement[],
  run: Engine["run"]
) => Promise<unknown[][][]> | unknown[][][]

describe.each(Object.entries(engines))("on %s", (_, open) => {
  let engine: Engine
  let transactions: SQLStatement[][] = []
  let intercept: Intercept | null = null

  const isSignup = ([first]: SQLStatement[]) => /INSERT INTO "?user"? \(/.test(first!.statement)

  async function createApp(): Promise<TestApp> {
    transactions = []
    intercept = null

    return await createTestApp({
      methods: ["oauth"],
      emailAddress: false,
      rateLimit: false,
      id: "integer",
      async createDatabase(config) {
        engine = await open()
        const { dialect } = engine

        for (const statement of createSchemaSQL(config, dialect).split(";\n")) {
          if (statement.trim() !== "") {
            await engine.query(statement)
          }
        }

        // The next IDs are too large for a number, and a different one in every table.
        if (dialect === "postgresql") {
          for (const [index, table] of ["user", "oauth_account", "session"].entries()) {
            await engine.query(
              `ALTER TABLE "${table}" ALTER COLUMN id RESTART WITH ${lastSafeInteger + BigInt(index * 1000) + 1n}`
            )
          }
        } else {
          const [user, account, session] = [0n, 1000n, 2000n].map((offset) =>
            String(lastSafeInteger + offset)
          )

          await engine.query(
            `INSERT INTO "user" (id, created_at, updated_at) VALUES (${user}, 0, 0)`
          )

          await engine.query(
            `INSERT INTO oauth_account (id, user_id, provider, provider_user_id, label, access_token, created_at, updated_at) VALUES (${account}, ${user}, 'a', 'a', 'a', 'a', 0, 0)`
          )

          await engine.query(
            `INSERT INTO session (id, user_id, secret_hash, created_at, updated_at, expires_at) VALUES (${session}, ${user}, X'00', 0, 0, 0)`
          )

          await engine.query(`DELETE FROM "user"`)
        }

        return createTestDatabase(
          dialect,
          config,
          sqlAdapter(
            {
              query: async (statement, params) => (await engine.run([{ statement, params }]))[0]!,
              async transaction(statements) {
                if (!isSignup(statements)) {
                  return await engine.run(statements)
                }

                transactions.push(statements)
                return await (intercept ?? ((list, run) => run(list)))(statements, engine.run)
              }
            },
            { dialect, id: config.id }
          ),
          engine.query,
          engine.close
        )
      }
    })
  }

  const signUp = async (app: TestApp, id: string) => {
    const browser = app.openBrowser()
    const result = await signInWithOAuth(app, browser, { id, emailAddress: null })
    return { browser, result }
  }

  // Everything that a sign-up writes, as text so no ID is rounded.
  async function readState() {
    const read = (table: string, columns: string) =>
      engine.query(`SELECT CAST(id AS TEXT) AS id, ${columns} FROM ${table} ORDER BY id`)

    const userId = "CAST(user_id AS TEXT) AS user_id"

    return {
      users: await read('"user"', "created_at"),
      accounts: await read("oauth_account", `${userId}, provider, provider_user_id`),
      sessions: await read("session", userId),
      verifications: await read("verification", "action")
    }
  }

  // The users of the sessions and accounts are the ones that signed up with them.
  async function expectOwners(
    app: TestApp,
    signups: Awaited<ReturnType<typeof signUp>>[],
    ids: string[]
  ) {
    const userIds = await Promise.all(signups.map(({ browser }) => getUserId(app, browser)))
    expect(new Set(userIds).size).toBe(ids.length)

    for (const [index, userId] of userIds.entries()) {
      expect(BigInt(userId)).toBeGreaterThan(lastSafeInteger)

      expect(await app.auth.getUserOAuthAccounts(userId)).toMatchObject([
        { userId, providerUserId: ids[index] }
      ])

      expect(await app.auth.getUserSessions(userId)).toHaveLength(1)
    }
  }

  test("one transaction with four statements creates the user, account and session", async () => {
    const app = await createApp()
    const signup = await signUp(app, "1")
    expect(signup.result).toBe("ok")
    const meta = engine.getMeta?.()
    await expectOwners(app, [signup], ["1"])
    const [user] = (await readState()).users
    expect(user!.id).toBe("9007199254740993")
    expect(await app.database.count("verification")).toBe(0)
    expect(transactions).toHaveLength(1)

    if (meta !== undefined) {
      expect(meta).toHaveLength(4)
    }

    // Changing one of them means that the hosted database has to be tested again.
    if (hostedConfig === undefined) {
      expect(transactions[0]!.map(({ statement }) => statement)).toMatchSnapshot()
    } else {
      console.info(JSON.stringify(meta, null, 2))
    }

    await app.database.close()
  })

  // Another insert came right before it on the same connection, and its result is still there.
  const createPreviousInsert = () => {
    const time = toSQLDate(engine.dialect, 0)
    const statement = `INSERT INTO "user" (created_at, updated_at) VALUES (${time}, ${time})`
    return { statement, params: [] }
  }

  test.each([
    ["cancelled", "DELETE FROM verification"],
    ["expired", "UPDATE verification SET expires_at = created_at"],
    ["for another provider", "UPDATE verification SET identifier = 'other'"],
    ["for something else", "UPDATE verification SET action = 'oauth_account_connection'"],
    ["replaced by one with another secret", "UPDATE verification SET secret_hash = X'00'"]
  ])("a sign-in that is %s changes nothing", async (_, change) => {
    const app = await createApp()
    let expected

    intercept = async (statements, run) => {
      await engine.query(
        engine.dialect === "postgresql" ? change.replace("X'00'", "'\\x00'") : change
      )

      const [, ...results] = await run([createPreviousInsert(), ...statements])
      expect(results.map(getInsertedRows)).toEqual([[], [], [], []])
      expected = await readState()
      return results
    }

    const { result, browser } = await signUp(app, "1")
    expect(result).not.toBe("ok")

    expect([...browser.cookies.keys()].filter((name) => name.endsWith("-session_token"))).toEqual(
      []
    )

    expect(expected).toMatchObject({ users: [{ created_at: expect.anything() }], accounts: [] })
    expect((await readState()).sessions).toEqual([])
    await app.database.close()
  })

  test("a user that isn't inserted undoes everything, and never uses the one before", async () => {
    const app = await createApp()
    let before = {}

    intercept = async ([user, ...others], run) => {
      before = await readState()

      const skipped = {
        ...user!,
        statement: user!.statement.replace(" WHERE ", " WHERE 1 = 0 AND ")
      }

      return await run([createPreviousInsert(), skipped, ...others])
    }

    expect((await signUp(app, "1")).result).not.toBe("ok")
    expect(await readState()).toMatchObject({ ...before, verifications: [] })

    intercept = null
    const signup = await signUp(app, "1")
    expect(signup.result).toBe("ok")
    await expectOwners(app, [signup], ["1"])
    await app.database.close()
  })

  test("an account that is already there undoes everything", async () => {
    const app = await createApp()
    const first = await signUp(app, "1")
    const before = await readState()

    // The other sign-in connected it after this one looked for it.
    const second = await (async () => {
      const hidden = await engine.query("SELECT 1 AS found FROM oauth_account")
      expect(hidden).toHaveLength(1)
      await engine.query("UPDATE oauth_account SET provider_user_id = 'hidden'")

      intercept = async (statements, run) => {
        await engine.query("UPDATE oauth_account SET provider_user_id = '1'")
        return await run([createPreviousInsert(), ...statements])
      }

      return await signUp(app, "1")
    })()

    expect(second.result).not.toBe("ok")
    expect(await readState()).toEqual({ ...before, verifications: [] })
    await expectOwners(app, [first], ["1"])

    // Trying again finds it.
    intercept = null
    const third = await signUp(app, "1")
    expect(third.result).toBe("ok")
    expect(await getUserId(app, third.browser)).toBe(await getUserId(app, first.browser))
    await app.database.close()
  })

  test.each(["oauth_account", "session", "verification"])(
    "a trigger that refuses the write to %s undoes everything",
    async (table) => {
      const app = await createApp()
      const operation = table === "verification" ? "DELETE" : "INSERT"
      let before

      intercept = async (statements, run) => {
        before = await readState()

        if (engine.dialect === "sqlite") {
          await engine.query(
            `CREATE TRIGGER refuse BEFORE ${operation} ON ${table} BEGIN SELECT RAISE(ABORT, 'refused'); END`
          )
        } else {
          await engine.query(
            "CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused'; END $$"
          )

          await engine.query(
            `CREATE TRIGGER refuse BEFORE ${operation} ON ${table} FOR EACH ROW EXECUTE FUNCTION refuse()`
          )
        }

        try {
          await run(statements)
        } catch (error) {
          expect(String(error)).toContain("refused")
          expect(await readState()).toEqual(before)
          throw error
        } finally {
          await engine.query(
            engine.dialect === "sqlite" ? "DROP TRIGGER refuse" : `DROP TRIGGER refuse ON ${table}`
          )
        }

        throw new Error("the trigger didn't run")
      }

      expect((await signUp(app, "1")).result).not.toBe("ok")
      expect(before).toMatchObject({ users: [], verifications: [{ action: "oauth_signin" }] })
      expect((await readState()).users).toEqual([])
      await app.database.close()
    }
  )

  test("a trigger that inserts more rows doesn't change who the account belongs to", async () => {
    const app = await createApp()

    if (engine.dialect === "sqlite") {
      await engine.query("CREATE TABLE log (id INTEGER PRIMARY KEY, text TEXT)")

      for (const table of ['"user"', "oauth_account", "session"]) {
        await engine.query(
          `CREATE TRIGGER log_${table.replaceAll('"', "")} AFTER INSERT ON ${table} BEGIN INSERT INTO log (text) VALUES ('a'), ('b'); END`
        )
      }
    }

    const signup = await signUp(app, "1")
    expect(signup.result).toBe("ok")
    await expectOwners(app, [signup], ["1"])
    await app.database.close()
  })

  test("only one of several requests finishes the same sign-in", async () => {
    const app = await createApp()

    intercept = async (statements, run) => {
      const results = await Promise.allSettled(Array.from({ length: 6 }, () => run(statements)))

      const finished = results.flatMap((result) =>
        result.status === "fulfilled" && getInsertedRows(result.value[0]!).length > 0
          ? [result.value]
          : []
      )

      expect(results.filter(({ status }) => status === "rejected")).toEqual([])
      expect(finished).toHaveLength(1)

      expect(finished[0]!.slice(0, 3).map((rows) => getInsertedRows(rows).length)).toEqual([
        1, 1, 1
      ])

      return finished[0]!
    }

    const signup = await signUp(app, "1")
    expect(signup.result).toBe("ok")
    await expectOwners(app, [signup], ["1"])
    expect((await readState()).users).toHaveLength(1)
    await app.database.close()
  })

  test("several people sign up at once", async () => {
    const app = await createApp()
    const ids = Array.from({ length: 10 }, (_, index) => String(index))
    const browsers = ids.map(() => app.openBrowser())
    const urls: string[] = []

    for (const browser of browsers) {
      urls.push(await startOAuthSignin(browser))
    }

    const results = await Promise.all(
      browsers.map((browser, index) =>
        openCallback(
          browser,
          app.provider.authorize(urls[index]!, { id: ids[index]!, emailAddress: null })
        )
      )
    )

    expect(results).toEqual(ids.map(() => "ok"))

    await expectOwners(
      app,
      browsers.map((browser) => ({ browser, result: "ok" as const })),
      ids
    )

    expect(await app.database.count("verification")).toBe(0)
    await app.database.close()
  })
})
