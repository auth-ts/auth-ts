import { readFile } from "node:fs/promises"
import { createJiti } from "jiti"
import { beforeEach, describe, expect, expectTypeOf, test, vi } from "vitest"
import {
  type Auth,
  type AuthOptions,
  createAuth,
  type OAuthProvider,
  type OAuthUser
} from "../src/index"
import {
  allMethodsWithOAuth,
  openCallback,
  startOAuthSignin,
  createTestApp,
  type TestApp
} from "./helpers/app"
import { DocumentDatabase } from "./helpers/document_database"

// Runs the Google and GitHub settings from the guide and the examples.

type Providers = Record<"google" | "github", OAuthProvider>

const root = `${import.meta.dirname}/../../..`

async function evaluate(source: string): Promise<Providers> {
  const module = await createJiti(import.meta.url, { fsCache: false }).evalModule(
    `export const providers = ${source}`,
    { filename: `${import.meta.dirname}/providers.ts`, async: true }
  )

  return (module as { providers: Providers }).providers
}

async function readExample(example: string): Promise<Providers> {
  const source = await readFile(`${root}/examples/${example}/src/lib/auth.ts`, "utf8")
  const [, oauth] = /\n {2}oauth: (\{\n[^]*?\n {2}\}),/.exec(source)!
  return await evaluate(oauth!)
}

const guide = `${root}/apps/docs/content/docs/sign-in/oauth.mdx`

async function readGuide(): Promise<Providers> {
  const source = await readFile(guide, "utf8")
  const [, google] = /\n {4}(google: \{\n[^]*?\n {4}\})/.exec(source)!
  const [, github] = /\n(github: \{\n[^]*?\n\})/.exec(source)!
  return await evaluate(`{ ${google}, ${github} }`)
}

let responses: Record<string, Response>
let requests: { url: string; headers: Headers }[]

beforeEach(() => {
  requests = []

  for (const name of ["GOOGLE_CLIENT", "GITHUB_CLIENT"]) {
    vi.stubEnv(`${name}_ID`, "client-id")
    vi.stubEnv(`${name}_SECRET`, "client-secret")
  }
})

async function signIn(
  oauth: Providers,
  provider: "google" | "github"
): Promise<{ app: TestApp; result: string }> {
  const app = await createTestApp({ methods: allMethodsWithOAuth, oauth: { ...oauth } })

  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    requests.push({ url, headers: new Headers(init?.headers) })
    return responses[url]?.clone() ?? new Response(null, { status: 404 })
  })

  const browser = app.openBrowser()
  const authorizationURL = await startOAuthSignin(browser, provider)
  return { app, result: await openCallback(browser, app.provider.authorize(authorizationURL)) }
}

async function getOnlyAccount(app: TestApp): Promise<Record<string, unknown>> {
  const [row] = await app.database.query(
    "SELECT user.email_address, user.name, user.picture, oauth_account.provider_user_id, oauth_account.label FROM oauth_account INNER JOIN user ON user.id = oauth_account.user_id"
  )

  return { ...row }
}

const sources = {
  "the guide": readGuide,
  "the D1 example": () => readExample("tanstack-start-d1"),
  "the MongoDB example": () => readExample("tanstack-start-mongodb"),
  "the Neon example": () => readExample("tanstack-start-neon")
}

describe.each(Object.entries(sources))("%s", (_, read) => {
  describe("Google", () => {
    const setUser = (user: unknown, status = 200) => {
      responses = {
        "https://oauth2.googleapis.com/token": Response.json({ access_token: "token" }),
        "https://openidconnect.googleapis.com/v1/userinfo": Response.json(user, { status })
      }
    }

    test.each<[{ email?: string; email_verified?: unknown; hd?: string }, string | null]>([
      [{ email: "user@gmail.com", email_verified: true }, "user@gmail.com"],
      [{ email: "user@company.com", email_verified: true, hd: "company.com" }, "user@company.com"],
      [{ email: "user@company.com", email_verified: true }, null],
      [{ email: "user@gmail.com", email_verified: false }, null],
      [{ email: "user@gmail.com", email_verified: "true" }, null],
      [{ email: "user@gmail.com.evil.com", email_verified: true }, null],
      [{}, null]
    ])("%j", async (user, emailAddress) => {
      setUser({ sub: "1234", name: "Ada", picture: "https://google.test/ada.png", ...user })
      const { app, result } = await signIn(await read(), "google")
      expect(result).toBe("ok")
      expect(requests.at(-1)!.headers.get("Authorization")).toBe("Bearer token")

      expect(await getOnlyAccount(app)).toEqual({
        email_address: emailAddress,
        name: "Ada",
        picture: "https://google.test/ada.png",
        provider_user_id: "1234",
        label: user.email ?? "1234"
      })
    })

    test("an error or a response without an ID signs nobody in", async () => {
      const user = { email: "user@gmail.com", email_verified: true }
      setUser({ sub: "1234", ...user }, 401)
      expect((await signIn(await read(), "google")).result).toBe("unexpected_error")
      setUser(user)
      expect((await signIn(await read(), "google")).result).toBe("unexpected_error")
    })
  })

  describe("GitHub", () => {
    const setUser = (user: unknown, emails: unknown, status = 200) => {
      responses = {
        "https://github.com/login/oauth/access_token": Response.json({ access_token: "token" }),
        "https://api.github.com/user": Response.json(user),
        "https://api.github.com/user/emails": Response.json(emails, { status })
      }
    }

    const other = { email: "other@example.com", primary: false, verified: true }

    test.each([
      [[other, { email: "user@example.com", primary: true, verified: true }], "user@example.com"],
      [[other, { email: "user@example.com", primary: true, verified: false }], null],
      [[other], null],
      [[], null]
    ])("%j", async (emails, emailAddress) => {
      const user = { id: 1234, login: "octocat", name: null, avatar_url: "https://github.test/1" }
      setUser(user, emails)
      const { app, result } = await signIn(await read(), "github")
      expect(result).toBe("ok")
      const { headers } = requests.at(-1)!
      expect(headers.get("Authorization")).toBe("Bearer token")
      expect(headers.get("User-Agent")).toBeTruthy()

      expect(await getOnlyAccount(app)).toEqual({
        email_address: emailAddress,
        name: null,
        picture: "https://github.test/1",
        provider_user_id: "1234",
        label: "octocat"
      })
    })

    test("an error or a response without an ID signs nobody in", async () => {
      const emails = [{ email: "user@example.com", primary: true, verified: true }]
      setUser({ id: 1234, login: "octocat" }, { message: "Bad credentials" }, 401)
      expect((await signIn(await read(), "github")).result).toBe("unexpected_error")
      setUser({ login: "octocat" }, emails)
      expect((await signIn(await read(), "github")).result).toBe("unexpected_error")
      responses["https://github.com/login/oauth/access_token"] = Response.json({ error: "bad" })
      expect((await signIn(await read(), "github")).result).toBe("unexpected_error")
    })
  })
})

test("the guide has the same Google settings everywhere", async () => {
  const source = await readFile(guide, "utf8")
  const settings = source.match(/\n {4}google: \{\n[^]*?\n {4}\}/g)!
  expect(settings).toHaveLength(2)
  expect(new Set(settings).size).toBe(1)
})

test("the examples run without credentials", async () => {
  vi.stubEnv("GOOGLE_CLIENT_ID", undefined)
  vi.stubEnv("GITHUB_CLIENT_ID", undefined)
  const oauth = await readExample("tanstack-start-d1")
  const app = await createTestApp({ methods: allMethodsWithOAuth, oauth: { ...oauth } })

  for (const provider of ["google", "github"]) {
    const values = { provider, redirectURL: "/", errorURL: "/" }

    expect(await app.openBrowser().run("start_oauth_signin", values)).toBe(
      "oauth_provider_not_found"
    )
  }
})

const options = {
  database: new DocumentDatabase(),
  emailAddress: {
    async sendSignupEmailAddressVerificationCodeEmail() {},
    async sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail() {},
    async sendIdentityVerificationEmailCode() {}
  },
  signinCode: { async sendSigninEmailCode() {} }
}

test("getUser needs no type annotations", () => {
  createAuth({
    ...options,
    oauth: {
      acme: {
        clientId: "client-id",
        clientSecret: "client-secret",
        authorizationURL: "https://acme.test/authorize",
        tokenURL: "https://acme.test/token",
        scopes: [],
        async getUser(accessToken) {
          expectTypeOf(accessToken).toEqualTypeOf<string>()
          return { id: "1", label: "user", emailAddress: null, emailAddressVerified: false }
        }
      },
      other: {
        clientId: "client-id",
        clientSecret: "client-secret",
        authorizationURL: "https://other.test/authorize",
        tokenURL: "https://other.test/token",
        scopes: [],
        // @ts-expect-error `label` is missing
        async getUser() {
          return { id: "1", emailAddress: null, emailAddressVerified: false }
        }
      }
    }
  })
})

test("getOAuthUser has the types of what getUser returns", () => {
  const provider = {
    clientId: "client-id",
    clientSecret: "client-secret",
    authorizationURL: "https://acme.test/authorize",
    tokenURL: "https://acme.test/token",
    scopes: []
  }

  const user = { id: "1", label: "user", emailAddress: null, emailAddressVerified: false }

  const auth = createAuth({
    ...options,
    oauth: {
      acme: {
        ...provider,
        getUser: async (accessToken) => ({ ...user, avatarURL: accessToken, plan: "free" })
      },
      other: { ...provider, getUser: async () => ({ ...user, avatarURL: null }) }
    }
  })

  type User = Awaited<ReturnType<typeof auth.getOAuthUser>>
  expectTypeOf<User["avatarURL"]>().toEqualTypeOf<string | null>()
  expectTypeOf<User["label"]>().toEqualTypeOf<string>()

  const widenedOptions: AuthOptions = options
  const plainAuth = createAuth(widenedOptions)
  expectTypeOf<ReturnType<typeof plainAuth.getOAuthUser>>().resolves.toEqualTypeOf<OAuthUser>()
  expectTypeOf(auth).toExtend<Pick<Auth, "getOAuthUser">>()
})
