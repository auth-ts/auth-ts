import { DatabaseSync } from "node:sqlite"
import { eq, sql } from "drizzle-orm"
import { drizzle as drizzleD1 } from "drizzle-orm/d1"
import { drizzle as drizzleNodeSQLite } from "drizzle-orm/node-sqlite"
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { MongoClient } from "mongodb"
import { describe, expect, test, vi } from "vitest"
import { createCollections, MongoDatabase } from "../src/adapters/mongodb"
import { singletonVerificationActions } from "../src/database_adapter"
import { createAuth, createAuthDatabase } from "../src/index"
import type { Dialect } from "../src/database_names"
import { type IdOption, idTables, resolveIds } from "../src/ids"
import { generateDrizzleSchema, generateSQL } from "../src/schema"
import { decodeId, encodeId } from "../src/session_token"
import {
  advanceTime,
  createTestApp,
  expectOk,
  getUserId,
  origin,
  password,
  signUp,
  verifySignupEmailAddress
} from "./helpers/app"
import { openD1 } from "./helpers/d1"
import { createDrizzlePostgresDatabase, createSQLiteDatabase } from "./helpers/databases"
import { DocumentDatabase } from "./helpers/document_database"
import { createOptions } from "./helpers/option_migrations"
import { createProviderServer } from "./helpers/provider"

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const uuid1 = "0190b0f0-0000-7000-8000-000000000001"

describe("the option", () => {
  test("leaves out nothing without it", () => {
    for (const option of [undefined, {}, { default: undefined, user: undefined }]) {
      for (const column of Object.values(resolveIds(option as IdOption))) {
        expect(column.storage).toBe("text")
        expect(column.generate!()).toMatch(/^[a-z0-9]{16}$/)
      }
    }
  })

  test("is for every table or for each of them", () => {
    const ids = resolveIds(
      { default: "uuid", user: "integer", session: (table) => `${table}_1` },
      "postgresql"
    )

    expect(Object.keys(ids)).toEqual(idTables)
    expect(ids.user).toEqual({ storage: "integer", generate: null })
    expect(ids.passkey).toEqual({ storage: "uuid", generate: null })
    expect(ids.session.storage).toBe("text")
    expect(ids.session.generate!()).toBe("session_1")
    expect(resolveIds({ session: "integer" }).user).toBe(resolveIds(undefined).user)
  })

  test("makes UUIDs itself where the database can't", () => {
    for (const dialect of ["sqlite", undefined] as const) {
      const { user } = resolveIds("uuid", dialect)
      expect(user.storage).toBe("text")
      expect(user.generate!()).toMatch(uuid)
    }
  })

  test("takes UUIDs in capitals, and always has them like Postgres does", () => {
    const generate = () => "0190B0F0-0000-7000-8000-00000000000A"

    for (const dialect of ["sqlite", "postgresql"] as const) {
      const { user } = resolveIds({ type: "uuid", generate }, dialect)
      expect(user.storage).toBe(dialect === "sqlite" ? "text" : "uuid")
      expect(user.generate!()).toBe(generate().toLowerCase())
    }
  })

  test.each<[unknown, string]>([
    ["serial", `database.id must be "integer", "uuid", a function`],
    [null, "for 'default'"],
    [{ user: "text" }, "for 'user'"],
    [{ type: "uuid" }, "for 'default'"],
    [{ type: "integer", generate: () => "1" }, "for 'default'"],
    [{ type: "uuid", generate: () => "1", user: "integer" }, "for 'default'"],
    [new Map([["user", "integer"]]), "for 'default'"],
    [
      new (class {
        user = "integer"
      })(),
      "for 'default'"
    ],
    [Object.defineProperty({}, "user", { value: "text" }), "for 'user'"],
    [{ users: "integer" }, "database.id has no table 'users'"],
    [{ rateLimit: "integer" }, "database.id has no table 'rateLimit'"]
  ])("refuses %j", (option, message) => {
    const id = option as IdOption
    expect(() => resolveIds(id)).toThrow(message)
    const driver = { query: async () => [], transaction: async () => [] }
    expect(() => createAuthDatabase({ ...driver, id })).toThrow(message)
    const oauth = { acme: createProviderServer().config }

    expect(() =>
      createAuth({ origin: "https://example.com", database: new DocumentDatabase(id), oauth })
    ).toThrow(message)
  })

  test("reads a UUID strategy once", () => {
    const once = (value: unknown) => {
      let reads = 0
      return { enumerable: true, get: () => (++reads === 1 ? value : undefined) }
    }

    const uuids = () =>
      Object.defineProperties({}, { type: once("uuid"), generate: once(() => uuid1) })

    for (const id of [
      uuids(),
      { user: uuids() },
      Object.defineProperty({}, "user", once(uuids()))
    ]) {
      const { user } = resolveIds(id as IdOption, "postgresql")
      expect([user.storage, user.generate!(), user.generate!()]).toEqual(["uuid", uuid1, uuid1])
    }

    const database = new MongoDatabase(async () => [], {
      id: Object.defineProperty({}, "user", once("uuid"))
    })

    expect(database.id).toEqual({ user: "uuid" })
  })

  test("refuses integers on MongoDB, which has none that count up", async () => {
    const client = new MongoClient("mongodb://127.0.0.1:1")

    for (const id of ["integer", { twoFactor: "integer" }] as const) {
      // @ts-expect-error TypeScript refuses it too
      expect(() => new MongoDatabase(client, { id })).toThrow(/integer/)
      // @ts-expect-error TypeScript refuses it too
      await expect(createCollections(client, { id })).rejects.toThrow(/integer/)
    }

    await client.close()
  })

  test.each<[Dialect, IdOption | undefined]>([
    ["sqlite", undefined],
    ["sqlite", "integer"],
    ["sqlite", { default: "integer", session: "uuid" }],
    ["postgresql", undefined],
    ["postgresql", "integer"],
    ["postgresql", "uuid"]
  ])("the schema imports only what it uses, on %s with %j", (dialect, id) => {
    const schema = generateDrizzleSchema({
      ...createOptions(
        { emailAddress: true, passkey: true, signinCode: true },
        dialect,
        {} as never
      ),
      rateLimitsInDatabase: false,
      ids: resolveIds(id, dialect)
    })

    // Such as with noUnusedLocals.
    for (const [, names] of schema.matchAll(/^import \{ (.*) \} from/gm)) {
      for (const name of names!.split(", ")) {
        expect(schema.split(new RegExp(`(?<![.\\w])${name}[(<\`]`)).length, name).toBeGreaterThan(1)
      }
    }
  })

  test("never makes an ID for a schema", () => {
    const generate = vi.fn(() => "a")

    for (const id of [generate, { type: "uuid", generate }] as const) {
      for (const dialect of ["sqlite", "postgresql"] as const) {
        const options = {
          ...createOptions({ emailAddress: true, passkey: true }, dialect, {} as never),
          ids: resolveIds(id, dialect)
        }

        generateSQL(options)
        generateDrizzleSchema(options)
      }
    }

    expect(generate).not.toHaveBeenCalled()
  })
})

describe("a function", () => {
  test("can return any character that isn't a control character", () => {
    const isAllowed = (char: string) => {
      try {
        return resolveIds(() => `a${char}b`).session.generate!() === `a${char}b`
      } catch {
        return false
      }
    }

    const refused = Array.from({ length: 0x100 }, (_, code) => code).filter(
      (code) => !isAllowed(String.fromCharCode(code))
    )

    const range = (first: number, last: number) =>
      Array.from({ length: last - first + 1 }, (_, index) => first + index)

    expect(refused).toEqual([...range(0, 0x1f), 0x7f, ...range(0x80, 0x9f)])
  })

  test("can't return an ID for a verification that a code could have", () => {
    for (const action of singletonVerificationActions) {
      const ids = resolveIds(() => `abc_${action}`)
      expect(() => ids.verification.generate!()).toThrow("must not return the ID of a code")
      expect(ids.session.generate!()).toBe(`abc_${action}`)
      expect(resolveIds(() => `${action}_abc`).verification.generate!()).toBe(`${action}_abc`)
    }
  })

  test("makes the ID of every new record, also of codes", async () => {
    const made: string[] = []

    const app = await createTestApp({
      phoneNumber: true,
      id: (table) => {
        const id = `${table}_${crypto.randomUUID()}`
        made.push(id)
        return id
      }
    })

    const browser = app.openBrowser()
    await expectOk(browser.run("start_signup", { phoneNumber: "+14155550100" }))

    const read = () =>
      app.database.query("SELECT id, action, code_hash FROM verification ORDER BY action")

    const before = await read()

    expect(before.map(({ action }) => action)).toEqual([
      "phone_number_signup",
      "phone_number_verification_code"
    ])

    expect(made).toEqual(expect.arrayContaining(before.map(({ id }) => id)))
    const first = app.lastCode("sendSignupPhoneNumberVerificationCode")

    // Another code replaces it in the same record.
    advanceTime(5 * 60 * 1000)
    await expectOk(browser.run("send_signup_phone_number_verification_code"))
    const after = await read()
    expect(after.map(({ id }) => id)).toEqual(before.map(({ id }) => id))
    expect(after[1]!.code_hash).not.toEqual(before[1]!.code_hash)
    const verificationCode = app.lastCode("sendSignupPhoneNumberVerificationCode")

    if (first !== verificationCode) {
      expect(
        await browser.run("verify_signup_phone_number_verification_code", {
          verificationCode: first
        })
      ).toBe("incorrect_verification_code")
    }

    await expectOk(
      browser.run("verify_signup_phone_number_verification_code", { verificationCode })
    )
  })

  test.each<[string, unknown]>([
    ["nothing", undefined],
    ["a number", 1],
    ["an empty string", ""],
    ["a promise", Promise.resolve("a")],
    ["a control character", "a\nb"],
    // Not in ASCII, but some programs end a line at one of them.
    ["a control character of Unicode", "a\u0085b"],
    ["half a character", "\ud800"],
    ["too much for a passkey", "é".repeat(33)]
  ])("can't return %s", async (_, id) => {
    const app = await createTestApp({ id: { user: () => id as string } })
    const browser = app.openBrowser()

    expect(await browser.run("start_signup", { emailAddress: "user@example.com" })).toBe(
      "unexpected_error"
    )

    expect(await app.database.count("verification")).toBe(0)
    expect(JSON.stringify(app.logs)).toContain("database.id must return")
  })

  test("must return a UUID for a UUID", async () => {
    const generate = () => "0190b0f0-0000-7000-8000"

    const app = await createTestApp({
      id: { type: "uuid", generate },
      createDatabase: createDrizzlePostgresDatabase
    })

    expect(await app.openBrowser().run("start_signup", { emailAddress: "user@example.com" })).toBe(
      "unexpected_error"
    )

    expect(JSON.stringify(app.logs)).toContain("database.id must return a UUID for 'user'")
  })

  test("makes one ID for each record", async () => {
    const made: string[] = []

    const app = await createTestApp({
      id(table) {
        made.push(table)
        return `${table}-${made.length}`
      }
    })

    const browser = app.openBrowser()
    await signUp(app, browser)
    expect(made.toSorted()).toEqual(["session", "user", "verification"])
    expect(await getUserId(app, browser)).toBe("user-1")
    const [session] = await app.auth.getUserSessions("user-1")
    expect(session!.id).toBe("session-3")
  })

  test("isn't used again when the database asks to try again", async () => {
    const generate = vi.fn((table: string) => `${table}-1`)
    const app = await createTestApp({ id: generate })
    const browser = app.openBrowser()
    await verifySignupEmailAddress(app, browser, "user@example.com")
    generate.mockClear()

    const driver = (app.database.database as unknown as { driver: Record<string, any> }).driver
    const run = driver.transaction
    const attempts: unknown[] = []

    driver.transaction = async (statements: { params: unknown[] }[]) => {
      attempts.push(statements.map(({ params }) => params))

      if (attempts.length === 1) {
        throw Object.assign(new Error("could not serialize access"), { code: "40001" })
      }

      return await run(statements)
    }

    await expectOk(browser.run("set_signup_password", { password }))
    expect(attempts.length).toBeGreaterThan(1)
    expect(attempts[1]).toEqual(attempts[0])
    expect(generate.mock.calls).toEqual([["session"]])
  })

  test("can't replace a record that already has the ID", async () => {
    const app = await createTestApp({ id: { user: () => "same" } })
    await signUp(app, app.openBrowser())
    const browser = app.openBrowser()
    await verifySignupEmailAddress(app, browser, "other@example.com")
    expect(await browser.run("set_signup_password", { password })).not.toBe("ok")
    expect(await app.database.count("user")).toBe(1)
    expect((await app.auth.getUser("same")).emailAddress).toBe("user@example.com")
    expect(await app.auth.getUserSessions("same")).toHaveLength(1)
  })
})

test("cookies keep the default IDs, and encode everything else", () => {
  for (const id of ["1", "9223372036854775807", "ejn3yq6v5bcgxxcu", "user1"]) {
    expect(encodeId(id)).toBe(id)
    expect(decodeId(id)).toBe(id)
  }

  const ids = [
    "0x61",
    "0x",
    "renewed",
    "temporary",
    "A",
    "a.b",
    "a_b",
    'user_é=;, "%',
    crypto.randomUUID(),
    "😀"
  ]

  expect(new Set(ids.map(encodeId)).size).toBe(ids.length)

  for (const id of ids) {
    expect(encodeId(id)).toMatch(/^0x([0-9a-f]{2})+$/)
    expect(decodeId(encodeId(id))).toBe(id)
  }

  // Only the way it's written here. Anything else would let one session have several names.
  for (const text of [
    "",
    "0x",
    "0x6",
    "0x6G",
    "0x4A",
    "0x61",
    "A",
    "a_b",
    "renewed",
    "0xff",
    "0Xff"
  ]) {
    expect(decodeId(text), text).toBeNull()
  }
})

const lastSafeInteger = 9007199254740992n

describe.each([
  { name: "SQLite", createDatabase: createSQLiteDatabase },
  { name: "Postgres", createDatabase: createDrizzlePostgresDatabase }
])("integers on $name", ({ name, createDatabase }) => {
  test("above 2^53 stay exact everywhere", async () => {
    const app = await createTestApp({
      id: "integer",
      createDatabase
    })

    for (const table of ["user", "session", "verification"]) {
      await app.database.query(
        name === "SQLite"
          ? `INSERT INTO sqlite_sequence (name, seq) VALUES ('${table}', ${lastSafeInteger})`
          : `ALTER TABLE ${table} ALTER COLUMN id RESTART WITH ${lastSafeInteger + 1n}`
      )
    }

    const id = "9007199254740993"
    const browser = app.openBrowser()
    expect(await signUp(app, browser)).toBe(id)
    const other = app.openBrowser()
    expect(await signUp(app, other, { emailAddress: "other@example.com" })).toBe("9007199254740994")

    const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
    expect(session).toMatchObject({ id, userId: id })
    expect(await app.auth.getUser(id)).toMatchObject({ id, emailAddress: "user@example.com" })
    expect([...browser.cookies.values()][0]).toMatch(new RegExp(`^${id}\\.`))
    expect(await app.auth.getUserSessions(id)).toMatchObject([{ id }])

    // An app's own table can refer to it.
    const type = name === "SQLite" ? "INTEGER" : "BIGINT"

    await app.database.query(
      `CREATE TABLE note (id INTEGER PRIMARY KEY, user_id ${type} NOT NULL REFERENCES user(id) ON DELETE CASCADE)`
    )

    await app.database.query(`INSERT INTO note VALUES (1, ${id}), (2, 9007199254740994)`)
    await expectOk(browser.run("start_account_deletion"))
    await expectOk(browser.run("verify_account_deletion_user_password", { password }))
    await expectOk(browser.run("confirm_account_deletion"))
    expect(await app.database.query("SELECT id FROM note")).toEqual([{ id: "2" }])
    expect(await getUserId(app, other)).toBe("9007199254740994")
    await app.database.close()
  })
})

test("every kind of character works for several accounts and JWTs", async () => {
  let count = 0

  const app = await createTestApp({
    id: (table) => `${table} é=;,"%/_${(count += 1)}`,
    session: { accountSwitching: true },
    jwt: { key: "a session jwt secret with 32 characters" },
    origin
  })

  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  const first = await app.auth.validateRequestSessionToken(browser.openPage())
  const otherUserId = await signUp(app, browser, { emailAddress: "other@example.com" })
  const second = await app.auth.validateRequestSessionToken(browser.openPage())
  expect(otherUserId).not.toBe(userId)
  expect(second.session.userId).toBe(otherUserId)

  const getAccounts = async () =>
    (await app.auth.getDeviceSessions(browser.openPage())).map(({ id, current }) => [id, current])

  expect(await getAccounts()).toEqual([
    [second.session.id, true],
    [first.session.id, false]
  ])

  await expectOk(browser.run("switch_account", { sessionId: first.session.id }))
  expect(await getUserId(app, browser)).toBe(userId)
  const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
  const jwt = await app.auth.createSessionJWT(session)
  const validated = await app.auth.validateSessionJWT(jwt)
  expect(validated).toMatchObject({ id: first.session.id, userId })

  await expectOk(browser.run("sign_out", { sessionId: second.session.id }))
  expect(await getAccounts()).toEqual([[first.session.id, true]])
  await app.database.close()
})

// The example from "In your own tables" in the docs.
describe("an app's own integer column on SQLite", () => {
  const note = sqliteTable(
    "note",
    { userId: integer("user_id").notNull(), body: text("body").notNull() },
    (table) => [index("note_user_id_idx").on(table.userId)]
  )

  const statements = [
    "CREATE TABLE note (user_id INTEGER NOT NULL, body TEXT NOT NULL)",
    "CREATE INDEX note_user_id_idx ON note (user_id)"
  ]

  const open = {
    "node:sqlite": async () => {
      const client = new DatabaseSync(":memory:")
      client.exec(statements.join(";"))
      return { db: drizzleNodeSQLite({ client }), close: async () => client.close() }
    },
    "Cloudflare D1": async () => {
      const { databases, close } = await openD1(1)
      const d1 = databases[0]!

      for (const statement of statements) {
        await d1.prepare(statement).run()
      }

      // The two have the same methods, but TypeScript can't call them on a union.
      return { db: drizzleD1(d1) as unknown as ReturnType<typeof drizzleNodeSQLite>, close }
    }
  }

  test.for(Object.entries(open))("is exact for large IDs on %s", async ([, open]) => {
    const { db, close } = await open()

    // The first two are the same JavaScript number.
    const ids = ["9007199254740992", "9007199254740993", "9223372036854775807", "7"]
    expect(Number(ids[1])).toBe(Number(ids[0]))

    for (const id of ids) {
      const userId = sql`CAST(${id} AS INTEGER)`
      await db.insert(note).values({ userId, body: id })
    }

    for (const id of ids) {
      const userId = sql`CAST(${id} AS INTEGER)`
      const isOwn = eq(note.userId, userId)
      expect(await db.select({ body: note.body }).from(note).where(isOwn)).toEqual([{ body: id }])

      const plan = await db.all<{ detail: string }>(
        sql`EXPLAIN QUERY PLAN SELECT body FROM note WHERE ${isOwn}`
      )

      expect(plan[0]!.detail).toContain("USING INDEX note_user_id_idx (user_id=?)")
    }

    const authors = await db
      .select({ userId: sql<string>`CAST(${note.userId} AS TEXT)`, body: note.body })
      .from(note)

    expect(authors).toEqual(ids.map((id) => ({ userId: id, body: id })))
    await close()
  })
})
