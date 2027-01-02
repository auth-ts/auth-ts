// Deletes the example's local database and generated migration, so that update-schema can write a new
// one. With --database, it only deletes the database. It always checks both first, and deletes nothing if
// anything isn't what it expects.
import { execFileSync } from "node:child_process"
import { accessSync, constants, lstatSync, readdirSync, rmdirSync, unlinkSync } from "node:fs"
import { basename, dirname, join } from "node:path"

// Miniflare names the file after the ID of the database, which `pnpm migrate` and
// cloudflare.config.ts have: 00000000-0000-4000-8000-000000000000. Another ID has another name.
const database = "faaf2b0445ab934c3aac48ddf0cdfade8f9bac050be98993748742cdd2cb05fb.sqlite"

const example = dirname(import.meta.dirname)
const migrations = join(example, "migrations")
const state = join(example, ".cloudflare/state/v3")
const databases = join(state, "d1/miniflare-D1DatabaseObject")

function stop(reason: string): never {
  console.error(`${reason}\nNothing was deleted.`)
  process.exit(1)
}

/** Returns false if nothing is there. Stops for anything else with this name, such as a symlink. */
function check(path: string, type: "file" | "folder"): boolean {
  const stats = lstatSync(path, { throwIfNoEntry: false })
  if (stats === undefined) return false
  if (type === "file" ? !stats.isFile() : !stats.isDirectory()) stop(`Not a ${type}: ${path}`)
  return true
}

/** Every path in a folder, or none if it doesn't exist. */
const list = (folder: string) =>
  check(folder, "folder") ? readdirSync(folder).map((name) => join(folder, name)) : []

/** SQLite keeps the other three next to a database while it's in use. */
const withSQLiteFiles = (path: string) => [path, `${path}-journal`, `${path}-wal`, `${path}-shm`]

const files: string[] = []
const folders = list(migrations)

// `pnpm migrate` applies every folder with a migration.sql, whatever its name is. Another one may need
// the tables of this one, and its rows are in the same database.
if (folders.length > 1 || folders.some((path) => !/^\d{14}_auth$/.test(basename(path))))
  stop(`There's more than the generated migration:\n${folders.join("\n")}`)

for (const folder of folders) {
  const generated = ["migration.sql", "snapshot.json"].map((name) => join(folder, name))

  for (const path of list(folder)) {
    if (!generated.includes(path)) stop(`Not from drizzle-kit: ${path}`)
    check(path, "file")
    files.push(path)
  }
}

// The migration itself stays, but another one could have rows in the database.
if (process.argv.includes("--database")) files.length = folders.length = 0

// A symlink in any of these would lead to another folder.
for (const folder of [join(example, ".cloudflare"), dirname(state), state]) check(folder, "folder")

for (const path of list(dirname(databases)))
  if (path !== databases) stop(`Not from the example's database: ${path}`)

const databaseFiles = withSQLiteFiles(join(databases, database))
// Miniflare's own, for all databases. It has no tables or rows of them, so it stays.
const metadataFiles = withSQLiteFiles(join(databases, "metadata.sqlite"))

for (const path of list(databases)) {
  if (![...databaseFiles, ...metadataFiles].includes(path))
    stop(`Not from the example's database: ${path}`)

  check(path, "file")
  if (databaseFiles.includes(path)) files.push(path)
}

/** Only reads. Stops if the path is read-only or locked, or if macOS denies this right. */
function checkRight(path: string, right: "delete" | "delete_child"): void {
  try {
    accessSync(path, constants.W_OK)
  } catch {
    stop(`Can't change ${path}`)
  }

  if (process.platform !== "darwin") return
  // W_OK says nothing about append-only folders, or access rules that only deny deleting.
  const output = execFileSync("/bin/ls", ["-ldneO", path], { encoding: "utf8" })
  const [details, ...rules] = output.split("\n")
  const denied = new RegExp(`\\bdeny\\b.*\\b${right}\\b`)

  if (details.split(/\s+/)[4].includes("appnd") || rules.some((rule) => denied.test(rule)))
    stop(`Can't delete because of ${path}`)
}

for (const path of [...files, ...folders]) {
  checkRight(path, "delete")
  checkRight(dirname(path), "delete_child")
}

// `pnpm update-examples` runs this for every example before any of them changes.
if (process.argv.includes("--check")) process.exit()

// No folder is a symlink, as checked above. rmdir only deletes an empty one.
for (const file of files) unlinkSync(file)
for (const folder of folders) rmdirSync(folder)
