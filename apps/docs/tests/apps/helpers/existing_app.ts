import { appendFileSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { stripVTControlCharacters } from "node:util"
import { expect, vi } from "vitest"
import { type Config, configure, initial, printedPath, type Setup } from "../../../src/lib/config"
import { type App, createStarterApp, getCommand, getStep } from "./app"

type Row = Record<string, unknown>

export interface ExistingDatabase {
  dialect: "sqlite" | "postgresql"
  /** The name of the folder with the migrations of the app. */
  out: string
  /** What the app had in its Drizzle config besides `schema`. */
  config: string
  /** `src/db/index.ts`, which exports `db`. */
  connection: string
  /** The packages that the app had. */
  packages: Record<string, string>
  migrate: string
  /** The table that says which migrations were applied. */
  history: string
  /** Other files that the app had. */
  files?: Record<string, string>
  query(app: App, sql: string): Promise<Row[]>
}

const columns = {
  sqlite: `import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"

export const project = sqliteTable("project", {
  id: integer("id").primaryKey(),
  name: text("name").notNull().unique()
})

export const task = sqliteTable("task", {
  id: integer("id").primaryKey(),
  projectId: integer("project_id")
    .notNull()
    .references(() => project.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  notes: text("notes")
})`,
  postgresql: `import { integer, pgTable, text } from "drizzle-orm/pg-core"

export const project = pgTable("project", {
  id: integer("id").primaryKey(),
  name: text("name").notNull().unique()
})

export const task = pgTable("task", {
  id: integer("id").primaryKey(),
  projectId: integer("project_id")
    .notNull()
    .references(() => project.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  notes: text("notes")
})`
}

/** An app with its own migrated tables, and rows that a mistake would delete. */
export async function createExistingApp(
  database: ExistingDatabase,
  secrets: Record<string, string> = {},
  moreTables = ""
): Promise<App> {
  const app = createStarterApp(secrets)
  for (const [name, source] of Object.entries(database.packages)) app.link(name, source)
  app.write("src/db/schema.ts", columns[database.dialect] + moreTables)
  app.write("src/db/index.ts", database.connection)

  app.write(
    "drizzle.config.ts",
    `import { defineConfig } from "drizzle-kit"

export default defineConfig({
  dialect: "${database.dialect}",
  schema: "./src/db/schema.ts",
  out: "./${database.out}"${database.config}
})`
  )

  for (const [path, source] of Object.entries(database.files ?? {})) app.write(path, source)

  if (Object.keys(secrets).length > 0)
    app.write(
      ".env",
      Object.entries(secrets)
        .map(([name, value]) => `${name}=${value}`)
        .join("\n")
    )

  await app.runAll(["pnpm exec drizzle-kit generate --name first", database.migrate])

  await database.query(
    app,
    "INSERT INTO project (id, name) VALUES (1, 'Analytical Engine'), (2, 'Ünïcode')"
  )

  await database.query(
    app,
    "INSERT INTO task (id, project_id, title, notes) VALUES (1, 1, 'Note G', 'Bernoulli'), (2, 1, 'Cards', NULL), (3, 2, 'DROP TABLE', '')"
  )

  return app
}

/** Everything that auth.ts must leave alone. */
export async function readOwnData(app: App, database: ExistingDatabase) {
  return {
    projects: await database.query(app, "SELECT * FROM project ORDER BY id"),
    tasks: await database.query(app, "SELECT * FROM task ORDER BY id"),
    schema: app.read("src/db/schema.ts"),
    migrations: readMigrationFiles(app, database.out).filter(({ name }) => name.includes("first")),
    // Later migrations come after it.
    applied: (await database.query(app, `SELECT * FROM ${database.history} ORDER BY id`))[0]
  }
}

export function readMigrationFiles(app: App, out: string): { name: string; source: string }[] {
  return readdirSync(app.path(out), { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => ({ name, source: readFileSync(join(app.path(out), name), "utf8") }))
}

export const getSetup = (choices: Partial<Config>) =>
  configure({ ...initial, ...choices, app: "existing" })

/** Makes the changes that the configurator shows for an app with a database. */
export function copyIntoExistingApp(app: App, setup: Setup): void {
  const { files, fileInfo } = setup
  const merged = ["drizzle.config.ts", "src/lib/database.ts", ".env", "cloudflare.config.ts"]
  app.copy(setup, merged)
  for (const path of merged) if (files[path]) expect(fileInfo[path].action).toBe("merge")

  // The example path is the one that this app has.
  app.write("src/lib/database.ts", files["src/lib/database.ts"])

  if (files[".env"]) {
    const current = app.exists(".env") ? app.read(".env") : ""

    for (const line of files[".env"].split("\n")) {
      const name = line.split("=")[0]
      if (!current.includes(name + "="))
        appendFileSync(app.path(".env"), `${name}=${app.secrets[name]}\n`)
    }
  }

  // The bindings of the app stay, next to the new secrets.
  if (files["cloudflare.config.ts"]) {
    const added = files["cloudflare.config.ts"].split("\n").slice(2, -1).join("\n")
    const current = app.read("cloudflare.config.ts")
    app.write("cloudflare.config.ts", current.replace("env: {\n", `env: {\n${added},\n`).trimEnd())
  }

  if (!app.exists("drizzle.config.ts")) return
  const config = app.read("drizzle.config.ts")
  const own = '  schema: "./src/db/schema.ts",'

  if (config.includes(own)) {
    app.write("drizzle.config.ts", config.replace(own, files["drizzle.config.ts"]).trimEnd())
  }
}

/** Runs the steps for the database, and only applies the SQL if it's safe, as they say. */
export async function addTables(app: App, setup: Setup, database: ExistingDatabase): Promise<void> {
  const commands = getStep(setup, "database").commands.map(({ title }) => title)

  expect(commands.slice(0, 3)).toEqual([
    "Write the Drizzle schema",
    "Create a migration",
    "Read the SQL before you apply it"
  ])

  const before = readMigrationFiles(app, database.out)
  const existing = before.flatMap(({ source }) => getCreatedTables(source))
  // Migrations are ordered by the second they were made in.
  await new Promise((done) => setTimeout(done, 1100))
  const output = await app.runAll([getCommand(setup, commands[0]), getCommand(setup, commands[1])])

  const after = readMigrationFiles(app, database.out)
  const added = after.filter(({ name }) => !before.some((migration) => migration.name === name))
  expect(added).toHaveLength(1)
  expect(after.filter((migration) => !added.includes(migration))).toEqual(before)

  // This is the checkpoint. Nothing may reach the database before it. The path that was printed is the
  // one of the new file, also if an earlier migration has the same name.
  const [{ source }] = added
  const path = /(\S+\.sql)/.exec(stripVTControlCharacters(output))![1]
  const review = getStep(setup, "database").commands[2]
  expect(review.code).toContain(printedPath)
  expect(await app.runAll([review.code.replace(printedPath, path)])).toBe(source)
  expectOnlyAdditions(source, setup.tables)

  // The instructions don't tell people to throw away what is safe.
  const unsafe = /If it has (.+?) or changes/.exec(review.note!)![1].match(/(?<=`)[A-Z ]+(?=`)/g)!
  expect(unsafe).toEqual(["DROP", "DELETE FROM", "RENAME"])
  for (const words of unsafe) expect(source.toUpperCase()).not.toContain(words)

  expect(getCreatedTables(source)).toEqual(
    setup.tables.filter((name) => !existing.includes(name)).sort()
  )

  await app.runAll([database.migrate])
}

/** Makes a mistake that drizzle-kit writes destructive SQL for, and checks that it's never applied. */
export async function expectUnsafeMigrationToStop(
  app: App,
  setup: Setup,
  database: ExistingDatabase
): Promise<void> {
  const before = await readOwnData(app, database)
  const history = await database.query(app, `SELECT * FROM ${database.history}`)
  expect(before.projects).toHaveLength(2)
  expect(before.tasks).toHaveLength(3)
  expect(history).toHaveLength(1)
  app.install(getCommand(setup, "Install the packages"))
  copyIntoExistingApp(app, setup)

  // The schema of the app lacks a column that its table has, such as on an old branch.
  const incomplete = before.schema.replace(/,\n  notes: text\("notes"\)/, "")
  expect(incomplete).not.toBe(before.schema)
  app.write("src/db/schema.ts", incomplete.trimEnd())
  const run = vi.spyOn(app, "run")
  await expect(addTables(app, setup, database)).rejects.toThrow(/DROP COLUMN/)

  const added = readMigrationFiles(app, database.out).filter(({ name }) => name.includes("auth"))
  expect(added).toHaveLength(1)
  expect(added[0].source).toMatch(/ALTER TABLE ["`]task["`] DROP COLUMN ["`]notes["`]/)

  expect(run.mock.calls.map(([command]) => command)).toEqual([
    getCommand(setup, "Write the Drizzle schema"),
    getCommand(setup, "Create a migration"),
    expect.stringMatching(/^cat \S+\.sql$/)
  ])

  run.mockRestore()
  expect(await readOwnData(app, database)).toEqual({ ...before, schema: incomplete })
  expect(await database.query(app, `SELECT * FROM ${database.history}`)).toEqual(history)
  await expect(database.query(app, "SELECT * FROM verification")).rejects.toThrow(/verification/)
}

/** The statements of a migration, without their comments. */
const getStatements = (sql: string): string[] =>
  sql
    .split(/;|--> statement-breakpoint/)
    .map((statement) => statement.trim())
    .filter((statement) => statement !== "")

/** The tables that a migration creates. */
const getCreatedTables = (sql: string): string[] =>
  [...sql.matchAll(/CREATE TABLE ["`](\w+)["`]/g)].map(([, name]) => name).sort()

/** Every statement only adds something, and only to the tables of auth.ts. */
function expectOnlyAdditions(sql: string, tables: string[]): void {
  for (const statement of getStatements(sql)) {
    const table =
      /^(?:CREATE TABLE|ALTER TABLE|CREATE (?:UNIQUE )?INDEX ["`]\w+["`] ON) ["`](\w+)["`]/.exec(
        statement
      )?.[1]

    expect(tables, statement).toContain(table)
    if (statement.startsWith("ALTER")) expect(statement).toMatch(/^ALTER TABLE \S+ ADD /)
  }

  expect(sql).not.toMatch(/\b(DROP|DELETE FROM|RENAME|TRUNCATE|UPDATE)\b(?! (?:no action|cascade))/)
}
