import { readFileSync } from "node:fs"

// One request a client method issues
export interface ClientCall {
  /** The method's name on `authClient`. */
  name: string
  method: string
  /** Mount-relative, `$` per interpolated segment. */
  path: string
}

// `createGetToken` provides `authClient.getToken`
const EXPORTED_FUNCTION = /export (?:async )?function (\w+)\s*\(/g
const NAMED_FUNCTION = /(?:async )?function (\w+)\s*\(/g
const FETCH_METHOD = /method:\s*"(GET|POST|DELETE)"/
const FETCH_PATH = /path:\s*(?:"([^"]*)"|`([^`]*)`)/

// Skips braces in defaults and return types
function functionBody(source: string, from: number) {
  let parens = 0
  let afterParameters = from
  for (let cursor = from; cursor < source.length; cursor++) {
    if (source[cursor] === "(") parens++
    if (source[cursor] === ")") {
      parens--
      if (parens === 0) {
        afterParameters = cursor + 1
        break
      }
    }
  }

  let angles = 0
  let opening = -1
  for (let cursor = afterParameters; cursor < source.length; cursor++) {
    const character = source[cursor]
    if (character === "<") angles++
    if (character === ">") angles = Math.max(0, angles - 1)
    if (character === "{" && angles === 0) {
      opening = cursor
      break
    }
  }
  if (opening === -1) return ""

  let depth = 0
  for (let cursor = opening; cursor < source.length; cursor++) {
    const character = source[cursor]
    if (character === "{") depth++
    if (character === "}") {
      depth--
      if (depth === 0) return source.slice(opening, cursor + 1)
    }
  }

  return source.slice(opening)
}

/** `/identities/${encodeURIComponent(input.id)}` reads as `/identities/$`. */
function normalizePath(path: string) {
  return path.replace(/\$\{[^}]*\}/g, "$")
}

function requestIn(body: string) {
  const method = FETCH_METHOD.exec(body)?.[1]
  const matched = FETCH_PATH.exec(body)
  const path = matched?.[1] ?? matched?.[2]
  if (method === undefined || path === undefined) return null

  return { method, path: normalizePath(path) }
}

// Follows one hop into same-file helpers
export function clientCalls(filePath: string) {
  return clientCallsInSource(readFileSync(filePath, "utf8"))
}

export function clientCallsInSource(source: string) {
  const helpers: Record<string, { method: string; path: string }> = {}
  NAMED_FUNCTION.lastIndex = 0
  for (const match of source.matchAll(NAMED_FUNCTION)) {
    const name = match[1]
    if (name === undefined) continue

    const request = requestIn(
      functionBody(source, match.index + match[0].length - 1)
    )
    if (request) helpers[name] = request
  }

  const calls: ClientCall[] = []
  EXPORTED_FUNCTION.lastIndex = 0
  for (const match of source.matchAll(EXPORTED_FUNCTION)) {
    const captured = match[1]
    if (captured === undefined) continue
    const name = captured.startsWith("create")
      ? captured.charAt(6).toLowerCase() + captured.slice(7)
      : captured

    const body = functionBody(source, match.index + match[0].length - 1)
    const direct = requestIn(body)
    if (direct) {
      calls.push({ name, ...direct })
      continue
    }

    for (const [helper, request] of Object.entries(helpers)) {
      const delegated = new RegExp(`${helper}\\([^)]*?"([^"]*)"`).exec(body)
      if (!delegated?.[1]) continue

      calls.push({
        name,
        method: request.method,
        // Substitutes the argument into the helper's path
        path: normalizePath(request.path.replace(/^\$/, delegated[1]))
      })
      break
    }
  }

  return calls
}

/** One route the server declares. */
export interface ServerRoute {
  name: string
  method: string
  /** Mount-relative, `$` per dynamic segment. */
  path: string
}

const DEFINED_ENDPOINT =
  /export const (\w+) = defineEndpoint\(\{\s*method:\s*"(GET|POST|DELETE)",\s*path:\s*"([^"]*)"/g

// Read, not imported: the registry is private
export function serverRoutes(filePath: string) {
  return serverRoutesInSource(readFileSync(filePath, "utf8"))
}

export function serverRoutesInSource(source: string) {
  DEFINED_ENDPOINT.lastIndex = 0

  return [...source.matchAll(DEFINED_ENDPOINT)].flatMap<ServerRoute>(
    (match) => {
      const [, name, method, path] = match
      if (!name || !method || path === undefined) return []

      return [{ name, method, path: path.replace(/\$\w+/g, "$") }]
    }
  )
}
