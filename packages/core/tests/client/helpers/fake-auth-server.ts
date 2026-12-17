import { vi } from "vitest"
import {
  HINT_COOKIE_NAME,
  hintValue,
  readHints
} from "../../../src/shared/hint-cookie"

/** One recorded request the client made. */
export interface RecordedRequest {
  method: string
  path: string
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

/** A queued reply, matched by method and path. */
export interface StubbedReply {
  status?: number
  body?: unknown
  /** A token to send back the way the server does — in the JSON body. */
  token?: string
  /** `Set-Cookie` headers to send back, one per cookie. */
  setCookies?: string[]
  /** Throw a network failure instead of replying. */
  networkError?: boolean
}

/** A minimal fake of the auth server, for driving the client. */
export interface FakeAuthServer {
  requests: RecordedRequest[]
  /** Queues a reply for matching requests; queue several to script a sequence. */
  on(
    method: string,
    path: string,
    reply: StubbedReply | (() => StubbedReply)
  ): void
  restore(): void
}

/**
 * Writes a hint the way the server's `Set-Cookie` would.
 *
 * `null` says nobody is signed in. `undefined` removes every hint.
 */
export function setSessionHint(userId: string | null | undefined, stamp = 1) {
  const cookies =
    userId === undefined
      ? readHints(globalThis.document.cookie).map(
          ({ name }) => `${name}=; path=/; max-age=0`
        )
      : [
          `${HINT_COOKIE_NAME}.${stamp}=${hintValue(userId ?? undefined)}; path=/`
        ]
  for (const cookie of cookies) {
    // biome-ignore lint/suspicious/noDocumentCookie: stands in for the browser that received the server's Set-Cookie
    globalThis.document.cookie = cookie
  }
}

/** Builds an unsigned JWT with the given lifetime, which is all the client reads. */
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

/**
 * Replaces `fetch` with a scripted auth server.
 *
 * A fake rather than the real server on purpose: what is under test here is
 * caching, single-flight, and what happens to local state on each kind of
 * failure — which needs a server that can be made to fail on demand.
 */
export function fakeAuthServer(): FakeAuthServer {
  // The client skips the refresh entirely without this, so the default fixture
  // is a browser that has signed in: a test that wants the signed-out shortcut
  // clears it with `signOutHint`.
  setSessionHint("user-1")

  const requests: RecordedRequest[] = []
  const replies = new Map<string, Array<StubbedReply | (() => StubbedReply)>>()
  const served = new Map<string, number>()

  const key = (method: string, path: string) => `${method} ${path}`

  const spy = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (input, init) => {
      // The client sends same-origin paths by default, so a base is required here.
      const raw =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url
      const url = new URL(raw, globalThis.location?.href ?? "http://localhost")
      const method = init?.method ?? "GET"
      const headers = new Headers(init?.headers)

      requests.push({
        method,
        path: url.pathname,
        url: url.href,
        transport: headers.get("x-auth-transport"),
        body: init?.body ? JSON.parse(init.body as string) : undefined,
        credentials: init?.credentials,
        acceptLanguage: headers.get("accept-language"),
        cookie: headers.get("cookie"),
        authorization: headers.get("authorization"),
        secFetchSite: headers.get("sec-fetch-site"),
        contentType: headers.get("content-type")
      })

      // Replies are consumed in the order they were queued; once the queue runs
      // out the last one repeats, so a test scripts only what it cares about.
      const replyKey = key(method, url.pathname)
      const queue = replies.get(replyKey) ?? []
      const alreadyServed = served.get(replyKey) ?? 0
      served.set(replyKey, alreadyServed + 1)

      const next = queue[Math.min(alreadyServed, queue.length - 1)]
      const reply = typeof next === "function" ? next() : next

      if (!reply) {
        return new Response(
          JSON.stringify({ code: "notFound", message: "No stub." }),
          { status: 404 }
        )
      }
      if (reply.networkError) throw new TypeError("Failed to fetch")

      const status = reply.status ?? 200
      const responseHeaders = new Headers()
      for (const setCookie of reply.setCookies ?? []) {
        responseHeaders.append("set-cookie", setCookie)
      }
      // A browser's fetch hides `Set-Cookie` from scripts and the DOM shim here
      // does the same, so the headers are put back as a runtime that does show
      // them — a native one — would present them.
      const withHeaders = (response: Response) =>
        Object.defineProperty(response, "headers", { value: responseHeaders })

      if (status === 204) {
        return withHeaders(new Response(null, { status }))
      }

      responseHeaders.set("content-type", "application/json")

      // `"body" in reply` rather than `?? {}`: `null` is a real body — it is
      // how `/token` says nobody is signed in.
      const body =
        reply.token === undefined
          ? "body" in reply
            ? reply.body
            : {}
          : { ...(reply.body as object | undefined), token: reply.token }

      return withHeaders(new Response(JSON.stringify(body), { status }))
    })

  return {
    requests,
    on(method, path, reply) {
      const existing = replies.get(key(method, path)) ?? []
      replies.set(key(method, path), [...existing, reply])
    },
    restore: () => {
      setSessionHint(undefined)
      spy.mockRestore()
    }
  }
}
