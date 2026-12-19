import {
  chmod,
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile
} from "node:fs/promises"
import { resolve } from "node:path"
import type { Jwks } from "./keygen"

const ENV_ASSIGNMENT =
  /^([^\S\r\n]*(?:export[^\S\r\n]+)?([\w.-]+)[^\S\r\n]*=[^\S\r\n]*)("[^"]*"|'[^']*'|`[^`]*`|[^\r\n]*)[^\r\n]*/gm

const EMPTY_VALUE = /^(?:""|''|``|#.*|\s*)$/

async function readExistingFile(path: string) {
  try {
    return await readFile(path, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return ""
    throw error
  }
}

export async function stageKeySet(directory: string, jwks: Jwks) {
  await mkdir(directory, { recursive: true })
  const path = resolve(directory, `jwks.json.${process.pid}.tmp`)
  await writeFile(path, `${JSON.stringify(jwks, null, 2)}\n`)

  return path
}

// Never returns values; they are live secrets.
export async function existingEnvNames(path: string, names: string[]) {
  const contents = await readExistingFile(path)
  const assigned = new Set(
    [...contents.matchAll(ENV_ASSIGNMENT)]
      .filter((match) => !EMPTY_VALUE.test(match[3] ?? ""))
      .map((match) => match[2])
  )

  return names.filter((name) => assigned.has(name))
}

export async function envFileTarget(path: string) {
  return realpath(path).catch(async (error) => {
    if ((await lstat(path).catch(() => undefined))?.isSymbolicLink()) {
      throw new Error(`${path} links to a missing file. Create it first.`)
    }
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return path
    throw error
  })
}

export async function writeEnvFile(
  path: string,
  values: Record<string, string>,
  replace: string[] = []
) {
  let contents = await readExistingFile(path)
  const written: string[] = []

  for (const [name, value] of Object.entries(values)) {
    const matches = [...contents.matchAll(ENV_ASSIGNMENT)].filter(
      (match) => match[2] === name
    )

    if (matches.length > 0) {
      const set = matches.some((match) => !EMPTY_VALUE.test(match[3] ?? ""))
      if (set && !replace.includes(name)) continue
      for (const match of matches.reverse()) {
        contents =
          contents.slice(0, match.index) +
          `${match[1]}${value}` +
          contents.slice(match.index + match[0].length)
      }
    } else {
      const separator = contents && !contents.endsWith("\n") ? "\n" : ""
      contents = `${contents}${separator}${name}=${value}\n`
    }
    written.push(name)
  }

  if (written.length === 0) return written

  const target = await envFileTarget(path)
  const mode = await stat(target).then(
    ({ mode }) => mode & 0o777,
    () => 0o600
  )
  const staged = `${target}.${process.pid}.tmp`
  try {
    await writeFile(staged, contents, { mode })
    await chmod(staged, mode)
    await rename(staged, target)
  } catch (error) {
    await rm(staged, { force: true }).catch(() => {})
    throw error
  }
  return written
}
