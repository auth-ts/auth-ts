import { execSync } from "node:child_process"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import { openBrowser } from "./browser"

const root = join(import.meta.dirname, "..")
const { scripts } = JSON.parse(
  readFileSync(join(root, "package.json"), "utf8")
) as { scripts: { keygen: string } }

function generateKey(command: string) {
  // Keeps a --yes away from .env
  const directory = mkdtempSync(join(tmpdir(), "keygen-"))
  const printed = execSync(
    `${command} --out ${directory} --env ${join(directory, ".env")}`,
    {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        PATH: `${join(root, "node_modules/.bin")}:${process.env.PATH}`
      }
    }
  )

  return (/^JWT_PRIVATE_KEY="(.+)"$/m.exec(printed)?.[1] ?? "").replaceAll(
    "\\n",
    "\n"
  )
}

const signInAsGuest = (browser: Awaited<ReturnType<typeof openBrowser>>) =>
  browser.visit("/api/auth/sign-in/guest", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}"
  })

describe("keygen", () => {
  it("makes a key the example signs tokens with", async () => {
    const browser = await openBrowser({
      JWT_PRIVATE_KEY: generateKey(scripts.keygen)
    })

    const response = await signInAsGuest(browser)

    expect(response.status).toBe(200)
    const { token } = (await response.json()) as { token: string }
    expect(
      JSON.parse(Buffer.from(token.split(".")[0] ?? "", "base64url").toString())
    ).toMatchObject({ alg: "RS256" })
  })

  it("cannot sign with a key of the default algorithm", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    const browser = await openBrowser({
      JWT_PRIVATE_KEY: generateKey("auth-ts keygen")
    })

    const response = await signInAsGuest(browser)

    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({ code: "internalError" })
    expect(logged.mock.calls.join()).toContain('"errorName":"DataError"')
  })
})
