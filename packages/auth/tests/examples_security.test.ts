import { readdir, readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { dirname, resolve } from "node:path"
import { createJiti } from "jiti"
import { afterEach, describe, expect, test, vi } from "vitest"
import type { OAuthProvider } from "../src/index"

const examples = ["tanstack-start-d1", "tanstack-start-mongodb", "tanstack-start-neon"] as const
const examplesDirectory = resolve(import.meta.dirname, "../../../examples")

const passwordInputs: Record<string, [name: string, autoComplete: string]> = {
  "delete-account/verify-password.tsx": ["password", "current-password"],
  "export-data/verify-password.tsx": ["password", "current-password"],
  "reset-password/set-new-password.tsx": ["new_password", "new-password"],
  "sign-in/index.tsx": ["password", "current-password"],
  "sign-out-devices/verify-password.tsx": ["password", "current-password"],
  "sign-up/set-password.tsx": ["password", "new-password"],
  "update-email-address/verify-password.tsx": ["password", "current-password"],
  "update-password/set-new-password.tsx": ["new_password", "new-password"],
  "update-password/verify-password.tsx": ["password", "current-password"],
  "update-phone-number/verify-password.tsx": ["password", "current-password"],
  "update-username/verify-password.tsx": ["password", "current-password"],
  "verify-identity/verify-password.tsx": ["password", "current-password"]
}

vi.mock("cloudflare:workers", () => ({ DurableObject: class {} }))

function findExportTarget(entry: unknown): string | null {
  if (typeof entry === "string") {
    return entry
  }

  if (entry === null || typeof entry !== "object") {
    return null
  }

  const record = entry as Record<string, unknown>

  for (const condition of ["import", "default", "node"]) {
    if (condition in record) {
      const target = findExportTarget(record[condition])

      if (target !== null) {
        return target
      }
    }
  }

  return null
}

function resolveServerEntry(example: (typeof examples)[number]): string {
  const serverPath = resolve(examplesDirectory, example, "src/server.ts")
  const requireFromExample = createRequire(serverPath)
  const packageJsonPath = requireFromExample.resolve("@tanstack/react-start/package.json")

  const packageJson = requireFromExample(packageJsonPath) as {
    exports?: Record<string, unknown>
  }

  const target = findExportTarget(packageJson.exports?.["./server-entry"])

  if (target === null) {
    throw new Error("Could not resolve @tanstack/react-start/server-entry export")
  }

  return resolve(dirname(packageJsonPath), target)
}

interface ServerModule {
  default: {
    fetch(request: Request): Promise<Response>
    scheduled?: () => Promise<void>
  }
}

interface TotpModule {
  totpEncryptionKey: string | undefined
}

interface HandlerFetchOptions {
  context?: {
    nonce?: string
  }
}

async function loadServer(
  example: (typeof examples)[number],
  options: { prod: boolean }
): Promise<{
  server: ServerModule["default"]
  handlerFetch: ReturnType<
    typeof vi.fn<(request: Request, init?: HandlerFetchOptions) => Promise<Response>>
  >
  cleanDatabase: ReturnType<typeof vi.fn<() => Promise<void>>>
}> {
  vi.resetModules()
  vi.stubEnv("PROD", options.prod)
  vi.stubEnv("DEV", !options.prod)

  const handlerFetch = vi.fn(
    async (_request: Request, _init?: HandlerFetchOptions) =>
      new Response("ok", {
        status: 200,
        headers: {
          "Content-Type": "text/html",
          "Cache-Control": "public, max-age=3600"
        }
      })
  )

  const cleanDatabase = vi.fn(async () => {})
  const serverPath = resolve(examplesDirectory, example, "src/server.ts")
  const authPath = resolve(examplesDirectory, example, "src/lib/auth.ts")
  const serverEntryPath = resolveServerEntry(example)

  vi.doMock(serverEntryPath, () => ({
    default: { fetch: handlerFetch }
  }))

  vi.doMock(authPath, () => ({
    auth: { cleanDatabase }
  }))

  const module = (await import(serverPath)) as ServerModule
  return { server: module.default, handlerFetch, cleanDatabase }
}

async function loadTotpKey(
  example: (typeof examples)[number],
  options: { dev: boolean; envKey?: string }
): Promise<string | undefined> {
  vi.resetModules()
  vi.stubEnv("DEV", options.dev)
  vi.stubEnv("PROD", !options.dev)
  vi.stubEnv("TOTP_ENCRYPTION_KEY", options.envKey)

  const totpPath = resolve(examplesDirectory, example, "src/lib/totp.ts")
  const module = (await import(totpPath)) as TotpModule
  return module.totpEncryptionKey
}

function extractInputElements(source: string): string[] {
  const inputs: string[] = []

  for (const match of source.matchAll(/<input(?=[\s/>])/g)) {
    const start = match.index
    let index = start + "<input".length
    let braceDepth = 0
    let quote: '"' | "'" | "`" | null = null

    while (index < source.length) {
      const char = source[index]

      if (quote !== null) {
        if (char === "\\") {
          index += 2
          continue
        }

        if (char === quote) {
          quote = null
        }
      } else if (char === '"' || char === "'" || char === "`") {
        quote = char
      } else if (char === "{") {
        braceDepth += 1
      } else if (char === "}") {
        braceDepth = Math.max(0, braceDepth - 1)
      } else if (char === ">" && braceDepth === 0) {
        inputs.push(source.slice(start, index + 1))
        break
      }

      index += 1
    }
  }

  return inputs
}

function extractFetchCalls(source: string): string[] {
  const calls: string[] = []

  for (const match of source.matchAll(/\bfetch\(/g)) {
    const start = match.index
    let index = start + "fetch(".length
    let parenDepth = 1
    let quote: '"' | "'" | "`" | null = null

    while (index < source.length) {
      const char = source[index]

      if (quote !== null) {
        if (char === "\\") {
          index += 2
          continue
        }

        if (char === quote) {
          quote = null
        }
      } else if (char === '"' || char === "'" || char === "`") {
        quote = char
      } else if (char === "(") {
        parenDepth += 1
      } else if (char === ")") {
        parenDepth -= 1

        if (parenDepth === 0) {
          calls.push(source.slice(start, index + 1))
          break
        }
      }

      index += 1
    }
  }

  return calls
}

async function listRouteFiles(example: (typeof examples)[number]): Promise<string[]> {
  const routesDirectory = resolve(examplesDirectory, example, "src/routes")
  const entries = await readdir(routesDirectory, { recursive: true, encoding: "utf8" })
  return entries.filter((entry) => entry.endsWith(".tsx")).sort()
}

async function readExampleOAuthProviders(
  example: (typeof examples)[number]
): Promise<{ source: string; providers: Record<"google" | "github", OAuthProvider> }> {
  const authSource = await readFile(resolve(examplesDirectory, example, "src/lib/auth.ts"), "utf8")
  const match = /\n {2}oauth: (\{\n[^]*?\n {2}\}),/.exec(authSource)
  expect(match?.[1]).toBeDefined()

  const module = await createJiti(import.meta.url, { fsCache: false }).evalModule(
    `export const providers = ${match![1]}`,
    { filename: `${import.meta.dirname}/example-oauth-providers.ts`, async: true }
  )

  return {
    source: match![1]!,
    providers: (module as { providers: Record<"google" | "github", OAuthProvider> }).providers
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()

  for (const example of examples) {
    vi.doUnmock(resolveServerEntry(example))
    vi.doUnmock(resolve(examplesDirectory, example, "src/lib/auth.ts"))
  }

  vi.resetModules()
})

describe.each(examples)("%s server security headers and scheduled cleanup", (example) => {
  test("always sets no-store Cache-Control, nosniff, Referrer-Policy and omits CSP and HSTS in development", async () => {
    const { server, handlerFetch } = await loadServer(example, { prod: false })
    const request = new Request("https://example.com/")
    const response = await server.fetch(request)

    expect(response.headers.get("Cache-Control")).toBe("no-cache, no-store, must-revalidate")
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff")
    expect(response.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin")
    expect(response.headers.get("Strict-Transport-Security")).toBeNull()
    expect(response.headers.get("Content-Security-Policy")).toBeNull()
    expect(handlerFetch).toHaveBeenCalledTimes(1)

    const [forwardedRequest, init] = handlerFetch.mock.calls[0]!
    expect(forwardedRequest).toBe(request)
    expect(init?.context?.nonce).toBeTruthy()
  })

  test("sets Cache-Control, nosniff, Referrer-Policy, HSTS and strict per-request nonce CSP in production", async () => {
    const { server, handlerFetch } = await loadServer(example, { prod: true })
    const firstResponse = await server.fetch(new Request("https://example.com/first"))
    const secondResponse = await server.fetch(new Request("https://example.com/second"))

    expect(handlerFetch).toHaveBeenCalledTimes(2)

    const firstNonce = handlerFetch.mock.calls[0]![1]?.context?.nonce
    const secondNonce = handlerFetch.mock.calls[1]![1]?.context?.nonce

    expect(firstNonce).toEqual(expect.any(String))
    expect(secondNonce).toEqual(expect.any(String))
    expect(firstNonce).not.toBe("")
    expect(secondNonce).not.toBe("")
    expect(firstNonce).not.toBe(secondNonce)

    for (const [response, nonce] of [
      [firstResponse, firstNonce!],
      [secondResponse, secondNonce!]
    ] as const) {
      expect(response.headers.get("Cache-Control")).toBe("no-cache, no-store, must-revalidate")
      expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff")
      expect(response.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin")

      expect(response.headers.get("Strict-Transport-Security")).toBe(
        "max-age=31536000; includeSubDomains"
      )

      const csp = response.headers.get("Content-Security-Policy")
      expect(csp).not.toBeNull()

      const directives = csp!.split(";").map((directive) => directive.trim())
      expect(directives).toContain("default-src 'none'")
      expect(directives).toContain(`script-src 'self' 'nonce-${nonce}'`)
      expect(directives).toContain("object-src 'none'")
      expect(directives).toContain("frame-ancestors 'none'")
      expect(directives).toContain("form-action 'none'")
    }
  })

  test("preserves Referrer-Policy: no-referrer returned by the inner handler", async () => {
    for (const prod of [false, true]) {
      const { server, handlerFetch } = await loadServer(example, { prod })

      handlerFetch.mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: {
            Location: "/account",
            "Referrer-Policy": "no-referrer"
          }
        })
      )

      const response = await server.fetch(
        new Request("https://example.com/api/auth/callback/google?code=123&state=abc")
      )

      expect(response.headers.get("Referrer-Policy")).toBe("no-referrer")
    }
  })

  test("scheduled() calls auth.cleanDatabase()", async () => {
    const { server, cleanDatabase } = await loadServer(example, { prod: true })

    expect(server.scheduled).toBeTypeOf("function")
    await server.scheduled!()
    expect(cleanDatabase).toHaveBeenCalledTimes(1)
  })
})

describe.each(examples)("%s demo-mode gating and sign-in GET safety", (example) => {
  test("sendEmail and sendTextMessage throw without logging in demo mode", async () => {
    vi.resetModules()
    vi.stubEnv("MODE", "demo")
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {})

    const emailModule = (await import(resolve(examplesDirectory, example, "src/lib/email.ts"))) as {
      sendEmail: (to: string, subject: string, body: string) => Promise<void>
    }

    const textModule = (await import(
      resolve(examplesDirectory, example, "src/lib/text-message.ts")
    )) as { sendTextMessage: (to: string, body: string) => Promise<void> }

    await expect(emailModule.sendEmail("user@example.com", "Code", "12345678")).rejects.toThrow(
      "Email sending is disabled in demo mode"
    )

    await expect(textModule.sendTextMessage("+14155550123", "123456")).rejects.toThrow(
      "Text message sending is disabled in demo mode"
    )

    expect(logSpy).not.toHaveBeenCalled()
  })

  test("sign-in page loader does not call createPasskeySigninAttempt on GET", async () => {
    const signInSource = await readFile(
      resolve(examplesDirectory, example, "src/routes/sign-in/index.tsx"),
      "utf8"
    )

    expect(signInSource).not.toContain("createPasskeySigninAttempt")
    expect(signInSource).toContain('sendAction("start_passkey_signin")')
  })
})

describe.each(examples)("%s TOTP encryption key fallback", (example) => {
  const developmentFallbackKey = "this key is only for local development"

  test("uses the hardcoded development fallback only when DEV is true and TOTP_ENCRYPTION_KEY is unset", async () => {
    expect(await loadTotpKey(example, { dev: true, envKey: undefined })).toBe(
      developmentFallbackKey
    )

    expect(await loadTotpKey(example, { dev: true, envKey: "" })).toBe(developmentFallbackKey)
  })

  test("does not use the hardcoded development fallback when DEV is false without TOTP_ENCRYPTION_KEY", async () => {
    const keyWhenUnset = await loadTotpKey(example, { dev: false, envKey: undefined })
    expect(keyWhenUnset).toBeUndefined()
    expect(keyWhenUnset).not.toBe(developmentFallbackKey)

    const keyWhenEmpty = await loadTotpKey(example, { dev: false, envKey: "" })
    expect(keyWhenEmpty).toBeUndefined()
    expect(keyWhenEmpty).not.toBe(developmentFallbackKey)
  })

  test("uses the configured TOTP_ENCRYPTION_KEY when set", async () => {
    const configuredKey = "dGVzdC10b3RwLWVuY3J5cHRpb24ta2V5LTMydW5pdHM="

    expect(await loadTotpKey(example, { dev: false, envKey: configuredKey })).toBe(configuredKey)
    expect(await loadTotpKey(example, { dev: true, envKey: configuredKey })).toBe(configuredKey)
  })
})

describe.each(examples)("%s form autocomplete, clipboard, and OAuth fetch hardening", (example) => {
  test("every password input hides the password and is paired with a username input", async () => {
    const routesDirectory = resolve(examplesDirectory, example, "src/routes")
    const foundRoutes: string[] = []

    for (const file of await listRouteFiles(example)) {
      const source = await readFile(resolve(routesDirectory, file), "utf8")

      if (extractInputElements(source).some((input) => input.includes('type="password"'))) {
        foundRoutes.push(file)
      }
    }

    expect(foundRoutes).toEqual(Object.keys(passwordInputs))

    for (const [file, [name, autoComplete]] of Object.entries(passwordInputs)) {
      const source = await readFile(resolve(routesDirectory, file), "utf8")
      const inputs = extractInputElements(source)
      const matches = inputs.filter((input) => input.includes(` name="${name}"`))
      expect(matches, `${example}/${file}`).toHaveLength(1)
      expect(matches[0], `${example}/${file}`).toContain(' type="password"')
      expect(matches[0], `${example}/${file}`).toContain(` autoComplete="${autoComplete}"`)

      expect(
        inputs.some((input) => / autoComplete="username(?: webauthn)?"/.test(input)),
        `${example}/${file} is missing an autoComplete="username" input`
      ).toBe(true)
    }
  })

  test("clears an ended flow's cookie under its name on HTTPS too", async () => {
    const source = await readFile(resolve(examplesDirectory, example, "src/lib/session.ts"), "utf8")
    expect(source).toContain('deleteCookie(name, { path: "/" })')
    expect(source).toContain('deleteCookie(`__Host-${name}`, { path: "/", secure: true })')
  })

  test("no route file blocks clipboard events or uses autoComplete='none'", async () => {
    const routesDirectory = resolve(examplesDirectory, example, "src/routes")
    const routeFiles = await listRouteFiles(example)
    expect(routeFiles.length).toBeGreaterThan(0)

    for (const file of routeFiles) {
      const source = await readFile(resolve(routesDirectory, file), "utf8")
      expect(source, `${example}/${file}`).not.toMatch(/\bon(?:Paste|Copy|Cut)\b/)
      expect(source, `${example}/${file}`).not.toMatch(/\bautoComplete=(?:"none"|'none')/)
    }
  })

  test("google.getUser and github.getUser pass redirect: 'manual' and a timeout signal to every fetch", async () => {
    const { source, providers } = await readExampleOAuthProviders(example)
    const fetchCalls = extractFetchCalls(source)
    expect(fetchCalls.length).toBeGreaterThan(0)

    for (const fetchCall of fetchCalls) {
      expect(fetchCall).toMatch(/\bredirect:\s*"manual"/)
      expect(fetchCall).toMatch(/\bsignal:\s*AbortSignal\.timeout\(/)
    }

    const recordedCalls: { url: string; init: RequestInit | undefined }[] = []

    const mockResponses: Record<string, Response> = {
      "https://openidconnect.googleapis.com/v1/userinfo": Response.json({
        sub: "google-user-1",
        email: "user@gmail.com",
        email_verified: true,
        name: "Ada",
        picture: "https://lh3.googleusercontent.com/ada.png"
      }),
      "https://api.github.com/user": Response.json({
        id: 42,
        login: "octocat",
        name: "Octocat",
        avatar_url: "https://avatars.githubusercontent.com/u/42"
      }),
      "https://api.github.com/user/emails": Response.json([
        { email: "octocat@example.com", primary: true, verified: true }
      ])
    }

    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      recordedCalls.push({ url, init })
      return mockResponses[url]?.clone() ?? new Response(null, { status: 404 })
    })

    await providers.google.getUser("access-token")
    await providers.github.getUser("access-token")

    expect(recordedCalls).toHaveLength(fetchCalls.length)

    for (const call of recordedCalls) {
      expect(call.init?.redirect, `${example} ${call.url}`).toBe("manual")
      expect(call.init?.signal, `${example} ${call.url}`).toBeInstanceOf(AbortSignal)
    }
  })
})
