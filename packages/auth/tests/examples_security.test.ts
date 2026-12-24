import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { dirname, resolve } from "node:path"
import { afterEach, describe, expect, test, vi } from "vitest"

const examples = ["tanstack-start-d1", "tanstack-start-mongodb", "tanstack-start-neon"] as const
const examplesDirectory = resolve(import.meta.dirname, "../../../examples")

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

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()

  for (const example of examples) {
    vi.doUnmock(resolveServerEntry(example))
    vi.doUnmock(resolve(examplesDirectory, example, "src/lib/auth.ts"))
  }

  vi.resetModules()
})

describe.each(examples)("%s server security headers and scheduled cleanup", (example) => {
  test("always sets no-store Cache-Control, nosniff, Referrer-Policy and omits CSP in development", async () => {
    const { server, handlerFetch } = await loadServer(example, { prod: false })
    const request = new Request("https://example.com/")
    const response = await server.fetch(request)

    expect(response.headers.get("Cache-Control")).toBe("no-cache, no-store, must-revalidate")
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff")
    expect(response.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin")
    expect(response.headers.get("Content-Security-Policy")).toBeNull()
    expect(handlerFetch).toHaveBeenCalledTimes(1)

    const [forwardedRequest, init] = handlerFetch.mock.calls[0]!
    expect(forwardedRequest).toBe(request)
    expect(init?.context?.nonce).toBeTruthy()
  })

  test("sets Cache-Control, nosniff, Referrer-Policy and strict per-request nonce CSP in production", async () => {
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

      const csp = response.headers.get("Content-Security-Policy")
      expect(csp).not.toBeNull()

      const directives = csp!.split(";").map((directive) => directive.trim())
      expect(directives).toContain("default-src 'none'")
      expect(directives).toContain(`script-src 'self' 'nonce-${nonce}'`)
      expect(directives).toContain("frame-ancestors 'none'")
      expect(directives).toContain("form-action 'none'")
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
