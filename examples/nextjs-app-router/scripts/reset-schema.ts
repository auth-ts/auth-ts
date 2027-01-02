// Deletes the local database and the generated migration, so that update-schema can write a new one.
// It checks all of them first, and deletes nothing if anything isn't what it expects.
import { execFileSync } from "node:child_process"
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

const names = check(migrations, "folder") ? readdirSync(migrations) : []
const folders = names.map((name) => join(migrations, name))

// Drizzle applies every folder with a migration.sql, whatever its name is. Another one may need the
// tables of this one, and its rows are in the same database.
if (names.length > 1 || names.some((name) => !/^\d{14}_auth$/.test(name)))
  stop(`There's more than the generated migration:\n${folders.join("\n")}`)

for (const folder of folders) {
  check(folder, "folder")

  for (const name of readdirSync(folder)) {
    const path = join(folder, name)
    if (!["migration.sql", "snapshot.json"].includes(name)) stop(`Not from drizzle-kit: ${path}`)
    check(path, "file")
    files.push(path)
  }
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

// The folders aren't symlinks, as checked above. rmdir only deletes an empty one.
for (const file of files) unlinkSync(file)
for (const folder of folders) rmdirSync(folder)
