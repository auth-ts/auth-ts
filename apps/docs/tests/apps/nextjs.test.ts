import { readdirSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { test } from "vitest"
import { type App, readMigrations } from "./helpers/app"
import { Visitor } from "./helpers/browser"
import { emailCode, emailLabel } from "./helpers/labels"
import { copyNextExample, databaseCommands, saveName, signUp } from "./helpers/next_app"

/** What the browser can load, as one text. */
function readBrowserFiles(app: App): string {
  const directory = app.path(".next/static")

  return readdirSync(directory, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".js"))
    .map((path) => readFileSync(join(directory, path), "utf8"))
    .join("\n")
}

// A new app of create-next-app 16.5 has Cache Components, and older ones don't.
test.for([true, false])(
  "builds and signs in by email, with Cache Components: %s",
  async (cacheComponents, { expect }) => {
    const app = copyNextExample()
    const config = app.read("next.config.ts")
    expect(config).toContain("cacheComponents: true")

    if (!cacheComponents) app.write("next.config.ts", "export default {}")

    // The example has the files that these commands write for a new app.
    const schema = app.read("src/lib/auth-schema.ts")
    const migrations = readMigrations(app)
    rmSync(app.path("src/lib/auth-schema.ts"))
    rmSync(app.path("migrations"), { recursive: true })
    const withoutSpaces = (text: string) => text.replace(/\s/g, "")
    await app.runAll(databaseCommands)
    expect(withoutSpaces(app.read("src/lib/auth-schema.ts"))).toBe(withoutSpaces(schema))
    expect(readMigrations(app)).toEqual(migrations)

    const output = await app.runAll(["pnpm build"])
    expect(output.includes("Cache Components enabled")).toBe(cacheComponents)
    // Only a prerendered page has the part that waits for a request.
    expect(output).toMatch(cacheComponents ? /◐ \/account/ : /ƒ \/account/)

    // People can turn this on in their own app, and then `undefined` isn't the same as left out.
    const strict = await app.run("pnpm exec tsc --noEmit --exactOptionalPropertyTypes")
    expect(strict.output).toBe("")
    expect(strict.code).toBe(0)

    const browserFiles = readBrowserFiles(app)
    expect(browserFiles).toContain("start_signup")
    for (const text of ["node:sqlite", "auth.sqlite", "secret_hash", "code is: "])
      expect(browserFiles).not.toContain(text)

    await app.start(["start"])
    const ada = await Visitor.open(app)

    // Nobody is signed in yet.
    await ada.go("/account")
    await ada.arrive("/sign-in")
    await signUp(app, ada)
    await ada.reload()
    await ada.isSignedInAs("ada@example.com")

    // The browser sends the token, but no script or page has it.
    const [cookie] = await ada.page.context().cookies()
    expect(cookie).toMatchObject({ name: "session_token", httpOnly: true })
    expect(await ada.page.content()).not.toContain(cookie.value.split(".")[1].slice(0, 20))

    await saveName(ada, "Ada")
    await ada.reload()
    expect(await ada.page.getByLabel("Your name").inputValue()).toBe("Ada")

    // Someone else is still signed out, and so is a cookie that isn't valid.
    const grace = await Visitor.open(app)
    await grace.go("/account")
    await grace.arrive("/sign-in")

    await grace.page
      .context()
      .addCookies([{ name: "session_token", value: "invalid", url: app.origin }])

    await grace.go("/account")
    await grace.arrive("/sign-in")

    await ada.signOut()
    const sent = app.expectCode("signin")
    await ada.send({ [emailLabel]: "ada@example.com" }, "Send a code by email")
    await ada.send({ [emailCode]: await sent() }, "Sign in")
    await ada.isSignedInAs("ada@example.com")

    // A tab that still shows Ada can't rename Grace, who signed in since in the same browser.
    await signUp(app, await ada.openTab("/sign-up"), "grace@example.com")
    await saveName(ada, "Ada Lovelace")
    await ada.isSignedInAs("grace@example.com")
    expect(await ada.page.getByLabel("Your name").inputValue()).toBe("")
    await saveName(ada, "Grace")
    await ada.reload()
    expect(await ada.page.getByLabel("Your name").inputValue()).toBe("Grace")

    // Next.js only prints what it refuses while it renders.
    expect(app.log).not.toContain("Error")
  }
)
