import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthUser } from "../../src/core/auth-database"
import { codeChallengeS256 } from "../../src/oauth/pkce"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode as signInAs } from "../helpers/flows"
import { REDIRECT_INPUTS } from "../helpers/redirect-inputs"
import {
  mintToken,
  readRefreshCookie,
  readSetCookies,
  refreshCookieFor,
  request,
  STATE_COOKIE,
  sessionIdOf
} from "../helpers/request"
import { required } from "../helpers/required"
import { insertUser, selectRow, selectRows } from "../helpers/rows"
import { decodeState, forgeState } from "../helpers/state-cookie"
import { stubGitHub, stubGoogle } from "../helpers/stub-provider-network"

const OAUTH_OPTIONS = {
  baseURL: "https://app.example.com",
  providers: {
    github: { clientId: "client-id", clientSecret: "client-secret" }
  }
}

const verifiedEmails = (email: string) => [
  { email, primary: true, verified: true }
]

/** The `?error=` the callback sent the browser back to the app with. */
const callbackError = (response: Response) =>
  new URL(
    required(response.headers.get("location"), "location"),
    "https://app.example.com"
  ).searchParams.get("error")

afterEach(() => {
  vi.restoreAllMocks()
})

/** Runs the start endpoint and returns the state cookie the callback will need. */
async function startSignIn(
  auth: Awaited<ReturnType<typeof createTestServer>>["auth"],
  body: Record<string, unknown> = {}
) {
  const response = await auth.handler(
    request("POST", "/api/auth/sign-in/provider/github", { body })
  )
  const stateCookie = required(
    readSetCookies(response).get(STATE_COOKIE),
    "state cookie"
  ).value
  const state = decodeState(stateCookie).state
  const { url } = (await response.clone().json()) as { url: string }

  return { response, stateCookie, state, url }
}

describe("oauth start", () => {
  it("redirects to the provider with state and the configured redirect_uri", async () => {
    const { auth } = await createTestServer(OAUTH_OPTIONS)
    const { response, state, url } = await startSignIn(auth)

    expect(response.status).toBe(200)
    const location = new URL(url)
    expect(location.origin + location.pathname).toBe(
      "https://github.com/login/oauth/authorize"
    )
    expect(location.searchParams.get("state")).toBe(state)
    expect(location.searchParams.get("redirect_uri")).toBe(
      "https://app.example.com/api/auth/callback/github"
    )
    expect(location.searchParams.get("scope")).toBe("read:user user:email")
  })

  it("sends a PKCE S256 challenge derived from the verifier it signed into the state", async () => {
    const { auth } = await createTestServer(OAUTH_OPTIONS)
    const { stateCookie, url } = await startSignIn(auth)
    const location = new URL(url)
    const payload = decodeState(stateCookie)

    expect(payload.codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(location.searchParams.get("code_challenge_method")).toBe("S256")
    expect(location.searchParams.get("code_challenge")).toBe(
      await codeChallengeS256(payload.codeVerifier)
    )
    // The verifier itself never travels through the browser.
    expect(location.href).not.toContain(payload.codeVerifier)
  })

  it("sets the state cookie at the root, which is what earns it __Host-", async () => {
    const { auth } = await createTestServer(OAUTH_OPTIONS)
    const { response } = await startSignIn(auth)

    expect(
      required(readSetCookies(response).get(STATE_COOKIE), "state").attributes
    ).toContain("Path=/")
  })

  it("keeps a same-origin redirect and discards anything else", async () => {
    const { auth } = await createTestServer(OAUTH_OPTIONS)

    const safe = await startSignIn(auth, { redirect: "/dashboard" })
    expect(decodeState(safe.stateCookie).redirect).toBe("/dashboard")

    for (const hostile of ["https://evil.example", "//evil.example"]) {
      const blocked = await startSignIn(auth, { redirect: hostile })
      expect(decodeState(blocked.stateCookie).redirect).toBe("/")
    }
  })

  it("carries declared additionalFields through the body into the state", async () => {
    const { auth } = await createTestServer({
      ...OAUTH_OPTIONS,
      user: { additionalFields: { plan: "string" } }
    })

    const { stateCookie } = await startSignIn(auth, {
      additionalFields: { plan: "pro" }
    })

    expect(decodeState(stateCookie).additionalFields).toEqual({ plan: "pro" })
  })

  it("refuses an undeclared additional field before any state is signed", async () => {
    const { auth } = await createTestServer(OAUTH_OPTIONS)

    const response = await auth.handler(
      request("POST", "/api/auth/sign-in/provider/github", {
        body: { additionalFields: { nope: "x" } }
      })
    )

    expect(response.status).toBe(400)
    expect(((await response.json()) as { code: string }).code).toBe(
      "invalidField"
    )
    expect(readSetCookies(response).get(STATE_COOKIE)).toBeUndefined()
  })

  it("404s an unconfigured provider and every prototype key", async () => {
    // guest is just another unconfigured provider name.
    const { auth } = await createTestServer(OAUTH_OPTIONS)

    for (const name of [
      "google",
      "guest",
      "code",
      "constructor",
      "__proto__",
      "toString"
    ]) {
      for (const [method, path] of [
        ["POST", `/api/auth/sign-in/provider/${name}`],
        ["GET", `/api/auth/callback/${name}`]
      ] as const) {
        expect((await auth.handler(request(method, path))).status, path).toBe(
          404
        )
      }
    }
  })
})

describe("oauth redirect_uri origin", () => {
  // No baseURL, and the proxy in front of this deployment sets the forwarded
  // headers — the two conditions for deriving the origin per request.
  const NO_BASE_URL = {
    trustedProxyHeaders: true,
    providers: {
      github: { clientId: "client-id", clientSecret: "client-secret" }
    }
  }

  /** The `redirect_uri` the authorize URL was built with. */
  async function redirectURIOf(
    auth: Awaited<ReturnType<typeof createTestServer>>["auth"],
    options: Parameters<typeof request>[2] = {}
  ) {
    const response = await auth.handler(
      request("POST", "/api/auth/sign-in/provider/github", options)
    )
    const { url } = (await response.json()) as { url: string }
    const location = new URL(url)
    return required(location.searchParams.get("redirect_uri"), "redirect_uri")
  }

  it("derives the origin from the request when no baseURL is configured", async () => {
    const { auth } = await createTestServer(NO_BASE_URL)

    expect(await redirectURIOf(auth)).toBe(
      "https://app.example.com/api/auth/callback/github"
    )
    expect(await redirectURIOf(auth, { origin: "http://localhost:3000" })).toBe(
      "http://localhost:3000/api/auth/callback/github"
    )
  })

  it("prefers the forwarded host and protocol, which is the origin behind a proxy", async () => {
    // The runtime sees the internal URL; only these headers carry the origin
    // the browser actually used, so a proxied deployment needs no configuration.
    const { auth } = await createTestServer(NO_BASE_URL)

    expect(
      await redirectURIOf(auth, {
        origin: "http://10.0.0.7:8080",
        headers: {
          "x-forwarded-host": "app.example.com",
          "x-forwarded-proto": "https"
        }
      })
    ).toBe("https://app.example.com/api/auth/callback/github")
  })

  it("takes the leftmost forwarded entry and keeps only an origin", async () => {
    const { auth } = await createTestServer(NO_BASE_URL)

    expect(
      await redirectURIOf(auth, {
        origin: "http://10.0.0.7:8080",
        headers: {
          // Each hop appends, so the browser's host is the leftmost entry, and
          // anything beyond a host in it is normalized away.
          "x-forwarded-host": "app.example.com/evil, edge.internal",
          "x-forwarded-proto": "https, http"
        }
      })
    ).toBe("https://app.example.com/api/auth/callback/github")
  })

  it("pins the origin when baseURL is configured, whatever the request says", async () => {
    const { auth } = await createTestServer(OAUTH_OPTIONS)

    expect(
      await redirectURIOf(auth, {
        origin: "http://10.0.0.7:8080",
        headers: { "x-forwarded-host": "attacker.example.com" }
      })
    ).toBe("https://app.example.com/api/auth/callback/github")
  })

  it("exchanges the code with the same redirect_uri it authorized with", async () => {
    // The provider records the URI from the authorize request and refuses the
    // exchange unless the identical string comes back, so the two derivations
    // have to agree.
    const { auth } = await createTestServer(NO_BASE_URL)
    const proxied = {
      origin: "http://10.0.0.7:8080",
      headers: {
        "x-forwarded-host": "app.example.com",
        "x-forwarded-proto": "https"
      }
    }

    const start = await auth.handler(
      request("POST", "/api/auth/sign-in/provider/github", proxied)
    )
    const { url } = (await start.clone().json()) as { url: string }
    const location = new URL(url)
    const stateCookie = required(
      readSetCookies(start).get(STATE_COOKIE),
      "state cookie"
    ).value
    const { state } = decodeState(stateCookie)

    const fetchSpy = stubGitHub({
      id: 1,
      emails: verifiedEmails("ada@example.com")
    })
    const response = await auth.handler(
      request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
        ...proxied,
        cookies: { [STATE_COOKIE]: stateCookie }
      })
    )

    expect(response.status).toBe(302)
    const exchange = required(
      fetchSpy.mock.calls.find(([url]) =>
        String(url).includes("login/oauth/access_token")
      ),
      "token exchange"
    )
    const body = JSON.parse(String(exchange[1]?.body)) as {
      redirect_uri: string
    }
    expect(body.redirect_uri).toBe(location.searchParams.get("redirect_uri"))
    expect(body.redirect_uri).toBe(
      "https://app.example.com/api/auth/callback/github"
    )
  })
})
describe("oauth callback", () => {
  it.each(
    (["signIn", "connect"] as const).flatMap((intent) =>
      ["missing", "malformed", "mismatched", "conflicting"].map(
        (protectedState) => ({ intent, protectedState })
      )
    )
  )(
    "rejects plain $intent state with $protectedState protected state",
    async ({ intent, protectedState }) => {
      const context = await createTestServer(OAUTH_OPTIONS)
      const { auth, db } = context
      await auth.handler(
        request("POST", "/api/auth/sign-in/send-code", {
          body: { emailAddress: "victim@example.com" }
        })
      )
      const signedIn = await auth.handler(
        request("POST", "/api/auth/sign-in/code", {
          body: { code: required(context.sentCodes.at(-1), "code").code }
        })
      )
      const refresh = required(readRefreshCookie(signedIn), "refresh").value
      const user = required(db.users()[0], "user")
      const { stateCookie, state } = await startSignIn(auth)
      const plain = forgeState({
        ...decodeState(stateCookie),
        intent,
        userId: user.id
      })
      const cookies = [
        `auth-ts.state=${plain}`,
        ...Object.entries(refreshCookieFor(refresh, user.id)).map(
          ([name, value]) => `${name}=${encodeURIComponent(value)}`
        )
      ]
      if (protectedState === "malformed") {
        cookies.push(`${STATE_COOKIE}=garbage`)
      } else if (protectedState === "mismatched") {
        cookies.push(
          `${STATE_COOKIE}=${forgeState({
            ...decodeState(stateCookie),
            state: "another-flow"
          })}`
        )
      } else if (protectedState === "conflicting") {
        cookies.push(`${STATE_COOKIE}=${stateCookie}`, `${STATE_COOKIE}=other`)
      }
      const users = db.users()
      const sessions = db.sessions()
      const fetchSpy = stubGitHub({
        id: 4242,
        emails: verifiedEmails("attacker@example.com")
      })

      const response = await auth.handler(
        request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
          headers: { cookie: cookies.join("; ") }
        })
      )

      expect(callbackError(response)).toBe("invalidState")
      expect(fetchSpy).not.toHaveBeenCalled()
      expect(db.users()).toEqual(users)
      expect(db.sessions()).toEqual(sessions)
      expect(db.rows("identities")).toHaveLength(0)
      expect(
        required(readSetCookies(response).get(STATE_COOKIE), "state").value
      ).toBe("")
    }
  )

  it.each(
    (["signIn", "connect"] as const).flatMap((intent) =>
      [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://[::1]:3000",
        "https://localhost:3000",
        "https://127.0.0.1:3000",
        "https://[::1]:3000"
      ].map((origin) => ({ intent, origin }))
    )
  )(
    "uses the issued $intent state cookie at $origin",
    async ({ intent, origin }) => {
      const context = await createTestServer({
        ...OAUTH_OPTIONS,
        baseURL: origin
      })
      const { auth, db } = context
      const secure = origin.startsWith("https:")
      const name = secure ? STATE_COOKIE : "auth-ts.state"
      let token: string | undefined
      let cookies: Record<string, string> = {}
      if (intent === "connect") {
        await auth.handler(
          request("POST", "/api/auth/sign-in/send-code", {
            origin,
            body: { emailAddress: "victim@example.com" }
          })
        )
        const signedIn = await auth.handler(
          request("POST", "/api/auth/sign-in/code", {
            origin,
            body: { code: required(context.sentCodes.at(-1), "code").code }
          })
        )
        token = ((await signedIn.json()) as { token: string }).token
        cookies = Object.fromEntries(
          [...readSetCookies(signedIn)].map(([name, { value }]) => [
            name,
            value
          ])
        )
      }
      const start = await auth.handler(
        request(
          "POST",
          intent === "connect"
            ? "/api/auth/identities/connect/github"
            : "/api/auth/sign-in/provider/github",
          { origin, token }
        )
      )
      const issued = required(readSetCookies(start).get(name), "state")
      const { state } = decodeState(issued.value)
      expect(issued.attributes.includes("Secure")).toBe(secure)
      stubGitHub({ id: 4242, emails: verifiedEmails("ada@example.com") })

      const response = await auth.handler(
        request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
          origin,
          cookies: { ...cookies, [name]: issued.value }
        })
      )

      expect(response.headers.get("location")).toBe("/")
      expect(db.users()[0]?.emailAddress).toBe(
        intent === "connect" ? "victim@example.com" : "ada@example.com"
      )
      expect(db.rows("identities")[0]?.userId).toBe(db.users()[0]?.id)
      expect(required(readSetCookies(response).get(name), "state").value).toBe(
        ""
      )
    }
  )

  it.each(["/", "/api/auth"])(
    "requires protected state with refresh cookie path %s",
    async (path) => {
      const { auth, db } = await createTestServer({
        ...OAUTH_OPTIONS,
        cookie: { name: "custom.refresh", path }
      })
      const name = auth.config.cookie.stateName
      const protectedName = `__Host-${name}`
      const start = await auth.handler(
        request("POST", "/api/auth/sign-in/provider/github")
      )
      const issued = required(readSetCookies(start).get(protectedName), "state")
      const { state } = decodeState(issued.value)
      const fetchSpy = stubGitHub({
        id: 4242,
        emails: verifiedEmails("ada@example.com")
      })
      const callback = `/api/auth/callback/github?code=abc&state=${state}`

      const rejected = await auth.handler(
        request("GET", callback, { cookies: { [name]: issued.value } })
      )
      expect(callbackError(rejected)).toBe("invalidState")
      expect(fetchSpy).not.toHaveBeenCalled()
      expect(db.users()).toHaveLength(0)

      const accepted = await auth.handler(
        request("GET", callback, {
          cookies: { [protectedName]: issued.value, [name]: "garbage" }
        })
      )
      expect(accepted.headers.get("location")).toBe("/")
      expect(db.users()[0]?.emailAddress).toBe("ada@example.com")
    }
  )

  it("signs in, sets the session cookie, and returns to the validated path", async () => {
    const { auth, db } = await createTestServer(OAUTH_OPTIONS)
    const { stateCookie, state } = await startSignIn(auth, {
      redirect: "/dashboard"
    })
    stubGitHub({
      id: 4242,
      name: "Ada",
      emails: verifiedEmails("ada@example.com")
    })

    const response = await auth.handler(
      request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
        cookies: { [STATE_COOKIE]: stateCookie }
      })
    )

    expect(response.status).toBe(302)
    expect(response.headers.get("location")).toBe("/dashboard")
    expect(readRefreshCookie(response) !== undefined).toBe(true)

    const [user] = db.users()
    expect(user?.emailAddress).toBe("ada@example.com")
    expect(user?.name).toBe("Ada")
    expect(user?.type).toBe("user")
    expect(db.sessions()[0]?.amr).toEqual(["fed"])
  })

  it("tells the account about a returning sign-in, not the first", async () => {
    const { auth, db, sentNotifications } =
      await createTestServer(OAUTH_OPTIONS)

    const signIn = async () => {
      const { stateCookie, state } = await startSignIn(auth)
      stubGitHub({ id: 4242, emails: verifiedEmails("ada@example.com") })

      return auth.handler(
        request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
          cookies: { [STATE_COOKIE]: stateCookie }
        })
      )
    }

    await signIn()
    expect(sentNotifications).toHaveLength(0)

    await signIn()

    expect(sentNotifications).toHaveLength(1)
    expect(sentNotifications[0]?.emailAddress).toBe("ada@example.com")
    expect(sentNotifications[0]?.session.id).toBe(db.sessions().at(-1)?.id)
    expect(sentNotifications[0]?.session.amr).toEqual(["fed"])
  })

  it("records the handle as the label, and refreshes it when it changes", async () => {
    const { auth, db } = await createTestServer(OAUTH_OPTIONS)

    const signInAs = async (login: string) => {
      const { stateCookie, state } = await startSignIn(auth)
      stubGitHub({
        id: 4242,
        login,
        name: "Ada",
        emails: verifiedEmails("ada@example.com")
      })

      return auth.handler(
        request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
          cookies: { [STATE_COOKIE]: stateCookie }
        })
      )
    }

    await signInAs("ada")
    expect(db.rows("identities")[0]?.label).toBe("ada")

    // The link is keyed on GitHub's numeric id, so a rename is the same row
    // with a new name on it — not a second account.
    await signInAs("ada-lovelace")

    expect(db.rows("identities")).toHaveLength(1)
    expect(db.rows("identities")[0]?.label).toBe("ada-lovelace")
    expect(db.users()).toHaveLength(1)
  })

  it("sends the PKCE verifier from the state cookie to the token endpoint", async () => {
    const { auth } = await createTestServer(OAUTH_OPTIONS)
    const { stateCookie, state } = await startSignIn(auth)
    const fetchSpy = stubGitHub({
      id: 4242,
      emails: verifiedEmails("ada@example.com")
    })

    await auth.handler(
      request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
        cookies: { [STATE_COOKIE]: stateCookie }
      })
    )

    const tokenCall = fetchSpy.mock.calls.find(([input]) =>
      String(input).includes("login/oauth/access_token")
    )
    const tokenBody = JSON.parse(
      String(required(tokenCall, "token call")[1]?.body)
    ) as { code_verifier?: string }
    expect(tokenBody.code_verifier).toBe(decodeState(stateCookie).codeVerifier)
  })

  it("refuses a state that has aged out, whatever the cookie jar thinks", async () => {
    // The cookie's Max-Age is a browser courtesy. The payload's issuedAt is
    // signed, so a genuine cookie replayed from a jar that never expires
    // anything is refused on the server's clock.
    const { auth, db } = await createTestServer(OAUTH_OPTIONS)
    const { stateCookie, state } = await startSignIn(auth)
    stubGitHub({ id: 4242, emails: verifiedEmails("ada@example.com") })
    const payload = decodeState(stateCookie)

    for (const stale of [
      { ...payload, issuedAt: Date.now() - 11 * 60_000 },
      { ...payload, issuedAt: Date.now() + 5 * 60_000 },
      { ...payload, issuedAt: "yesterday" as unknown as number },
      (({ issuedAt: _issuedAt, ...rest }) => rest)(payload) as typeof payload
    ]) {
      const response = await auth.handler(
        request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
          cookies: { [STATE_COOKIE]: forgeState(stale) }
        })
      )
      expect(response.status, JSON.stringify(stale.issuedAt)).toBe(302)
      expect(callbackError(response), JSON.stringify(stale.issuedAt)).toBe(
        "invalidState"
      )
    }
    expect(db.users()).toHaveLength(0)

    // Within the tolerance, a clock slightly ahead is fine.
    const slightlyAhead = await auth.handler(
      request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
        cookies: {
          [STATE_COOKIE]: forgeState({
            ...payload,
            issuedAt: Date.now() + 30_000
          })
        }
      })
    )
    expect(slightlyAhead.status).toBe(302)
  })

  it("refuses a genuine state that lacks a verifier or nonce", async () => {
    const { auth } = await createTestServer(OAUTH_OPTIONS)
    const { stateCookie, state } = await startSignIn(auth)
    stubGitHub({ id: 4242, emails: verifiedEmails("ada@example.com") })
    const payload = decodeState(stateCookie)

    for (const broken of [
      { ...payload, codeVerifier: "" },
      { ...payload, nonce: "" }
    ]) {
      const response = await auth.handler(
        request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
          cookies: { [STATE_COOKIE]: forgeState(broken) }
        })
      )
      expect(response.status).toBe(302)
      expect(callbackError(response)).toBe("invalidState")
    }
  })

  it("gives the provider a deadline and reports the miss to the app", async () => {
    const { auth } = await createTestServer(OAUTH_OPTIONS)
    const { stateCookie, state } = await startSignIn(auth)
    const signals: unknown[] = []
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      signals.push(init?.signal)
      // What fetch throws when the signal from AbortSignal.timeout fires.
      throw new DOMException("The operation was aborted", "TimeoutError")
    })

    const response = await auth.handler(
      request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
        cookies: { [STATE_COOKIE]: stateCookie }
      })
    )

    expect(signals).toHaveLength(1)
    expect(signals[0]).toBeInstanceOf(AbortSignal)
    expect(response.status).toBe(302)
    expect(callbackError(response)).toBe("providerUnavailable")
    // The state cookie is cleared whichever way the callback ends.
    expect(
      required(readSetCookies(response).get(STATE_COOKIE), "state").value
    ).toBe("")
  })

  it("sends the browser back to the app when the provider rejects the code", async () => {
    const { auth } = await createTestServer(OAUTH_OPTIONS)
    const { stateCookie, state } = await startSignIn(auth)
    stubGitHub({ id: 4242, token: null })

    const response = await auth.handler(
      request("GET", `/api/auth/callback/github?code=bad&state=${state}`, {
        cookies: { [STATE_COOKIE]: stateCookie }
      })
    )

    expect(response.status).toBe(302)
    expect(callbackError(response)).toBe("providerRejected")
  })

  it("returns a failure to the errorRedirect the flow named", async () => {
    const { auth } = await createTestServer(OAUTH_OPTIONS)
    const { stateCookie, state } = await startSignIn(auth, {
      redirect: "/todos",
      errorRedirect: "/login"
    })

    const response = await auth.handler(
      request(
        "GET",
        `/api/auth/callback/github?error=access_denied&state=${state}`,
        { cookies: { [STATE_COOKIE]: stateCookie } }
      )
    )

    expect(response.status).toBe(302)
    // Not the success target: a failed sign-in has no business there.
    expect(response.headers.get("location")).toMatch(
      /^\/login\?error=providerDenied&requestId=[a-z2-9]{32}$/
    )
  })

  it("answers in JSON when there is nowhere configured to send them", async () => {
    const { auth } = await createTestServer({
      providers: OAUTH_OPTIONS.providers
    })
    const { stateCookie, state } = await startSignIn(auth)

    const response = await auth.handler(
      request(
        "GET",
        `/api/auth/callback/github?error=access_denied&state=${state}`,
        { cookies: { [STATE_COOKIE]: stateCookie } }
      )
    )

    expect(response.status).toBe(401)
    expect(((await response.json()) as { code: string }).code).toBe(
      "providerDenied"
    )
    expect(response.headers.get("set-cookie")).toMatch(
      /auth-ts\.state=;.*Max-Age=0/
    )
  })

  it("names a cancelled consent as denied, not as a broken sign-in", async () => {
    const { auth, db } = await createTestServer(OAUTH_OPTIONS)
    const { stateCookie, state } = await startSignIn(auth)

    const response = await auth.handler(
      request(
        "GET",
        `/api/auth/callback/github?error=access_denied&state=${state}`,
        { cookies: { [STATE_COOKIE]: stateCookie } }
      )
    )

    expect(response.status).toBe(302)
    expect(callbackError(response)).toBe("providerDenied")
    expect(db.users()).toHaveLength(0)
  })

  it("reports a provider 5xx as unavailable, not as a refused sign-in", async () => {
    const { auth, db } = await createTestServer(OAUTH_OPTIONS)

    for (const status of [
      { token: 503 },
      { profile: 502 },
      { emails: 500 },
      // Throttling is "try again", not "you are not who you say you are".
      { token: 429 },
      { emails: 429 }
    ] as const) {
      const { stateCookie, state } = await startSignIn(auth)
      stubGitHub({
        id: 4242,
        emails: verifiedEmails("ada@example.com"),
        status
      })

      const response = await auth.handler(
        request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
          cookies: { [STATE_COOKIE]: stateCookie }
        })
      )

      expect(response.status, JSON.stringify(status)).toBe(302)
      expect(callbackError(response), JSON.stringify(status)).toBe(
        "providerUnavailable"
      )
    }
    expect(db.users()).toHaveLength(0)

    // GitHub answers its rate limits with 403, not 429: primary limits carry
    // x-ratelimit-remaining: 0, secondary ones retry-after. Both are throttling.
    const throttlingHeaders: Array<Record<string, string>> = [
      { "x-ratelimit-remaining": "0" },
      { "retry-after": "60" }
    ]
    for (const headers of throttlingHeaders) {
      const { stateCookie, state } = await startSignIn(auth)
      stubGitHub({
        id: 4242,
        status: { profile: 403 },
        headers: { profile: headers }
      })
      const throttled = await auth.handler(
        request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
          cookies: { [STATE_COOKIE]: stateCookie }
        })
      )
      expect(throttled.status, JSON.stringify(headers)).toBe(302)
      expect(callbackError(throttled), JSON.stringify(headers)).toBe(
        "providerUnavailable"
      )
    }

    // A plain 403 on the emails endpoint is the scope not being granted, which
    // is the "no verified address" refusal — still a 403, not an outage. The
    // budget header GitHub sends on every response is not a throttling signal
    // unless it reads zero.
    const { stateCookie, state } = await startSignIn(auth)
    stubGitHub({
      id: 4242,
      status: { emails: 403 },
      headers: { emails: { "x-ratelimit-remaining": "4999" } }
    })
    const refused = await auth.handler(
      request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
        cookies: { [STATE_COOKIE]: stateCookie }
      })
    )
    expect(refused.status).toBe(302)
    expect(callbackError(refused)).toBe("providerEmailUnverified")
  })

  it("merges a guest into the account a provider identity is already linked to, without moving the link", async () => {
    const context = await createTestServer({ ...OAUTH_OPTIONS, guest: true })
    const { auth, db } = context
    const owner = await insertUser(db, { emailAddress: "owner@example.com" })
    await db.insert({
      table: "identities",
      values: {
        userId: owner.id,
        provider: "github",
        providerUserId: "4242",
        label: null,
        createdAt: new Date(),
        updatedAt: new Date()
      }
    })
    // A different account holds the email GitHub now reports — the exact
    // situation where resolving by email alone would re-point the link.
    const other = await insertUser(db, { emailAddress: "other@example.com" })
    const guestResponse = await auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )
    const guestRefresh = required(
      readRefreshCookie(guestResponse),
      "refresh"
    ).value
    const guest = ((await guestResponse.json()) as { user: { id: string } })
      .user
    const { stateCookie, state } = await startSignIn(auth)
    stubGitHub({ id: 4242, emails: verifiedEmails("other@example.com") })

    const response = await auth.handler(
      request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
        cookies: {
          [STATE_COOKIE]: stateCookie,
          ...refreshCookieFor(guestRefresh)
        }
      })
    )

    expect(response.status).toBe(302)
    expect(
      (
        await selectRow(db, "identities", {
          provider: { eq: "github" },
          providerUserId: { eq: "4242" }
        })
      )?.userId
    ).toBe(owner.id)
    expect(
      (await selectRow(db, "users", { id: { eq: guest.id } }))?.primaryUserId
    ).toBe(owner.id)
    expect(
      await selectRows(db, "identities", { userId: { eq: other.id } })
    ).toEqual([])

    const whoami = await auth.handler(
      request("POST", "/api/auth/user", {
        token: await mintToken(
          auth,
          required(readRefreshCookie(response), "refresh").value
        ),
        body: { name: "Ada" }
      })
    )
    expect(((await whoami.json()) as { id: string }).id).toBe(owner.id)
    // The guest session was replaced by the callback, not left live beside it.
    const refused = await auth.handler(
      request("POST", "/api/auth/token", {
        cookies: refreshCookieFor(guestRefresh)
      })
    )

    expect(refused.status).toBe(200)
    expect(await refused.json()).toBeNull()
  })

  it("applies sign-up additionalFields when a guest is upgraded in place", async () => {
    const context = await createTestServer({
      ...OAUTH_OPTIONS,
      guest: true,
      user: { additionalFields: { plan: "string" } }
    })
    const { auth } = context
    const guestResponse = await auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )
    const guestRefresh = required(
      readRefreshCookie(guestResponse),
      "guest refresh"
    ).value
    const guest = ((await guestResponse.json()) as { user: { id: string } })
      .user

    const { stateCookie, state } = await startSignIn(auth, {
      additionalFields: { plan: "pro" }
    })
    stubGitHub({ id: 4242, emails: verifiedEmails("ada@example.com") })

    const response = await auth.handler(
      request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
        cookies: {
          [STATE_COOKIE]: stateCookie,
          ...refreshCookieFor(guestRefresh)
        }
      })
    )

    expect(response.status).toBe(302)
    const upgraded = (await selectRow(context.db, "users", {
      id: { eq: guest.id }
    })) as unknown as Record<string, unknown>
    expect(upgraded.type).toBe("user")
    expect(upgraded.emailAddress).toBe("ada@example.com")
    expect(upgraded.plan).toBe("pro")
  })

  it("treats a guest's connect as a sign-in: merges into the linked account rather than refusing", async () => {
    const context = await createTestServer({ ...OAUTH_OPTIONS, guest: true })
    const { auth, db } = context
    const owner = await insertUser(db, { emailAddress: "owner@example.com" })
    await db.insert({
      table: "identities",
      values: {
        userId: owner.id,
        provider: "github",
        providerUserId: "4242",
        label: null,
        createdAt: new Date(),
        updatedAt: new Date()
      }
    })
    const guestResponse = await auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )
    const guestRefresh = required(
      readRefreshCookie(guestResponse),
      "refresh"
    ).value
    const guest = ((await guestResponse.json()) as { user: { id: string } })
      .user
    const startResponse = await auth.handler(
      request("POST", "/api/auth/identities/connect/github", {
        token: await mintToken(auth, guestRefresh),
        cookies: refreshCookieFor(guestRefresh)
      })
    )
    const stateCookie = required(
      readSetCookies(startResponse).get(STATE_COOKIE),
      "state"
    ).value
    const { state } = decodeState(stateCookie)
    stubGitHub({ id: 4242, emails: verifiedEmails("owner@example.com") })

    const response = await auth.handler(
      request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
        cookies: {
          [STATE_COOKIE]: stateCookie,
          ...refreshCookieFor(guestRefresh)
        }
      })
    )

    // Not the connect branch's 409: a session is issued for the owner.
    expect(response.status).toBe(302)
    expect(readRefreshCookie(response) !== undefined).toBe(true)
    expect(
      (await selectRow(db, "users", { id: { eq: guest.id } }))?.primaryUserId
    ).toBe(owner.id)
    expect(
      (
        await selectRow(db, "identities", {
          provider: { eq: "github" },
          providerUserId: { eq: "4242" }
        })
      )?.userId
    ).toBe(owner.id)
  })

  it.each([false, true])(
    "isolates an OAuth callback racing OTP with linked identity %s",
    async (linked) => {
      const context = await createTestServer({ ...OAUTH_OPTIONS, guest: true })
      const { auth, db } = context
      const owner = linked
        ? await insertUser(db, { emailAddress: "grace@example.com" })
        : undefined
      if (owner) {
        await db.insert({
          table: "identities",
          values: {
            userId: owner.id,
            provider: "github",
            providerUserId: "5555",
            label: null,
            createdAt: new Date(),
            updatedAt: new Date()
          }
        })
      }
      const guestResponse = await auth.handler(
        request("POST", "/api/auth/sign-in/guest")
      )
      const guestRefresh = required(
        readRefreshCookie(guestResponse),
        "guest refresh"
      ).value
      const guestBody = (await guestResponse.json()) as {
        user: AuthUser
        token: string
      }
      const cookies = refreshCookieFor(guestRefresh)
      const sent = await auth.handler(
        request("POST", "/api/auth/sign-in/send-code", {
          body: { emailAddress: "ada@example.com" }
        })
      )
      const { attempt } = (await sent.json()) as { attempt: string }
      const code = required(context.sentCodes.at(-1), "code").code
      const { stateCookie, state } = await startSignIn(auth)
      stubGitHub({ id: 5555, emails: verifiedEmails("grace@example.com") })

      let release = () => {}
      const ready = new Promise<void>((resolve) => {
        release = resolve
      })
      let arrived = 0
      const update = db.update.bind(db)
      vi.spyOn(db, "update").mockImplementation(async (input) => {
        if (
          input.table === "users" &&
          input.where.id?.eq === guestBody.user.id
        ) {
          arrived += 1
          if (arrived === 2) release()
          await ready
        }
        return (await update(input)) as never
      })
      const [otp, oauth] = await Promise.all([
        auth.handler(
          request("POST", "/api/auth/sign-in/code", {
            cookies,
            token: guestBody.token,
            body: { code, attempt }
          })
        ),
        auth.handler(
          request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
            cookies: { ...cookies, [STATE_COOKIE]: stateCookie }
          })
        )
      ])
      expect(otp.status).toBe(200)
      expect(oauth.status).toBe(302)
      expect(callbackError(oauth)).toBeNull()
      expect(arrived).toBeGreaterThanOrEqual(2)
      const otpBody = (await otp.json()) as { user: AuthUser; token: string }
      const oauthRefresh = required(
        readRefreshCookie(oauth),
        "OAuth refresh"
      ).value
      const refreshed = await auth.handler(
        request("POST", "/api/auth/token", {
          cookies: refreshCookieFor(oauthRefresh)
        })
      )
      const oauthBody = (await refreshed.json()) as {
        user: AuthUser
        token: string
      }

      expect(otpBody.user.emailAddress).toBe("ada@example.com")
      expect(oauthBody.user.emailAddress).toBe("grace@example.com")
      expect(otpBody.user.id).not.toBe(oauthBody.user.id)
      if (owner) expect(oauthBody.user.id).toBe(owner.id)
      expect(
        await selectRow(db, "identities", {
          provider: { eq: "github" },
          providerUserId: { eq: "5555" }
        })
      ).toMatchObject({ userId: oauthBody.user.id })
      for (const [body, response] of [
        [otpBody, otp],
        [oauthBody, oauth]
      ] as const) {
        expect(
          JSON.parse(
            JSON.stringify(
              await selectRow(db, "users", { id: { eq: body.user.id } })
            )
          )
        ).toEqual(body.user)
        expect((await auth.verifyToken(body.token))?.sub).toBe(body.user.id)
        const refresh = required(readRefreshCookie(response), "refresh").value
        expect(
          await selectRow(db, "sessions", { id: { eq: sessionIdOf(refresh) } })
        ).toMatchObject({ userId: body.user.id })
      }
      expect(db.sessions()).toHaveLength(2)
      expect(
        await selectRow(db, "sessions", {
          id: { eq: sessionIdOf(guestRefresh) }
        })
      ).toBeNull()
      const storedGuest = required(
        await selectRow(db, "users", {
          id: { eq: guestBody.user.id }
        }),
        "guest row"
      )
      if (storedGuest.type === "user") {
        expect(storedGuest.primaryUserId).toBeNull()
        expect([otpBody.user.id, oauthBody.user.id]).toContain(storedGuest.id)
      } else {
        expect(storedGuest.primaryUserId).toBe(owner?.id)
        expect(storedGuest.emailAddress).toBeNull()
      }
    }
  )

  it("upgrades a guest in place for a new provider identity and records the link", async () => {
    const context = await createTestServer({ ...OAUTH_OPTIONS, guest: true })
    const { auth, db } = context
    const guestResponse = await auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )
    const guestRefresh = required(
      readRefreshCookie(guestResponse),
      "refresh"
    ).value
    const guest = ((await guestResponse.json()) as { user: { id: string } })
      .user
    const { stateCookie, state } = await startSignIn(auth)
    stubGitHub({
      id: 5555,
      name: "Ada",
      emails: verifiedEmails("ada@example.com")
    })

    const response = await auth.handler(
      request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
        cookies: {
          [STATE_COOKIE]: stateCookie,
          ...refreshCookieFor(guestRefresh)
        }
      })
    )

    expect(response.status).toBe(302)
    const upgraded = await selectRow(db, "users", { id: { eq: guest.id } })
    expect(upgraded?.type).toBe("user")
    expect(upgraded?.emailAddress).toBe("ada@example.com")
    expect(upgraded?.primaryUserId).toBeNull()
    expect(
      (
        await selectRow(db, "identities", {
          provider: { eq: "github" },
          providerUserId: { eq: "5555" }
        })
      )?.userId
    ).toBe(guest.id)
    expect(db.users()).toHaveLength(1)
  })

  it("revalidates additionalFields from the state cookie instead of trusting them", async () => {
    // The cookie is writable by whoever holds the browser, so nothing in it is
    // trusted on its own: an undeclared column planted there must not ride into
    // user creation, so the callback validates again where the write happens.
    const { auth, db } = await createTestServer({
      ...OAUTH_OPTIONS,
      user: { additionalFields: { plan: "string" } }
    })
    const { stateCookie, state } = await startSignIn(auth)
    stubGitHub({ id: 4242, emails: verifiedEmails("ada@example.com") })

    const tampered = forgeState({
      ...decodeState(stateCookie),
      additionalFields: { plan: "pro", type: "admin" }
    })
    const response = await auth.handler(
      request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
        cookies: { [STATE_COOKIE]: tampered }
      })
    )

    expect(response.status).toBe(302)
    expect(callbackError(response)).toBe("invalidField")
    expect(db.users()).toHaveLength(0)
    // The state cookie is cleared whichever way the callback ends.
    expect(
      required(readSetCookies(response).get(STATE_COOKIE), "state").value
    ).toBe("")

    // And a declared field still comes through untouched.
    const clean = await startSignIn(auth)
    const accepted = await auth.handler(
      request(
        "GET",
        `/api/auth/callback/github?code=abc&state=${clean.state}`,
        {
          cookies: {
            [STATE_COOKIE]: forgeState({
              ...decodeState(clean.stateCookie),
              additionalFields: { plan: "pro" }
            })
          }
        }
      )
    )
    expect(accepted.status).toBe(302)
    expect(db.users()[0]).toMatchObject({ plan: "pro" })
  })

  it("rejects a state cookie that does not match the callback's state", async () => {
    const { auth, db } = await createTestServer(OAUTH_OPTIONS)
    const { stateCookie, state } = await startSignIn(auth)
    stubGitHub({ id: 4242, emails: verifiedEmails("ada@example.com") })
    const payload = decodeState(stateCookie)

    const forgeries = [
      // Someone else's flow: a different state than the provider echoed.
      forgeState({ ...payload, state: "not-the-one-the-provider-echoed" }),
      // Not a payload at all.
      JSON.stringify(payload),
      "garbage",
      ""
    ]
    for (const forged of forgeries) {
      const response = await auth.handler(
        request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
          cookies: { [STATE_COOKIE]: forged }
        })
      )
      expect(response.status, JSON.stringify(forged)).toBe(302)
      // No readable state, so the configured baseURL is the target.
      expect(response.headers.get("location"), JSON.stringify(forged)).toMatch(
        /^https:\/\/app\.example\.com\/\?error=invalidState&requestId=[a-z2-9]{32}$/
      )
    }
    expect(db.users()).toHaveLength(0)
  })

  it("validates the return path from the cookie rather than trusting it", async () => {
    // The open-redirect attempt: the cookie is the attacker's own to edit, so
    // the redirect it carries is checked the same way a query value would be.
    const { auth } = await createTestServer(OAUTH_OPTIONS)
    const { stateCookie, state } = await startSignIn(auth)
    stubGitHub({ id: 4242, emails: verifiedEmails("ada@example.com") })

    const response = await auth.handler(
      request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
        cookies: {
          [STATE_COOKIE]: forgeState({
            ...decodeState(stateCookie),
            redirect: "//evil.example"
          })
        }
      })
    )

    expect(response.status).toBe(302)
    expect(response.headers.get("location")).toBe("/")
  })

  it("refuses a state cookie at a different provider's callback, even a genuine one", async () => {
    // Path scoping keeps a browser from sending this, but a sibling subdomain
    // or injected script can plant a cookie at any path. The provider is in the
    // payload and checked, so a GitHub start cannot complete a Google callback.
    const { auth, db } = await createTestServer({
      ...OAUTH_OPTIONS,
      providers: {
        ...OAUTH_OPTIONS.providers,
        google: { clientId: "client-id", clientSecret: "client-secret" }
      }
    })
    const { stateCookie, state } = await startSignIn(auth)
    expect(decodeState(stateCookie).provider).toBe("github")

    const response = await auth.handler(
      request("GET", `/api/auth/callback/google?code=abc&state=${state}`, {
        cookies: { [STATE_COOKIE]: stateCookie }
      })
    )

    expect(response.status).toBe(302)
    expect(callbackError(response)).toBe("invalidState")
    expect(db.users()).toHaveLength(0)
  })

  it("rejects a mismatched state, which is the CSRF guard", async () => {
    const { auth, db } = await createTestServer(OAUTH_OPTIONS)
    const { stateCookie } = await startSignIn(auth)
    stubGitHub({ id: 4242, emails: verifiedEmails("ada@example.com") })

    const response = await auth.handler(
      request(
        "GET",
        "/api/auth/callback/github?code=abc&state=attacker-supplied",
        {
          cookies: { [STATE_COOKIE]: stateCookie }
        }
      )
    )

    expect(response.status).toBe(302)
    expect(callbackError(response)).toBe("invalidState")
    expect(db.users()).toHaveLength(0)
  })

  it("rejects a callback with no state cookie at all", async () => {
    const { auth, db } = await createTestServer(OAUTH_OPTIONS)
    stubGitHub({ id: 4242, emails: verifiedEmails("ada@example.com") })

    const response = await auth.handler(
      request("GET", "/api/auth/callback/github?code=abc&state=anything")
    )

    expect(response.status).toBe(302)
    expect(callbackError(response)).toBe("invalidState")
    expect(db.users()).toHaveLength(0)
  })

  it("refuses an unverified email, which would otherwise be account takeover", async () => {
    const { auth, db } = await createTestServer(OAUTH_OPTIONS)
    const { stateCookie, state } = await startSignIn(auth)
    stubGitHub({
      id: 4242,
      emails: [{ email: "victim@example.com", primary: true, verified: false }]
    })

    const response = await auth.handler(
      request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
        cookies: { [STATE_COOKIE]: stateCookie }
      })
    )

    expect(response.status).toBe(302)
    expect(callbackError(response)).toBe("providerEmailUnverified")
    expect(db.users()).toHaveLength(0)
  })

  it("refuses a verified but non-primary email", async () => {
    const { auth, db } = await createTestServer(OAUTH_OPTIONS)
    const { stateCookie, state } = await startSignIn(auth)
    stubGitHub({
      id: 4242,
      emails: [{ email: "victim@example.com", primary: false, verified: true }]
    })

    const response = await auth.handler(
      request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
        cookies: { [STATE_COOKIE]: stateCookie }
      })
    )

    expect(response.status).toBe(302)
    expect(callbackError(response)).toBe("providerEmailUnverified")
    expect(db.users()).toHaveLength(0)
  })

  it("matches on the provider account id even after the email changed there", async () => {
    const { auth, db } = await createTestServer(OAUTH_OPTIONS)

    const first = await startSignIn(auth)
    stubGitHub({ id: 4242, emails: verifiedEmails("ada@example.com") })
    await auth.handler(
      request(
        "GET",
        `/api/auth/callback/github?code=abc&state=${first.state}`,
        {
          cookies: { [STATE_COOKIE]: first.stateCookie }
        }
      )
    )
    expect(db.users()).toHaveLength(1)

    vi.restoreAllMocks()
    const second = await startSignIn(auth)
    stubGitHub({
      id: 4242,
      emails: verifiedEmails("ada.lovelace@newdomain.example")
    })
    await auth.handler(
      request(
        "GET",
        `/api/auth/callback/github?code=abc&state=${second.state}`,
        {
          cookies: { [STATE_COOKIE]: second.stateCookie }
        }
      )
    )

    // Same person, not a duplicate account.
    expect(db.users()).toHaveLength(1)
  })

  it("links a verified email to an account that already signed up with a code", async () => {
    const { auth, db, sentCodes } = await createTestServer(OAUTH_OPTIONS)
    await auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )
    await auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: {
          code: required(sentCodes[0], "code").code
        }
      })
    )
    expect(db.users()).toHaveLength(1)

    const { stateCookie, state } = await startSignIn(auth)
    stubGitHub({
      id: 4242,
      name: "Ada",
      avatarURL: "https://img.example/a.png",
      emails: verifiedEmails("ada@example.com")
    })
    await auth.handler(
      request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
        cookies: { [STATE_COOKIE]: stateCookie }
      })
    )

    expect(db.users()).toHaveLength(1)
    // Merge semantics: the code user gains a name and picture, no second account.
    expect(db.users()[0]?.name).toBe("Ada")
    expect(db.users()[0]?.image).toBe("https://img.example/a.png")
  })
})

describe("oauth redirect targets", () => {
  const origin = "https://app.example.com"
  const callbackURL = `${origin}/api/auth/callback/github`

  it("stores only paths that stay on the origin at the start", async () => {
    const { auth } = await createTestServer(OAUTH_OPTIONS)

    for (const [input, validated] of REDIRECT_INPUTS) {
      const { stateCookie } = await startSignIn(auth, {
        redirect: input,
        errorRedirect: input
      })
      const payload = decodeState(stateCookie)

      expect(payload.redirect, JSON.stringify(input)).toBe(validated)
      expect(payload.errorRedirect, JSON.stringify(input)).toBe(validated)
    }
  })

  it("keeps a failed callback on the origin, whatever the cookie names", async () => {
    const { auth } = await createTestServer(OAUTH_OPTIONS)

    for (const [input, validated] of REDIRECT_INPUTS) {
      const { stateCookie, state } = await startSignIn(auth)
      const response = await auth.handler(
        request(
          "GET",
          `/api/auth/callback/github?error=access_denied&state=${state}`,
          {
            cookies: {
              [STATE_COOKIE]: forgeState({
                ...decodeState(stateCookie),
                errorRedirect: input
              })
            }
          }
        )
      )
      const location = required(response.headers.get("location"), "location")
      const target = new URL(location, callbackURL)
      const expected = new URL(validated, origin)

      expect(response.status, JSON.stringify(input)).toBe(302)
      expect(location.startsWith("//"), JSON.stringify(input)).toBe(false)
      expect(target.origin, JSON.stringify(input)).toBe(origin)
      expect(target.pathname, JSON.stringify(input)).toBe(expected.pathname)
      expect(target.hash, JSON.stringify(input)).toBe(expected.hash)
      expect(target.searchParams.get("error"), JSON.stringify(input)).toBe(
        "providerDenied"
      )
    }
  })

  it("keeps a finished callback on the origin, whatever the cookie names", async () => {
    const { auth } = await createTestServer(OAUTH_OPTIONS)

    for (const [input, validated] of REDIRECT_INPUTS) {
      const { stateCookie, state } = await startSignIn(auth)
      stubGitHub({ id: 4242, emails: verifiedEmails("ada@example.com") })
      const response = await auth.handler(
        request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
          cookies: {
            [STATE_COOKIE]: forgeState({
              ...decodeState(stateCookie),
              redirect: input
            })
          }
        })
      )
      const location = required(response.headers.get("location"), "location")

      expect(response.status, JSON.stringify(input)).toBe(302)
      expect(location, JSON.stringify(input)).toBe(validated)
      expect(new URL(location, callbackURL).origin, JSON.stringify(input)).toBe(
        origin
      )
    }
  })
})

describe("connect and disconnect", () => {
  const signInWithCode = async (
    context: Awaited<ReturnType<typeof createTestServer>>
  ) => {
    await context.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )
    const verifyResponse = await context.auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: {
          code: required(context.sentCodes.at(-1), "code").code
        }
      })
    )

    return required(readRefreshCookie(verifyResponse), "refresh").value
  }

  it("requires a session to start a link", async () => {
    const { auth } = await createTestServer(OAUTH_OPTIONS)
    expect(
      (
        await auth.handler(
          request("POST", "/api/auth/identities/connect/github")
        )
      ).status
    ).toBe(401)
  })

  it("checks the session before the provider, so a stranger learns nothing", async () => {
    const { auth } = await createTestServer(OAUTH_OPTIONS)
    expect(
      (await auth.handler(request("POST", "/api/auth/identities/connect/nope")))
        .status
    ).toBe(401)
  })

  it("links a provider to the current user without creating one", async () => {
    const context = await createTestServer(OAUTH_OPTIONS)
    const refreshToken = await signInWithCode(context)
    const cookies = refreshCookieFor(refreshToken)

    const startResponse = await context.auth.handler(
      request("POST", "/api/auth/identities/connect/github", {
        token: await mintToken(context.auth, refreshToken)
      })
    )
    const stateCookie = required(
      readSetCookies(startResponse).get(STATE_COOKIE),
      "state"
    ).value
    const { state } = decodeState(stateCookie)

    stubGitHub({ id: 4242, emails: verifiedEmails("different@example.com") })
    const callbackResponse = await context.auth.handler(
      request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
        cookies: { ...cookies, [STATE_COOKIE]: stateCookie }
      })
    )

    expect(callbackResponse.status).toBe(302)
    expect(context.db.users()).toHaveLength(1)

    const linked = await selectRows(context.db, "identities", {})
    expect(linked.map((identity) => identity.provider)).toEqual(["github"])
  })

  it("insists on the access token, like every other authenticated route", async () => {
    // An ordinary fetch, not a navigation.
    const context = await createTestServer(OAUTH_OPTIONS)
    const refreshToken = await signInWithCode(context)

    const withToken = await context.auth.handler(
      request("POST", "/api/auth/identities/connect/github", {
        token: await mintToken(context.auth, refreshToken)
      })
    )
    expect(withToken.status).toBe(200)

    for (const options of [{ cookies: refreshCookieFor(refreshToken) }, {}]) {
      expect(
        (
          await context.auth.handler(
            request("POST", "/api/auth/identities/connect/github", options)
          )
        ).status
      ).toBe(401)
    }
  })

  it("rejects a connect callback arriving without the original session", async () => {
    const context = await createTestServer(OAUTH_OPTIONS)
    const refreshToken = await signInWithCode(context)

    const startResponse = await context.auth.handler(
      request("POST", "/api/auth/identities/connect/github", {
        token: await mintToken(context.auth, refreshToken)
      })
    )
    const stateCookie = required(
      readSetCookies(startResponse).get(STATE_COOKIE),
      "state"
    ).value
    const { state } = decodeState(stateCookie)

    stubGitHub({ id: 4242, emails: verifiedEmails("attacker@example.com") })
    // The victim follows the link without the session that started it.
    const callbackResponse = await context.auth.handler(
      request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
        cookies: { [STATE_COOKIE]: stateCookie }
      })
    )

    expect(callbackResponse.status).toBe(302)
    expect(callbackError(callbackResponse)).toBe("unauthenticated")
    expect(
      await selectRows(context.db, "identities", {
        userId: { eq: required(context.db.users()[0], "user").id }
      })
    ).toEqual([])
  })

  it("rejects a connect callback finished by a guest who did not start it", async () => {
    const context = await createTestServer({ ...OAUTH_OPTIONS, guest: true })
    const refreshToken = await signInWithCode(context)

    const startResponse = await context.auth.handler(
      request("POST", "/api/auth/identities/connect/github", {
        token: await mintToken(context.auth, refreshToken)
      })
    )
    const stateCookie = required(
      readSetCookies(startResponse).get(STATE_COOKIE),
      "state"
    ).value
    const { state } = decodeState(stateCookie)

    const guestResponse = await context.auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )
    const guestRefresh = required(
      readRefreshCookie(guestResponse),
      "refresh"
    ).value
    const guest = ((await guestResponse.json()) as { user: { id: string } })
      .user

    stubGitHub({ id: 4242, emails: verifiedEmails("attacker@example.com") })
    const callbackResponse = await context.auth.handler(
      request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
        cookies: {
          [STATE_COOKIE]: stateCookie,
          ...refreshCookieFor(guestRefresh)
        }
      })
    )

    expect(callbackResponse.status).toBe(302)
    expect(callbackError(callbackResponse)).toBe("unauthenticated")
    expect(readRefreshCookie(callbackResponse)).toBeUndefined()
    expect(await selectRows(context.db, "identities", {})).toEqual([])
    expect(
      await selectRow(context.db, "users", { id: { eq: guest.id } })
    ).toMatchObject({ type: "guest", primaryUserId: null })
  })

  it("refuses to re-point a provider identity already linked elsewhere", async () => {
    const context = await createTestServer(OAUTH_OPTIONS)
    const firstUser = await insertUser(context.db, {
      emailAddress: "first@example.com"
    })
    await context.db.insert({
      table: "identities",
      values: {
        userId: firstUser.id,
        provider: "github",
        providerUserId: "4242",
        label: null,
        createdAt: new Date(),
        updatedAt: new Date()
      }
    })

    const refreshToken = await signInWithCode(context)
    const cookies = refreshCookieFor(refreshToken)
    const startResponse = await context.auth.handler(
      request("POST", "/api/auth/identities/connect/github", {
        token: await mintToken(context.auth, refreshToken)
      })
    )
    const stateCookie = required(
      readSetCookies(startResponse).get(STATE_COOKIE),
      "state"
    ).value
    const { state } = decodeState(stateCookie)

    stubGitHub({ id: 4242, emails: verifiedEmails("ada@example.com") })
    const callbackResponse = await context.auth.handler(
      request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
        cookies: { ...cookies, [STATE_COOKIE]: stateCookie }
      })
    )

    expect(callbackResponse.status).toBe(302)
    expect(callbackError(callbackResponse)).toBe("providerConflict")
    const identity = await selectRow(context.db, "identities", {
      provider: { eq: "github" },
      providerUserId: { eq: "4242" }
    })
    expect(identity?.userId).toBe(firstUser.id)
  })

  it("answers providerConflict to the user who loses a race for one provider account", async () => {
    const context = await createTestServer(OAUTH_OPTIONS)
    const connect = async (emailAddress: string) => {
      const { user, token, refreshToken } = await signInAs(
        context,
        emailAddress
      )
      const started = await context.auth.handler(
        request("POST", "/api/auth/identities/connect/github", { token })
      )
      const stateCookie = required(
        readSetCookies(started).get(STATE_COOKIE),
        "state"
      ).value

      return {
        user,
        finish: (login: string) => {
          stubGitHub({ id: 4242, login, token: `${login}-token` })
          return context.auth.handler(
            request(
              "GET",
              `/api/auth/callback/github?code=abc&state=${decodeState(stateCookie).state}`,
              {
                cookies: {
                  ...refreshCookieFor(refreshToken, user.id),
                  [STATE_COOKIE]: stateCookie
                }
              }
            )
          )
        }
      }
    }
    const winner = await connect("ada@example.com")
    const loser = await connect("grace@example.com")

    const select = context.db.select.bind(context.db)
    let won: Response | undefined
    let linked = context.db.rows("identities")
    let raced = false
    vi.spyOn(context.db, "select").mockImplementation(async (query) => {
      const rows = await select(query)
      if (!raced && query.table === "identities") {
        raced = true
        won = await winner.finish("ada")
        linked = context.db.rows("identities")
      }
      return rows
    })
    const lost = await loser.finish("grace")
    vi.restoreAllMocks()

    expect(callbackError(required(won, "winner's response"))).toBeNull()
    expect(lost.status).toBe(302)
    expect(callbackError(lost)).toBe("providerConflict")
    expect(linked).toHaveLength(1)
    expect(linked[0]).toMatchObject({ userId: winner.user.id, label: "ada" })
    expect(context.db.rows("identities")).toEqual(linked)
  })
})

describe("google", () => {
  const GOOGLE_OPTIONS = {
    baseURL: "https://app.example.com",
    providers: {
      google: { clientId: "client-id", clientSecret: "client-secret" }
    }
  }

  /** Starts the flow and returns what the callback will need. */
  async function startGoogle(
    auth: Awaited<ReturnType<typeof createTestServer>>["auth"]
  ) {
    const response = await auth.handler(
      request("POST", "/api/auth/sign-in/provider/google")
    )
    const stateCookie = required(
      readSetCookies(response).get(STATE_COOKIE),
      "state cookie"
    ).value
    return { stateCookie, state: decodeState(stateCookie).state }
  }

  async function callback(
    auth: Awaited<ReturnType<typeof createTestServer>>["auth"],
    identity: Parameters<typeof stubGoogle>[0]
  ) {
    const { stateCookie, state } = await startGoogle(auth)
    // The fake Google echoes the nonce this flow asked for, as the real one
    // would — unless a test deliberately hands it a different one.
    stubGoogle({ nonce: decodeState(stateCookie).nonce, ...identity })
    return auth.handler(
      request("GET", `/api/auth/callback/google?code=abc&state=${state}`, {
        cookies: { [STATE_COOKIE]: stateCookie }
      })
    )
  }

  it("sends a PKCE challenge and a nonce, and requires the nonce back in the ID token", async () => {
    const { auth } = await createTestServer(GOOGLE_OPTIONS)
    const start = await auth.handler(
      request("POST", "/api/auth/sign-in/provider/google")
    )
    const { url } = (await start.clone().json()) as { url: string }
    const location = new URL(url)
    const stateCookie = required(
      readSetCookies(start).get(STATE_COOKIE),
      "state cookie"
    ).value
    const payload = decodeState(stateCookie)

    expect(location.searchParams.get("code_challenge_method")).toBe("S256")
    expect(location.searchParams.get("code_challenge")).toBe(
      await codeChallengeS256(payload.codeVerifier)
    )
    expect(location.searchParams.get("nonce")).toBe(payload.nonce)

    const fetchSpy = stubGoogle({
      sub: "g-1",
      email: "ada@example.com",
      emailVerified: true,
      nonce: payload.nonce
    })
    const response = await auth.handler(
      request(
        "GET",
        `/api/auth/callback/google?code=abc&state=${payload.state}`,
        { cookies: { [STATE_COOKIE]: stateCookie } }
      )
    )
    expect(response.status).toBe(302)

    const tokenCall = fetchSpy.mock.calls.find(([input]) =>
      String(input).includes("oauth2.googleapis.com/token")
    )
    const tokenBody = new URLSearchParams(
      String(required(tokenCall, "token call")[1]?.body)
    )
    expect(tokenBody.get("code_verifier")).toBe(payload.codeVerifier)
  })

  it("refuses an ID token whose nonce is not this flow's", async () => {
    const { auth, db } = await createTestServer(GOOGLE_OPTIONS)

    for (const nonce of ["someone-elses-flow", ""]) {
      const response = await callback(auth, {
        sub: "g-1",
        email: "ada@example.com",
        emailVerified: true,
        nonce
      })
      expect(response.status, JSON.stringify(nonce)).toBe(302)
      expect(callbackError(response), JSON.stringify(nonce)).toBe(
        "providerRejected"
      )
    }
    expect(db.users()).toHaveLength(0)
  })

  it("signs in with a verified ID token and takes only a verified email", async () => {
    const { auth, db } = await createTestServer(GOOGLE_OPTIONS)

    const response = await callback(auth, {
      sub: "g-1",
      email: "Ada@Example.com",
      emailVerified: true,
      name: "Ada",
      picture: "https://lh3.example/ada"
    })

    expect(response.status).toBe(302)
    expect(readRefreshCookie(response) !== undefined).toBe(true)
    expect(db.users()[0]).toMatchObject({
      emailAddress: "ada@example.com",
      name: "Ada",
      image: "https://lh3.example/ada"
    })
  })

  it("treats a provider address the book's rules refuse as no address at all", async () => {
    // A first sign-in needs a verified address to become an account; one that
    // fails the rules is dropped, so this is refused the same way.
    const { auth, db } = await createTestServer(GOOGLE_OPTIONS)

    const response = await callback(auth, {
      sub: "g-2",
      email: "ada@localhost",
      emailVerified: true,
      name: "Ada"
    })

    expect(response.status).toBe(302)
    expect(callbackError(response)).toBe("providerEmailUnverified")
    expect(db.users()).toHaveLength(0)
  })

  it("refuses an ID token that does not verify — wrong key, audience, issuer, expiry, or shape", async () => {
    const { auth, db } = await createTestServer(GOOGLE_OPTIONS)

    // Each would have sailed through a decode-only check, and each is a
    // token Google did not issue to this client for use right now.
    for (const token of [
      { wrongKey: true },
      { audience: "someone-elses-client-id" },
      { issuer: "https://accounts.evil.example" },
      { expiresIn: -60 },
      { malformed: true },
      // Correctly signed but incomplete: jose only validates an exp it finds,
      // so without requiredClaims a token with none would live forever.
      { omit: ["exp"] },
      { omit: ["iat"] },
      { omit: ["sub"] }
    ] as const) {
      const response = await callback(auth, {
        sub: "g-1",
        email: "ada@example.com",
        emailVerified: true,
        token
      })
      expect(response.status, JSON.stringify(token)).toBe(302)
      expect(callbackError(response), JSON.stringify(token)).toBe(
        "providerRejected"
      )
    }
    expect(db.users()).toHaveLength(0)
  })

  it("drops an unverified email rather than trusting it", async () => {
    const { auth, db } = await createTestServer(GOOGLE_OPTIONS)

    const response = await callback(auth, {
      sub: "g-1",
      email: "victim@example.com",
      emailVerified: false
    })

    expect(response.status).toBe(302)
    expect(callbackError(response)).toBe("providerEmailUnverified")
    expect(db.users()).toHaveLength(0)
  })

  const ADDRESSES = [
    { kind: "Gmail", email: "ada@gmail.com" },
    { kind: "Workspace", email: "ada@company.example", hd: "company.example" },
    { kind: "third-party", email: "ada@outlook.example" }
  ]

  it.each(ADDRESSES)(
    "links a verified $kind address to the user who has it",
    async ({ email, hd }) => {
      const { auth, db } = await createTestServer(GOOGLE_OPTIONS)
      const existing = await insertUser(db, { emailAddress: email })

      const response = await callback(auth, {
        sub: "g-1",
        email,
        emailVerified: true,
        ...(hd ? { hd } : {})
      })

      expect(response.status).toBe(302)
      expect(callbackError(response)).toBeNull()
      expect(db.users()).toHaveLength(1)
      expect(db.rows("identities")).toMatchObject([
        { userId: existing.id, provider: "google", providerUserId: "g-1" }
      ])
      expect(db.sessions().map((session) => session.userId)).toEqual([
        existing.id
      ])
    }
  )

  it.each(
    ADDRESSES.flatMap((address) =>
      [false, undefined].map((emailVerified) => ({ ...address, emailVerified }))
    )
  )(
    "never links or sets a $kind address with email_verified $emailVerified",
    async ({ email, hd, emailVerified }) => {
      const { auth, db } = await createTestServer(GOOGLE_OPTIONS)
      const claims = {
        sub: "g-1",
        email,
        ...(emailVerified === undefined ? {} : { emailVerified }),
        ...(hd ? { hd } : {})
      }

      expect(callbackError(await callback(auth, claims))).toBe(
        "providerEmailUnverified"
      )
      expect(db.users()).toHaveLength(0)

      const existing = await insertUser(db, { emailAddress: email })
      const response = await callback(auth, claims)

      expect(response.status).toBe(302)
      expect(callbackError(response)).toBe("providerEmailUnverified")
      expect(readRefreshCookie(response)).toBeUndefined()
      expect(db.users()).toEqual([existing])
      expect(db.rows("identities")).toEqual([])
      expect(db.sessions()).toEqual([])
    }
  )

  it("signs a linked account in whatever the email claims say", async () => {
    const { auth, db } = await createTestServer(GOOGLE_OPTIONS)
    await callback(auth, {
      sub: "g-1",
      email: "ada@example.com",
      emailVerified: true
    })
    const linked = required(db.users()[0], "linked user")
    const other = await insertUser(db, { emailAddress: "grace@example.com" })

    for (const claims of [
      { email: "grace@example.com", emailVerified: true },
      { email: "moved@gmail.com", emailVerified: true },
      {
        email: "moved@company.example",
        emailVerified: true,
        hd: "company.example"
      },
      { email: "moved@outlook.example", emailVerified: true },
      { email: "grace@example.com", emailVerified: false },
      { email: "moved@gmail.com", emailVerified: false },
      { email: "grace@example.com" },
      {}
    ]) {
      const response = await callback(auth, { sub: "g-1", ...claims })

      expect(response.status, JSON.stringify(claims)).toBe(302)
      expect(callbackError(response), JSON.stringify(claims)).toBeNull()
      expect(db.sessions().at(-1)?.userId, JSON.stringify(claims)).toBe(
        linked.id
      )
      expect(
        db.users().map((user) => [user.id, user.emailAddress]),
        JSON.stringify(claims)
      ).toEqual([
        [linked.id, "ada@example.com"],
        [other.id, "grace@example.com"]
      ])
      expect(db.rows("identities"), JSON.stringify(claims)).toMatchObject([
        { userId: linked.id, providerUserId: "g-1" }
      ])
    }
  })

  it("reports an unreachable token endpoint as the provider being down", async () => {
    const { auth, db } = await createTestServer(GOOGLE_OPTIONS)

    const response = await callback(auth, {
      sub: "g-1",
      email: "ada@example.com",
      emailVerified: true,
      status: { token: 503 }
    })

    expect(response.status).toBe(302)
    expect(callbackError(response)).toBe("providerUnavailable")
    expect(db.users()).toHaveLength(0)
  })

  it("reports an unreachable key set as the provider being down", async () => {
    // jose caches Google's keys at module level, so once any test in this file
    // has verified a token the endpoint is never consulted again — which is the
    // point in production. A fresh module instance is the only way to reach the
    // first-fetch failure path.
    vi.resetModules()
    const { google } = await import("../../src/oauth/providers/google")
    stubGoogle({ sub: "g-1", status: { jwks: 503 } })

    await expect(
      google.exchangeCode({
        credentials: { clientId: "client-id", clientSecret: "client-secret" },
        redirectURI: "https://app.example.com/api/auth/callback/google",
        code: "abc",
        codeVerifier: "verifier",
        nonce: "nonce",
        signal: AbortSignal.timeout(5_000)
      })
    ).rejects.toMatchObject({ code: "providerUnavailable", status: 502 })
  })
})
