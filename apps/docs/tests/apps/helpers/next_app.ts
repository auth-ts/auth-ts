import { execFileSync } from "node:child_process"
import { cpSync, lstatSync, mkdtempSync, rmSync } from "node:fs"
import { join, resolve } from "node:path"
import type { Response as PageResponse } from "playwright-core"
import { inject, onTestFinished } from "vitest"
import { App } from "./app"
import type { Visitor } from "./browser"
import { emailLabel, signUpCode } from "./labels"

const example = resolve("../../examples/nextjs-app-router")

/** A copy of the Next.js example with the packed library, before it has any tables. */
export function copyNextExample(secrets: Record<string, string> = {}): App {
  const directory = mkdtempSync(join(inject("runDirectory"), "next-"))

  onTestFinished(() => {
    if (!process.env.KEEP_APPS) rmSync(directory, { recursive: true, force: true })
  })

  // Includes new files that aren't committed yet, but no builds or databases.
  const files = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--deduplicate"],
    { cwd: example, encoding: "utf8" }
  )

  for (const file of files.split("\0").filter(Boolean)) {
    // The copy of a symlink would still go to the original, and the tests write to these files.
    if (!lstatSync(join(example, file)).isFile()) throw new Error(`Not a file: ${file}`)
    cpSync(join(example, file), join(directory, file))
  }

  const app = new App(directory, secrets)
  const { dependencies, devDependencies } = JSON.parse(app.read("package.json"))

  for (const name of Object.keys({ ...dependencies, ...devDependencies }))
    app.link(name, join(example, "node_modules", name))

  return app
}

/** The commands of the guide that create the tables. */
export const databaseCommands = [
  "pnpm exec auth-ts generate",
  "pnpm exec drizzle-kit generate --name auth",
  "pnpm exec drizzle-kit migrate"
]

export async function signUp(
  app: App,
  visitor: Visitor,
  emailAddress = "ada@example.com"
): Promise<void> {
  await visitor.go("/sign-up")
  const sent = app.expectCode("signup")
  await visitor.send({ [emailLabel]: emailAddress }, "Continue")
  await visitor.send({ [signUpCode]: await sent() }, "Create account")
  await visitor.isSignedInAs(emailAddress)
}

/** Saves a name with the Server Action, and returns its response. */
export async function saveName(visitor: Visitor, name: string): Promise<PageResponse> {
  const { page } = visitor
  const sent = page.waitForResponse((response) => response.request().method() === "POST")
  await visitor.send({ "Your name": name }, "Save")
  const response = await sent
  // The rest of it has the page, which checks the session again while it renders.
  await response.finished()
  return response
}

export async function getCookies(response: PageResponse): Promise<string[]> {
  const headers = await response.headersArray()
  return headers.filter(({ name }) => name.toLowerCase() === "set-cookie").map(({ value }) => value)
}
