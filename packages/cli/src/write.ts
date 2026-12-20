import { randomUUID } from "node:crypto"
import {
  chmod,
  lstat,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile
} from "node:fs/promises"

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

// Callers must never print what this returns.
export async function existingEnvValue(path: string, name: string) {
  const value = [...(await readExistingFile(path)).matchAll(ENV_ASSIGNMENT)]
    .filter((match) => match[2] === name && !EMPTY_VALUE.test(match[3] ?? ""))
    .at(-1)?.[3]

  return value && /^["'`]/.test(value)
    ? value.slice(1, -1)
    : value?.replace(/#.*/, "").trim()
}

export async function writeEnvFile(
  path: string,
  values: Record<string, string>,
  replace: string[] = [],
  beforeWrite?: (written: string[]) => Promise<void>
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

  await beforeWrite?.(written)
  await replaceFile(path, contents, 0o600)
  return written
}

// A failed write keeps the old file
export async function replaceFile(
  path: string,
  contents: string,
  mode: number
) {
  const missing = (error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined
    throw error
  }
  const target = await realpath(path).catch(
    async (error: NodeJS.ErrnoException) => {
      missing(error)
      if (await lstat(path).catch(missing))
        throw new Error(`${path} is a symlink to a missing file.`)
      return path
    }
  )
  const existing = await stat(target).catch(missing)
  const temp = `${target}.${randomUUID()}.tmp`
  try {
    await writeFile(temp, contents, { mode, flag: "wx" })
    if (existing) await chmod(temp, existing.mode & 0o7777)
    await rename(temp, target)
  } catch (error) {
    await rm(temp, { force: true })
    throw error
  }
}
