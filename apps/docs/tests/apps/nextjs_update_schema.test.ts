import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync
} from "node:fs"
import { join } from "node:path"
import { expect, test } from "vitest"
import type { App } from "./helpers/app"
import { copyNextExample } from "./helpers/next_app"

const databaseFiles = ["auth.sqlite", "auth.sqlite-journal", "auth.sqlite-wal", "auth.sqlite-shm"]

// Names that are close to the ones that are deleted.
const otherFiles = [
  "auth.sqlite.bak",
  "auth.sqlite-wal.bak",
  "auth.sqlite.d/data",
  "migrations.bak/20270102055214_auth/migration.sql"
]

/** A copy of the example with a database and other files. None of them has real data. */
function setup() {
  const app = copyNextExample()
  const [folder, ...others] = getGenerated(app)
  expect(others).toEqual([])
  for (const path of [...databaseFiles, ...otherFiles]) app.write(path, `this is ${path}`)

  // The copy isn't next to the package, so it uses the packed one.
  const source = app.read("package.json")
  const cli = "node ../../packages/auth/dist/cli.js"
  expect(source).toContain(cli)
  app.write("package.json", source.replace(cli, "auth-ts"))
  return { app, folder }
}

const getGenerated = (app: App) =>
  readdirSync(app.path("migrations"))
    .filter((name) => /^\d{14}_auth$/.test(name))
    .map((name) => `migrations/${name}`)

/** Every path of the app with what it has, and where the symlinks go. */
function readAll(app: App): Record<string, string> {
  const all: Record<string, string> = {}

  function readFolder(folder: string) {
    for (const name of readdirSync(app.path(folder))) {
      const path = join(folder, name)
      const stats = lstatSync(app.path(path))
      if (path === "node_modules") continue

      if (stats.isDirectory()) {
        all[path] = "folder"
        readFolder(path)
      } else {
        all[path] = stats.isSymbolicLink()
          ? `link to ${readlinkSync(app.path(path))}`
          : readFileSync(app.path(path), "base64")
      }
    }
  }

  readFolder(".")
  return all
}

test("replaces the migration and the database, and keeps everything else", async () => {
  const { app, folder } = setup()
  const sql = app.read(`${folder}/migration.sql`)

  // A new migration, then the one from before, and then none at all.
  for (const hasMigration of [true, true, false]) {
    const [before] = getGenerated(app)
    if (!hasMigration) rmSync(app.path(before), { recursive: true })
    for (const path of databaseFiles) app.write(path, `this is ${path}`)

    await app.runAll(["pnpm update-schema"])

    const [after, ...others] = getGenerated(app)
    expect(others).toEqual([])
    expect(app.read(`${after}/migration.sql`)).toBe(sql)
    expect(app.exists(`${after}/snapshot.json`)).toBe(true)
    for (const path of otherFiles) expect(app.read(path)).toBe(`this is ${path}\n`)

    // Loading the config of the example creates an empty one.
    for (const path of databaseFiles)
      if (app.exists(path)) expect(app.read(path)).not.toContain("this is")
  }

  expect(getGenerated(app)).not.toContain(folder)
})

// Each one changes a copy that could be reset otherwise, and returns what the message has to name.
const problems: Record<string, (app: App, folder: string) => string> = {
  "another file next to the migration": (app, folder) => {
    app.write(`${folder}/note.txt`, "mine")
    return `${folder}/note.txt`
  },
  "a folder next to the migration": (app, folder) => {
    mkdirSync(app.path(`${folder}/old`))
    return `${folder}/old`
  },
  "a folder with the name of a generated file": (app, folder) => {
    rmSync(app.path(`${folder}/snapshot.json`))
    app.write(`${folder}/snapshot.json/note.txt`, "mine")
    return `${folder}/snapshot.json`
  },
  "a generated file that is a symlink": (app, folder) => {
    renameSync(app.path(`${folder}/migration.sql`), app.path("mine.sql"))
    symlinkSync(app.path("mine.sql"), app.path(`${folder}/migration.sql`))
    return `${folder}/migration.sql`
  },
  "two generated migrations": (app) => {
    app.write("migrations/20270301000000_auth/migration.sql", "mine")
    return "migrations/20270301000000_auth"
  },
  "a later migration with another name": (app) => {
    app.write("migrations/20270301000000_add_posts/migration.sql", "mine")
    return "migrations/20270301000000_add_posts"
  },
  "only a migration with another name": (app, folder) => {
    renameSync(app.path(folder), app.path("migrations/20270301000000_add_auth"))
    return "migrations/20270301000000_add_auth"
  },
  "a migration without a timestamp, which Drizzle applies too": (app) => {
    app.write("migrations/before_upgrade_auth/migration.sql", "mine")
    return "migrations/before_upgrade_auth"
  },
  "another file in the migrations folder": (app) => {
    app.write("migrations/notes.txt", "mine")
    return "migrations/notes.txt"
  },
  "a copy of the migration": (app, folder) => {
    app.write(`${folder}.bak/migration.sql`, "mine")
    return `${folder}.bak`
  },
  "a file with the name of a migration": (app, folder) => {
    rmSync(app.path(folder), { recursive: true })
    app.write(folder, "mine")
    return folder
  },
  "a migration that is a symlink": (app, folder) => {
    renameSync(app.path(folder), app.path("mine"))
    symlinkSync(app.path("mine"), app.path(folder))
    return folder
  },
  "a migrations folder that is a symlink": (app) => {
    renameSync(app.path("migrations"), app.path("mine"))
    symlinkSync(app.path("mine"), app.path("migrations"))
    return "migrations"
  },
  "a database that is a symlink": (app) => {
    renameSync(app.path("auth.sqlite"), app.path("mine.sqlite"))
    symlinkSync(app.path("mine.sqlite"), app.path("auth.sqlite"))
    return "auth.sqlite"
  },
  "a folder with the name of a database file": (app) => {
    rmSync(app.path("auth.sqlite-shm"))
    app.write("auth.sqlite-shm/note.txt", "mine")
    return "auth.sqlite-shm"
  }
}

test.for(Object.entries(problems))("changes nothing if there's %s", async ([, change]) => {
  const { app, folder } = setup()
  const path = change(app, folder)
  const before = readAll(app)
  const { code, output } = await app.run("pnpm update-schema")
  expect(code, output).not.toBe(0)
  expect(output).toContain(app.path(path))
  expect(output).toContain("Nothing was deleted.")
  expect(readAll(app)).toEqual(before)
})
