import { mkdir, readFile, rm, stat } from "node:fs/promises"
import { resolve } from "node:path"
import { createInterface } from "node:readline/promises"
import { parseArgs } from "node:util"
import type { JwtAlgorithm } from "@auth-ts/core"
import { keygen, keySetFor } from "./keygen"
import {
  existingEnvNames,
  existingEnvValue,
  replaceFile,
  writeEnvFile
} from "./write"

const USAGE = `Usage: npx @auth-ts/cli <command>

Commands:
  keygen [--alg ES256|RS256|EdDSA] [--out DIR] [--env FILE] [--yes]

Makes a signing key, a secret that encrypts provider tokens and the public
key set, asks whether to keep them, then prints them.
Nothing is written unless you say so. Once written, only what was written
is printed. A key it keeps, from the env file or the environment, gets its
jwks.json written from it when that file is missing.

  --alg   ES256 (default), RS256 or EdDSA
  --out   where jwks.json goes, default public
  --env   which env file the variables are appended to, default .env
  --yes   write them without asking. A variable the env file or the
          environment already sets is still left alone — replacing a live
          key is only ever answered in person. An empty one counts as unset.
          With no terminal, both set and jwks.json present, it writes
          nothing and fails.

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

function absent(error: NodeJS.ErrnoException) {
  if (error.code === "ENOENT") return undefined
  throw error
}

// Without a terminal, nobody can answer
async function ask(question: string, [first, second]: [string, string]) {
  if (!process.stdin.isTTY) return ""

  const prompt = createInterface({
    input: process.stdin,
    output: process.stderr
  })
  try {
    const choices = `${say.punctuation("[")}${say.yes(first)}${say.punctuation("/")}${say.no(second)}${say.punctuation("]")}`
    // Ctrl-D picks the default, not a crash.
    const answer = await prompt
      .question(`${question} ${choices} `)
      .catch(() => "")
    return answer.trim()
  } finally {
    prompt.close()
  }
}

const YES = /^y(es)?$/i
const NAMES = ["JWT_PRIVATE_KEY", "AUTH_SECRET"]

async function runKeygen(args: string[]) {
  const options = parseKeygenArgs(args)
  const { envPath } = options
  const jwksPath = resolve(options.directory, "jwks.json")
  const generated = await keygen(options)

  // Never put the key in the message.
  const keySetFrom = async (pem: string | undefined, source: string) => {
    const jwks =
      pem && (await keySetFor(pem, options.algorithm).catch(() => undefined))
    if (!jwks) {
      throw new Error(
        `JWT_PRIVATE_KEY in ${source} is not an ${options.algorithm} private key. Run keygen with the --alg it was made with.`
      )
    }
    return jwks
  }

  const environment = NAMES.filter((name) => process.env[name])
  const inFile =
    environment.length > 0 ? await existingEnvNames(envPath, environment) : []
  const fromEnvironment = environment.filter((name) => !inFile.includes(name))
  const jwksMissing =
    fromEnvironment.includes("JWT_PRIVATE_KEY") &&
    !(await stat(jwksPath).catch(absent))
  const newKeys =
    jwksMissing &&
    !options.yes &&
    /^n(ew)?$/i.test(
      await ask(
        "JWT_PRIVATE_KEY is set in the environment. Generate jwks.json from the existing private key, or make new keys?",
        ["Existing", "new"]
      )
    )
  const kept = newKeys
    ? fromEnvironment.filter((name) => name !== "JWT_PRIVATE_KEY")
    : fromEnvironment

  let jwks = generated.jwks
  let derivedFrom: string | undefined
  if (jwksMissing && !newKeys) {
    derivedFrom = "the environment"
    jwks = await keySetFrom(process.env.JWT_PRIVATE_KEY, derivedFrom)
  }
  if (kept.length > 0) {
    console.error(say.warn(`Using ${kept.join(" and ")} from the environment.`))
  }

  const values = Object.fromEntries(
    Object.entries({
      JWT_PRIVATE_KEY: quoteForEnv(generated.privateKeyPem),
      AUTH_SECRET: generated.secret
    }).filter(([name]) => !kept.includes(name))
  )

  const write =
    options.yes ||
    YES.test(
      await ask(
        `Write ${say.path(envPath)} and ${say.path(jwksPath)}${derivedFrom ? " from the key in the environment" : ""}?`,
        ["y", "N"]
      )
    )

  let written = Object.keys(values)
  if (write) {
    // Replacing a live key always asks.
    const approved: string[] = []
    const left: string[] = []
    for (const name of await existingEnvNames(envPath, written)) {
      if (
        YES.test(
          await ask(`${name} is already set in ${envPath}. Overwrite it?`, [
            "y",
            "N"
          ])
        )
      )
        approved.push(name)
      else left.push(name)
    }
    if (
      left.includes("JWT_PRIVATE_KEY") &&
      !(await stat(jwksPath).catch(absent))
    ) {
      derivedFrom = envPath
      jwks = await keySetFrom(
        await existingEnvValue(envPath, "JWT_PRIVATE_KEY"),
        envPath
      )
    }
    let restore: (() => Promise<void>) | undefined
    const publish = async () => {
      await mkdir(options.directory, { recursive: true })
      const previous = await readFile(jwksPath, "utf8").catch(absent)
      await replaceFile(jwksPath, `${JSON.stringify(jwks, null, 2)}\n`, 0o666)
      restore = () =>
        previous === undefined
          ? rm(jwksPath)
          : replaceFile(jwksPath, previous, 0o666)
    }
    written = await (async () => {
      if (derivedFrom) await publish()
      return writeEnvFile(
        envPath,
        Object.fromEntries(
          Object.entries(values).filter(([name]) => !left.includes(name))
        ),
        approved,
        async (names) => {
          if (names.includes("JWT_PRIVATE_KEY")) await publish()
        }
      )
    })().catch(async (error: unknown) => {
      await restore?.().catch(() => {
        console.error(
          say.warn(
            `${jwksPath} no longer matches ${envPath}. Run keygen again in a terminal.`
          )
        )
      })
      throw error
    })
    if (
      options.yes &&
      !process.stdin.isTTY &&
      written.length === 0 &&
      !derivedFrom
    ) {
      throw new Error(
        `${NAMES.join(" and ")} are already set in ${kept.length > 0 ? `${envPath} or the environment` : envPath}. To replace them, run keygen in a terminal.`
      )
    }
  }

  for (const [name, value] of Object.entries(values)) {
    if (!written.includes(name)) continue
    console.log(`${out.name(name)}${out.punctuation("=")}${out.value(value)}\n`)
  }
  const wroteKey = written.includes("JWT_PRIVATE_KEY")
  if (wroteKey || derivedFrom) {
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
  const envStat = await stat(envPath).catch(absent)
  if (process.platform !== "win32" && envStat && envStat.mode & 0o077) {
    const quoted = `'${envPath.replaceAll("'", "'\\''")}'`
    console.error(
      say.warn(
        `Other accounts have access to ${envPath}. Run chmod 600 ${quoted}.`
      )
    )
  }
  if (newKeys && wroteKey) {
    console.error(
      say.warn(
        `JWT_PRIVATE_KEY is also set in the environment and usually overrides ${envPath}. Change it there to the new key, or remove it.`
      )
    )
  }

  if (wroteKey) {
    console.error(
      `${say.ok("Wrote")} ${say.path(envPath)} ${say.ok("and")} ${say.path(jwksPath)}`
    )
  } else if (derivedFrom) {
    console.error(
      `${say.ok("Wrote")} ${say.path(jwksPath)} ${say.ok(`from the key in ${derivedFrom}`)}`
    )
  } else {
    // The kept key needs its own jwks.json.
    console.error(
      say.warn(
        `Left ${jwksPath} alone: it belongs to the key already in ${kept.includes("JWT_PRIVATE_KEY") ? "the environment" : envPath}.`
      )
    )
  }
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
