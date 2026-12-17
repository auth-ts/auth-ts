import { readHints, winningHint } from "../../src/shared/hint-cookie"

/** Builds a `Request` for an auth route, with optional JSON body and cookies. */
export function request(
  method: string,
  path: string,
  options: {
    body?: unknown
    cookies?: Record<string, string>
    headers?: Record<string, string>
    origin?: string
    /** Presented as `Authorization: Bearer`, the way every client sends one. */
    token?: string
  } = {}
) {
  const origin = options.origin ?? "https://app.example.com"
  const headers = new Headers(options.headers)
  if (!headers.has("host")) headers.set("host", new URL(origin).host)

  if (options.cookies && Object.keys(options.cookies).length > 0) {
    headers.set(
      "cookie",
      Object.entries(options.cookies)
        .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
        .join("; ")
    )
  }

  if (options.token) headers.set("authorization", `Bearer ${options.token}`)

  // What a browser says on every same-origin request; a test that means a
  // cross-site or headerless request names the header itself.
  if (!["GET", "HEAD"].includes(method) && !headers.has("sec-fetch-site")) {
    headers.set("sec-fetch-site", "same-origin")
  }

  if (!["GET", "HEAD"].includes(method) && !headers.has("content-type"))
    headers.set("content-type", "application/json")

  return new Request(`${origin}${path}`, {
    method,
    headers,
    ...(options.body === undefined
      ? {}
      : { body: JSON.stringify(options.body) })
  })
}

/** Whether a cookie name is a hint's. */
export function isHint(name: string) {
  return name.startsWith("auth-ts.hint.")
}

/** The winning hint among cookies held as name → decoded value. */
export function hintOf(cookies: Record<string, string>) {
  return winningHint(
    readHints(
      Object.entries(cookies)
        .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
        .join("; ")
    )
  )
}

/** Every test server is https, so the browser-side names carry the prefix. */
export const REFRESH_COOKIE = "__Host-auth-ts.refresh"
export const STATE_COOKIE = "__Host-auth-ts.state"

/** The cookie a user's refresh token rides in, mirroring `refreshCookieName`. */
export function refreshCookie(userId: string, token: string) {
  const encode = (id: string) =>
    encodeURIComponent(id).replace(
      /[.!'()*]/g,
      (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`
    )

  return `${REFRESH_COOKIE}.${encode(userId)}.${encode(sessionIdOf(token))}`
}

/** The user a refresh cookie's name selects. */
export function refreshCookieUser(name: string) {
  const [userId = ""] = name
    .replace(/^(__Host-)?auth-ts\.refresh\./, "")
    .split(".")

  return decodeURIComponent(userId)
}

/** Cookie header entries for a browser holding these users' refresh tokens. */
export function refreshCookies(tokens: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(tokens).map(([userId, token]) => [
      refreshCookie(userId, token),
      token
    ])
  )
}

const issuedNames = new Map<string, string>()

/**
 * Cookie entries for one refresh token.
 *
 * A token read from a response goes back under the name it was set with, as
 * a browser would send it. Otherwise the name is built from `userId`.
 */
export function refreshCookieFor(token: string, userId?: string) {
  const name =
    userId === undefined
      ? (issuedNames.get(token) ?? refreshCookie("signed-in", token))
      : refreshCookie(userId, token)

  return { [name]: token }
}

/** Extracts cookie name → value from a response's `Set-Cookie` headers. */
export function readSetCookies(response: Response | { headers: Headers }) {
  const cookies = new Map<string, { value: string; attributes: string }>()

  for (const setCookie of response.headers.getSetCookie()) {
    const [pair = "", ...attributes] = setCookie.split(";")
    const separatorIndex = pair.indexOf("=")
    if (separatorIndex === -1) continue

    const name = pair.slice(0, separatorIndex).trim()
    const value = decodeURIComponent(pair.slice(separatorIndex + 1).trim())
    if (value && name.replace(/^__Host-/, "").startsWith("auth-ts.refresh."))
      issuedNames.set(value, name)
    cookies.set(name, { value, attributes: attributes.join(";") })
  }

  return cookies
}

/** The refresh entry in an already-parsed cookie map, whichever user it names. */
export function refreshEntryOf(
  cookies: Map<string, { value: string; attributes: string }>
) {
  // Prefixed on https, plain where the path is narrowed or the origin is http.
  const refresh = [...cookies].filter(([name]) =>
    name.replace(/^__Host-/, "").startsWith("auth-ts.refresh.")
  )

  // A response may clear one user's cookie while setting another's — a guest
  // being converted does exactly that — so a live cookie wins over a cleared
  // one, and a lone cleared one is still the answer.
  return (refresh.find(([, entry]) => entry.value !== "") ?? refresh[0])?.[1]
}

/** The refresh cookie a response set, whichever user it names. */
export function readRefreshCookie(
  response: Response | { headers: Headers },
  userId?: string
) {
  const cookies = readSetCookies(response)
  if (userId === undefined) return refreshEntryOf(cookies)

  const named = [...cookies].filter(
    ([name]) => refreshCookieUser(name) === userId
  )
  return (named.find(([, entry]) => entry.value !== "") ?? named[0])?.[1]
}

/** The id half of a refresh token, which is the session row's id. */
export function sessionIdOf(refreshToken: string) {
  return refreshToken.slice(0, refreshToken.lastIndexOf("."))
}

/** Exchanges a refresh cookie for an access token, the way a client boots. */
export async function mintToken(
  auth: { handler: (request: Request) => Promise<Response> },
  refreshToken: string,
  userId?: string
) {
  const response = await auth.handler(
    request("POST", "/api/auth/token", {
      cookies: refreshCookieFor(refreshToken, userId)
    })
  )
  const body = (await response.json()) as { token?: string } | null
  if (!body?.token) throw new Error("no token for that refresh cookie")

  return body.token
}
