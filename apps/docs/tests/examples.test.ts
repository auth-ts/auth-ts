import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { expect, test } from "vitest"

const d1 = "tanstack-start-d1"
const neon = "tanstack-start-neon"
const mongodb = "tanstack-start-mongodb"
const apps = [d1, neon, mongodb] as const

type App = (typeof apps)[number]
/** The contents of each file in an app, by its path in the app. */
type Sources = Record<App, Map<string, string>>

interface Exception {
  /** Why the apps can't share the file. */
  reason: string
  /** The only apps that have the file. All of them by default. */
  apps?: readonly App[]
  /** The exact text that is different in each app. The rest must match. Without it, nothing has to. */
  text?: Record<App, string[]>
}

// Each one is a single file. Give `text` if only a few lines are different.
const exceptions: Record<string, Exception> = {
  "src/lib/auth-schema.ts": {
    reason: "Drizzle's tables, generated for SQLite or Postgres. The MongoDB adapter needs none.",
    apps: [d1, neon]
  },
  "src/lib/auth.ts": {
    reason: "Each database has its own adapter.",
    text: {
      [d1]: [
        'import { drizzleAdapter } from "@auth-ts/auth/adapters/drizzle"\n',
        'import { db } from "./database"\n',
        "  database: drizzleAdapter(db, { plural: true, camelCase: true }),\n"
      ],
      [neon]: [
        'import { drizzleAdapter } from "@auth-ts/auth/adapters/drizzle"\n',
        'import { db } from "./database"\n',
        "  database: drizzleAdapter(db),\n"
      ],
      [mongodb]: ['import { database } from "./database"\n', "  database,\n"]
    }
  },
  "src/lib/database.ts": {
    reason: "Connects to the database, with a different driver in each app."
  },
  "src/lib/mongodb-connection.ts": {
    reason: "The Durable Object that keeps the connection to MongoDB open.",
    apps: [mongodb]
  },
  "src/server.ts": {
    reason: "Cloudflare only finds the Durable Object if the server exports it.",
    text: {
      [d1]: [],
      [neon]: [],
      [mongodb]: ['export { MongoDBConnection } from "./lib/mongodb-connection"\n\n']
    }
  }
}

function readSources(app: App): Map<string, string> {
  const directory = `../../examples/${app}`

  // Includes new files that aren't committed yet, but not ignored ones.
  const paths = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "src"],
    { cwd: directory, encoding: "utf8" }
  )

  return new Map(
    paths
      .split("\0")
      // Git still lists a file that was deleted without staging it.
      .filter((path) => path !== "" && existsSync(`${directory}/${path}`))
      .map((path) => [path, readFileSync(`${directory}/${path}`, "utf8")])
  )
}

function findDrift(sources: Sources): string[] {
  const paths = new Set([
    ...Object.keys(exceptions),
    ...apps.flatMap((app) => [...sources[app].keys()])
  ])

  return [...paths].sort().flatMap((path) => findFileDrift(sources, path))
}

function findFileDrift(sources: Sources, path: string): string[] {
  const exception = exceptions[path]
  const expected = exception?.apps ?? apps
  const present = apps.filter((app) => sources[app].has(path))
  const missing = expected.filter((app) => !present.includes(app))
  const extra = present.filter((app) => !expected.includes(app))

  if (present.length === 0) {
    return [`${path} isn't in any example, so remove its exception`]
  }

  if (missing.length > 0 || extra.length > 0) {
    return [
      ...missing.map((app) => `${path} is missing from ${app}. Found in: ${present.join(", ")}`),
      ...extra.map((app) => `${path} shouldn't be in ${app}: ${exception?.reason}`)
    ]
  }

  if (exception !== undefined && exception.text === undefined) {
    return []
  }

  const problems: string[] = []

  const groups = Map.groupBy(present, (app) => {
    // Git can check files out with CRLF on Windows.
    let source = sources[app].get(path)!.replaceAll("\r\n", "\n")

    for (const text of exception?.text?.[app] ?? []) {
      if (!source.includes(text)) {
        problems.push(`${path} in ${app} doesn't have the text of its exception: ${text.trim()}`)
      }

      source = source.replace(text, "")
    }

    return source
  })

  const [largest, ...others] = [...groups.values()].sort((a, b) => b.length - a.length)

  if (problems.length > 0 || others.length === 0) {
    return problems
  }

  if (largest.length === 1) {
    return [`${path} is different in each of ${present.join(", ")}`]
  }

  return others.flat().map((app) => {
    // Quoted, because the name of a route can contain a `$`.
    const files = [largest[0], app].map((name) => `'examples/${name}/${path}'`)
    return `${path} is different in ${app}. Run: git diff --no-index ${files.join(" ")}`
  })
}

test("the examples share every source file that isn't an exception", () => {
  const sources = {
    [d1]: readSources(d1),
    [neon]: readSources(neon),
    [mongodb]: readSources(mongodb)
  }

  expect(
    findDrift(sources),
    'The examples have drifted. See "Changing the examples" in CONTRIBUTING.md.'
  ).toEqual([])
})

const account = "src/routes/account.tsx"

/** Small apps without drift: one shared file, and every exception. */
function createSources(): Sources {
  const create = (app: App) => {
    const files = new Map([[account, "// Shared\n"]])

    for (const [path, { apps: expected = apps, text }] of Object.entries(exceptions)) {
      if (expected.includes(app)) {
        files.set(path, text === undefined ? `// ${app}\n` : `${text[app].join("")}// Shared\n`)
      }
    }

    return files
  }

  return { [d1]: create(d1), [neon]: create(neon), [mongodb]: create(mongodb) }
}

/** What is different after a change to apps without drift. */
function findDriftAfter(change: (sources: Sources) => void): string[] {
  const sources = createSources()
  change(sources)
  return findDrift(sources)
}

function edit(files: Map<string, string>, path: string): void {
  files.set(path, `${files.get(path)}// Changed\n`)
}

function rename(files: Map<string, string>, from: string, to: string): void {
  files.set(to, files.get(from)!)
  files.delete(from)
}

test.each(apps)("notices a change in only %s", (app) => {
  const other = app === d1 ? neon : d1
  const others = apps.filter((name) => name !== app)
  const accountIsMissing = `${account} is missing from ${app}. Found in: ${others.join(", ")}`

  expect(findDriftAfter((sources) => edit(sources[app], account))).toEqual([
    `${account} is different in ${app}. Run: git diff --no-index 'examples/${other}/${account}' 'examples/${app}/${account}'`
  ])

  expect(findDriftAfter((sources) => sources[app].delete(account))).toEqual([accountIsMissing])

  expect(findDriftAfter((sources) => sources[app].set("src/lib/new.ts", ""))).toEqual(
    others.map((name) => `src/lib/new.ts is missing from ${name}. Found in: ${app}`)
  )

  expect(
    findDriftAfter((sources) => rename(sources[app], account, "src/routes/profile.tsx"))
  ).toEqual([
    accountIsMissing,
    ...others.map((name) => `src/routes/profile.tsx is missing from ${name}. Found in: ${app}`)
  ])
})

test("allows the same change in every example", () => {
  const drift = findDriftAfter((sources) => {
    for (const files of Object.values(sources)) {
      edit(files, account)
      edit(files, "src/server.ts")
      files.set("src/lib/new.ts", "")
      rename(files, account, "src/routes/profile.tsx")
    }
  })

  expect(drift).toEqual([])
})

test("quotes the paths in the command it suggests", () => {
  const route = "src/routes/rename-passkey/$passkeyId.tsx"

  const drift = findDriftAfter((sources) => {
    for (const files of Object.values(sources)) {
      files.set(route, "// Shared\n")
    }

    edit(sources[neon], route)
  })

  expect(drift).toEqual([
    `${route} is different in ${neon}. Run: git diff --no-index 'examples/${d1}/${route}' 'examples/${neon}/${route}'`
  ])
})

test("allows a checkout with CRLF line endings", () => {
  const drift = findDriftAfter((sources) => {
    for (const files of Object.values(sources)) {
      files.forEach((source, path) => files.set(path, source.replaceAll("\n", "\r\n")))
    }
  })

  expect(drift).toEqual([])
})

test("an exception only allows the difference it describes", () => {
  expect(findDriftAfter((sources) => edit(sources[neon], "src/lib/database.ts"))).toEqual([])

  const drift = findDriftAfter((sources) => {
    edit(sources[neon], "src/server.ts")
    sources[d1].set("src/lib/mongodb-connection.ts", "")
    sources[neon].delete("src/lib/auth-schema.ts")
    const auth = sources[d1].get("src/lib/auth.ts")!
    sources[d1].set("src/lib/auth.ts", auth.replace("plural: true, ", ""))
  })

  expect(drift).toEqual([
    expect.stringContaining(`src/lib/auth-schema.ts is missing from ${neon}`),
    expect.stringContaining(`src/lib/auth.ts in ${d1} doesn't have the text of its exception`),
    expect.stringContaining(`src/lib/mongodb-connection.ts shouldn't be in ${d1}`),
    expect.stringContaining(`src/server.ts is different in ${neon}`)
  ])
})
