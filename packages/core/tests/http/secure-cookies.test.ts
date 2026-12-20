import { afterEach, describe, expect, it, vi } from "vitest"
import { createTestServer } from "../helpers/create-test-server"
import {
  action,
  readSetCookies,
  request,
  sessionIdOf,
  valuesOf
} from "../helpers/request"
import { required } from "../helpers/required"
import { decodeState } from "../helpers/state-cookie"
import { stubGitHub } from "../helpers/stub-provider-network"

const EMAIL = "ada@example.com"

interface Case {
  baseURL?: string
  origin: string
  headers?: Record<string, string>
  trustedProxyHeaders?: boolean
}

async function signIn({ baseURL, origin, headers, trustedProxyHeaders }: Case) {
  const context = await createTestServer({
    ...(baseURL ? { baseURL } : {}),
    ...(trustedProxyHeaders ? { trustedProxyHeaders } : {})
  })
  const sent = await context.auth.handler(
    action("start_email_code_signin", { email: EMAIL }, { origin, headers })
  )
  const signedIn = await context.auth.handler(
    action(
      "verify_email_code_signin_email_code",
      { code: required(context.sentCodes.at(-1), "code").code },
      { origin, headers }
    )
  )
  const { user } = await valuesOf<{ user: { id: string } }>(signedIn)
  const setCookies = [sent, signedIn].flatMap((response) =>
    response.headers.getSetCookie()
  )
  const refreshToken = (name: string) =>
    [...readSetCookies(signedIn)].find(([cookie]) =>
      cookie.startsWith(`${name}.${user.id}.`)
    )?.[1].value

  const tokenFor = async (name: string, value: string) => {
    const response = await context.auth.handler(
      action(
        "get_access_token",
        {},
        {
          origin,
          headers,
          cookies: { [`${name}.${user.id}.${sessionIdOf(value)}`]: value }
        }
      )
    )
    return (await valuesOf<{ token?: string } | null>(response))?.token
  }

  return { context, user, setCookies, refreshToken, tokenFor }
}

const RELAXED: Array<Case & { label: string }> = [
  { label: "no baseURL at http://localhost", origin: "http://localhost:3000" },
  { label: "no baseURL at http://127.0.0.1", origin: "http://127.0.0.1:3000" },
  { label: "no baseURL at http://[::1]", origin: "http://[::1]:3000" },
  {
    label: "no baseURL at http://app.localhost",
    origin: "http://app.localhost:3000"
  },
  {
    label: "an http://app.localhost baseURL",
    baseURL: "http://app.localhost:3000",
    origin: "https://app.example.com"
  },
  {
    label: "no baseURL at http://localhost, named by the browser",
    origin: "http://localhost:3000",
    headers: { origin: "http://localhost:3000" }
  },
  {
    label: "an http://localhost baseURL, whatever the request",
    baseURL: "http://localhost:3000",
    origin: "https://app.example.com"
  }
]

const SECURE: Array<Case & { label: string }> = [
  { label: "no baseURL over https", origin: "https://app.example.com" },
  {
    label: "no baseURL at https://localhost",
    origin: "https://localhost:3000"
  },
  {
    label: "no baseURL over http off localhost",
    origin: "http://app.example.com"
  },
  {
    label: "no baseURL over http at a host ending in localhost",
    origin: "http://applocalhost:3000"
  },
  {
    label: "an https baseURL behind a proxy to http://localhost",
    baseURL: "https://app.example.com",
    origin: "http://localhost:3000"
  },
  {
    label: "no baseURL behind a proxy to http://localhost that drops the host",
    origin: "http://localhost:3000",
    headers: { origin: "https://app.example.com" }
  },
  {
    label: "no baseURL at http://localhost, called from another site",
    origin: "http://localhost:3000",
    headers: { origin: "null" }
  },
  {
    label: "no baseURL behind a trusted proxy forwarding https",
    origin: "http://localhost:3000",
    trustedProxyHeaders: true,
    headers: {
      "x-forwarded-host": "app.example.com",
      "x-forwarded-proto": "https"
    }
  }
]

describe("Secure and the __Host- prefix", () => {
  it.each(RELAXED)("are dropped with $label", async (options) => {
    const { setCookies, refreshToken, tokenFor } = await signIn(options)

    expect(setCookies.length).toBeGreaterThan(0)
    for (const setCookie of setCookies) {
      expect(setCookie).not.toContain("Secure")
      expect(setCookie).not.toMatch(/^__Host-/)
    }
    expect(refreshToken("__Host-auth-ts.refresh")).toBeUndefined()
    expect(
      await tokenFor(
        "auth-ts.refresh",
        required(refreshToken("auth-ts.refresh"), "refresh cookie")
      )
    ).toBeTruthy()
  })

  it.each(SECURE)("are kept with $label", async (options) => {
    const { setCookies, refreshToken, tokenFor } = await signIn(options)
    const value = required(
      refreshToken("__Host-auth-ts.refresh"),
      "refresh cookie"
    )

    expect(setCookies.length).toBeGreaterThan(0)
    for (const setCookie of setCookies) expect(setCookie).toContain("Secure")
    expect(refreshToken("auth-ts.refresh")).toBeUndefined()
    expect(await tokenFor("__Host-auth-ts.refresh", value)).toBeTruthy()
    expect(await tokenFor("auth-ts.refresh", value)).toBeUndefined()
  })

  it("ignores forwarded headers nobody said to trust", async () => {
    const { setCookies } = await signIn({
      origin: "http://localhost:3000",
      headers: {
        "x-forwarded-host": "app.example.com",
        "x-forwarded-proto": "https"
      }
    })

    for (const setCookie of setCookies) {
      expect(setCookie).not.toContain("Secure")
    }
  })

  it("reads the plain cookie in-process from a localhost request's headers", async () => {
    const { context, user, refreshToken } = await signIn({
      origin: "http://localhost:3000"
    })
    const value = required(refreshToken("auth-ts.refresh"), "refresh cookie")
    const cookie = `auth-ts.refresh.${user.id}.${sessionIdOf(value)}=${encodeURIComponent(value)}`

    expect(
      await context.auth.getToken({
        headers: new Headers({ host: "localhost:3000", cookie })
      })
    ).toBeTruthy()
    expect(
      await context.auth.getToken({
        headers: new Headers({ host: "app.example.com", cookie })
      })
    ).toBeNull()
  })
})

describe("a provider flow without baseURL", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    { page: "https://app.example.com", prefix: "__Host-", secure: true },
    { page: "http://localhost:3000", prefix: "", secure: false }
  ])(
    "keeps one cookie name from a $page start to the next token",
    async ({ page, prefix, secure }) => {
      const { auth } = await createTestServer({
        providers: {
          github: { clientId: "client-id", clientSecret: "client-secret" }
        }
      })
      const server = "http://localhost:8787"
      const started = await auth.handler(
        action(
          "start_provider_signin",
          { provider: "github" },
          { origin: server, headers: { origin: page } }
        )
      )
      const stateName = `${prefix}auth-ts.state`
      const stateCookie = required(
        readSetCookies(started).get(stateName),
        "state cookie"
      ).value

      stubGitHub({
        id: 1,
        emails: [{ email: "ada@example.com", primary: true, verified: true }]
      })
      const callback = await auth.handler(
        request(
          "GET",
          `/api/auth/callback/github?code=abc&state=${decodeState(stateCookie).state}`,
          { origin: server, cookies: { [stateName]: stateCookie } }
        )
      )
      const location = required(callback.headers.get("location"), "location")
      expect(new URL(location, page).searchParams.get("error")).toBeNull()

      const written = [...readSetCookies(callback)]
      const [refreshName, refresh] = required(
        written.find(
          ([name, { value }]) =>
            name.startsWith(`${prefix}auth-ts.refresh.`) && value
        ),
        "refresh cookie"
      )
      for (const [, { attributes }] of written) {
        expect(attributes.includes("Secure")).toBe(secure)
      }
      expect(readSetCookies(callback).get(stateName)?.value).toBe("")

      const token = await auth.handler(
        action(
          "get_access_token",
          {},
          {
            origin: server,
            headers: { origin: page },
            cookies: { [refreshName]: refresh.value }
          }
        )
      )
      expect(
        (await valuesOf<{ token?: string } | null>(token))?.token
      ).toBeTruthy()
    }
  )
})
