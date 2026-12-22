import { expect, test } from "vitest"
import { createTestApp, type TestApp } from "./helpers/app"

const validBody = JSON.stringify({
  action: "start_signup",
  values: { emailAddress: "user@example.com" }
})

interface RequestOptions {
  url?: string
  method?: string
  headers?: Record<string, string | null>
  body?: BodyInit | null
}

async function send(app: TestApp, options: RequestOptions = {}): Promise<Response> {
  const { url = "https://example.com/api/auth/action", method = "POST", body = validBody } = options

  const headers = Object.entries({
    "Sec-Fetch-Site": "same-origin",
    "Content-Type": "application/json",
    ...options.headers
  }).filter((header): header is [string, string] => header[1] !== null)

  const request = new Request(url, {
    method,
    headers,
    ...(method === "POST" && { body, duplex: "half" })
  } as RequestInit)

  return await app.auth.handleRequest({ request })
}

test("only answers POST /api/auth/action", async () => {
  const app = await createTestApp()
  expect((await send(app)).status).toBe(200)
  expect((await send(app, { url: "https://example.com/api/auth/action/" })).status).toBe(200)
  expect((await send(app, { url: "https://example.com/api/auth/other" })).status).toBe(404)
  expect((await send(app, { url: "https://example.com/action" })).status).toBe(404)
  expect((await send(app, { method: "GET" })).status).toBe(404)
})

test("answers with JSON and a new request ID", async () => {
  const app = await createTestApp()
  const response = await send(app)
  expect(response.headers.get("Content-Type")).toContain("application/json")
  const first = (await response.json()) as { requestId: string }
  const second = (await (await send(app)).json()) as { requestId: string }

  expect(first).toEqual({
    ok: true,
    requestId: expect.stringMatching(/^[a-z2-9]{32}$/),
    values: {}
  })

  expect(second.requestId).not.toBe(first.requestId)
})

test("refuses requests from other sites", async () => {
  const app = await createTestApp({
    trustedOrigins: ["https://app.example.com", "tauri://localhost"]
  })

  const site = "Sec-Fetch-Site"
  expect((await send(app, { headers: { [site]: "cross-site" } })).status).toBe(403)
  expect((await send(app, { headers: { [site]: "same-site" } })).status).toBe(403)
  expect((await send(app, { headers: { [site]: "none" } })).status).toBe(403)
  expect((await send(app, { headers: { [site]: null } })).status).toBe(403)

  for (const origin of ["https://evil.com", "https://app.example.com.evil.com", "null"]) {
    const response = await send(app, { headers: { [site]: "cross-site", Origin: origin } })
    expect(response.status).toBe(403)
    expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull()
  }

  expect(app.emails).toEqual([])
})

test("accepts requests from trusted origins", async () => {
  const trustedOrigins = ["https://app.example.com/", "tauri://localhost"]
  const app = await createTestApp({ trustedOrigins })

  for (const origin of ["https://app.example.com", "tauri://localhost"]) {
    const headers = { "Sec-Fetch-Site": "same-site", Origin: origin }
    const preflight = await send(app, { method: "OPTIONS", headers })
    expect(preflight.status).toBe(204)
    const response = await send(app, { headers })
    expect(response.status).toBe(200)
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(origin)
    expect(response.headers.get("Access-Control-Allow-Credentials")).toBe("true")
    expect(response.headers.get("Vary")).toBe("Origin")
  }
})

test("only accepts JSON in UTF-8", async () => {
  const app = await createTestApp()
  const type = (value: string | null) => ({ headers: { "Content-Type": value } })
  expect((await send(app, type("application/json; charset=utf-8"))).status).toBe(200)
  expect((await send(app, type('Application/JSON; charset="UTF-8"'))).status).toBe(200)
  expect((await send(app, type("text/plain"))).status).toBe(415)
  expect((await send(app, type("application/json; charset=utf-16"))).status).toBe(415)
  const body = new TextEncoder().encode(validBody)
  expect((await send(app, { ...type(null), body })).status).toBe(415)
})

test.each([
  ["nothing", null],
  ["text that isn't JSON", "{"],
  ["an array", "[]"],
  ["null", "null"],
  ["no action", '{"values":{}}'],
  ["no values", '{"action":"sign_out"}'],
  ["an unknown action", '{"action":"nope","values":{}}'],
  ["the name of an object method", '{"action":"toString","values":{}}'],
  ["a missing value", '{"action":"start_signup","values":{}}'],
  ["a value of the wrong type", '{"action":"start_signup","values":{"emailAddress":1}}'],
  ["bytes that aren't UTF-8", new Uint8Array([0xff])]
])("refuses a body with %s", async (_, body) => {
  const app = await createTestApp()
  expect((await send(app, { body })).status).toBe(400)
})

test("reads at most 16 KiB", async () => {
  const app = await createTestApp()
  const encode = (size: number) => new TextEncoder().encode(validBody.padEnd(size))
  expect((await send(app, { body: encode(16 * 1024) })).status).toBe(200)
  expect((await send(app, { body: encode(16 * 1024 + 1) })).status).toBe(400)

  let chunkCount = 0

  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      chunkCount++
      controller.enqueue(new Uint8Array(4096).fill(32))
    }
  })

  expect((await send(app, { body: endless })).status).toBe(400)
  expect(chunkCount).toBeLessThan(10)
})

test("refuses a body that stops halfway", async () => {
  const app = await createTestApp()

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(validBody.slice(0, 10)))
    },
    pull(controller) {
      controller.error(new Error("connection closed"))
    }
  })

  expect((await send(app, { body })).status).toBe(400)
})

test("reads characters split between chunks", async () => {
  const app = await createTestApp()
  const bytes = new TextEncoder().encode(JSON.stringify({ ...JSON.parse(validBody), note: "é😀" }))

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      bytes.forEach((byte) => controller.enqueue(new Uint8Array([byte])))
      controller.close()
    }
  })

  expect((await send(app, { body })).status).toBe(200)
})

test("hides the reason for an unexpected error, and logs it", async () => {
  const app = await createTestApp({ rateLimit: false })
  await app.database.close()
  const response = await send(app)
  const { requestId, ...result } = (await response.json()) as Record<string, unknown>
  expect(result).toEqual({ ok: false, errorCode: "unexpected_error" })

  await expect(app.auth.getUser("user")).rejects.toThrow(
    /^unexpected error \(request ID: [a-z2-9]{32}\)$/
  )

  expect(app.logs).toMatchObject([
    { type: "action_internal_error", requestId, message: expect.stringContaining("not open") },
    { type: "request_error", action: "getUser", message: expect.stringContaining("not open") }
  ])
})
