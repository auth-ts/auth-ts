import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync
} from "node:fs"
import { dirname, join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { expect, inject, test } from "vitest"
import type { App } from "./helpers/app"
import {
  copyExample,
  expectCheckToPass,
  expectRefusal,
  getGeneratedMigrations,
  readAll,
  usePackedCLI
} from "./helpers/example"

const d1 = ".cloudflare/state/v3/d1"
const databases = `${d1}/miniflare-D1DatabaseObject`
// The one that `pnpm migrate` creates.
const database = `${databases}/faaf2b0445ab934c3aac48ddf0cdfade8f9bac050be98993748742cdd2cb05fb.sqlite`
const databaseFiles = [database, `${database}-journal`, `${database}-wal`, `${database}-shm`]
const savedState = join(inject("runDirectory"), "d1-state")
const commands = ["pnpm check-reset", "pnpm update-schema", "pnpm reset-database"]
const user = { id: "user-1", emailAddress: "ada@example.com" }

// Names that are close to the ones that are deleted.
const otherFiles = [
  "migrations.bak/20270101120352_auth/migration.sql",
  ".cloudflare/state/v3/d1.bak/miniflare-D1DatabaseObject/data.sqlite",
  ".cloudflare/state/v3/kv/miniflare-KVNamespaceObject/data.sqlite",
  ".wrangler/state/v3/d1/miniflare-D1DatabaseObject/data.sqlite",
  "auth.sqlite"
]

/** Adds a user to a local database, which stays as it is while an app uses it, with all its files. */
function addUser(app: App, path: string): void {
  const copy = app.path("in-use")
  const client = new DatabaseSync(app.path(path))

  client
    .prepare("INSERT INTO users (id, emailAddress, createdAt, updatedAt) VALUES (?, ?, 0, 0)")
    .run(user.id, user.emailAddress)

  // Closing it would delete the other files.
  cpSync(app.path(databases), copy, { recursive: true })
  client.close()
  rmSync(app.path(databases), { recursive: true })
  renameSync(copy, app.path(databases))
}

/** Reads a copy, because opening a database changes its files. */
function readUsers(app: App, path: string) {
  const copy = app.path("to-read")
  cpSync(dirname(app.path(path)), copy, { recursive: true })
  const client = new DatabaseSync(app.path(path.replace(dirname(path), "to-read")))

  try {
    return client
      .prepare("SELECT id, emailAddress FROM users")
      .all()
      .map((row) => ({ ...row }))
  } finally {
    client.close()
    rmSync(copy, { recursive: true })
  }
}

/** A copy of the example with a user in its local database, and other files. */
async function setup() {
  const app = copyExample("tanstack-start-d1")
  const [folder, ...others] = getGeneratedMigrations(app)
  expect(others).toEqual([])
  usePackedCLI(app)

  // The first test creates the database, and the others start with a copy of its files.
  if (!existsSync(savedState)) {
    await app.runAll(["pnpm migrate"])
    addUser(app, database)
    cpSync(app.path(".cloudflare"), savedState, { recursive: true })
  } else {
    cpSync(savedState, app.path(".cloudflare"), { recursive: true })
  }

  expect(readUsers(app, database)).toEqual([user])
  for (const path of otherFiles) app.write(path, `this is ${path}`)
  return { app, folder }
}

/** Creates the tables in a database with another ID, as an app with its own ID does. */
async function addDatabase(app: App): Promise<string> {
  const id = "11111111-2222-4333-8444-555555555555"
  const before = Object.keys(readAll(app))
  const migrate = JSON.parse(app.read("package.json")).scripts.migrate as string

  await app.runAll([
    `pnpm exec ${migrate.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/, id)}`
  ])

  const added = Object.keys(readAll(app)).filter(
    (path) => path.startsWith(databases) && path.endsWith(".sqlite") && !before.includes(path)
  )

  expect(added).toHaveLength(1)
  addUser(app, added[0])
  return added[0]
}

test("replaces the migration and the database, and keeps everything else", async () => {
  const { app, folder } = await setup()
  const sql = app.read(`${folder}/migration.sql`)

  const readOthers = () =>
    Object.entries(readAll(app)).filter(
      ([path]) =>
        !path.startsWith("migrations/") &&
        !databaseFiles.includes(path) &&
        // This one is only formatted after `pnpm update-examples`.
        path !== "src/lib/auth-schema.ts"
    )

  // SQLite only has this one instead of the next two, so the test adds it.
  app.write(`${database}-journal`, "")
  for (const path of databaseFiles) expect(app.exists(path), path).toBe(true)
  const others = readOthers()
  await expectCheckToPass(app)
  await app.runAll(["pnpm update-schema"])
  for (const path of databaseFiles) expect(app.exists(path), path).toBe(false)
  expect(readOthers()).toEqual(others)

  const [after, ...more] = getGeneratedMigrations(app)
  expect(more).toEqual([])
  expect(after).not.toBe(folder)
  expect(app.read(`${after}/migration.sql`)).toBe(sql)
  expect(app.exists(`${after}/snapshot.json`)).toBe(true)

  // The new migration works with the files that Miniflare keeps for all databases.
  await app.runAll(["pnpm migrate"])
  expect(readUsers(app, database)).toEqual([])

  // Also without a migration or any local state.
  rmSync(app.path("migrations"), { recursive: true })
  rmSync(app.path(".cloudflare"), { recursive: true })
  await app.runAll(["pnpm update-schema"])
  const [last] = getGeneratedMigrations(app)
  expect(app.read(`${last}/migration.sql`)).toBe(sql)
})

test("deletes only the database if someone replaced the migration", async () => {
  const { app, folder } = await setup()
  renameSync(app.path(folder), app.path("migrations/20270301000000_auth"))
  const { code, output } = await app.run("pnpm migrate")
  expect(code, output).not.toBe(0)
  expect(output).toContain("already exists")
  expect(readUsers(app, database)).toEqual([user])

  const readOthers = () =>
    Object.entries(readAll(app)).filter(([path]) => !databaseFiles.includes(path))

  const others = readOthers()
  await app.runAll(["pnpm reset-database"])
  for (const path of databaseFiles) expect(app.exists(path), path).toBe(false)
  expect(readOthers()).toEqual(others)
  await app.runAll(["pnpm migrate"])
  expect(readUsers(app, database)).toEqual([])
})

/** Moves a file or folder away, and leaves a symlink to it. */
function replaceWithLink(app: App, path: string): string {
  renameSync(app.path(path), app.path("mine"))
  symlinkSync(app.path("mine"), app.path(path))
  return path
}

function addFile(app: App, path: string): string {
  app.write(path, "mine")
  return path
}

// Each one changes a copy that could be reset otherwise, and returns what the message has to name.
const problems: Record<string, (app: App, folder: string) => string | Promise<string>> = {
  "another file next to the migration": (app, folder) => addFile(app, `${folder}/note.txt`),
  "a folder next to the migration": (app, folder) => {
    mkdirSync(app.path(`${folder}/old`))
    return `${folder}/old`
  },
  "a folder with the name of a generated file": (app, folder) => {
    rmSync(app.path(`${folder}/snapshot.json`))
    addFile(app, `${folder}/snapshot.json/note.txt`)
    return `${folder}/snapshot.json`
  },
  "a generated file that is a symlink": (app, folder) =>
    replaceWithLink(app, `${folder}/migration.sql`),
  "two generated migrations": (app) =>
    dirname(addFile(app, "migrations/20270301000000_auth/migration.sql")),
  "a later migration with another name": (app) =>
    dirname(addFile(app, "migrations/20270301000000_add_posts/migration.sql")),
  "only a migration with another name": (app, folder) => {
    renameSync(app.path(folder), app.path("migrations/20270301000000_add_auth"))
    return "migrations/20270301000000_add_auth"
  },
  "a migration without a timestamp, which cf applies too": (app) =>
    dirname(addFile(app, "migrations/before_upgrade_auth/migration.sql")),
  "another file in the migrations folder": (app) => addFile(app, "migrations/notes.txt"),
  "a file with the name of a migration": (app, folder) => {
    rmSync(app.path(folder), { recursive: true })
    return addFile(app, folder)
  },
  "a migration that is a symlink": (app, folder) => replaceWithLink(app, folder),
  "a migrations folder that is a symlink": (app) => replaceWithLink(app, "migrations"),
  "a backup of the database next to it": (app) => addFile(app, `${database}.bak`),
  "another folder next to the databases": (app) => dirname(addFile(app, `${d1}/mine/data.sqlite`)),
  "a folder with the name of a database file": (app) => {
    rmSync(app.path(`${database}-shm`))
    return dirname(addFile(app, `${database}-shm/note.txt`))
  },
  "a database that is a symlink": (app) => {
    // Moves everything into the file, because SQLite looks for the others next to its real path.
    const client = new DatabaseSync(app.path(database))
    client.exec("PRAGMA wal_checkpoint(TRUNCATE)")
    client.close()
    return replaceWithLink(app, database)
  },
  "a file of Miniflare that is a symlink": (app) =>
    replaceWithLink(app, `${databases}/metadata.sqlite`),
  "a databases folder that is a symlink": (app) => replaceWithLink(app, databases),
  "a D1 folder that is a symlink": (app) => replaceWithLink(app, d1),
  "a version folder that is a symlink": (app) => replaceWithLink(app, ".cloudflare/state/v3"),
  "a state folder that is a symlink": (app) => replaceWithLink(app, ".cloudflare/state"),
  "a .cloudflare folder that is a symlink": (app) => replaceWithLink(app, ".cloudflare")
}

test.for(Object.entries(problems))("changes nothing if there's %s", async ([, change]) => {
  const { app, folder } = await setup()
  await expectRefusal(app, await change(app, folder), commands)
  expect(readUsers(app, database)).toEqual([user])
})

test("changes nothing if there's a second database", async () => {
  const { app } = await setup()
  const other = await addDatabase(app)
  await expectRefusal(app, other, commands)
  for (const path of [database, other]) expect(readUsers(app, path)).toEqual([user])
})

test("changes nothing if the only database has another ID", async () => {
  const { app } = await setup()
  const other = await addDatabase(app)
  for (const path of databaseFiles) rmSync(app.path(path), { force: true })
  await expectRefusal(app, other, commands)
  expect(readUsers(app, other)).toEqual([user])
})

// The file comes after one that could be deleted.
test.for([databases, `${database}-wal`])("changes nothing if %s is read-only", async (path) => {
  const { app } = await setup()
  const { mode } = statSync(app.path(path))
  chmodSync(app.path(path), mode & 0o555)

  try {
    await expectRefusal(app, path, commands)
  } finally {
    chmodSync(app.path(path), mode)
  }

  expect(readUsers(app, database)).toEqual([user])
})

// Linux has neither of these, and its own lock needs root.
test.runIf(process.platform === "darwin").for([
  ["chflags uchg", "chflags nouchg"],
  ["chmod +a 'everyone deny delete'", "chmod -N"]
])("changes nothing after %s on a database file", async ([protect, undo]) => {
  const { app } = await setup()
  const path = `${database}-wal`
  await app.runAll([`${protect} ${path}`])

  try {
    await expectRefusal(app, path, commands)
  } finally {
    await app.runAll([`${undo} ${path}`])
  }

  expect(readUsers(app, database)).toEqual([user])
})
