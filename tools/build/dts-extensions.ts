import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { codeMask } from "./code-mask"

// nodenext consumers need extensions in declarations

const IMPORT_FROM =
  /((?:^|\s)(?:import|export)[^;]*?from\s*["'])([^"']+)(["'])/gm
const SIDE_EFFECT_IMPORT = /((?:^|\s)import\s*["'])([^"']+)(["'])/gm
// TypeScript's inline type imports
const DYNAMIC_IMPORT = /(\bimport\(\s*["'])([^"']+)(["']\s*\))/g

const SPECIFIER_PATTERNS = [IMPORT_FROM, SIDE_EFFECT_IMPORT, DYNAMIC_IMPORT]

function declarationFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry)
    if (statSync(path).isDirectory()) return declarationFiles(path)

    return path.endsWith(".d.ts") ? [path] : []
  })
}

// Node's order: sibling module, then index
function resolveSpecifier(fromFile: string, specifier: string) {
  const target = resolve(dirname(fromFile), specifier)

  if (statSync(`${target}.d.ts`, { throwIfNoEntry: false })?.isFile())
    return `${specifier}.js`

  if (statSync(join(target, "index.d.ts"), { throwIfNoEntry: false })?.isFile())
    return `${specifier}/index.js`

  return null
}

const distributionRoot = resolve(process.argv[2] ?? "")
if (process.argv[2] === undefined) {
  console.error("Usage: dts-extensions.ts <dist directory>")
  process.exit(1)
}

const unresolved: string[] = []
let rewritten = 0

for (const filePath of declarationFiles(distributionRoot)) {
  const contents = readFileSync(filePath, "utf8")
  let updated = contents

  for (const pattern of SPECIFIER_PATTERNS) {
    // Each rewrite shifts later offsets
    const isCode = codeMask(updated)

    updated = updated.replace(
      pattern,
      (
        match,
        lead: string,
        specifier: string,
        close: string,
        offset: number
      ) => {
        if (!isCode[offset]) return match
        // Bare specifiers are the consumer's to resolve
        if (!specifier.startsWith(".")) return match
        if (/\.(js|mjs|cjs|json)$/.test(specifier)) return match

        const resolved = resolveSpecifier(filePath, specifier)
        if (resolved === null) {
          unresolved.push(
            `${relative(distributionRoot, filePath)} imports ${specifier}`
          )
          return match
        }

        rewritten++
        return `${lead}${resolved}${close}`
      }
    )
  }

  if (updated !== contents) writeFileSync(filePath, updated)
}

if (unresolved.length > 0) {
  console.error(
    "Declaration extension pass failed — these imports resolve to nothing:"
  )
  for (const violation of unresolved) console.error(`  ${violation}`)
  process.exit(1)
}

console.log(
  `Declaration extensions added: ${rewritten} imports in ${relative(process.cwd(), distributionRoot)}.`
)
