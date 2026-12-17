import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { builtinModules } from "node:module"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { codeMask } from "../../../tools/build/code-mask"

const distributionRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../dist"
)

// Bare "fs" breaks edge deploys too.

const IMPORT_FROM = /(?:^|\s)(?:import|export)[^;]*?from\s*["']([^"']+)["']/gm
const SIDE_EFFECT_IMPORT = /(?:^|\s)import\s*["']([^"']+)["']/gm
const DYNAMIC_IMPORT = /\bimport\(\s*["']([^"']+)["']\s*\)/g
const REQUIRE = /require\(\s*["']([^"']+)["']\s*\)/g

const IMPORT_PATTERNS = [
  IMPORT_FROM,
  SIDE_EFFECT_IMPORT,
  DYNAMIC_IMPORT,
  REQUIRE
]

const BUILTIN_MODULES = new Set(builtinModules)

// scrypt has no Web Crypto equivalent.
const ALLOWED_BUILTINS = new Set(["node:crypto"])

// Some built-ins exist only with node: prefix.
function isNodeBuiltin(specifier: string) {
  return specifier.startsWith("node:") || BUILTIN_MODULES.has(specifier)
}

function javascriptFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry)
    if (statSync(path).isDirectory()) return javascriptFiles(path)

    return path.endsWith(".js") ? [path] : []
  })
}

const violations: string[] = []

for (const filePath of javascriptFiles(distributionRoot)) {
  const contents = readFileSync(filePath, "utf8")

  for (const pattern of IMPORT_PATTERNS) {
    pattern.lastIndex = 0
    for (const match of contents.matchAll(pattern)) {
      const specifier = match[1]
      if (
        specifier === undefined ||
        !isNodeBuiltin(specifier) ||
        ALLOWED_BUILTINS.has(specifier)
      )
        continue

      violations.push(
        `${filePath.slice(distributionRoot.length + 1)} imports ${specifier}`
      )
    }
  }
}

// Requires minify: false in the build.
const REGION = /^\/\/ (\S+)$/gm

// Without banners the scan passes silently.
const PROVENANCE_SENTINEL = "src/core/create-auth.ts"

interface EntryRule {
  entry: string
  // null allows any source.
  sources: string[] | null
  forbidden: string[]
  dependencies: string[]
}

const ENTRY_RULES: EntryRule[] = [
  {
    entry: "client.js",
    sources: ["src/client.ts", "src/client/", "src/shared/"],
    forbidden: [],
    dependencies: []
  },
  {
    entry: "index.js",
    sources: null,
    forbidden: ["src/client.ts", "src/client/"],
    dependencies: ["jose", "node:crypto"]
  },
  {
    entry: "testing.js",
    sources: null,
    forbidden: ["src/client.ts", "src/client/"],
    dependencies: ["node:crypto"]
  }
]

function specifiersIn(contents: string) {
  // Source comments contain example imports too.
  const isCode = codeMask(contents)
  const found: string[] = []

  for (const pattern of IMPORT_PATTERNS) {
    pattern.lastIndex = 0
    for (const match of contents.matchAll(pattern)) {
      if (match[1] === undefined || isCode[match.index] !== 1) continue
      found.push(match[1])
    }
  }

  return found
}

function reachableFrom(entry: string) {
  const files = new Set<string>()
  const dependencies = new Set<string>()
  const queue = [resolve(distributionRoot, entry)]

  while (queue.length > 0) {
    const filePath = queue.pop() as string
    if (files.has(filePath)) continue
    files.add(filePath)

    for (const specifier of specifiersIn(readFileSync(filePath, "utf8"))) {
      if (!specifier.startsWith(".")) {
        dependencies.add(specifier)
        continue
      }

      // Source comments contain example imports too.
      const target = resolve(dirname(filePath), specifier)
      if (existsSync(target)) queue.push(target)
    }
  }

  return { files: [...files], dependencies: [...dependencies] }
}

function regionsIn(files: string[]) {
  const regions = new Set<string>()
  for (const filePath of files) {
    const contents = readFileSync(filePath, "utf8")
    REGION.lastIndex = 0
    for (const match of contents.matchAll(REGION)) {
      if (match[1] !== undefined) regions.add(match[1])
    }
  }

  return regions
}

let sentinelSeen = false

for (const rule of ENTRY_RULES) {
  const { files, dependencies } = reachableFrom(rule.entry)
  const regions = regionsIn(files)
  if (regions.has(PROVENANCE_SENTINEL)) sentinelSeen = true

  for (const region of regions) {
    if (
      rule.sources &&
      !rule.sources.some((allowed) => region.startsWith(allowed))
    ) {
      violations.push(
        `${rule.entry} reaches ${region} (allowed: ${rule.sources.join(", ")})`
      )
    }
    if (rule.forbidden.some((denied) => region.startsWith(denied))) {
      violations.push(`${rule.entry} reaches ${region}, which is browser-only`)
    }
  }

  for (const dependency of dependencies) {
    if (!rule.dependencies.includes(dependency)) {
      violations.push(`${rule.entry} imports ${dependency} at runtime`)
    }
  }
}

if (!sentinelSeen) {
  violations.push(
    `no bundle reported ${PROVENANCE_SENTINEL} — the module labels this check reads are gone`
  )
}

if (violations.length > 0) {
  console.error("Bundle check failed:")
  for (const violation of violations) console.error(`  ${violation}`)
  process.exit(1)
}

console.log(
  "Bundle check passed: no Node built-ins beyond node:crypto on the server, and the entries stay apart."
)
