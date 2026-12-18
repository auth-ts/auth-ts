import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

// Outside packages/ so releases skip it

// TypeScript 7 ships no compiler API
export function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry)
    if (statSync(path).isDirectory()) return sourceFiles(path)

    return path.endsWith(".ts") ? [path] : []
  })
}

// Wide on purpose: missed forms ship undocumented
const EXPORTED_DECLARATION =
  /^\s*export (?:declare )?(?:default )?(?:abstract )?(?:async )?(?:function\*?|const|let|var|enum|class|interface|type) ([A-Za-z0-9_$]+)/

// Default exports may be anonymous
const DEFAULT_EXPORT = /^\s*export default(?: |$)/

// Only `/**` opens a doc comment
function hasDocComment(lines: string[], index: number) {
  if (!(lines[index - 1]?.trim() ?? "").endsWith("*/")) return false

  for (let cursor = index - 1; cursor >= 0; cursor--) {
    const candidate = lines[cursor]?.trim() ?? ""
    // `/**\/` is empty, not a doc comment
    if (candidate.startsWith("/**")) return !candidate.startsWith("/**/")
    if (candidate.startsWith("/*")) return false
    // Inside the block; walk up
    if (candidate.startsWith("*") || candidate.endsWith("*/")) continue
    return false
  }

  return false
}

// Undocumented exports render as blank rows
export function undocumentedExports(filePath: string) {
  return undocumentedExportsInSource(readFileSync(filePath, "utf8"))
}

export function undocumentedExportsInSource(source: string) {
  const lines = source.split("\n")
  const undocumented: string[] = []

  for (const [index, line] of lines.entries()) {
    const matched = EXPORTED_DECLARATION.exec(line)
    const name = matched?.[1] ?? (DEFAULT_EXPORT.test(line) ? "default" : null)
    if (name === null) continue

    if (!hasDocComment(lines, index)) undocumented.push(name)
  }

  return undocumented
}
