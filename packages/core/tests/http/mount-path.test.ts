import { afterEach, describe, expect, it, vi } from "vitest"
import { createAuthClient } from "../../src/client/core/create-auth-client"
import { joinBasePath, normalizeBasePath } from "../../src/shared/base-path"
import { createTestServer } from "../helpers/create-test-server"
import { action, readSetCookies, request, valuesOf } from "../helpers/request"
import { required } from "../helpers/required"

const ORIGIN = "https://app.example.com"

const MOUNTS = [
  { basePath: undefined, mount: "/api/auth" },
  { basePath: "/", mount: "" },
  { basePath: "", mount: "" },
  { basePath: "//", mount: "" },
  { basePath: "/auth", mount: "/auth" },
  { basePath: "auth/", mount: "/auth" },
  { basePath: "/auth/v1", mount: "/auth/v1" },
  { basePath: "/auth/v1/", mount: "/auth/v1" },
  { basePath: "//auth/v1//", mount: "/auth/v1" }
]

const withBasePath = (basePath: string | undefined) =>
  basePath === undefined ? {} : { basePath }

afterEach(() => {
  vi.restoreAllMocks()
})

describe("normalizeBasePath", () => {
  it.each([
    ["/", "/"],
    ["", "/"],
    ["//", "/"],
    ["/api/auth", "/api/auth"],
    ["api/auth", "/api/auth"],
    ["/api/auth///", "/api/auth"],
    ["//api/auth//", "/api/auth"]
  ])("turns %j into %j", (written, normalized) => {
    expect(normalizeBasePath(written)).toBe(normalized)
  })
})

describe("joinBasePath", () => {
  it("adds nothing for the root mount", () => {
    expect(joinBasePath("/", "/action")).toBe("/action")
    expect(joinBasePath("/", "")).toBe("")
    expect(joinBasePath("/api/auth", "/action")).toBe("/api/auth/action")
    expect(joinBasePath("/api/auth", "")).toBe("/api/auth")
  })
})

describe.each(MOUNTS)("mounted at $basePath", ({ basePath, mount }) => {
  it.each([
    [undefined, ""],
    [ORIGIN, ORIGIN],
    [`${ORIGIN}/`, ORIGIN]
  ])(
    "the client with baseURL %j requests one slash per segment",
    async (baseURL, origin) => {
      const urls: string[] = []
      vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        urls.push(String(input))
        return Response.json({ requestId: "r", values: {} })
      })
      const client = createAuthClient({
        ...withBasePath(basePath),
        ...(baseURL ? { baseURL } : {})
      })

      await client.sendSignInCode({ email: "ada@example.com" })

      expect(urls).toEqual([`${origin}${mount}/action`])
    }
  )

  it("the reference page loads its document from inside the mount", async () => {
    const { auth } = await createTestServer({
      ...withBasePath(basePath),
      openapi: true
    })

    const page = await auth.handler(request("GET", `${mount}/reference`))
    const specURL = required(
      /data-url="([^"]*)"/.exec(await page.text())?.[1],
      "data-url"
    )

    expect(page.status).toBe(200)
    expect(specURL).toBe(`${mount}/openapi.json`)
    expect((await auth.handler(request("GET", specURL))).status).toBe(200)
  })

  it.each([[{ baseURL: ORIGIN }], [{ baseURL: `${ORIGIN}/` }], [{}]])(
    "the OAuth callback URL has no doubled slash with %j",
    async (base) => {
      const { auth } = await createTestServer({
        ...withBasePath(basePath),
        ...base,
        providers: {
          github: { clientId: "client-id", clientSecret: "client-secret" }
        }
      })

      const response = await auth.handler(
        action(
          "start_provider_signin",
          { provider: "github" },
          { basePath: mount }
        )
      )
      const { url } = await valuesOf<{ url: string }>(response)

      expect(new URL(url).searchParams.get("redirect_uri")).toBe(
        `${ORIGIN}${mount}/callback/github`
      )
    }
  )

  it("the discovery document names the issuer and keys without a doubled slash", async () => {
    const { auth } = await createTestServer({
      ...withBasePath(basePath),
      baseURL: `${ORIGIN}/`,
      jwks: { json: { keys: [] } }
    })
    const issuer = `${ORIGIN}${mount}`

    const response = await auth.handler(
      new Request(`${issuer}/.well-known/openid-configuration`)
    )

    expect(auth.config.issuer).toBe(issuer)
    expect(await response.json()).toMatchObject({
      issuer,
      jwks_uri: `${issuer}/jwks`
    })
    expect((await auth.handler(new Request(`${issuer}/jwks`))).status).toBe(200)
  })

  it("signs in through the client, with cookies on the site root", async () => {
    const server = await createTestServer({
      ...withBasePath(basePath),
      baseURL: ORIGIN
    })
    const responses: Response[] = []
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const headers = new Headers(init?.headers)
      headers.set("sec-fetch-site", "same-origin")
      const response = await server.auth.handler(
        new Request(String(input), { ...init, headers })
      )
      responses.push(response.clone())
      return response
    })
    const client = createAuthClient({
      ...withBasePath(basePath),
      baseURL: ORIGIN
    })

    await client.sendSignInCode({ email: "ada@example.com" })
    const { token } = await client.signInWithCode({
      code: required(server.sentCodes.at(-1), "code").code
    })

    expect(
      JSON.parse(atob(required(token.split(".")[1], "payload")))
    ).toMatchObject({
      iss: `${ORIGIN}${mount}`
    })
    const cookies = responses.flatMap((response) => [
      ...readSetCookies(response).values()
    ])
    expect(cookies.length).toBeGreaterThan(0)
    for (const { attributes } of cookies)
      expect(attributes).toMatch(/Path=\/(;|$)/i)
  })
})
