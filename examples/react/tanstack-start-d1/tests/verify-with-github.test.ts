import { describe, expect, it } from "vitest"
import { verifyFailures } from "../src/components/verify-identity-dialog"
import { CONNECT_GITHUB } from "../src/lib/connect-github"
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

const BACK = "/account?verifying=account_deletion"

type Browser = Awaited<ReturnType<typeof openBrowser>>

// GitHub signs in whoever `account.id` is.
async function openWithGitHub() {
  const account = { id: 4242 }
  const browser = await openBrowser(GITHUB, async (url) => {
    if (url.includes("login/oauth/access_token")) {
      return json({ access_token: "provider-token" })
    }
    if (url.endsWith("/user/emails")) {
      return json([
        { email: "octocat@example.test", primary: true, verified: true }
      ])
    }

    return json({ id: account.id, login: "octocat" })
  })

  return { browser, account }
}

async function returnFromGitHub(browser: Browser) {
  const state = new URL(
    browser.assign.mock.lastCall?.[0] ?? ""
  ).searchParams.get("state")
  const response = await browser.visit(
    `/api/auth/callback/github?code=abc&state=${state}`
  )

  return response.headers.get("location") ?? ""
}

async function startDeletionWithGitHub(browser: Browser) {
  await browser.signUp("ada@example.test")
  await browser.authClient.startProviderConnection()
  await browser.verifyWithCode()
  await browser.authClient.connectProvider(CONNECT_GITHUB)
  await returnFromGitHub(browser)
  await browser.authClient.startUserDeletion()
  await browser.authClient.verifyIdentityWithProvider({
    provider: "github",
    redirect: BACK,
    errorRedirect: BACK
  })
}

describe("verifying identity with GitHub", () => {
  it("returns to the account page with the deletion verified", async () => {
    const { browser } = await openWithGitHub()
    await startDeletionWithGitHub(browser)

    expect(await returnFromGitHub(browser)).toBe(BACK)
    await expect(browser.authClient.deleteUser()).resolves.toBeUndefined()
  })

  it("verifies nothing when GitHub signs in another account", async () => {
    const { browser, account } = await openWithGitHub()
    await startDeletionWithGitHub(browser)
    account.id = 6666

    expect(await returnFromGitHub(browser)).toMatch(
      /^\/account\?verifying=account_deletion&error=provider_account_mismatch&requestId=[a-z2-9]{32}$/
    )
    expect(verifyFailures.provider_account_mismatch).toBeTypeOf("string")
    await expect(browser.authClient.deleteUser()).rejects.toMatchObject({
      errorCode: "identity_not_verified"
    })
  })
})
