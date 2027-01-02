import { type ChildProcess, execFile, spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from "node:fs"
import { createServer } from "node:net"
import { dirname, join, resolve } from "node:path"
import { onTestFinished } from "vitest"
import { type Config, configure, initial, type Setup } from "../../../src/lib/config"

// In the workspace, so that Vite can serve the linked packages. No folder above it has packages that
// an app could find without installing them.
export const appsDirectory = resolve("../../.apps")
export const packageDirectory = join(appsDirectory, "package")

const starter = resolve("tests/apps/starter")

export interface RunResult {
  code: number
  output: string
}

export class App {
  port = 0
  #log = ""
  #server: ChildProcess | undefined

  constructor(
    readonly directory: string,
    /** What the developer fills in. */
    readonly secrets: Record<string, string>
  ) {}

  path = (name: string) => join(this.directory, name)
  read = (name: string) => readFileSync(this.path(name), "utf8")
  exists = (name: string) => existsSync(this.path(name))

  get origin() {
    return `http://localhost:${this.port}`
  }

  write(name: string, source: string): void {
    mkdirSync(dirname(this.path(name)), { recursive: true })
    writeFileSync(this.path(name), source + "\n")
  }

  /** Runs a command as it's written in the instructions. */
  async run(command: string): Promise<RunResult> {
    return await new Promise((done) => {
      const process = execFile(
        "sh",
        ["-c", command],
        { cwd: this.directory, env: this.#environment() },
        (error, stdout, stderr) => {
          const code = typeof error?.code === "number" ? error.code : error ? 1 : 0
          done({ code, output: stdout + stderr })
        }
      )

      // Nobody is there to answer a question.
      process.stdin?.end()
    })
  }

  async runAll(commands: string[]): Promise<string> {
    let all = ""

    for (const command of commands) {
      const { code, output } = await this.run(command)
      if (code !== 0) throw new Error(`${command}\nexited with ${code}:\n${output}`)
      all += output
    }

    return all
  }

  #environment(): NodeJS.ProcessEnv {
    // Vitest's own variables would change how the app runs.
    const { NODE_ENV: _, VITEST: __, VITE_USER_NODE_ENV: ___, ...environment } = process.env

    return {
      ...environment,
      CI: "1",
      // The app isn't in the workspace, so pnpm would want to install it first.
      pnpm_config_verify_deps_before_run: "false",
      WRANGLER_SEND_METRICS: "false"
    }
  }

  /** Makes the packages of a command like `pnpm add pg` available, and nothing else. */
  install(command: string): void {
    for (const line of command.split("\n")) {
      if (!line.startsWith("pnpm add ")) throw new Error("Not an install command: " + line)

      const names = line
        .replace("pnpm add ", "")
        .split(" ")
        .filter((name) => !name.startsWith("-"))

      for (const name of names) this.link(name.replace(/(?<=.)@.*$/, ""))
    }
  }

  /** The source is another name that the docs have a version of this package by. */
  link(name: string, source = name): void {
    const directory =
      name === "@auth-ts/auth" ? packageDirectory : realpathSync(resolve("node_modules", source))

    const target = this.path("node_modules/" + name)
    if (existsSync(target)) return
    mkdirSync(dirname(target), { recursive: true })
    symlinkSync(directory, target, "dir")
    const { bin, publishConfig } = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"))
    const files = publishConfig?.bin ?? bin ?? {}

    for (const [command, file] of Object.entries<string>(
      typeof files === "string" ? { [name.split("/").at(-1)!]: files } : files
    )) {
      const shim = this.path("node_modules/.bin/" + command)
      mkdirSync(dirname(shim), { recursive: true })
      writeFileSync(shim, `#!/bin/sh\nexec node "${join(directory, file)}" "$@"\n`)
      chmodSync(shim, 0o755)
    }
  }

  /** Copies what the configurator shows, as its notes say. */
  copy({ files, fileInfo }: Pick<Setup, "files" | "fileInfo">, skip: string[] = []): void {
    for (const [path, source] of Object.entries(files)) {
      if (skip.includes(path)) continue

      if (path === ".env") {
        this.write(path, this.#fillIn(source))
      } else if (path === ".gitignore") {
        appendFileSync(this.path(path), source + "\n")
      } else if (path === "tsconfig.json") {
        const current = readJSONWithComments(this.read(path))
        const { compilerOptions, ...others } = JSON.parse(`{${source}}`)

        this.write(
          path,
          JSON.stringify(
            {
              ...current,
              ...others,
              compilerOptions: { ...current.compilerOptions, ...compilerOptions }
            },
            null,
            2
          )
        )
      } else if (fileInfo[path].action === "merge") {
        throw new Error("Merge this by hand: " + path)
      } else {
        this.write(path, source)
      }
    }
  }

  #fillIn(source: string): string {
    return source.replace(/^(\w+)=(.*)$/gm, (_, name: string, value: string) => {
      const filled = this.secrets[name] ?? value
      if (filled === "") throw new Error("The test has no value for " + name)
      return `${name}=${filled}`
    })
  }

  /** Runs `pnpm dev`, on a port that is free. */
  async start(): Promise<void> {
    this.port ||= await getFreePort()

    const server = spawn("pnpm", ["dev", "--port", String(this.port), "--strictPort"], {
      cwd: this.directory,
      detached: true,
      env: {
        ...this.#environment(),
        // macOS can report old changes of new files, which would reload the page in the middle of a test.
        CHOKIDAR_USEPOLLING: "1",
        NODE_OPTIONS: `--import ${resolve("tests/apps/offline.mjs")}`
      }
    })

    this.#server = server
    for (const stream of [server.stdout, server.stderr])
      stream.on("data", (data) => (this.#log += String(data)))

    onTestFinished(() => this.stop())

    await this.#waitFor(async () => {
      if (server.exitCode !== null) throw new Error("The server stopped:\n" + this.#log)
      return await fetch(this.origin).then(
        (response) => response.ok,
        () => false
      )
    })
  }

  async stop(): Promise<void> {
    const server = this.#server
    if (server?.pid === undefined || server.exitCode !== null || server.signalCode !== null) return
    this.#server = undefined
    const stopped = new Promise((done) => server.once("close", done))

    // pnpm starts the server as another process of this group.
    process.kill(-server.pid, "SIGTERM")
    await stopped
  }

  async #waitFor(check: () => boolean | Promise<boolean>): Promise<void> {
    for (const start = Date.now(); Date.now() - start < 20_000;) {
      if (await check()) return
      await new Promise((done) => setTimeout(done, 100))
    }

    throw new Error("Nothing happened in time:\n" + this.#log.slice(-3000))
  }

  /** The code that the terminal shows next. Call this before the page asks for one. */
  expectCode(purpose: string): () => Promise<string> {
    const from = this.#log.length
    const pattern = new RegExp(`Your ${purpose} code is: (\\w+)`)

    return async () => {
      await this.#waitFor(() => pattern.test(this.#log.slice(from)))
      return pattern.exec(this.#log.slice(from))![1]
    }
  }

  get log() {
    return this.#log
  }
}

/** Without its comments and trailing commas. Paths like `./src/*` are in strings, so those stay. */
function readJSONWithComments(source: string) {
  const json = source
    .replace(/("(?:[^"\\]|\\.)*")|\/\*[^]*?\*\/|\/\/.*/g, (_, text = "") => text)
    .replace(/,(?=\s*[}\]])/g, "")

  return JSON.parse(json)
}

export async function getFreePort(): Promise<number> {
  return await new Promise((done, fail) => {
    const server = createServer()
    server.once("error", fail)

    server.listen(0, "localhost", () => {
      const { port } = server.address() as { port: number }
      server.close(() => done(port))
    })
  })
}

/** A new app, as the first command of the instructions makes it. */
export function createStarterApp(secrets: Record<string, string> = {}): App {
  mkdirSync(appsDirectory, { recursive: true })
  const directory = mkdtempSync(join(appsDirectory, "app-"))

  onTestFinished(() => {
    if (!process.env.KEEP_APPS) rmSync(directory, { recursive: true, force: true })
  })

  cpSync(starter, directory, { recursive: true })
  const app = new App(directory, { ...defaultSecrets, ...secrets })
  app.write(".gitignore", app.read("gitignore"))
  rmSync(app.path("gitignore"))

  const { dependencies, devDependencies } = JSON.parse(app.read("package.json"))
  for (const name of Object.keys({ ...dependencies, ...devDependencies })) app.link(name)
  return app
}

const defaultSecrets = {
  GOOGLE_CLIENT_ID: "google-client",
  GOOGLE_CLIENT_SECRET: "google-secret-that-is-only-for-tests",
  GITHUB_CLIENT_ID: "github-client",
  GITHUB_CLIENT_SECRET: "github-secret-that-is-only-for-tests",
  TOTP_ENCRYPTION_KEY: randomBytes(32).toString("base64")
}

export const getStep = (setup: Setup, id: Setup["steps"][number]["id"]) =>
  setup.steps.find((step) => step.id === id)!

export const getCommand = (setup: Setup, title: string) =>
  setup.steps.flatMap(({ commands }) => commands).find((command) => command.title === title)!.code

/** Follows the instructions for a new app, except for the server that the database may need. */
export async function createApp(
  choices: Partial<Config>,
  secrets: Record<string, string> = {}
): Promise<{ app: App; setup: Setup; output: string }> {
  const setup = configure({ ...initial, ...choices })
  const app = createStarterApp(secrets)
  app.install(getCommand(setup, "Install the packages"))
  app.copy(setup)

  const commands = getStep(setup, "database")
    .commands.map(({ code }) => code)
    .filter((code) => !code.startsWith("docker "))

  const output = await app.runAll(commands)
  return { app, setup, output }
}

/** The SQL of each migration, the oldest first. */
export const readMigrations = (app: App): string[] =>
  readdirSync(app.path("migrations"))
    .sort()
    .map((name) => app.read(`migrations/${name}/migration.sql`))
