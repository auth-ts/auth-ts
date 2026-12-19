import { rename, rm, stat, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import { createInterface } from "node:readline/promises"
import { parseArgs } from "node:util"
import type { JwtAlgorithm } from "@auth-ts/core"
import { keygen } from "./keygen"
import {
  envFileTarget,
  existingEnvNames,
  stageKeySet,
  writeEnvFile
} from "./write"

const USAGE = `Usage: npx @auth-ts/cli <command>

Commands:
  keygen [--alg ES256|RS256|EdDSA] [--out DIR] [--env FILE] [--yes]

Makes a signing key, a secret that encrypts provider tokens and the public
key set, asks whether to keep them, then prints them.
Nothing is written unless you say so. Once written, only what was written
is printed.

  --alg   ES256 (default), RS256 or EdDSA
  --out   where jwks.json goes, default public
  --env   which env file the variables are appended to, default .env
  --yes   write them without asking. A variable the env file already sets is
          still left alone — replacing a live key is only ever answered in
          person. An empty one counts as unset. With no terminal and both
          set, it writes nothing and fails.

Everything printed goes to stdout and everything said goes to stderr, so the
values pipe cleanly on their own.
`

// Basic colours, which terminals remap per theme.
function styler(stream: { isTTY?: boolean }) {
  const plain = !stream.isTTY || process.env.NO_COLOR
  const paint = (code: number, reset = 39) =>
    plain
      ? (value: string) => value
      : (value: string) => `\u001B[${code}m${value}\u001B[${reset}m`

  return {
    name: paint(36),
    key: paint(35),
    // Never 37: white vanishes on light backgrounds.
    value: (value: string) => value,
    punctuation: paint(90),
    path: paint(36),
    ok: paint(32),
    warn: paint(33),
    yes: paint(32),
    no: paint(31)
  }
}

type Style = ReturnType<typeof styler>

const out = styler(process.stdout)
const say = styler(process.stderr)

// One pass, so string braces stay text.
function highlightJson(json: string, style: Style) {
  return json.replace(
    /("(?:[^"\\]|\\.)*")(\s*:)|("(?:[^"\\]|\\.)*")|([[\]{},])/g,
    (match, key, colon, string, punctuation) => {
      if (key) return `${style.key(key)}${style.punctuation(colon)}`
      if (string) return style.value(string)
      if (punctuation) return style.punctuation(punctuation)
      return match
    }
  )
}

const ALGORITHMS: readonly JwtAlgorithm[] = ["ES256", "RS256", "EdDSA"]

// Multi-line values break most env loaders.
function quoteForEnv(pem: string) {
  return `"${pem.trimEnd().replace(/\n/g, "\\n")}"`
}

function fail(message: string): never {
  console.error(`${message}\n`)
  console.error(USAGE)
  process.exit(1)
}

interface KeygenArgs {
  algorithm: JwtAlgorithm
  directory: string
  envPath: string
  yes: boolean
}

function parseKeygenArgs(args: string[]): KeygenArgs {
  let values: { alg: string; out: string; env: string; yes: boolean }
  try {
    values = parseArgs({
      args,
      options: {
        alg: { type: "string", default: "ES256" },
        out: { type: "string", default: "public" },
        env: { type: "string", default: ".env" },
        yes: { type: "boolean", short: "y", default: false }
      },
      allowPositionals: false
    }).values
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error))
  }

  // Nobody types a header value from memory.
  const algorithm = ALGORITHMS.find(
    (candidate) => candidate.toUpperCase() === values.alg.toUpperCase()
  )
  if (!algorithm) {
    return fail(`Unknown algorithm "${values.alg}". Use ES256, RS256 or EdDSA.`)
  }

  return {
    algorithm,
    directory: resolve(process.cwd(), values.out),
    envPath: resolve(process.cwd(), values.env),
    yes: values.yes
  }
}

// Without a terminal, nobody can answer
async function confirm(question: string) {
  if (!process.stdin.isTTY) return false

  const prompt = createInterface({
    input: process.stdin,
    output: process.stderr
  })
  try {
    const choices = `${say.punctuation("[")}${say.yes("y")}${say.punctuation("/")}${say.no("N")}${say.punctuation("]")}`
    // Ctrl-D answers no instead of crashing.
    const answer = await prompt
      .question(`${question} ${choices} `)
      .catch(() => "")
    return /^y(es)?$/i.test(answer.trim())
  } finally {
    prompt.close()
  }
}

async function runKeygen(args: string[]) {
  const options = parseKeygenArgs(args)
  const { privateKeyPem, secret, jwks } = await keygen(options)

  const values = {
    JWT_PRIVATE_KEY: quoteForEnv(privateKeyPem),
    AUTH_SECRET: secret
  }

  const write =
    options.yes ||
    (await confirm(
      `Write ${say.path(options.envPath)} and ${say.path(`${options.directory}/jwks.json`)}?`
    ))

  const jwksPath = resolve(options.directory, "jwks.json")
  let written = Object.keys(values)
  if (write) {
    // Replacing a live key always asks.
    const approved: string[] = []
    const kept: string[] = []
    for (const name of await existingEnvNames(options.envPath, written)) {
      if (
        await confirm(
          `${name} is already set in ${options.envPath}. Overwrite it?`
        )
      )
        approved.push(name)
      else kept.push(name)
    }
    // One writer, so key and set match.
    const lock = `${await envFileTarget(options.envPath)}.lock`
    await writeFile(lock, "", { flag: "wx" }).catch((error) => {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
      throw new Error(
        `Another keygen is writing ${options.envPath}. If none is running, delete ${lock}.`
      )
    })
    try {
      const staged = kept.includes("JWT_PRIVATE_KEY")
        ? undefined
        : await stageKeySet(options.directory, jwks)
      try {
        written = await writeEnvFile(
          options.envPath,
          Object.fromEntries(
            Object.entries(values).filter(([name]) => !kept.includes(name))
          ),
          approved
        )
      } catch (error) {
        if (staged) await rm(staged, { force: true })
        throw error
      }
      if (staged && written.includes("JWT_PRIVATE_KEY")) {
        await rename(staged, jwksPath)
      } else if (staged) {
        await rm(staged, { force: true })
      }
    } finally {
      await rm(lock, { force: true })
    }
    if (options.yes && !process.stdin.isTTY && written.length === 0) {
      throw new Error(
        `${Object.keys(values).join(" and ")} are already set in ${options.envPath}. To replace them, run keygen in a terminal.`
      )
    }
  }

  for (const [name, value] of Object.entries(values)) {
    if (!written.includes(name)) continue
    console.log(`${out.name(name)}${out.punctuation("=")}${out.value(value)}\n`)
  }
  const wroteKey = written.includes("JWT_PRIVATE_KEY")
  if (wroteKey) {
    console.log(
      `${out.name("jwks.json")}\n${highlightJson(JSON.stringify(jwks, null, 2), out)}`
    )
  }
  if (!write) return

  for (const name of Object.keys(values)) {
    if (!written.includes(name)) {
      console.error(say.warn(`Left ${name} as it was.`))
    }
  }
  if (
    process.platform !== "win32" &&
    (await stat(options.envPath)).mode & 0o077
  ) {
    const quoted = `'${options.envPath.replaceAll("'", "'\\''")}'`
    console.error(
      say.warn(
        `Other accounts have access to ${options.envPath}. Run chmod 600 ${quoted}.`
      )
    )
  }

  // The kept key needs its own jwks.json.
  if (!wroteKey) {
    console.error(
      say.warn(
        `Left ${jwksPath} alone: it belongs to the key already in ${options.envPath}.`
      )
    )
    return
  }

  console.error(
    `${say.ok("Wrote")} ${say.path(options.envPath)} ${say.ok("and")} ${say.path(jwksPath)}`
  )
}

const [command, ...rest] = process.argv.slice(2)

switch (command) {
  case "keygen":
    await runKeygen(rest).catch((error) => {
      console.error(error instanceof Error ? error.message : String(error))
      process.exit(1)
    })
    break
  case undefined:
  case "help":
  case "--help":
  case "-h":
    console.log(USAGE)
    break
  default:
    fail(`Unknown command "${command}".`)
}
