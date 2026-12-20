import { execSync } from "node:child_process"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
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
        JWT_PRIVATE_KEY: undefined,
        AUTH_SECRET: undefined,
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
  browser.visit("/api/auth/action", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "sign_in_as_guest", values: {} })
  })

describe("keygen", () => {
  it("makes a key the example signs tokens with", async () => {
    const browser = await openBrowser({
      JWT_PRIVATE_KEY: generateKey(scripts.keygen)
    })

    const response = await signInAsGuest(browser)

    expect(response.status).toBe(200)
    const { values } = (await response.json()) as {
      values: { token: string }
    }
    const { token } = values
    expect(
      JSON.parse(Buffer.from(token.split(".")[0] ?? "", "base64url").toString())
    ).toMatchObject({ alg: "RS256" })
  })

  it("fails on first use with a key of the default algorithm", async () => {
    const browser = await openBrowser({
      JWT_PRIVATE_KEY: generateKey("auth-ts keygen")
    })

    expect((await signInAsGuest(browser)).status).toBe(500)
  })
})
