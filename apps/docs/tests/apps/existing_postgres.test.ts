import { Client } from "pg"
import { describe, expect, test } from "vitest"
import { getCommand } from "./helpers/app"
import { createPostgresDatabase, postgresURL } from "./helpers/databases"
import {
  addTables,
  copyIntoExistingApp,
  createExistingApp,
  type ExistingDatabase,
  expectOnlyAdditions,
  getCreatedTables,
  getSetup,
  readOwnData
} from "./helpers/existing_app"

// Both versions that auth.ts supports. Most apps with a database are on the older one.
const versions = { "1.0": "", "0.45": "-stable" }

describe.skipIf(!postgresURL).for(Object.entries(versions))("on Drizzle %s", ([, suffix]) => {
  test("adds auth.ts to an app with tables and rows, then another method", async () => {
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
    const before = await readOwnData(app, postgres)
    expect(before.projects).toHaveLength(2)
    expect(before.tasks).toHaveLength(3)

    const setup = getSetup({ password: true, database: "Postgres" })
    // The app keeps its own connection string.
    expect(setup.files[".env"]).toBeUndefined()
    app.install(getCommand(setup, "Install the packages"))
    copyIntoExistingApp(app, setup)
    const sql = await addTables(app, setup, postgres)
    expect(getCreatedTables(sql)).toEqual(setup.tables.toSorted())
    expectOnlyAdditions(sql, setup.tables)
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
    const secondSQL = await addTables(app, more, postgres)
    expectOnlyAdditions(secondSQL, more.tables)
    expect(await readOwnData(app, postgres)).toEqual(before)

    expect(
      await postgres.query(app, 'SELECT id, email_address, two_factor_enabled FROM "user"')
    ).toEqual([{ id: "1", email_address: "ada@example.com", two_factor_enabled: false }])

    // One row for each migration, in the table that the app chose.
    expect(await postgres.query(app, "SELECT * FROM app_migrations")).toHaveLength(3)
  })
})
