import { afterEach, describe, expect, it, vi } from "vitest"
import type { Deployment } from "../helpers/browser"
import { APP_ORIGIN, DEPLOYMENTS, openBrowser } from "../helpers/browser"
import { required } from "../helpers/required"
import { selectRows } from "../helpers/rows"
import { stubGitHub } from "../helpers/stub-provider-network"

const GITHUB = {
  providers: { github: { clientId: "client-id", clientSecret: "secret" } }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function providerBrowser([, options, auth]: Deployment) {
  const browser = await openBrowser({ ...options, ...GITHUB }, auth)
  const navigations: string[] = []
  vi.stubGlobal("location", {
    origin: APP_ORIGIN,
    href: `${APP_ORIGIN}/`,
    assign: (url: string) => navigations.push(url)
  })
  const app = vi.mocked(fetch).getMockImplementation()
  stubGitHub({
    id: 4242,
    emails: [{ email: "ada@example.com", primary: true, verified: true }]
  })
  const github = vi.mocked(fetch).getMockImplementation()
  vi.mocked(fetch).mockImplementation((input, init) => {
    const url = input instanceof Request ? input.url : String(input)
    const handle = url.startsWith(auth) ? app : github
    if (!handle) throw new Error("no fetch")

    return handle(input, init)
  })

  const returnFromGitHub = () => {
    const authorize = new URL(navigations.at(-1) ?? "")
    const callback = new URL(
      authorize.searchParams.get("redirect_uri") ?? "",
      auth
    )
    callback.searchParams.set("code", "abc")
    callback.searchParams.set(
      "state",
      authorize.searchParams.get("state") ?? ""
    )

    return browser.visit(callback.href)
  }

  return { browser, returnFromGitHub }
}

describe.each(DEPLOYMENTS)("a provider flow %s", (label, options, auth) => {
  const deployment: Deployment = [label, options, auth]

  it("signs in and returns to the app's page", async () => {
    const { browser, returnFromGitHub } = await providerBrowser(deployment)

    await browser.tab().signInWithProvider({
      provider: "github",
      redirect: "/dashboard?tab=1"
    })
    const response = await returnFromGitHub()

    expect(response.status).toBe(302)
    expect(new URL(response.headers.get("location") ?? "", auth).href).toBe(
      `${APP_ORIGIN}/dashboard?tab=1`
    )
    expect(await browser.load()).toMatchObject({ type: "user" })
  })

  it("returns to the app's root when no redirect is named", async () => {
    const { browser, returnFromGitHub } = await providerBrowser(deployment)

    await browser.tab().signInWithProvider({ provider: "github" })
    const response = await returnFromGitHub()

    expect(new URL(response.headers.get("location") ?? "", auth).href).toBe(
      `${APP_ORIGIN}/`
    )
  })

  it("sends a failed flow to the app's root when no error page is named", async () => {
    const { browser } = await providerBrowser(deployment)
    const navigations: string[] = []
    vi.stubGlobal("location", {
      origin: APP_ORIGIN,
      href: `${APP_ORIGIN}/`,
      assign: (url: string) => navigations.push(url)
    })

    await browser.tab().signInWithProvider({ provider: "github" })
    const authorize = new URL(navigations[0] ?? "")
    const callback = new URL(authorize.searchParams.get("redirect_uri") ?? "")
    callback.searchParams.set("error", "access_denied")
    callback.searchParams.set(
      "state",
      authorize.searchParams.get("state") ?? ""
    )
    const response = await browser.visit(callback.href)
    const location = new URL(response.headers.get("location") ?? "", auth)

    expect(`${location.origin}${location.pathname}`).toBe(`${APP_ORIGIN}/`)
    expect(location.searchParams.get("error")).toBe("provider_denied")
  })

  it("sends a failed flow to the app's error page", async () => {
    const { browser } = await providerBrowser(deployment)
    const navigations: string[] = []
    vi.stubGlobal("location", {
      origin: APP_ORIGIN,
      href: `${APP_ORIGIN}/`,
      assign: (url: string) => navigations.push(url)
    })

    await browser.tab().signInWithProvider({
      provider: "github",
      errorRedirect: "/sign-in"
    })
    const authorize = new URL(navigations[0] ?? "")
    const callback = new URL(authorize.searchParams.get("redirect_uri") ?? "")
    callback.searchParams.set("error", "access_denied")
    callback.searchParams.set(
      "state",
      authorize.searchParams.get("state") ?? ""
    )
    const response = await browser.visit(callback.href)
    const location = new URL(response.headers.get("location") ?? "", auth)

    expect(`${location.origin}${location.pathname}`).toBe(
      `${APP_ORIGIN}/sign-in`
    )
    expect(location.searchParams.get("error")).toBe("provider_denied")
  })

  it("connects and returns to the app's page", async () => {
    const { browser, returnFromGitHub } = await providerBrowser(deployment)
    const tab = browser.tab()
    await browser.signIn("grace@example.com", tab)
    await tab.startProviderConnection()
    await tab.sendIdentityCode()
    await tab.verifyIdentity({
      code: required(browser.server.sentCodes.at(-1), "code").code
    })

    await tab.connectProvider({ provider: "github", redirect: "/settings" })
    const response = await returnFromGitHub()

    expect(new URL(response.headers.get("location") ?? "", auth).href).toBe(
      `${APP_ORIGIN}/settings`
    )
    const [grace] = await selectRows(browser.server.db, "users")
    expect(await selectRows(browser.server.db, "identities")).toMatchObject([
      { userId: grace?.id, provider: "github" }
    ])
  })
})

describe("an absolute redirect", () => {
  it("is refused on an origin the server does not trust", async () => {
    const { browser, returnFromGitHub } = await providerBrowser([
      "",
      { trustedOrigins: [APP_ORIGIN] },
      "https://auth.example.com"
    ])

    await browser.tab().signInWithProvider({
      provider: "github",
      redirect: "https://evil.example/dashboard"
    })
    const response = await returnFromGitHub()

    expect(response.headers.get("location")).toBe("/")
  })
})
