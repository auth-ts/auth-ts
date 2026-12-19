const ORIGIN = "http://redirect.invalid"

/** Open-redirect guard; anything unsafe becomes `"/"`. */
export function validateRedirect(
  redirect: string | null | undefined,
  origins: ReadonlySet<string> = new Set()
) {
  if (!redirect) return "/"

  // The URL parser strips tabs and newlines.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting them is the point
  if (/[\u0000-\u001f\u007f]/.test(redirect)) return "/"
  if (redirect.includes("\\")) return "/"

  if (/^https?:\/\//i.test(redirect)) {
    if (!URL.canParse(redirect)) return "/"
    const url = new URL(redirect)

    return origins.has(url.origin) && !url.username && !url.password
      ? url.href
      : "/"
  }

  const isRelativePath =
    redirect.startsWith("/") &&
    !redirect.startsWith("//") &&
    !/^[a-z][a-z0-9+.-]*:/i.test(redirect)

  if (!isRelativePath) return "/"

  // Dot segments can collapse into //host
  const url = new URL(redirect, ORIGIN)
  const path = `${url.pathname}${url.search}${url.hash}`
  if (!URL.canParse(path, ORIGIN) || new URL(path, ORIGIN).origin !== ORIGIN) {
    return "/"
  }

  return path
}
