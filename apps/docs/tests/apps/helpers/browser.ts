import { createHmac } from "node:crypto"
import { type Browser, type BrowserContext, chromium, type Page } from "playwright-core"
import { expect, onTestFailed, onTestFinished } from "vitest"
import type { App } from "./app"

let browser: Promise<Browser> | undefined

/** One for each file of tests. It closes together with this process. */
export async function getBrowser(): Promise<Browser> {
  browser ??= chromium.launch({ channel: "chrome" })
  return await browser
}

/** Someone in front of the app. Each one has their own cookies. */
export class Visitor {
  /** The messages that the page showed, the oldest first. */
  readonly messages: string[] = []
  #problems: string[] = []

  private constructor(
    readonly app: App,
    readonly page: Page
  ) {
    // Nothing else can happen on the page until somebody closes it.
    page.on("dialog", (dialog) => {
      this.messages.push(dialog.message())
      void dialog.accept()
    })

    page.on("pageerror", (error) => this.#problems.push(String(error)))
  }

  static async open(app: App): Promise<Visitor> {
    const context: BrowserContext = await (await getBrowser()).newContext()
    context.setDefaultTimeout(20_000)
    onTestFinished(() => context.close())
    const visitor = new Visitor(app, await context.newPage())
    onTestFinished(() => expect(visitor.#problems).toEqual([]))

    // What a failed test needs to be understood.
    onTestFailed(async () => {
      const text = await visitor.page.innerText("body").catch(String)
      console.error(visitor.page.url(), visitor.messages, text)
    })

    return visitor
  }

  /** Another tab of the same browser, with the same cookies. */
  async openTab(path: string): Promise<Visitor> {
    const tab = new Visitor(this.app, await this.page.context().newPage())
    onTestFinished(() => expect(tab.#problems).toEqual([]))
    await tab.go(path)
    return tab
  }

  async go(path: string): Promise<void> {
    await this.page.goto(this.app.origin + path)
    await this.ready()
  }

  async reload(): Promise<void> {
    await this.page.reload()
    await this.ready()
  }

  /** Starts the app again. Its page would load again by itself meanwhile, so it's closed first. */
  async restartApp(): Promise<void> {
    await this.page.goto("about:blank")
    await this.app.stop()
    await this.app.start()
  }

  /** Waits for React, because a form that's sent before that reloads the page. */
  async ready(): Promise<void> {
    await this.page.waitForFunction(() =>
      Object.keys(document.querySelector("h1, button") ?? {}).some((key) =>
        key.startsWith("__reactProps")
      )
    )
  }

  async arrive(path: string): Promise<void> {
    await this.page.waitForURL((url) => url.pathname === path)
    await this.ready()
  }

  async press(name: string): Promise<void> {
    await this.page.getByRole("button", { name, exact: true }).waitFor()
    await this.ready()
    await this.page.getByRole("button", { name, exact: true }).click()
  }

  async follow(name: string): Promise<void> {
    await this.page.getByRole("link", { name, exact: true }).click()
  }

  /** Fills in a form, and presses its button. */
  async send(fields: Record<string, string>, button: string): Promise<void> {
    const submit = this.page.getByRole("button", { name: button, exact: true })
    const form = this.page.locator("form").filter({ has: submit })

    await form.waitFor()
    await this.ready()

    for (const [label, value] of Object.entries(fields))
      await form.getByLabel(label, { exact: true }).fill(value)

    await form.getByRole("button", { name: button, exact: true }).click()
  }

  async sees(text: string): Promise<void> {
    await this.page.getByText(text).first().waitFor()
  }

  async isShown(text: string): Promise<boolean> {
    return (await this.page.getByText(text).count()) > 0
  }

  async hasMessage(text: string): Promise<void> {
    await expect.poll(() => this.messages).toContain(text)
  }

  async isSignedInAs(name: string): Promise<void> {
    await this.arrive("/account")
    await this.page.getByRole("heading", { name: `Signed in as ${name}`, exact: true }).waitFor()
  }

  async signOut(): Promise<void> {
    await this.press("Sign out")
    await this.arrive("/sign-in")

    // The server ended the session, and didn't only send the browser away.
    await this.go("/account")
    await this.arrive("/sign-in")
  }

  /** A passkey provider like the one of a phone, which says yes to everything. */
  async addAuthenticator(): Promise<void> {
    const session = await this.page.context().newCDPSession(this.page)
    await session.send("WebAuthn.enable")

    await session.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true
      }
    })
  }

  /** Answers for the page of a provider, where someone accepts or cancels. */
  async answerProvider(name: "google" | "github", accepts = true): Promise<URL[]> {
    const url = {
      google: "https://accounts.google.com/**",
      github: "https://github.com/login/oauth/authorize**"
    }[name]

    const requests: URL[] = []
    await this.page.unroute(url)

    await this.page.route(url, async (route) => {
      const request = new URL(route.request().url())
      requests.push(request)
      const callback = new URL(request.searchParams.get("redirect_uri")!)
      callback.searchParams.set("state", request.searchParams.get("state")!)

      callback.searchParams.set(
        ...((accepts ? ["code", "1"] : ["error", "access_denied"]) as [string, string])
      )

      await route.fulfill({ status: 302, headers: { location: callback.href } })
    })

    return requests
  }
}

/** What an authenticator app shows for this key. */
export function createTOTP(key: string, steps = 0): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"

  const bits = Array.from(key.replace(/[\s=]/g, ""))
    .map((letter) => alphabet.indexOf(letter).toString(2).padStart(5, "0"))
    .join("")

  const bytes = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + steps))
  const hash = createHmac("sha1", bytes).update(counter).digest()
  const code = hash.readUInt32BE(hash.at(-1)! & 15) & 0x7fffffff
  return String(code % 1_000_000).padStart(6, "0")
}
