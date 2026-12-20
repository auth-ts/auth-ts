export function request(
  method: string,
  path: string,
  options: {
    body?: unknown
    cookies?: Record<string, string>
    headers?: Record<string, string>
    origin?: string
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

export function action(
  name: string,
  values: object = {},
  options: Omit<NonNullable<Parameters<typeof request>[2]>, "body"> & {
    basePath?: string
  } = {}
) {
  const { basePath = "/api/auth", ...rest } = options

  return request("POST", `${basePath}/action`, {
    ...rest,
    body: { action: name, values }
  })
}

export async function valuesOf<Values = Record<string, unknown>>(
  response: Response
) {
  return ((await response.json()) as { values: Values }).values
}

export async function errorCodeOf(response: Response) {
  return ((await response.json()) as { errorCode?: string }).errorCode
}

export const REFRESH_COOKIE = "__Host-auth-ts.refresh"
export const STATE_COOKIE = "__Host-auth-ts.state"

export function refreshCookie(userId: string, token: string) {
  const encode = (id: string) =>
    encodeURIComponent(id).replace(
      /[.!'()*]/g,
      (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`
    )

  return `${REFRESH_COOKIE}.${encode(userId)}.${encode(sessionIdOf(token))}`
}

export function refreshCookieUser(name: string) {
  const [userId = ""] = name
    .replace(/^(__Host-)?auth-ts\.refresh\./, "")
    .split(".")

  return decodeURIComponent(userId)
}

export function refreshCookies(tokens: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(tokens).map(([userId, token]) => [
      refreshCookie(userId, token),
      token
    ])
  )
}

const issuedNames = new Map<string, string>()

export function refreshCookieFor(token: string, userId?: string) {
  const name =
    userId === undefined
      ? (issuedNames.get(token) ?? refreshCookie("signed-in", token))
      : refreshCookie(userId, token)

  return { [name]: token }
}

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

export function refreshEntryOf(
  cookies: Map<string, { value: string; attributes: string }>
) {
  const refresh = [...cookies].filter(([name]) =>
    name.replace(/^__Host-/, "").startsWith("auth-ts.refresh.")
  )

  // A live cookie beats a cleared one.
  return (refresh.find(([, entry]) => entry.value !== "") ?? refresh[0])?.[1]
}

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

export function sessionIdOf(refreshToken: string) {
  return refreshToken.slice(0, refreshToken.lastIndexOf("."))
}

export async function mintToken(
  auth: { handler: (request: Request) => Promise<Response> },
  refreshToken: string,
  userId?: string
) {
  const response = await auth.handler(
    action(
      "get_access_token",
      {},
      {
        cookies: refreshCookieFor(refreshToken, userId)
      }
    )
  )
  const values = await valuesOf<{ token?: string } | null>(response)
  if (!values?.token) throw new Error("no token for that refresh cookie")

  return values.token
}
