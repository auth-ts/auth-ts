import type { Response as PageResponse } from "playwright-core"
import type { App } from "./app"
import type { Visitor } from "./browser"
import { copyExample } from "./example"
import { emailLabel, signUpCode } from "./labels"

/** A copy of the Next.js example with the packed library, before it has any tables. */
export const copyNextExample = (secrets?: Record<string, string>): App =>
  copyExample("nextjs-app-router", secrets)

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
