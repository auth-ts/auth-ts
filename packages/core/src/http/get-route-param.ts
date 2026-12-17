/** Decoded segments below `basePath`, or null. */
export function splitPathSegments(pathname: string, basePath: string) {
  const normalizedBase = basePath.replace(/\/+$/, "")
  if (pathname !== normalizedBase && !pathname.startsWith(`${normalizedBase}/`))
    return null

  const rawSegments = pathname
    .slice(normalizedBase.length)
    .split("/")
    .filter((segment) => segment.length > 0)

  // Malformed escapes throw; answer 404, not 500.
  try {
    return rawSegments.map((segment) => decodeURIComponent(segment))
  } catch {
    return null
  }
}
