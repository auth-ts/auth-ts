import { execFile } from "node:child_process"
import { join, resolve } from "node:path"

const packageDirectory = resolve(import.meta.dirname, "../..")

// After writing a schema for the first time.
export const foundNothing =
  "\nIt didn't exist, so no previous schema was compared. If your database already has tables, the next migration can delete their data. Review it before you apply it."

export function runCLI(
  directory: string,
  ...parameters: string[]
): Promise<{ code: number; output: string }> {
  const jiti = join(packageDirectory, "node_modules/jiti/lib/jiti-cli.mjs")
  const cli = join(packageDirectory, "src/cli.ts")

  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [jiti, cli, ...parameters],
      {
        cwd: directory,
        // Without the other variables of this process, because the CLI would use them as bindings.
        env: {
          PATH: process.env.PATH,
          DATABASE_URL: "postgresql://user:password@localhost/db"
        }
      },
      (error, stdout, stderr) =>
        resolve({ code: Number(error?.code ?? 0), output: `${stdout}${stderr}`.trim() })
    )
  })
}

export const config = `import { env } from "cloudflare:workers"
import { createAuth } from "@auth-ts/auth"
import { sqlAdapter } from "@auth-ts/auth/adapters/sql"

const send = async () => {}

const provider = {
  clientId: "a",
  clientSecret: "a",
  authorizationURL: "https://example.com/authorize",
  tokenURL: "https://example.com/token",
  scopes: [],
  getUser: send
}

export const auth = createAuth({
  database: sqlAdapter(
    { query: env.DB.query, transaction: env.DB.transaction },
    { dialect: "sqlite" }
  ),
  emailAddress: {
    sendCode: send
  },
  password: { reset: { emailAddress: true } },
  rateLimit: "memory"
})
`
