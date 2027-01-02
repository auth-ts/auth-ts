import { readdirSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { expect, test } from "vitest"
import { configure, initial } from "../../src/lib/config"
import { getCommand } from "./helpers/app"
import { Visitor } from "./helpers/browser"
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
import { emailLabel, signUpCode } from "./helpers/labels"

const id = "11111111-2222-4333-8444-555555555555"

test("adds auth.ts to an app with tables and rows on the D1 of this computer", async () => {
  const setup = getSetup({ database: "Cloudflare D1", google: true })

  const newApp = configure({ ...initial, database: "Cloudflare D1" })

  const d1: ExistingDatabase = {
    dialect: "sqlite",
    out: "migrations",
    config: "",
    connection: `import { env } from "cloudflare:workers"
import { drizzle } from "drizzle-orm/d1"

export const db = drizzle(env.DB)`,
    packages: {
      "drizzle-orm": "drizzle-orm",
      "drizzle-kit": "drizzle-kit",
      cf: "cf",
      "@cloudflare/vite-plugin": "@cloudflare/vite-plugin"
    },
    files: {
      "cloudflare.config.ts": `import { bindings, defineConfig } from "cf/config"

export default defineConfig({
  worker: {
    name: "engine",
    entrypoint: "@tanstack/react-start/server-entry",
    compatibilityDate: "2026-12-16",
    compatibilityFlags: ["nodejs_compat"],
    env: {
      DB: bindings.d1({ id: "${id}", name: "engine" })
    }
  }
})`,
      "vite.config.ts": newApp.files["vite.config.ts"]
    },
    migrate: getCommand(setup, "Apply it to the database on your computer").replace(
      "your-local-database-id",
      id
    ),
    // cf has no local command for this, so it reads the file that the Worker uses.
    async query(app, sql) {
      const folder = app.path(".cloudflare/state")

      const files = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter(
        (name) => name.includes("D1") && name.endsWith(".sqlite") && !name.includes("metadata")
      )

      expect(files).toHaveLength(1)
      const database = new DatabaseSync(join(folder, files[0]))

      try {
        return database
          .prepare(sql)
          .all()
          .map((row) => ({ ...row }))
      } finally {
        database.close()
      }
    }
  }

  const app = await createExistingApp(d1)
  const before = await readOwnData(app, d1)
  expect(before.projects).toHaveLength(2)
  expect(before.tasks).toHaveLength(3)
  app.install(getCommand(setup, "Install the packages"))
  copyIntoExistingApp(app, setup)
  const sql = await addTables(app, setup, d1)
  expect(getCreatedTables(sql)).toEqual(setup.tables.toSorted())
  expectOnlyAdditions(sql, setup.tables)
  expect(await readOwnData(app, d1)).toEqual(before)

  // The app still runs with its own binding, next to the new secrets.
  const config = app.read("cloudflare.config.ts")
  expect(config).toContain(id)
  expect(config).toContain("GOOGLE_CLIENT_SECRET: bindings.secret()")
  await app.start()
  const ada = await Visitor.open(app)
  await ada.go("/sign-up")
  const sent = app.expectCode("signup")
  await ada.send({ [emailLabel]: "ada@example.com" }, "Continue")
  await ada.send({ [signUpCode]: await sent() }, "Create account")
  await ada.isSignedInAs("ada@example.com")
  expect(await readOwnData(app, d1)).toEqual(before)
})
