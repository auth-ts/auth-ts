import { DatabaseSync } from "node:sqlite"
import { expect, test } from "vitest"
import providers from "../../src/generated/providers.json"
import { Visitor } from "./helpers/browser"
import { copyNextExample, databaseCommands, getCookies, saveName, signUp } from "./helpers/next_app"

const twoHours = 2 * 60 * 60 * 1000

test("renews the cookie in a Server Action, but not while a page renders", async () => {
  const app = copyNextExample()
  await app.runAll(["pnpm exec drizzle-kit migrate"])
  await app.start(["dev"])
  const ada = await Visitor.open(app)
  await signUp(app, ada)
  const database = new DatabaseSync(app.path("auth.sqlite"), { timeout: 5000 })

  /** As if the last time was two hours ago. A session can be extended again after one. */
  const wait = () =>
    database.prepare("UPDATE session SET updated_at = updated_at - ?").run(twoHours)

  const getUpdatedAt = () =>
    Number(database.prepare("SELECT updated_at FROM session").get()!.updated_at)

  // The page extends the session in the database, and can't send the cookie.
  wait()
  const due = getUpdatedAt()
  const page = (await ada.page.reload())!
  await ada.isSignedInAs("ada@example.com")
  const extended = getUpdatedAt()
  expect(extended).toBeGreaterThanOrEqual(due + twoHours)
  expect(await getCookies(page)).toEqual([])

  // It isn't due anymore, so an action right after the page doesn't send it either.
  expect(await getCookies(await saveName(ada, "Ada"))).toEqual([])
  expect(getUpdatedAt()).toBe(extended)

  // The first request after the next hour is an action, which can.
  wait()
  const [cookie, ...others] = await getCookies(await saveName(ada, "Ada Lovelace"))
  expect(others).toEqual([])
  expect(cookie).toMatch(/^session_token=.+; Max-Age=34560000;/)
  expect(getUpdatedAt()).toBeGreaterThanOrEqual(extended)

  database.close()
  expect(app.log).not.toContain("Error")
})

test("answers a provider and another origin behind a proxy that only sends HTTP", async () => {
  const origin = "https://app.example.com"
  const otherOrigin = "https://other.example.com"

  const app = copyNextExample({
    GOOGLE_CLIENT_ID: "google-client",
    GOOGLE_CLIENT_SECRET: "google-secret-that-is-only-for-tests"
  })

  app.write(".env", `APP_ORIGIN=${origin}\nGOOGLE_CLIENT_ID=1\nGOOGLE_CLIENT_SECRET=1`)

  app.write(
    "src/lib/auth.ts",
    app
      .read("src/lib/auth.ts")
      .replace(
        "  signinCode: true,\n",
        `$&  oauth: {\n${providers.google}\n  },\n  trustedOrigins: ["${otherOrigin}"],\n`
      )
  )

  await app.runAll([...databaseCommands, "pnpm build"])
  await app.start(["start"])
  const cookies = new Map<string, string>()

  async function request(
    path: string,
    {
      headers,
      ...options
    }: Omit<RequestInit, "headers"> & { headers?: Record<string, string> } = {}
  ): Promise<Response> {
    const response = await fetch(app.origin + path, {
      ...options,
      redirect: "manual",
      headers: {
        ...headers,
        Cookie: Array.from(cookies, ([name, value]) => `${name}=${value}`).join("; ")
      }
    })

    for (const cookie of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie)!
      if (value === "") cookies.delete(name)
      else cookies.set(name, value)
    }

    return response
  }

  const started = await request("/api/auth/action", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: origin,
      "Sec-Fetch-Site": "same-origin"
    },
    body: JSON.stringify({
      action: "start_oauth_signin",
      values: { provider: "google", redirectURL: "/account", errorURL: "/sign-in" }
    })
  })

  const { values } = await started.json()
  const { searchParams } = new URL(values.authorizationURL)
  expect(searchParams.get("redirect_uri")).toBe(origin + "/api/auth/callback/google")
  expect([...cookies.keys()]).toEqual([expect.stringMatching(/^__Host-/)])

  const query = new URLSearchParams({ code: "1", state: searchParams.get("state")! })
  const callback = await request("/api/auth/callback/google?" + query)
  expect(callback.status).toBe(302)
  expect(callback.headers.get("Location")).toBe(origin + "/account")
  const sent = callback.headers.getSetCookie()
  expect(sent.length).toBeGreaterThan(1)
  for (const cookie of sent) expect(cookie).toMatch(/^__Host-.+; Secure/)
  expect([...cookies.keys()]).toEqual(["__Host-session_token"])

  // The page finds the cookie of HTTPS, although nothing in its request says so.
  expect(await (await request("/account")).text()).toContain("ada@gmail.com")
  cookies.clear()
  const signedOut = await (await request("/account")).text()
  expect(signedOut).toContain("/sign-in")
  expect(signedOut).not.toContain("ada@gmail.com")

  const preflight = await request("/api/auth/action", {
    method: "OPTIONS",
    headers: { Origin: otherOrigin, "Access-Control-Request-Method": "POST" }
  })

  expect(preflight.status).toBe(204)
  expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe(otherOrigin)
  expect(app.log).not.toContain("Error")

  // Next.js still refuses to send the server to the browser.
  app.write(
    "src/app/page.tsx",
    '"use client"\n\nimport { auth } from "@/lib/auth"\n\nexport default () => typeof auth'
  )

  const refused = await app.run("pnpm build")
  expect(refused.code).not.toBe(0)
  expect(refused.output).toContain("server-only")
})
