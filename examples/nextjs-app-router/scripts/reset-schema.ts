// Deletes the local database and the generated migration, so that update-schema can write a new one.
// It checks all of them first, and deletes nothing if anything isn't what it expects.
import { accessSync, constants, lstatSync, readdirSync, rmdirSync, unlinkSync } from "node:fs"
import { dirname, join } from "node:path"

const example = dirname(import.meta.dirname)
const migrations = join(example, "migrations")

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

// SQLite keeps the other three next to the database while it's in use.
const files = ["auth.sqlite", "auth.sqlite-journal", "auth.sqlite-wal", "auth.sqlite-shm"]
  .map((name) => join(example, name))
  .filter((path) => check(path, "file"))

const folders = (check(migrations, "folder") ? readdirSync(migrations) : [])
  .filter((name) => /^\d{14}_auth$/.test(name))
  .map((name) => join(migrations, name))

if (folders.length > 1) stop(`More than one generated migration:\n${folders.join("\n")}`)

for (const folder of folders) {
  check(folder, "folder")

  for (const name of readdirSync(folder)) {
    const path = join(folder, name)
    if (!["migration.sql", "snapshot.json"].includes(name)) stop(`Not from drizzle-kit: ${path}`)
    check(path, "file")
    files.push(path)
  }
}

for (const folder of new Set([...files, ...folders].map((path) => dirname(path)))) {
  try {
    accessSync(folder, constants.W_OK)
  } catch {
    stop(`Can't delete anything in ${folder}`)
  }
}

// Neither of these follows a symlink, and rmdir only deletes an empty folder.
for (const file of files) unlinkSync(file)
for (const folder of folders) rmdirSync(folder)
