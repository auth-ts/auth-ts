import { DatabaseSync } from "node:sqlite"
import { expect, test } from "vitest"
import { type Config, configure, initial } from "../../src/lib/config"
import { type App, createApp, getCommand, getStep, readMigrations } from "./helpers/app"
import { Visitor } from "./helpers/browser"
import { createPostgresDatabase, postgresURL } from "./helpers/databases"
import { emailLabel, signUpCode } from "./helpers/labels"

/** Copies the files again for another database, and returns its commands. */
function switchTo(app: App, database: Config["database"]): string[] {
  const setup = configure({ ...initial, database })
  app.install(getCommand(setup, "Install the packages"))
  app.copy(setup)

  expect(getStep(setup, "database").list!.join("\n")).toContain("To change the database later")

  return getStep(setup, "database")
    .commands.map(({ code }) => code)
    .filter((code) => !code.startsWith("docker "))
}

async function signUp(app: App): Promise<void> {
  const ada = await Visitor.open(app)
  await ada.go("/sign-up")
  const sent = app.expectCode("signup")
  await ada.send({ [emailLabel]: "ada@example.com" }, "Continue")
  await ada.send({ [signUpCode]: await sent() }, "Create account")
  await ada.isSignedInAs("ada@example.com")
}

test.skipIf(!postgresURL)("switches from SQLite to Postgres", async () => {
  const { app } = await createApp({}, { DATABASE_URL: await createPostgresDatabase() })
  await app.start()
  await signUp(app)
  await app.stop()

  // drizzle-kit can't add to the migrations of SQLite, and its advice doesn't help.
  const commands = switchTo(app, "Postgres")
  await app.runAll([commands[0]])
  const refused = await app.run(commands[1])
  expect(refused.code).not.toBe(0)
  expect(refused.output).toContain("drizzle-kit up")

  await app.runAll(["mv migrations migrations-old", ...commands])
  expect(readMigrations(app)).toHaveLength(1)
  await app.start()
  await signUp(app)

  // Nothing touched the old one.
  const old = new DatabaseSync(app.path("auth.sqlite"), { readOnly: true })
  expect(old.prepare("SELECT email_address FROM user").all()).toHaveLength(1)
  old.close()
})

test("switches from SQLite to D1, which goes on with the same migrations", async () => {
  const { app } = await createApp({})
  // Migrations are ordered by the second they were made in.
  await new Promise((done) => setTimeout(done, 1100))
  await app.runAll(switchTo(app, "Cloudflare D1"))
  const migrations = readMigrations(app)
  expect(migrations).toHaveLength(2)
  // Cloudflare also tells where someone signed in.
  expect(migrations[1].trim()).toBe("ALTER TABLE `session` ADD `ip_country` text;")
  await app.start()
  await signUp(app)
})
