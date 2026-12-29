/** Where the auth route is, for the server and the client. An empty one is the root. */
export function resolveBasePath(basePath: unknown): string {
  // JavaScript can also pass null.
  if (basePath === undefined || basePath === null) {
    return "/api/auth"
  }

  // With "/", the address would be //action, which is another host. A query, or characters that a URL
  // changes, would never match the path of a request.
  if (
    typeof basePath !== "string" ||
    !/^(\/[^/\\]|$)/.test(basePath) ||
    new URL(`${basePath}/action`, "https://example.com").pathname !== `${basePath}/action`
  ) {
    throw new Error("basePath must be a path such as /api/auth, or empty for the root")
  }

  return basePath
}
