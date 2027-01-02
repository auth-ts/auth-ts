import { mkdirSync, rmSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { describe, expect, test } from "vitest"
import { configure, initial } from "../../src/lib/config"
import { type App, getCommand } from "./helpers/app"
import { Visitor } from "./helpers/browser"
import {
  addTables,
  copyIntoExistingApp,
  createExistingApp,
  type ExistingDatabase,
  expectUnsafeMigrationToStop,
  getSetup,
  readMigrationFiles,
  readOwnData
} from "./helpers/existing_app"
import { emailCode, emailLabel, signUpCode } from "./helpers/labels"

function query(app: App, sql: string) {
  const database = new DatabaseSync(app.path("app.sqlite"))

  try {
    return database
      .prepare(sql)
      .all()
      .map((row) => ({ ...row }))
  } finally {
    database.close()
  }
}

const sqlite: ExistingDatabase = {
  dialect: "sqlite",
  out: "migrations",
  config: ',\n  dbCredentials: { url: "app.sqlite" }',
  connection: `import { drizzle } from "drizzle-orm/node-sqlite"

export const db = drizzle("app.sqlite")`,
  packages: { "drizzle-orm": "drizzle-orm", "drizzle-kit": "drizzle-kit" },
  migrate: "pnpm exec drizzle-kit migrate",
  history: "__drizzle_migrations",
  query: async (app, sql) => query(app, sql)
}

test("adds auth.ts to an app with tables and rows, then another method", async () => {
  const app = await createExistingApp(sqlite)
  const before = await readOwnData(app, sqlite)
  expect(before.projects).toHaveLength(2)
  expect(before.tasks).toHaveLength(3)

  const setup = getSetup({})
  app.install(getCommand(setup, "Install the packages"))
  copyIntoExistingApp(app, setup)
  await addTables(app, setup, sqlite)
  expect(await readOwnData(app, sqlite)).toEqual(before)

  await app.start()
  const ada = await Visitor.open(app)
  await ada.go("/sign-up")
  const sent = app.expectCode("signup")
  await ada.send({ [emailLabel]: "ada@example.com" }, "Continue")
  await ada.send({ [signUpCode]: await sent() }, "Create account")
  await ada.isSignedInAs("ada@example.com")
  const users = query(app, "SELECT id, email_address FROM user")
  expect(users).toHaveLength(1)

  // Turns on everything else, and goes through the same steps again.
  const more = getSetup({
    phone: true,
    password: true,
    login: "both",
    twoFactor: true,
    twoFactorMethods: { totp: true, email: true, phone: true },
    passkey: true,
    github: true,
    username: true
  })

  copyIntoExistingApp(app, more)
  await addTables(app, more, sqlite)
  expect(await readOwnData(app, sqlite)).toEqual(before)
  expect(query(app, "SELECT id, email_address FROM user")).toEqual(users)
  await ada.restartApp()
  await ada.go("/account")
  await ada.isSignedInAs("ada@example.com")
  await ada.sees("Two-step verification is off.")
  await ada.signOut()
  const sentAgain = app.expectCode("signin")
  await ada.send({ [emailLabel]: "ada@example.com" }, "Send a code by email")
  await ada.send({ [emailCode]: await sentAgain() }, "Sign in")
  await ada.isSignedInAs("ada@example.com")

  // Going back would delete data, so nothing is written.
  const schema = app.read("src/lib/auth-schema.ts")
  app.write("src/lib/auth.ts", setup.files["src/lib/auth.ts"])
  const refused = await app.run(getCommand(setup, "Write the Drizzle schema"))
  expect(refused.code).not.toBe(0)
  expect(refused.output).toContain("--allow-removal")
  expect(app.read("src/lib/auth-schema.ts")).toBe(schema)
})

test("the config of a new app works for a database without one, once it has the same connection", async () => {
  const app = await createExistingApp(sqlite)
  const before = await readOwnData(app, sqlite)
  // This app made its tables without drizzle-kit.
  for (const path of ["migrations", "drizzle.config.ts"])
    rmSync(app.path(path), { recursive: true })
  query(app, "DROP TABLE __drizzle_migrations")
  mkdirSync(app.path("migrations"))

  const setup = getSetup({})
  const install = setup.steps.find(({ id }) => id === "install")!.text.join("\n")
  expect(install).toContain("Change its `dbCredentials` to the database that your app opens")
  app.install(getCommand(setup, "Install the packages"))
  copyIntoExistingApp(app, setup)
  const config = configure(initial).files["drizzle.config.ts"]
  app.write("drizzle.config.ts", config.replace("auth.sqlite", "app.sqlite"))
  await addTables(app, setup, sqlite)
  expect(app.exists("auth.sqlite")).toBe(false)
  expect(query(app, "SELECT * FROM verification")).toEqual([])
  expect(query(app, "SELECT * FROM project ORDER BY id")).toEqual(before.projects)
  expect(query(app, "SELECT * FROM task ORDER BY id")).toEqual(before.tasks)
})

test("destructive SQL is never applied", async () => {
  await expectUnsafeMigrationToStop(await createExistingApp(sqlite), getSetup({}), sqlite)
})

describe("mistakes that the instructions warn about", () => {
  // What replacing the config with the one of a new app does.
  test("a config without the app's own schema would drop its tables", async () => {
    const app = await createExistingApp(sqlite)
    const before = await readOwnData(app, sqlite)
    const setup = getSetup({})
    app.install(getCommand(setup, "Install the packages"))
    copyIntoExistingApp(app, setup)

    const replacement = configure(initial).files["drizzle.config.ts"]
    app.write("drizzle.config.ts", replacement.replace("auth.sqlite", "app.sqlite"))
    await app.runAll([getCommand(setup, "Write the Drizzle schema")])
    const create = getCommand(setup, "Create a migration")

    // It asks first whether the tables are renamed, which is where the instructions say to stop.
    const asked = await app.run(create)
    expect(asked.code).not.toBe(0)
    expect(asked.output).toMatch(/rename/i)
    expect(readMigrationFiles(app, sqlite.out)).toHaveLength(1)

    const hints = setup.tables.map((name) => ({
      type: "create",
      kind: "table",
      entity: ["public", name]
    }))

    await app.runAll([`${create} --hints '${JSON.stringify(hints)}'`])

    const sql = readMigrationFiles(app, sqlite.out).find(({ name }) =>
      name.includes("auth")
    )!.source

    expect(sql).toMatch(/DROP TABLE `project`/)
    expect(sql).toMatch(/DROP TABLE `task`/)

    // The review comes before the command that changes the database.
    expect(await readOwnData(app, sqlite)).toEqual(before)
  })

  test("a table with the same name stops it, and plural names don't", async () => {
    const app = await createExistingApp(
      sqlite,
      {},
      '\n\nexport const user = sqliteTable("user", {\n  id: integer("id").primaryKey(),\n  nickname: text("nickname")\n})'
    )

    query(app, "INSERT INTO user (id, nickname) VALUES (1, 'The Enchantress of Number')")
    const before = await readOwnData(app, sqlite)
    const setup = getSetup({})
    expect(setup.tables).toContain("user")
    app.install(getCommand(setup, "Install the packages"))
    copyIntoExistingApp(app, setup)
    await app.runAll([getCommand(setup, "Write the Drizzle schema")])
    const refused = await app.run(getCommand(setup, "Create a migration"))
    expect(refused.output).toMatch(/'user' table name is a duplicate/)
    expect(readMigrationFiles(app, sqlite.out)).toHaveLength(1)

    const plural = getSetup({ plural: true })
    expect(plural.tables).not.toContain("user")
    copyIntoExistingApp(app, plural)
    // Nothing has this schema yet, so there is nothing to lose by changing its names.
    await app.runAll(["rm src/lib/auth-schema.ts"])
    await addTables(app, plural, sqlite)
    expect(await readOwnData(app, sqlite)).toEqual(before)

    expect(query(app, "SELECT * FROM user")).toEqual([
      { id: 1, nickname: "The Enchantress of Number" }
    ])
  })
})
