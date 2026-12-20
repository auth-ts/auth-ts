import { vi } from "vitest"

export interface RecordedRequest {
  method: string
  path: string
  action: string | undefined
  values: unknown
  url: string
  transport: string | null
  body: unknown
  credentials: RequestCredentials | undefined
  acceptLanguage: string | null
  cookie: string | null
  authorization: string | null
  secFetchSite: string | null
  contentType: string | null
}

export interface StubbedReply {
  status?: number
  body?: unknown
  token?: string
  setCookies?: string[]
  networkError?: boolean
}

export interface FakeAuthServer {
  requests: RecordedRequest[]
  on(action: string, reply: StubbedReply | (() => StubbedReply)): void
  restore(): void
}

export function fakeAccessToken({
  issuedAt = Date.now(),
  lifetimeSeconds = 600,
  userId = "user-1",
  sessionId = "session-1"
} = {}) {
  const encode = (value: unknown) =>
    btoa(JSON.stringify(value))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "")

  const payload = {
    sub: userId,
    sid: sessionId,
    iat: Math.floor(issuedAt / 1000),
    exp: Math.floor(issuedAt / 1000) + lifetimeSeconds
  }

  return `${encode({ alg: "RS256", kid: "main" })}.${encode(payload)}.signature-not-checked-by-the-browser`
}

export function fakeAuthServer(): FakeAuthServer {
  const requests: RecordedRequest[] = []
  const replies = new Map<string, Array<StubbedReply | (() => StubbedReply)>>()
  const served = new Map<string, number>()

  const spy = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      // Client paths are relative by default.
      const raw =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url
      const url = new URL(raw, globalThis.location?.href ?? "http://localhost")
      const method = init?.method ?? "GET"
      const headers = new Headers(init?.headers)
      const body = init?.body
        ? (JSON.parse(init.body as string) as {
            action?: string
            values?: unknown
          })
        : undefined

      requests.push({
        method,
        path: url.pathname,
        action: body?.action,
        values: body?.values,
        url: url.href,
        transport: headers.get("x-auth-transport"),
        body,
        credentials: init?.credentials,
        acceptLanguage: headers.get("accept-language"),
        cookie: headers.get("cookie"),
        authorization: headers.get("authorization"),
        secFetchSite: headers.get("sec-fetch-site"),
        contentType: headers.get("content-type")
      })

      const replyKey = body?.action ?? `${method} ${url.pathname}`
      const queue = replies.get(replyKey) ?? []
      const alreadyServed = served.get(replyKey) ?? 0
      served.set(replyKey, alreadyServed + 1)

      const next = queue[Math.min(alreadyServed, queue.length - 1)]
      const reply = typeof next === "function" ? next() : next

      if (!reply) {
        return new Response(
          JSON.stringify({ requestId: "stub", errorCode: "not_found" }),
          { status: 404 }
        )
      }
      if (reply.networkError) throw new TypeError("Failed to fetch")

      const status = reply.status ?? 200
      const responseHeaders = new Headers()
      for (const setCookie of reply.setCookies ?? []) {
        responseHeaders.append("set-cookie", setCookie)
      }
      // The DOM shim hides Set-Cookie headers.
      const withHeaders = (response: Response) =>
        Object.defineProperty(response, "headers", { value: responseHeaders })

      responseHeaders.set("content-type", "application/json")

      // null is a real result here.
      const result =
        reply.token === undefined
          ? "body" in reply
            ? reply.body
            : {}
          : { ...(reply.body as object | undefined), token: reply.token }

      return withHeaders(
        new Response(
          JSON.stringify(
            status < 400 ? { requestId: "stub", values: result } : result
          ),
          { status }
        )
      )
    })

  return {
    requests,
    on(action, reply) {
      replies.set(action, [...(replies.get(action) ?? []), reply])
    },
    restore: () => spy.mockRestore()
  }
}
