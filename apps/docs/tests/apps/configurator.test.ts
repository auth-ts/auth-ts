import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import type { BrowserContextOptions, Page } from "playwright-core"
import { beforeAll, expect, onTestFinished, test } from "vitest"
import { getFreePort } from "./helpers/app"
import { getBrowser } from "./helpers/browser"

let origin = ""

// The pages that are deployed, so this needs `pnpm --filter docs build` first.
beforeAll(async () => {
  if (!existsSync("dist/client/docs/configurator/index.html")) throw new Error("Build the docs")
  const port = await getFreePort()
  origin = `http://127.0.0.1:${port}`

  const server = spawn(process.execPath, [
    "node_modules/vite/bin/vite.js",
    "preview",
    "--port",
    String(port),
    "--strictPort"
  ])

  while (
    !(await fetch(origin).then(
      ({ ok }) => ok,
      () => false
    ))
  )
    await new Promise((done) => setTimeout(done, 100))

  return () => server.kill()
})

async function open(path: string, options: BrowserContextOptions = {}): Promise<Page> {
  const context = await (
    await getBrowser()
  ).newContext({
    permissions: ["clipboard-read", "clipboard-write"],
    ...options
  })

  context.setDefaultTimeout(10_000)
  onTestFinished(() => context.close())
  const page = await context.newPage()
  const problems: string[] = []
  page.on("pageerror", (error) => problems.push(String(error)))
  onTestFinished(() => expect(problems).toEqual([]))
  await page.goto(origin + path)
  await waitForReact(page)
  return page
}

const waitForReact = (page: Page) =>
  page.waitForFunction(() =>
    Object.keys(document.querySelector("#nd-page button") ?? {}).some((key) =>
      key.startsWith("__reactProps")
    )
  )

const getClipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText())
const getChoice = (page: Page, name: string) => page.getByRole("checkbox", { name, exact: true })
const getSelect = (page: Page, name: string) => page.getByRole("combobox", { name, exact: true })

const getButton = (page: Page, name: string) => page.getByRole("button", { name, exact: true })

test("keeps the choices when someone reads a guide and goes back", async () => {
  const page = await open("/docs/configurator")
  await getSelect(page, "Your app").selectOption("existing")
  await getSelect(page, "Database").selectOption("Postgres")
  await getChoice(page, "Password").check()
  await getChoice(page, "Two-step verification").check()
  await getButton(page, "drizzle.config.ts").click()
  const warning = page.getByText("Don’t replace this file.")
  await warning.waitFor()

  await page.getByRole("link", { name: "Set up two-step verification" }).click()
  await page.waitForURL("**/docs/account/two-factor?path=Authenticator+app")
  await page.goBack()
  await warning.waitFor()
  expect(await getSelect(page, "Your app").inputValue()).toBe("existing")
  expect(await getSelect(page, "Database").inputValue()).toBe("Postgres")
  expect(await getChoice(page, "Two-step verification").isChecked()).toBe(true)

  await page.reload()
  await warning.waitFor()
  await getButton(page, "Reset").click()
  await page.getByText("Your server settings.").waitFor()
  await page.reload()
  await waitForReact(page)
  expect(await getChoice(page, "Password").isChecked()).toBe(false)

  // What another version of this page saved, or anyone else.
  for (const saved of ["{", '"x"', '{"config":{"database":"Oracle","email":1},"file":{}}']) {
    await page.evaluate((value) => sessionStorage.setItem("auth-ts-configurator", value), saved)
    await page.reload()
    await waitForReact(page)
    expect(await getSelect(page, "Database").inputValue()).toBe("SQLite")
    expect(await getChoice(page, "Email code").isChecked()).toBe(true)
  }
})

test("shows another file when a choice takes away the one that was open", async () => {
  const page = await open("/docs/configurator")
  await getChoice(page, "Passkeys").check()
  await getButton(page, "add-passkey.tsx").click()
  await getButton(page, "Copy src/routes/add-passkey.tsx").waitFor()
  await getChoice(page, "Passkeys").uncheck()
  await getButton(page, "Copy src/lib/auth.ts").waitFor()
  // It was only hidden.
  await getChoice(page, "Passkeys").check()
  await getButton(page, "Copy src/routes/add-passkey.tsx").waitFor()
})

test("says next to the choices what is missing", async () => {
  const page = await open("/docs/configurator")
  await getChoice(page, "Email code").uncheck()
  const methods = page.getByRole("group", { name: "Sign-in methods" })
  const error = methods.getByRole("alert")
  await error.waitFor()

  expect(await methods.getAttribute("aria-describedby")).toBe(await error.getAttribute("id"))
  expect(await page.getByRole("heading", { level: 2 }).count()).toBe(0)
  await getChoice(page, "Password").check()
  await error.waitFor({ state: "detached" })

  await getChoice(page, "Two-step verification").check()
  const steps = page.getByRole("group", { name: "Second step" })
  await steps.getByRole("checkbox", { name: "Authenticator app" }).uncheck()
  await steps.getByRole("alert").waitFor()
  await steps.getByRole("checkbox", { name: "Email code" }).check()
  await steps.getByRole("alert").waitFor({ state: "detached" })
  const status = page.getByRole("status").filter({ hasText: "files for" })
  expect(await status.textContent()).toMatch(/^\d+ files for Password on SQLite$/)
})

test("copies what is shown, and never says so about something else", async () => {
  const page = await open("/docs/configurator")
  const copy = getButton(page, "Copy src/lib/auth.ts")
  await copy.click()
  await copy.getByText("Copied").waitFor()
  expect(await getClipboard(page)).toContain("signinCode: true")

  // The button stays, but its code is now another one.
  await getChoice(page, "Password").check()
  expect(await copy.getByRole("status").textContent()).toBe("")
  await copy.click()
  expect(await getClipboard(page)).toContain("password: true")
  await copy.getByText("Copied").waitFor()
  await getButton(page, "session.ts").click()
  const other = getButton(page, "Copy src/lib/session.ts")
  expect(await other.getByRole("status").textContent()).toBe("")

  // An answer for the last file comes after another one was opened.
  await page.evaluate(() => {
    navigator.clipboard.writeText = () =>
      new Promise((done) => Object.assign(window, { finishCopy: done }))
  })

  await other.click()
  await getButton(page, "run-action.ts").click()
  await page.evaluate(() => (window as unknown as { finishCopy(): void }).finishCopy())
  await page.waitForTimeout(200)
  const last = getButton(page, "Copy src/lib/run-action.ts")
  expect(await last.getByRole("status").textContent()).toBe("")

  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new DOMException("", "NotAllowedError"))
  })

  await last.click()
  await last.getByText("Couldn’t copy. Select the code instead.").waitFor()
  // Without HTTPS, browsers don't have it at all.
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }))
  await last.click()
  await last.getByText("Couldn’t copy. Select the code instead.").waitFor()
})

test("works with a keyboard, and shows where the focus is", async () => {
  const page = await open("/docs/configurator")
  await getChoice(page, "Email code").focus()

  const getOutline = () =>
    page.evaluate(() => {
      const element = document.activeElement!
      const shown = element.matches("input[type=checkbox]") ? element.nextElementSibling! : element
      const { outlineStyle, outlineWidth } = getComputedStyle(shown)
      return outlineStyle !== "none" && Number.parseFloat(outlineWidth) >= 2
    })

  await page.keyboard.press("Tab")
  expect(await getOutline()).toBe(true)
  await page.keyboard.press("Space")
  expect(await getChoice(page, "Text message").isChecked()).toBe(true)

  const file = getButton(page, "sign-in.tsx")
  await file.focus()
  await page.keyboard.press("Enter")
  expect(await file.getAttribute("aria-pressed")).toBe("true")
  expect(await getOutline()).toBe(true)
  const copy = getButton(page, "Copy src/routes/sign-in.tsx")
  await copy.focus()
  await page.keyboard.press("Enter")
  await copy.getByText("Copied").waitFor()
  expect(await getClipboard(page)).toContain("PhoneCodeForm")
})

test("fits on a phone, with a shortcut to the files", async () => {
  const page = await open("/docs/configurator", {
    viewport: { width: 360, height: 700 },
    isMobile: true,
    hasTouch: true
  })

  for (const name of ["Password", "Passkeys", "Google", "GitHub", "Text message"])
    await getChoice(page, name).check()

  for (const database of ["SQLite", "Cloudflare D1", "MongoDB"]) {
    await getSelect(page, "Database").selectOption(database)
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(width, database).toBeLessThanOrEqual(360)
  }

  const heading = page.getByRole("heading", { name: "Copy the files" })

  const isVisible = () =>
    heading.evaluate((element) => {
      const { top, bottom } = element.getBoundingClientRect()
      return top >= 0 && bottom <= innerHeight
    })

  await page.evaluate(() => scrollTo(0, 0))
  expect(await isVisible()).toBe(false)
  await page.getByRole("link", { name: /^View \d+ files$/ }).tap()
  await expect.poll(isVisible).toBe(true)
  // The header on top of the page doesn't hide it.
  const box = (await heading.boundingBox())!

  const shown = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.textContent, [
    box.x + 10,
    box.y + box.height / 2
  ] as const)

  expect(shown).toContain("Copy the files")
})

test("a walkthrough opens on the branch of the link, with codes like the real ones", async () => {
  const page = await open("/docs/sign-in/oauth?path=GitHub")
  const github = page.getByRole("button", { name: "GitHub", exact: true })
  await expect.poll(() => github.getAttribute("aria-pressed")).toBe("true")
  await page.getByRole("button", { name: "Simulate success" }).click()
  await page.getByText('"provider": "github"').waitFor()

  // Anything else shows the first one.
  const other = await open("/docs/sign-in/oauth?path=toString")
  const google = other.getByRole("button", { name: "Google", exact: true })
  expect(await google.getAttribute("aria-pressed")).toBe("true")

  const email = await open("/docs/sign-up/email")
  await getButton(email, "Next · Verify email").click()
  await email.getByRole("button", { name: "Simulate success" }).click()
  await email.getByText(/"verificationCode": "\d{8}"/).waitFor()
})

test("an example that didn't load can be loaded again", async () => {
  const page = await open("/docs/sign-in/email")
  await page.route("**/examples/**", (route) => route.abort())
  await page.getByText("Complete example pages").click()
  const error = page.getByRole("alert").filter({ hasText: "didn’t load" })
  await error.waitFor()
  await page.unroute("**/examples/**")
  await error.getByRole("button", { name: "Try again" }).click()
  await error.waitFor({ state: "detached" })
  await getButton(page, "Copy src/routes/sign-in/index.tsx").waitFor()
})
