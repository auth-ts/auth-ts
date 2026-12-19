import { readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
  sourceFiles,
  undocumentedExports,
  undocumentedExportsInSource
} from "../../../tools/testing/undocumented-exports"
import { MAX_SESSION_ID_LENGTH } from "../src/shared/session-transport"

const sourceRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../src")

// indexOf's -1 would silently scan nothing.
function sliceBetweenMarkers(
  source: string,
  startMarker: string,
  endMarker?: string
) {
  const start = source.indexOf(startMarker)
  if (start === -1) {
    throw new Error(`Marker no longer present in source: ${startMarker}`)
  }
  if (endMarker === undefined) return source.slice(start)

  const end = source.indexOf(endMarker, start)
  if (end === -1) {
    throw new Error(`Marker no longer present in source: ${endMarker}`)
  }

  return source.slice(start, end)
}

describe("public API documentation", () => {
  it("documents every exported declaration in the package", () => {
    const offenders = sourceFiles(sourceRoot)
      .map((filePath) => ({
        file: filePath.slice(sourceRoot.length + 1),
        names: undocumentedExports(filePath)
      }))
      .filter((entry) => entry.names.length > 0)

    expect(offenders).toEqual([])
  })

  it("documents every field of the database contract, which consumers implement by hand", () => {
    const source = readFileSync(
      join(sourceRoot, "core/auth-database.ts"),
      "utf8"
    )
    // defineAuthDatabase restates the documented methods.
    const contract = sliceBetweenMarkers(
      source,
      "export interface AuthDatabase<",
      "export function defineAuthDatabase<"
    )
    const lines = contract.split("\n")

    const undocumented: string[] = []
    for (const [index, line] of lines.entries()) {
      const matched = /^ {2}(__)?([a-zA-Z]+)\??(<[^>]*>)?\(/.exec(line)
      if (!matched) continue

      const previous = lines[index - 1]?.trim() ?? ""
      if (!previous.endsWith("*/")) {
        undocumented.push(`${matched[1] ?? ""}${matched[2]}`)
      }
    }

    expect(undocumented).toEqual([])
  })

  it("documents every option field, since defaults are part of the contract", () => {
    const source = readFileSync(
      join(sourceRoot, "core/auth-options.ts"),
      "utf8"
    )
    // AuthOptions is the file's last declaration.
    const optionsBlock = sliceBetweenMarkers(
      source,
      "export interface AuthOptions<"
    )
    const lines = optionsBlock.split("\n")

    const undocumented: string[] = []
    for (const [index, line] of lines.entries()) {
      const matched = /^ {2}([a-zA-Z]+)\??:/.exec(line)
      if (!matched) continue

      const previous = lines[index - 1]?.trim() ?? ""
      if (!previous.endsWith("*/")) undocumented.push(matched[1] as string)
    }

    expect(undocumented).toEqual([])
  })

  it("states the enforced session id limit, since the doc cannot import it", () => {
    const generateId = sliceBetweenMarkers(
      readFileSync(join(sourceRoot, "core/auth-options.ts"), "utf8"),
      "* Mints row ids.",
      "generateId?:"
    )
    const guide = readFileSync(
      join(sourceRoot, "../../../apps/docs/content/docs/(docs)/database.mdx"),
      "utf8"
    )

    expect(generateId).toContain(`1 to ${MAX_SESSION_ID_LENGTH} characters`)
    expect(guide).toContain(`1 to ${MAX_SESSION_ID_LENGTH} characters`)
  })

  it("accepts only a doc comment, not any comment, above an export", () => {
    expect(
      undocumentedExportsInSource(
        [
          "/* temporary note */",
          "export const plainBlock = 1",
          "/*",
          " * Looks like a doc comment from the closing line alone.",
          " */",
          "export const multiLinePlainBlock = 2",
          "/**/",
          "export const emptyBlock = 3",
          "// line comment",
          "export const lineComment = 4",
          "export const nothing = 5",
          'declare module "augmented" {',
          "  export interface IndentedNothing {}",
          "}"
        ].join("\n")
      )
    ).toEqual([
      "plainBlock",
      "multiLinePlainBlock",
      "emptyBlock",
      "lineComment",
      "nothing",
      "IndentedNothing"
    ])

    expect(
      undocumentedExportsInSource(
        [
          "/** One line. */",
          "export const oneLine = 1",
          "/**",
          " * Several lines.",
          " *",
          " * Mount once at `<basePath>/*` and it dispatches.",
          " */",
          "export function multiLine() {}",
          'declare module "augmented" {',
          "  /** Indented, inside a declare-module or namespace block. */",
          "  export type Indented = string",
          "}"
        ].join("\n")
      )
    ).toEqual([])
  })

  it("fails loudly when a sentinel is renamed, instead of scanning nothing", () => {
    const source = "export interface AuthDatabase {\n  getUser(): void\n}\n"

    expect(() =>
      sliceBetweenMarkers(source, "export interface Renamed {")
    ).toThrow(/Renamed/)
    expect(() =>
      sliceBetweenMarkers(
        source,
        "export interface AuthDatabase {",
        "/** reworded"
      )
    ).toThrow(/reworded/)

    expect(
      sliceBetweenMarkers(source, "export interface AuthDatabase {")
    ).toContain("getUser")
    expect(
      sliceBetweenMarkers(
        source,
        "export interface AuthDatabase {",
        "  getUser"
      )
    ).toBe("export interface AuthDatabase {\n")
  })
})
