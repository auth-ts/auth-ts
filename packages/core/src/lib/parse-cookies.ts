/** Drops conflicting duplicates, which cookie tossing plants. */
export function parseCookies(cookieHeader: string | null | undefined) {
  const cookies = new Map<string, string>()
  if (!cookieHeader) return cookies

  const conflicting = new Set<string>()

  for (const segment of cookieHeader.split(";")) {
    const separatorIndex = segment.indexOf("=")
    if (separatorIndex === -1) continue

    const name = segment.slice(0, separatorIndex).trim()
    if (!name || conflicting.has(name)) continue

    const rawValue = segment.slice(separatorIndex + 1).trim()
    let value: string
    try {
      value = decodeURIComponent(rawValue)
    } catch {
      value = rawValue
    }

    const seen = cookies.get(name)
    if (seen === undefined) {
      cookies.set(name, value)
    } else if (seen !== value) {
      cookies.delete(name)
      conflicting.add(name)
    }
  }

  return cookies
}

const parsed = new WeakMap<
  Headers,
  { header: string | null; cookies: Map<string, string> }
>()

/** Cached per `Headers`; never mutate the result. */
export function requestCookies(headers: Headers) {
  const header = headers.get("cookie")
  const cached = parsed.get(headers)
  if (cached && cached.header === header) return cached.cookies

  const cookies = parseCookies(header)
  parsed.set(headers, { header, cookies })
  return cookies
}

/** One cookie from `Headers`, if present. */
export function readCookie(headers: Headers, name: string) {
  return requestCookies(headers).get(name)
}
