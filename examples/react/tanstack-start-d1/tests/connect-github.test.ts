import { describe, expect, it } from "vitest"
import { CONNECT_GITHUB, connectFailures } from "../src/lib/connect-github"
import { openBrowser } from "./browser"

const GITHUB = {
  GITHUB_CLIENT_ID: "client-id",
  GITHUB_CLIENT_SECRET: "client-secret",
  AUTH_SECRET: "an-auth-secret-of-thirty-two-chars"
}

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" }
  })

async function github(url: string) {
  if (url.includes("login/oauth/access_token")) {
    return json({ access_token: "provider-token" })
  }
  if (url.endsWith("/user/emails")) {
    return json([
      { email: "octocat@example.test", primary: true, verified: true }
    ])
  }

  return json({ id: 4242, login: "octocat" })
}

type Browser = Awaited<ReturnType<typeof openBrowser>>

const githubIdentity = async (browser: Browser) =>
  (
    await browser.database
      .prepare(`select "id" from "identities" where "provider" = 'github'`)
      .first<{ id: string }>()
  )?.id

// The page starts; GitHub answers.
async function connect(browser: Browser, answer: string) {
  await browser.authClient.startProviderConnection()
  await browser.verifyWithCode()
  await browser.authClient.connectProvider(CONNECT_GITHUB)
  const state = new URL(
    browser.assign.mock.lastCall?.[0] ?? ""
  ).searchParams.get("state")
  const response = await browser.visit(
    `/api/auth/callback/github?${answer}&state=${state}`
  )

  return {
    status: response.status,
    location: response.headers.get("location") ?? ""
  }
}

function expectFailure(
  { status, location }: Awaited<ReturnType<typeof connect>>,
  code: string
) {
  expect(status).toBe(302)
  expect(location).toMatch(
    new RegExp(`^/account\\?error=${code}&requestId=[a-z2-9]{32}$`)
  )
  expect(connectFailures[code]).toBeTypeOf("string")
}

describe("linking GitHub from the account page", () => {
  it("needs a verified identity first", async () => {
    const browser = await openBrowser(GITHUB, github)
    await browser.signUp("ada@example.test")

    await expect(
      browser.authClient.connectProvider(CONNECT_GITHUB)
    ).rejects.toMatchObject({
      errorCode: "invalid_provider_connection_session_token"
    })
    await browser.authClient.startProviderConnection()
    await expect(
      browser.authClient.connectProvider(CONNECT_GITHUB)
    ).rejects.toMatchObject({ errorCode: "identity_not_verified" })
  })

  it("returns to the account page when the user cancels at GitHub", async () => {
    const browser = await openBrowser(GITHUB, github)
    await browser.signUp("ada@example.test")

    expectFailure(
      await connect(browser, "error=access_denied"),
      "provider_denied"
    )
  })

  it("returns there when the GitHub account belongs to another user", async () => {
    const browser = await openBrowser(GITHUB, github)
    await browser.signUp("grace@example.test")
    expect(await connect(browser, "code=abc")).toEqual({
      status: 302,
      location: "/account"
    })
    await browser.authClient.signOut()
    await browser.signUp("ada@example.test")

    expectFailure(await connect(browser, "code=abc"), "provider_conflict")
  })

  it("returns there when GitHub does not answer", async () => {
    const browser = await openBrowser(GITHUB, async () => {
      throw new TypeError("fetch failed")
    })
    await browser.signUp("ada@example.test")

    expectFailure(await connect(browser, "code=abc"), "provider_unavailable")
  })
})

describe("disconnecting GitHub from the account page", () => {
  it("needs a verified identity first", async () => {
    const browser = await openBrowser(GITHUB, github)
    await browser.signUp("ada@example.test")
    await connect(browser, "code=abc")
    const id = String(await githubIdentity(browser))

    await expect(
      browser.authClient.deleteIdentity({ id })
    ).rejects.toMatchObject({
      errorCode: "invalid_identity_deletion_session_token"
    })
    await browser.authClient.startIdentityDeletion()
    await expect(
      browser.authClient.deleteIdentity({ id })
    ).rejects.toMatchObject({ errorCode: "identity_not_verified" })
    await browser.verifyWithCode()
    await browser.authClient.deleteIdentity({ id })

    expect(await githubIdentity(browser)).toBeUndefined()
  })
})
