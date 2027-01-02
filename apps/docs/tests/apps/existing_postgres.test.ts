import { mkdirSync, rmSync } from "node:fs"
import { Client } from "pg"
import { describe, expect, test } from "vitest"
import { configure, initial } from "../../src/lib/config"
import { getCommand } from "./helpers/app"
import { createPostgresDatabase, postgresURL } from "./helpers/databases"
import {
  addTables,
  copyIntoExistingApp,
  createExistingApp,
  type ExistingDatabase,
  expectUnsafeMigrationToStop,
  getSetup,
  readOwnData
} from "./helpers/existing_app"

// Both versions that auth.ts supports. Most apps with a database are on the older one.
const versions = { "1.0": "", "0.45": "-stable" }

/** An app on a database of its own. */
async function createPostgresApp(suffix: string) {
  const url = await createPostgresDatabase()

  const postgres: ExistingDatabase = {
    dialect: "postgresql",
    out: "drizzle",
    // The name of the variable and the table of the migrations are the app's own choice.
    config: `,
dbCredentials: { url: process.env.APP_DATABASE_URL! },
migrations: { table: "app_migrations", schema: "public" }`,
    connection: `import { drizzle } from "drizzle-orm/node-postgres"

export const db = drizzle(process.env.APP_DATABASE_URL!)`,
    packages: {
      "drizzle-orm": "drizzle-orm" + suffix,
      "drizzle-kit": "drizzle-kit" + suffix,
      pg: "pg"
    },
    migrate: "pnpm exec drizzle-kit migrate",
    history: "app_migrations",
    async query(_, sql) {
      const client = new Client({ connectionString: url })
      await client.connect()

      try {
        return (await client.query(sql)).rows
      } finally {
        await client.end()
      }
    }
  }

  const app = await createExistingApp(postgres, { APP_DATABASE_URL: url })
  return { app, postgres }
}

describe.skipIf(!postgresURL).for(Object.entries(versions))("on Drizzle %s", ([, suffix]) => {
  test("adds auth.ts to an app with tables and rows, then another method", async () => {
    const { app, postgres } = await createPostgresApp(suffix)
    const before = await readOwnData(app, postgres)
    expect(before.projects).toHaveLength(2)
    expect(before.tasks).toHaveLength(3)

    const setup = getSetup({ password: true, database: "Postgres" })
    // The app keeps its own connection string.
    expect(setup.files[".env"]).toBeUndefined()
    app.install(getCommand(setup, "Install the packages"))
    copyIntoExistingApp(app, setup)
    await addTables(app, setup, postgres)
    expect(await readOwnData(app, postgres)).toEqual(before)

    await postgres.query(
      app,
      `INSERT INTO "user" (id, email_address, created_at, updated_at) VALUES ('1', 'ada@example.com', now(), now())`
    )

    const more = getSetup({
      password: true,
      passkey: true,
      google: true,
      twoFactor: true,
      database: "Postgres"
    })

    copyIntoExistingApp(app, more)
    await addTables(app, more, postgres)
    expect(await readOwnData(app, postgres)).toEqual(before)

    expect(
      await postgres.query(app, 'SELECT id, email_address, two_factor_enabled FROM "user"')
    ).toEqual([{ id: "1", email_address: "ada@example.com", two_factor_enabled: false }])

    // One row for each migration, in the table that the app chose.
    expect(await postgres.query(app, "SELECT * FROM app_migrations")).toHaveLength(3)
  })

  test("the config of a new app works for a database without one, once it has the same connection", async () => {
    const { app, postgres } = await createPostgresApp(suffix)
    const before = await readOwnData(app, postgres)
    // This app made its tables without drizzle-kit.
    for (const path of ["drizzle", "drizzle.config.ts"]) rmSync(app.path(path), { recursive: true })
    await postgres.query(app, "DROP TABLE app_migrations")
    mkdirSync(app.path("migrations"))

    const setup = getSetup({ database: "Postgres" })
    app.install(getCommand(setup, "Install the packages"))
    copyIntoExistingApp(app, setup)
    const config = configure({ ...initial, database: "Postgres" }).files["drizzle.config.ts"]
    expect(config).toContain("process.env.DATABASE_URL")
    app.write("drizzle.config.ts", config.replace("DATABASE_URL", "APP_DATABASE_URL"))
    await addTables(app, setup, { ...postgres, out: "migrations" })
    expect(await postgres.query(app, "SELECT * FROM verification")).toEqual([])
    expect(await postgres.query(app, "SELECT * FROM project ORDER BY id")).toEqual(before.projects)
    expect(await postgres.query(app, "SELECT * FROM task ORDER BY id")).toEqual(before.tasks)
  })

  test("destructive SQL is never applied", async () => {
    const { app, postgres } = await createPostgresApp(suffix)
    await expectUnsafeMigrationToStop(app, getSetup({ database: "Postgres" }), postgres)
  })
})
