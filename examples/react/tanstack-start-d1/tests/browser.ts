import { generateKeyPairSync } from "node:crypto"
import { vi } from "vitest"

const ORIGIN = "https://example.test"

const signingKey = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" }
}).privateKey

// Server and client share one cookie jar.
export async function openBrowser(
  env: Record<string, string> = {},
  outside: (url: string) => Promise<Response> = async (url) => {
    throw new Error(`Unexpected fetch in test: ${url}`)
  }
) {
  vi.resetModules()
  vi.stubEnv("NODE_ENV", "development")
  vi.stubEnv("JWT_PRIVATE_KEY", signingKey)
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)

  const jar = new Map<string, { value: string; httpOnly: boolean }>()
  const store = (setCookie: string) => {
    const [pair = "", ...attributes] = setCookie.split(";")
    const name = pair.slice(0, pair.indexOf("=")).trim()
    if (/Max-Age=0/i.test(attributes.join(";"))) return void jar.delete(name)
    jar.set(name, {
      value: pair.slice(pair.indexOf("=") + 1).trim(),
      httpOnly: /HttpOnly/i.test(attributes.join(";"))
    })
  }
  const cookies = (script = false) =>
    [...jar]
      .filter(([, cookie]) => !script || !cookie.httpOnly)
      .map(([name, cookie]) => `${name}=${cookie.value}`)
      .join("; ")

  const assign = vi.fn<(url: string) => void>()
  vi.stubGlobal("location", { origin: ORIGIN, href: `${ORIGIN}/`, assign })
  vi.stubGlobal("document", {
    get cookie() {
      return cookies(true)
    },
    set cookie(value: string) {
      store(value)
    }
  })

  const delivery = { failing: false }
  const sent: string[] = []
  vi.spyOn(console, "log").mockImplementation((message: unknown) => {
    if (delivery.failing) throw new Error("delivery failed")
    sent.push(String(message))
  })

  const { auth } = await import("../src/lib/auth")
  const visit = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input, ORIGIN)
    if (url.host === "api.pwnedpasswords.com") return new Response("")
    if (url.origin !== ORIGIN) return outside(url.href)

    const headers = new Headers(init?.headers)
    if (init?.method && init.method !== "GET") {
      headers.set("origin", ORIGIN)
      headers.set("sec-fetch-site", "same-origin")
    }
    headers.set("cookie", cookies())
    const response = await auth.handler(new Request(url, { ...init, headers }))
    for (const setCookie of response.headers.getSetCookie()) store(setCookie)

    return response
  }
  vi.stubGlobal("fetch", visit)

  const { authClient } = await import("../src/lib/auth-client")
  const workers = await import("./cloudflare-workers")

  const userId = async () =>
    String(
      authClient.decodeToken((await authClient.getToken()) ?? "")?.claims.sub
    )
  const code = () => / code is: (\S+)/.exec(sent.at(-1) ?? "")?.[1] ?? ""

  return {
    authClient,
    userId,
    async signUp(emailAddress: string) {
      await authClient.sendSignInCode({ emailAddress })
      await authClient.signInWithCode({ code: code() })
      await authClient.setSignupPassword({
        password: "correct horse battery staple 9"
      })

      return userId()
    },
    async verifyWithCode() {
      await authClient.sendIdentityCode()
      await authClient.verifyIdentity({ code: code() })
    },
    database: workers.env.DB,
    visit,
    assign,
    delivery,
    code
  }
}
