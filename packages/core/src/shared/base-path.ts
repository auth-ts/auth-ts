/** One leading slash, no trailing slash. */
export function normalizeBasePath(basePath: string) {
  return `/${basePath.replace(/^\/+|\/+$/g, "")}`
}

/** The root mount adds no prefix. */
export function joinBasePath(basePath: string, path: string) {
  return basePath === "/" ? path : `${basePath}${path}`
}
